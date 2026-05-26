import { describe, expect, it } from 'vitest'
import {
  DEFAULT_IMAGE_API_MODE,
  DEFAULT_IMAGE_OUTPUT_FORMAT,
  IMAGE_API_MODE_LABELS,
  IMAGE_API_MODES,
  IMAGE_BACKGROUND_LABELS,
  IMAGE_BACKGROUNDS,
  IMAGE_INPUT_FIDELITY_LABELS,
  IMAGE_INPUT_FIDELITIES,
  IMAGE_MODERATION_LABELS,
  IMAGE_MODERATIONS,
  IMAGE_OUTPUT_FORMAT_LABELS,
  IMAGE_OUTPUT_FORMATS,
  IMAGE_QUALITIES,
  IMAGE_QUALITY_LABELS,
  IMAGE_RATIOS,
  buildImageEditEndpoint,
  buildImageEndpoint,
  buildImageRequestBody,
  buildResponsesEndpoint,
  buildResponsesInput,
  buildResponsesRequestBody,
  formatImageQuality,
  getDefaultImageSize,
  getImageSizeOptions,
  ratioToSize,
  supportsImageInputFidelity
} from './image-options'

describe('image options', () => {
  it('maps expanded ratios to API size strings', () => {
    expect(IMAGE_RATIOS).toEqual(['1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9', '9:21'])
    expect(ratioToSize('1:1')).toBe('1024x1024')
    expect(ratioToSize('3:2')).toBe('1536x1024')
    expect(ratioToSize('2:3')).toBe('1024x1536')
    expect(ratioToSize('4:3')).toBe('1024x768')
    expect(ratioToSize('3:4')).toBe('768x1024')
    expect(ratioToSize('16:9')).toBe('1792x1008')
    expect(ratioToSize('9:16')).toBe('1008x1792')
    expect(ratioToSize('21:9')).toBe('1344x576')
    expect(ratioToSize('9:21')).toBe('576x1344')
    expect(getDefaultImageSize('16:9')).toBe('1792x1008')
    expect(getDefaultImageSize('9:16')).toBe('1008x1792')
    expect(getImageSizeOptions('16:9').at(-1)?.value).toBe('3840x2160')
  })

  it('exposes GPT and compatibility quality options', () => {
    expect(IMAGE_QUALITIES).toEqual(['auto', 'low', 'medium', 'high'])
    expect(IMAGE_QUALITY_LABELS).toEqual({
      auto: '自动',
      low: '低',
      medium: '中',
      high: '高'
    })
    expect(formatImageQuality('high')).toBe('高')
    expect(IMAGE_OUTPUT_FORMATS).toEqual(['jpeg', 'png', 'webp'])
    expect(DEFAULT_IMAGE_OUTPUT_FORMAT).toBe('png')
    expect(IMAGE_OUTPUT_FORMAT_LABELS).toEqual({ jpeg: 'JPEG', png: 'PNG', webp: 'WebP' })
    expect(IMAGE_BACKGROUNDS).toEqual(['auto', 'opaque'])
    expect(IMAGE_BACKGROUND_LABELS).toEqual({ auto: '自动', opaque: '不透明' })
    expect(IMAGE_MODERATIONS).toEqual(['auto', 'low'])
    expect(IMAGE_MODERATION_LABELS).toEqual({ auto: '自动', low: '低' })
    expect(IMAGE_INPUT_FIDELITIES).toEqual(['low', 'high'])
    expect(IMAGE_INPUT_FIDELITY_LABELS).toEqual({ low: '低', high: '高' })
  })

  it('normalizes baseURL into the generations endpoint', () => {
    expect(buildImageEndpoint('https://example.test///')).toBe('https://example.test/v1/images/generations')
  })

  it('normalizes baseURL into the edits endpoint', () => {
    expect(buildImageEditEndpoint('https://example.test///')).toBe('https://example.test/v1/images/edits')
  })

  it('treats gpt-image-2 as not supporting input fidelity overrides', () => {
    expect(supportsImageInputFidelity('gpt-image-2')).toBe(false)
    expect(supportsImageInputFidelity('gpt-image-1')).toBe(true)
  })

  it('builds a request body without leaking empty optional fields', () => {
    expect(
      buildImageRequestBody({
        conversationId: 'c1',
        prompt: '  mint glasshouse  ',
        model: 'gpt-image-2',
        ratio: '3:2',
        size: '1536x1024',
        quality: 'auto',
        n: 2
      })
    ).toEqual({
      prompt: 'mint glasshouse',
      model: 'gpt-image-2',
      size: '1536x1024',
      quality: 'auto',
      n: 2
    })
  })

  it('maps advanced request fields when they are enabled', () => {
    expect(
      buildImageRequestBody({
        conversationId: 'c1',
        prompt: 'scene',
        model: 'gpt-image-2',
        ratio: '1:1',
        size: '1024x1024',
        quality: 'high',
        n: 1,
        outputFormat: 'webp',
        outputCompression: 85,
        background: 'opaque',
        moderation: 'low',
        stream: true,
        partialImages: 3
      })
    ).toEqual({
      prompt: 'scene',
      model: 'gpt-image-2',
      size: '1024x1024',
      quality: 'high',
      n: 1,
      output_format: 'webp',
      output_compression: 85,
      background: 'opaque',
      moderation: 'low',
      stream: true,
      partial_images: 3
    })
  })

  it('exposes Responses adapter mode metadata', () => {
    expect(IMAGE_API_MODES).toEqual(['images', 'responses'])
    expect(DEFAULT_IMAGE_API_MODE).toBe('images')
    expect(IMAGE_API_MODE_LABELS.responses).toContain('/v1/responses')
  })

  it('normalizes baseURL into the responses endpoint', () => {
    expect(buildResponsesEndpoint('https://example.test///')).toBe('https://example.test/v1/responses')
  })

  it('builds a Responses input as plain instruction string when no references or mask', () => {
    const input = buildResponsesInput('mint glasshouse')
    expect(typeof input).toBe('string')
    expect(input as string).toContain('mint glasshouse')
    expect(input as string).toContain('image_generation tool')
  })

  it('builds a Responses input message with references and a mask block when provided', () => {
    const input = buildResponsesInput(
      'edit me',
      [{ dataUrl: 'data:image/png;base64,aaaa' }],
      { dataUrl: 'data:image/png;base64,bbbb' }
    )
    expect(Array.isArray(input)).toBe(true)
    const message = (input as Array<{ role: string; content: Array<Record<string, unknown>> }>)[0]
    expect(message.role).toBe('user')
    const types = message.content.map((entry) => entry.type)
    expect(types).toEqual(['input_text', 'input_image', 'input_text', 'input_image'])
    expect((message.content[1] as { image_url: string }).image_url).toBe('data:image/png;base64,aaaa')
    expect((message.content[3] as { image_url: string }).image_url).toBe('data:image/png;base64,bbbb')
    expect((message.content[2] as { text: string }).text.toLowerCase()).toContain('mask')
  })

  it('builds a Responses request body that exposes tool params and references', () => {
    const body = buildResponsesRequestBody({
      input: {
        conversationId: 'c1',
        prompt: '  river otter  ',
        model: 'gpt-image-1',
        ratio: '16:9',
        size: '1792x1008',
        quality: 'high',
        n: 1,
        outputFormat: 'jpeg',
        outputCompression: 80,
        background: 'opaque',
        moderation: 'low',
        stream: true,
        partialImages: 2,
        inputFidelity: 'high'
      },
      references: [{ dataUrl: 'data:image/png;base64,aaaa' }]
    })
    expect(body.model).toBe('gpt-image-1')
    expect(body.stream).toBe(true)
    expect(body.tool_choice).toEqual({ type: 'image_generation' })
    const tool = (body.tools as Array<Record<string, unknown>>)[0]
    expect(tool).toMatchObject({
      type: 'image_generation',
      size: '1792x1008',
      quality: 'high',
      background: 'opaque',
      moderation: 'low',
      output_format: 'jpeg',
      output_compression: 80,
      partial_images: 2,
      input_fidelity: 'high'
    })
    expect(Array.isArray(body.input)).toBe(true)
  })

  it('omits input_fidelity when references are absent', () => {
    const body = buildResponsesRequestBody({
      input: {
        conversationId: 'c1',
        prompt: 'no refs',
        model: 'gpt-image-1',
        ratio: '1:1',
        size: '1024x1024',
        quality: 'auto',
        n: 1,
        inputFidelity: 'high'
      }
    })
    const tool = (body.tools as Array<Record<string, unknown>>)[0]
    expect(tool.input_fidelity).toBeUndefined()
    expect(body.stream).toBeUndefined()
  })
})
