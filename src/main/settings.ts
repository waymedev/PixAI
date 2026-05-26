import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { safeStorage } from 'electron'
import { DEFAULT_IMAGE_API_MODE, DEFAULT_MODEL, IMAGE_API_MODES } from '@shared/image-options'
import { DEFAULT_PROMPT_MODEL } from '@shared/prompt-options'
import type { ImageApiMode, ProviderSettings, ProviderSettingsUpdate } from '@shared/types'

type SettingsFile = {
  baseURL: string
  defaultModel: string
  promptModel: string
  apiMode: ImageApiMode
  encryptedApiKey?: string
  plainApiKey?: string
  insecureStorage?: boolean
}

const defaultSettings: SettingsFile = {
  baseURL: 'https://api.openai.com',
  defaultModel: DEFAULT_MODEL,
  promptModel: DEFAULT_PROMPT_MODEL,
  apiMode: DEFAULT_IMAGE_API_MODE,
  insecureStorage: false
}

function normalizeApiMode(value: unknown): ImageApiMode {
  return IMAGE_API_MODES.includes(value as ImageApiMode) ? (value as ImageApiMode) : DEFAULT_IMAGE_API_MODE
}

export class SettingsStore {
  constructor(private readonly filePath: string) {
    mkdirSync(dirname(filePath), { recursive: true })
  }

  getPublicSettings(): ProviderSettings {
    const settings = this.read()
    return {
      baseURL: settings.baseURL,
      defaultModel: settings.defaultModel,
      promptModel: settings.promptModel,
      apiMode: settings.apiMode,
      apiKeyStored: Boolean(settings.encryptedApiKey || settings.plainApiKey),
      insecureStorage: Boolean(settings.insecureStorage)
    }
  }

  getApiKey(): string | null {
    const settings = this.read()
    if (settings.encryptedApiKey && safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(Buffer.from(settings.encryptedApiKey, 'base64'))
    }
    return settings.plainApiKey || null
  }

  update(input: ProviderSettingsUpdate): ProviderSettings {
    const current = this.read()
    const next: SettingsFile = {
      ...current,
      ...(input.baseURL !== undefined ? { baseURL: input.baseURL.trim().replace(/\/+$/, '') || defaultSettings.baseURL } : {}),
      ...(input.defaultModel !== undefined ? { defaultModel: input.defaultModel.trim() || DEFAULT_MODEL } : {}),
      ...(input.promptModel !== undefined ? { promptModel: input.promptModel.trim() || DEFAULT_PROMPT_MODEL } : {}),
      ...(input.apiMode !== undefined ? { apiMode: normalizeApiMode(input.apiMode) } : {})
    }

    if (input.apiKey !== undefined) {
      const key = input.apiKey?.trim() || ''
      delete next.encryptedApiKey
      delete next.plainApiKey
      next.insecureStorage = false
      if (key && safeStorage.isEncryptionAvailable()) {
        next.encryptedApiKey = safeStorage.encryptString(key).toString('base64')
      } else if (key) {
        next.plainApiKey = key
        next.insecureStorage = true
      }
    }

    this.write(next)
    return this.getPublicSettings()
  }

  private read(): SettingsFile {
    if (!existsSync(this.filePath)) return defaultSettings
    try {
      const parsed = { ...defaultSettings, ...JSON.parse(readFileSync(this.filePath, 'utf8')) }
      return { ...parsed, apiMode: normalizeApiMode(parsed.apiMode) }
    } catch {
      return defaultSettings
    }
  }

  private write(settings: SettingsFile): void {
    writeFileSync(this.filePath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
  }
}
