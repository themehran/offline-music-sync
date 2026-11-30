import { describe, expect, it } from 'vitest'
import { assertUrlSafe, isPrivateIpv4, isPrivateIpv6, isPrivateIp, UnsafeUrlError } from '../validate'

describe('private IP detection', () => {
  it('detects ipv4 private and reserved ranges', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.5', '169.254.1.1', '100.64.0.1', '0.0.0.0']) {
      expect(isPrivateIpv4(ip)).toBe(true)
    }
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '93.184.216.34']) {
      expect(isPrivateIpv4(ip)).toBe(false)
    }
  })

  it('detects ipv6 loopback and unique-local', () => {
    expect(isPrivateIpv6('::1')).toBe(true)
    expect(isPrivateIpv6('fc00::1')).toBe(true)
    expect(isPrivateIpv6('fe80::1')).toBe(true)
    expect(isPrivateIpv6('2001:4860:4860::8888')).toBe(false)
  })

  it('detects mapped ipv4 addresses', () => {
    expect(isPrivateIp('::ffff:127.0.0.1')).toBe(true)
    expect(isPrivateIp('::ffff:8.8.8.8')).toBe(false)
  })
})

describe('url safety', () => {
  it('rejects non-http schemes', async () => {
    await expect(assertUrlSafe('file:///etc/passwd')).rejects.toBeInstanceOf(UnsafeUrlError)
    await expect(assertUrlSafe('ftp://example.com/a.mp3')).rejects.toBeInstanceOf(UnsafeUrlError)
  })

  it('rejects loopback and private literals', async () => {
    await expect(assertUrlSafe('http://127.0.0.1:8080/a.mp3')).rejects.toBeInstanceOf(UnsafeUrlError)
    await expect(assertUrlSafe('http://localhost/a.mp3')).rejects.toBeInstanceOf(UnsafeUrlError)
    await expect(assertUrlSafe('http://192.168.0.10/a.mp3')).rejects.toBeInstanceOf(UnsafeUrlError)
    await expect(assertUrlSafe('http://[::1]/a.mp3')).rejects.toBeInstanceOf(UnsafeUrlError)
  })

  it('accepts public ip literals without DNS', async () => {
    const url = await assertUrlSafe('https://8.8.8.8/audio.mp3')
    expect(url.hostname).toBe('8.8.8.8')
  })
})
