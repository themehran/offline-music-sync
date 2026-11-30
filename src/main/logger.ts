export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogSink {
  write(level: LogLevel, line: string): void
}

const RING_LIMIT = 500
const ring: string[] = []
let sink: LogSink | null = null

export function redactSecrets(input: string): string {
  let out = input
  out = out.replace(
    /(authorization|proxy-authorization|cookie|set-cookie)\s*[:=]\s*[^\n]+/gi,
    '$1: [redacted]'
  )
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
  out = out.replace(
    /([?&](?:token|access_token|refresh_token|sig|signature|key|apikey|api_key|expires|code)=)[^&\s]+/gi,
    '$1[redacted]'
  )
  out = out.replace(/"(access_token|refresh_token|client_secret|password)"\s*:\s*"[^"]*"/gi, '"$1":"[redacted]"')
  return out
}

export function setLogSink(next: LogSink | null): void {
  sink = next
}

function format(level: LogLevel, message: string, meta?: unknown): string {
  const stamp = new Date().toISOString()
  const suffix = meta === undefined ? '' : ` ${safeStringify(meta)}`
  return redactSecrets(`[${stamp}] ${level.toUpperCase()} ${message}${suffix}`)
}

function safeStringify(value: unknown): string {
  if (value instanceof Error) {
    return `${value.name}: ${value.message}${value.stack ? `\n${value.stack}` : ''}`
  }
  try {
    return typeof value === 'string' ? value : JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function emit(level: LogLevel, message: string, meta?: unknown): void {
  const line = format(level, message, meta)
  ring.push(line)
  if (ring.length > RING_LIMIT) ring.splice(0, ring.length - RING_LIMIT)
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.log(line)
  sink?.write(level, line)
}

export const logger = {
  debug: (message: string, meta?: unknown) => emit('debug', message, meta),
  info: (message: string, meta?: unknown) => emit('info', message, meta),
  warn: (message: string, meta?: unknown) => emit('warn', message, meta),
  error: (message: string, meta?: unknown) => emit('error', message, meta)
}

export function tailLogs(limit = 200): string[] {
  return ring.slice(-limit)
}
