import type { HttpTextResult, HttpOptions } from '../../net/http'

export interface HttpLike {
  text(url: string, opts?: HttpOptions): Promise<HttpTextResult>
  json<T = unknown>(url: string, opts?: HttpOptions): Promise<{ status: number; data: T }>
  fetch(url: string, opts?: HttpOptions): Promise<Response>
  head(url: string, opts?: HttpOptions): Promise<Response>
  resumeUrl?(url: string, signal: AbortSignal, maxRedirects?: number): Promise<string>
}
