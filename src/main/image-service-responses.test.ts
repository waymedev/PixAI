import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ImageService } from './image-service'

const FINAL_SOURCE = 'responses-image-payload-'.repeat(8)
const FINAL_BASE64 = Buffer.from(FINAL_SOURCE).toString('base64')

function jsonResponse(body: unknown, init: ResponseInit = { status: 200 }): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers || {}) }
  })
}

function eventStreamResponse(events: unknown[]): Response {
  const body = events
    .map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`)
    .join('')
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  })
}

function baseRun(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'run-1',
    conversationId: 'c1',
    prompt: 'prompt',
    model: 'gpt-image-2',
    ratio: '1:1',
    size: '1024x1024',
    quality: 'auto',
    n: 1,
    status: 'running',
    durationMs: null,
    errorMessage: null,
    errorDetails: null,
    maxRetries: 0,
    retryAttempts: {},
    retryFailures: {},
    generationMode: 'text-to-image',
    referenceImages: [],
    createdAt: new Date().toISOString(),
    items: [],
    ...overrides
  }
}

function buildService(overrides: {
  fetchImpl: typeof fetch
  run: ReturnType<typeof baseRun>
  apiMode?: 'images' | 'responses'
  listConversationReferences?: () => unknown[]
  insertRunReferences?: ReturnType<typeof vi.fn>
  insertHistory?: ReturnType<typeof vi.fn>
  updateRunRetryFailure?: ReturnType<typeof vi.fn>
  updateRunRetryAttempt?: ReturnType<typeof vi.fn>
}): {
  service: ImageService
  insertHistory: ReturnType<typeof vi.fn>
  updateRun: ReturnType<typeof vi.fn>
} {
  const insertHistory = overrides.insertHistory ?? vi.fn((input) => ({ ...input, favorite: false }))
  const updateRun = vi.fn((_id, input) => ({ ...overrides.run, ...input, items: [] }))
  globalThis.fetch = overrides.fetchImpl
  const service = new ImageService(
    {
      getConversation: () => ({ autoSaveHistory: true }),
      listConversationReferences: overrides.listConversationReferences ?? (() => []),
      insertRun: () => overrides.run,
      insertRunReferences: overrides.insertRunReferences ?? vi.fn(),
      insertHistory,
      updateRunRetryFailure: overrides.updateRunRetryFailure ?? vi.fn(),
      updateRunRetryAttempt: overrides.updateRunRetryAttempt ?? vi.fn(),
      updateRun,
      imagesDir: mkdtempSync(join(tmpdir(), 'pixai-responses-test-'))
    } as never,
    {
      getPublicSettings: () => ({
        baseURL: 'https://example.test',
        defaultModel: 'gpt-image-2',
        apiMode: overrides.apiMode ?? 'responses'
      }),
      getApiKey: () => 'sk-test'
    } as never
  )
  return { service, insertHistory, updateRun }
}

describe('image service Responses adapter', () => {
  it('posts text-to-image requests to /v1/responses with image_generation tool body', async () => {
    const originalFetch = globalThis.fetch
    const fetchImpl = vi.fn(() =>
      Promise.resolve(jsonResponse({
        output: [
          { type: 'message', content: [{ type: 'output_text', text: 'ignored' }] },
          { type: 'image_generation_call', result: FINAL_BASE64 }
        ]
      }))
    ) as unknown as typeof fetch

    try {
      const { service, insertHistory } = buildService({
        fetchImpl,
        run: baseRun()
      })

      await service.generate({
        conversationId: 'c1',
        prompt: 'mint glasshouse',
        model: 'gpt-image-2',
        ratio: '1:1',
        size: '1024x1024',
        quality: 'high',
        n: 1,
        outputFormat: 'png',
        background: 'opaque',
        moderation: 'low'
      })

      expect(fetchImpl).toHaveBeenCalledTimes(1)
      const [url, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]
      expect(url).toBe('https://example.test/v1/responses')
      expect(init.method).toBe('POST')
      expect(init.headers).toMatchObject({
        Authorization: 'Bearer sk-test',
        'Content-Type': 'application/json'
      })
      const body = JSON.parse(String(init.body))
      expect(body.model).toBe('gpt-image-2')
      expect(body.tool_choice).toEqual({ type: 'image_generation' })
      expect(body.tools[0]).toMatchObject({
        type: 'image_generation',
        size: '1024x1024',
        quality: 'high',
        background: 'opaque',
        moderation: 'low',
        output_format: 'png'
      })
      expect(typeof body.input).toBe('string')
      expect(body.input).toContain('mint glasshouse')
      expect(body.stream).toBeUndefined()
      expect(insertHistory).toHaveBeenCalledTimes(1)
      expect(insertHistory.mock.calls[0][0]).toMatchObject({ status: 'succeeded' })
      expect(insertHistory.mock.calls[0][0].fileSizeBytes).toBe(Buffer.byteLength(FINAL_SOURCE))
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('embeds reference images as data URLs in the Responses input for image-to-image', async () => {
    const originalFetch = globalThis.fetch
    const referencesDir = mkdtempSync(join(tmpdir(), 'pixai-responses-refs-'))
    const referencePath = join(referencesDir, 'ref.png')
    writeFileSync(referencePath, Buffer.from('ref-bytes'))
    const reference = {
      id: 'ref-1',
      name: 'ref.png',
      mimeType: 'image/png',
      filePath: referencePath,
      fileSizeBytes: Buffer.byteLength('ref-bytes'),
      createdAt: new Date().toISOString()
    }
    const finalImage = FINAL_BASE64
    const fetchImpl = vi.fn(() =>
      Promise.resolve(jsonResponse({
        output: [{ type: 'image_generation_call', result: finalImage }]
      }))
    ) as unknown as typeof fetch

    try {
      const { service, insertHistory } = buildService({
        fetchImpl,
        run: baseRun({ generationMode: 'image-to-image', referenceImages: [reference] }),
        listConversationReferences: () => [reference]
      })

      await service.generate({
        conversationId: 'c1',
        prompt: 'turn the dog blue',
        model: 'gpt-image-1',
        ratio: '1:1',
        size: '1024x1024',
        quality: 'medium',
        n: 1,
        outputFormat: 'png',
        inputFidelity: 'high',
        referenceImageIds: [reference.id]
      })

      const init = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0][1]
      const body = JSON.parse(String(init.body))
      expect(body.tools[0].input_fidelity).toBe('high')
      expect(Array.isArray(body.input)).toBe(true)
      const message = body.input[0]
      expect(message.role).toBe('user')
      expect(message.content[1]).toMatchObject({
        type: 'input_image',
        image_url: `data:image/png;base64,${Buffer.from('ref-bytes').toString('base64')}`
      })
      expect(insertHistory.mock.calls[0][0].status).toBe('succeeded')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('parses image_generation_call results from a Responses SSE stream', async () => {
    const originalFetch = globalThis.fetch
    const finalImage = FINAL_BASE64
    const fetchImpl = vi.fn(() =>
      Promise.resolve(eventStreamResponse([
        { type: 'response.output_item.added', item: { type: 'image_generation_call', status: 'in_progress' } },
        { type: 'response.output_item.done', item: { type: 'image_generation_call', status: 'completed', result: finalImage } },
        { type: 'response.completed' }
      ]))
    ) as unknown as typeof fetch

    try {
      const { service, insertHistory } = buildService({
        fetchImpl,
        run: baseRun()
      })

      await service.generate({
        conversationId: 'c1',
        prompt: 'streamed scene',
        model: 'gpt-image-2',
        ratio: '1:1',
        size: '1024x1024',
        quality: 'auto',
        n: 1,
        outputFormat: 'png',
        stream: true
      })

      const [url, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]
      expect(url).toBe('https://example.test/v1/responses')
      expect((init.headers as Record<string, string>).Accept).toBe('text/event-stream')
      const body = JSON.parse(String(init.body))
      expect(body.stream).toBe(true)
      expect(insertHistory).toHaveBeenCalledTimes(1)
      expect(insertHistory.mock.calls[0][0].fileSizeBytes).toBe(Buffer.byteLength(FINAL_SOURCE))
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('captures retry_after on Responses 429 errors and retries the request', async () => {
    const originalFetch = globalThis.fetch
    const updateRunRetryFailure = vi.fn()
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'rate limited' }, retry_after: 7 }, {
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'retry-after': '7' }
      }))
      .mockResolvedValueOnce(jsonResponse({
        output: [{ type: 'image_generation_call', result: FINAL_BASE64 }]
      })) as unknown as typeof fetch

    try {
      const { service, insertHistory } = buildService({
        fetchImpl,
        run: baseRun({ maxRetries: 1 }),
        updateRunRetryFailure
      })

      const result = await service.generate({
        conversationId: 'c1',
        prompt: 'rate me',
        model: 'gpt-image-2',
        ratio: '1:1',
        size: '1024x1024',
        quality: 'auto',
        n: 1,
        maxRetries: 1
      })

      expect(fetchImpl).toHaveBeenCalledTimes(2)
      expect(updateRunRetryFailure).toHaveBeenCalledTimes(1)
      const failureDetails = updateRunRetryFailure.mock.calls[0][2].errorDetails
      expect(failureDetails).toContain('"retryAfterSeconds": 7')
      expect(insertHistory).toHaveBeenCalledTimes(1)
      expect(insertHistory.mock.calls[0][0].status).toBe('succeeded')
      expect(result.run.status).toBe('succeeded')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('falls back to a non-stream Responses request when the SSE payload yields no images', async () => {
    const originalFetch = globalThis.fetch
    const finalImage = FINAL_BASE64
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(eventStreamResponse([
        { type: 'response.output_item.added', item: { type: 'image_generation_call', status: 'in_progress' } },
        { type: 'response.completed' }
      ]))
      .mockResolvedValueOnce(jsonResponse({
        output: [{ type: 'image_generation_call', result: finalImage }]
      })) as unknown as typeof fetch

    try {
      const { service, insertHistory } = buildService({
        fetchImpl,
        run: baseRun()
      })

      await service.generate({
        conversationId: 'c1',
        prompt: 'fallback test',
        model: 'gpt-image-2',
        ratio: '1:1',
        size: '1024x1024',
        quality: 'auto',
        n: 1,
        outputFormat: 'png',
        stream: true
      })

      expect(fetchImpl).toHaveBeenCalledTimes(2)
      const firstBody = JSON.parse(String((fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0][1].body))
      const fallbackBody = JSON.parse(String((fetchImpl as ReturnType<typeof vi.fn>).mock.calls[1][1].body))
      expect(firstBody.stream).toBe(true)
      expect(fallbackBody.stream).toBeUndefined()
      expect(insertHistory).toHaveBeenCalledTimes(1)
      expect(insertHistory.mock.calls[0][0].status).toBe('succeeded')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
