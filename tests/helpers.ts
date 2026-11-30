import type { HttpTextResult } from '../src/main/net/http'
import type { HttpOptions } from '../src/main/net/http'
import type { HttpLike } from '../src/main/sources/base/http-like'

export interface FakeRoute {
  matches: (url: string) => boolean
  respond: (url: string) => { status: number; body?: string }
}

export class FakeHttp implements HttpLike {
  public calls: string[] = []
  constructor(private routes: FakeRoute[]) {}

  async text(url: string, _opts?: HttpOptions): Promise<HttpTextResult> {
    this.calls.push(url)
    for (const route of this.routes) {
      if (route.matches(url)) {
        const result = route.respond(url)
        return {
          status: result.status,
          url,
          headers: new Headers(),
          text: result.body ?? ''
        }
      }
    }
    return { status: 404, url, headers: new Headers(), text: '' }
  }

  async json<T = unknown>(url: string, opts?: HttpOptions): Promise<{ status: number; data: T }> {
    const result = await this.text(url, opts)
    try {
      return { status: result.status, data: JSON.parse(result.text) as T }
    } catch {
      return { status: result.status, data: null as T }
    }
  }

  async fetch(url: string, _opts?: HttpOptions): Promise<Response> {
    this.calls.push(url)
    for (const route of this.routes) {
      if (route.matches(url)) {
        const result = route.respond(url)
        return new Response(result.body ?? '', { status: result.status })
      }
    }
    return new Response('', { status: 404 })
  }

  async head(url: string, opts?: HttpOptions): Promise<Response> {
    return this.fetch(url, opts)
  }
}
