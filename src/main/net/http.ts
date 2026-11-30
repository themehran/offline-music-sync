import { Agent, ProxyAgent, fetch as undiciFetch, type Dispatcher, type HeadersInit } from 'undici'
import { AppError } from '@shared/types'
import { logger } from '../logger'
import { assertUrlSafe } from './validate'

export interface HttpOptions {
  timeoutMs?: number
  retries?: number
  maxRedirects?: number
  headers?: HeadersInit
  method?: string
  body?: string | Uint8Array
  signal?: AbortSignal
}

export interface HttpTextResult {
  status: number
  url: string
  headers: Headers
  text: string
}

const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36'

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)
    const onAbort = (): void => {
      cleanup()
      reject(new AppError('cancelled', 'Request cancelled'))
    }
    const cleanup = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    if (signal?.aborted) {
      cleanup()
      reject(new AppError('cancelled', 'Request cancelled'))
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

class HostRateLimiter {
  private next = new Map<string, number>()
  constructor(private delayMs: number) {}

  async acquire(host: string, signal?: AbortSignal): Promise<void> {
    if (this.delayMs <= 0) return
    const now = Date.now()
    const at = Math.max(now, this.next.get(host) ?? 0)
    const jitter = Math.floor(Math.random() * 150)
    this.next.set(host, at + this.delayMs + jitter)
    if (at > now) await abortableDelay(at - now, signal)
  }
}

export class HttpClient {
  private dispatcher: Dispatcher
  private limiter: HostRateLimiter
  readonly userAgent: string
  readonly defaultHeaders: Record<string, string>

  constructor(opts: {
    userAgent?: string
    defaultHeaders?: Record<string, string>
    proxyUrl?: string
    requestDelayMs?: number
  } = {}) {
    this.userAgent = opts.userAgent ?? DEFAULT_UA
    this.defaultHeaders = opts.defaultHeaders ?? {}
    this.proxyUrl = opts.proxyUrl
    this.requestDelayMs = opts.requestDelayMs ?? 750
    this.limiter = new HostRateLimiter(this.requestDelayMs)
    this.dispatcher = this.createDispatcher()
  }

  private proxyUrl?: string
  private requestDelayMs: number

  configure(opts: { proxyUrl?: string; requestDelayMs?: number }): void {
    if (opts.requestDelayMs !== undefined && opts.requestDelayMs !== this.requestDelayMs) {
      this.requestDelayMs = opts.requestDelayMs
      this.limiter = new HostRateLimiter(this.requestDelayMs)
    }
    if (opts.proxyUrl !== undefined && opts.proxyUrl !== this.proxyUrl) {
      this.proxyUrl = opts.proxyUrl || undefined
      this.dispatcher = this.createDispatcher()
    }
  }

  private createDispatcher(): Dispatcher {
    const base = { connect: { timeout: 15000 } }
    return this.proxyUrl ? new ProxyAgent({ uri: this.proxyUrl, ...base }) : new Agent(base)
  }

  async resumeUrl(url: string, signal: AbortSignal, maxRedirects = 5): Promise<string> {
    let current = url
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      await assertUrlSafe(current)
      const headers = this.mergeHeaders({})
      await this.limiter.acquire(new URL(current).host, signal)
      const res = await undiciFetch(current, {
        method: 'GET',
        headers,
        redirect: 'manual',
        dispatcher: this.dispatcher,
        signal: combineSignals(signal, 15000)
      })
      await res.body?.cancel().catch(() => undefined)
      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        const location = res.headers.get('location')
        if (!location) return current
        current = new URL(location, current).toString()
        continue
      }
      return current
    }
    throw new AppError('network_error', `Too many redirects resolving ${url}`)
  }

  private mergeHeaders(extra?: HeadersInit): Record<string, string> {
    const merged: Record<string, string> = {
      'user-agent': this.userAgent,
      accept: '*/*',
      ...this.defaultHeaders
    }
    if (extra) {
      const asRecord = extra as Record<string, string>
      for (const [key, value] of Object.entries(asRecord)) merged[key.toLowerCase()] = value
    }
    return merged
  }

  async fetch(url: string, opts: HttpOptions = {}): Promise<Response> {
    const retries = opts.retries ?? 3
    const maxRedirects = opts.maxRedirects ?? 5
    let attempt = 0
    let lastError: unknown

    while (attempt <= retries) {
      attempt += 1
      try {
        return await this.fetchOnce(url, opts, maxRedirects)
      } catch (err) {
        lastError = err
        if (err instanceof AppError && err.code === 'cancelled') throw err
        const retryable = isRetryableError(err)
        if (!retryable || attempt > retries) break
        const backoff = 400 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250)
        logger.warn('HTTP retry', { url: redactUrl(url), attempt, backoff, error: String(err) })
        await abortableDelay(backoff, opts.signal)
      }
    }
    if (lastError instanceof AppError) throw lastError
    throw new AppError('network_error', `Request failed for ${redactUrl(url)}`, String(lastError))
  }

  private async fetchOnce(url: string, opts: HttpOptions, maxRedirects: number): Promise<Response> {
    let current = url
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      await assertUrlSafe(current)
      const host = new URL(current).host
      await this.limiter.acquire(host, opts.signal)
      const headers = this.mergeHeaders(opts.headers)
      const timeoutMs = opts.timeoutMs ?? 20000
      const signal = combineSignals(opts.signal, timeoutMs)
      let res: Response
      try {
        res = (await undiciFetch(current, {
          method: opts.method ?? 'GET',
          headers,
          body: opts.body as never,
          redirect: 'manual',
          dispatcher: this.dispatcher,
          signal
        })) as unknown as Response
      } catch (err) {
        if (opts.signal?.aborted) throw new AppError('cancelled', 'Request cancelled')
        throw err
      }

      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        const retryAfter = parseRetryAfter(res.headers.get('retry-after'))
        if (retryAfter) {
          await res.body?.cancel().catch(() => undefined)
          throw new RetryableStatusError(res.status, retryAfter)
        }
        await res.body?.cancel().catch(() => undefined)
        throw new RetryableStatusError(res.status, 0)
      }

      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        const location = res.headers.get('location')
        await res.body?.cancel().catch(() => undefined)
        if (!location) return res
        current = new URL(location, current).toString()
        continue
      }
      return res
    }
    throw new AppError('network_error', `Too many redirects for ${redactUrl(url)}`)
  }

  async text(url: string, opts: HttpOptions = {}): Promise<HttpTextResult> {
    const res = await this.fetch(url, opts)
    const text = await res.text()
    return { status: res.status, url: res.url || url, headers: res.headers, text }
  }

  async json<T = unknown>(url: string, opts: HttpOptions = {}): Promise<{ status: number; data: T }> {
    const result = await this.text(url, { ...opts, headers: { accept: 'application/json', ...opts.headers } })
    try {
      return { status: result.status, data: JSON.parse(result.text) as T }
    } catch {
      throw new AppError('adapter_error', `Expected JSON from ${redactUrl(url)} but got ${result.text.slice(0, 120)}`)
    }
  }

  async head(url: string, opts: HttpOptions = {}): Promise<Response> {
    return this.fetch(url, { ...opts, method: 'HEAD' })
  }
}

class RetryableStatusError extends Error {
  constructor(
    public status: number,
    public retryAfterMs: number
  ) {
    super(`HTTP ${status}`)
    this.name = 'RetryableStatusError'
  }
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof RetryableStatusError) return true
  if (err instanceof AppError) return err.code === 'network_error'
  if (err instanceof Error) {
    return /timeout|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket|fetch failed/i.test(err.message)
  }
  return false
}

function parseRetryAfter(value: string | null): number {
  if (!value) return 0
  const seconds = Number(value)
  if (Number.isFinite(seconds)) return Math.min(seconds * 1000, 30000)
  const date = Date.parse(value)
  if (Number.isFinite(date)) return Math.max(0, Math.min(date - Date.now(), 30000))
  return 0
}

function combineSignals(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  if (!signal) return timeout
  return AbortSignal.any([signal, timeout])
}

export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return url
  }
}
