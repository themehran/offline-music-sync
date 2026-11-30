import { isIP } from 'node:net'
import { lookup } from 'node:dns/promises'

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsafeUrlError'
  }
}

function allowPrivate(): boolean {
  return process.env.OMS_ALLOW_PRIVATE_NET === '1'
}

function ipv4ToInt(ip: string): number {
  const parts = ip.split('.').map(Number)
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]
}

function inCidr(ip: string, base: string, bits: number): boolean {
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask)
}

export function isPrivateIpv4(ip: string): boolean {
  if (!isIP(ip) || isIP(ip) !== 4) return false
  const blocks: Array<[string, number]> = [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
  ]
  return blocks.some(([base, bits]) => inCidr(ip, base, bits))
}

export function isPrivateIpv6(ip: string): boolean {
  if (isIP(ip) !== 6) return false
  const lower = ip.toLowerCase()
  if (lower === '::1' || lower === '::') return true
  if (/^fe[89ab]/.test(lower)) return true
  if (/^f[cd]/.test(lower)) return true
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (mapped) return isPrivateIpv4(mapped[1])
  if (/^::ffff:/.test(lower)) {
    const hex = lower.replace('::ffff:', '')
    const parts = hex.split(':')
    if (parts.length === 2) {
      const high = parseInt(parts[0], 16)
      const low = parseInt(parts[1], 16)
      const v4 = `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`
      return isPrivateIpv4(v4)
    }
  }
  return false
}

export function isPrivateIp(ip: string): boolean {
  return isPrivateIpv4(ip) || isPrivateIpv6(ip)
}

const HOSTNAME_BLOCKLIST = new Set(['localhost', 'localhost.localdomain', 'ip6-localhost'])

export async function assertUrlSafe(raw: string): Promise<URL> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new UnsafeUrlError(`Invalid URL: ${raw}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UnsafeUrlError(`Unsupported protocol: ${url.protocol}`)
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  if (!hostname) throw new UnsafeUrlError('URL has no hostname')

  if (isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      if (allowPrivate()) return url
      throw new UnsafeUrlError(`Refusing to connect to private address ${hostname}`)
    }
    return url
  }

  if (HOSTNAME_BLOCKLIST.has(hostname.toLowerCase())) {
    if (allowPrivate()) return url
    throw new UnsafeUrlError(`Refusing to connect to loopback host ${hostname}`)
  }

  let addresses: Array<{ address: string; family: number }>
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true })
  } catch {
    throw new UnsafeUrlError(`Cannot resolve host ${hostname}`)
  }
  if (addresses.length === 0) throw new UnsafeUrlError(`Cannot resolve host ${hostname}`)
  for (const addr of addresses) {
    if (isPrivateIp(addr.address) && !allowPrivate()) {
      throw new UnsafeUrlError(`Host ${hostname} resolves to private address ${addr.address}`)
    }
  }
  return url
}

export function assertPathInsideRoot(target: string, root: string): void {
  const normalizedRoot = root.endsWith('/') ? root : `${root}/`
  const resolvedRoot = new URL(`file://${normalizedRoot}`).pathname
  const resolvedTarget = new URL(`file://${target}`).pathname
  if (!resolvedTarget.startsWith(resolvedRoot)) {
    throw new UnsafeUrlError(`Path ${target} escapes download root`)
  }
  if (resolvedTarget.split('/').includes('..')) {
    throw new UnsafeUrlError('Path traversal detected')
  }
}
