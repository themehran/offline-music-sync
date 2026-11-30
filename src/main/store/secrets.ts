import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { logger } from '../logger'

export interface SecretCipher {
  available(): boolean
  encrypt(plain: string): string
  decrypt(cipher: string): string
}

type SecretMap = Record<string, string>

export class SecretStore {
  private encrypted: SecretMap = {}
  private memory: SecretMap = {}
  private cipher: SecretCipher | null

  constructor(
    private filePath: string,
    cipher: SecretCipher | null
  ) {
    this.cipher = cipher && cipher.available() ? cipher : null
    this.load()
    if (!this.cipher) {
      logger.warn('safeStorage unavailable — secrets will be kept in memory for this session only')
    }
  }

  private load(): void {
    if (!this.cipher) return
    if (!existsSync(this.filePath)) return
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf-8')) as SecretMap
      for (const [key, value] of Object.entries(parsed)) {
        try {
          this.encrypted[key] = this.cipher.decrypt(value)
        } catch {
          // drop undecryptable entry (e.g. migrated machine)
        }
      }
    } catch (err) {
      logger.warn('Failed to read secrets store', { error: String(err) })
    }
  }

  private persist(): void {
    if (!this.cipher) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const out: SecretMap = {}
      for (const [key, value] of Object.entries(this.encrypted)) out[key] = this.cipher.encrypt(value)
      writeFileSync(this.filePath, JSON.stringify(out), { mode: 0o600 })
    } catch (err) {
      logger.error('Failed to persist secrets', { error: String(err) })
    }
  }

  get(key: string): string | undefined {
    if (this.encrypted[key] !== undefined) return this.encrypted[key]
    return this.memory[key]
  }

  has(key: string): boolean {
    return this.get(key) !== undefined
  }

  set(key: string, value: string): { ok: boolean; encrypted: boolean } {
    if (this.cipher) {
      this.encrypted[key] = value
      delete this.memory[key]
      this.persist()
      return { ok: true, encrypted: true }
    }
    this.memory[key] = value
    return { ok: true, encrypted: false }
  }

  clear(key: string): void {
    delete this.encrypted[key]
    delete this.memory[key]
    this.persist()
  }
}
