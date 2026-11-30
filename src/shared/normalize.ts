const ARABIC_PERSIAN_MAP: Record<string, string> = {
  'ي': 'ی',
  'ى': 'ی',
  'ك': 'ک',
  'ۀ': 'ه',
  'ة': 'ه',
  'أ': 'ا',
  'إ': 'ا',
  'آ': 'ا',
  'ٱ': 'ا',
  'ؤ': 'و',
  'ئ': 'ی'
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'

export type VersionFlag =
  | 'remix'
  | 'live'
  | 'acoustic'
  | 'instrumental'
  | 'feat'
  | 'cover'
  | 'spedup'
  | 'slowed'
  | 'nightcore'
  | 'extended'

const FLAG_PHRASES: Array<[VersionFlag, string[]]> = [
  ['remix', ['remix', 'rmx', 'ریمیکس', 'ریمیکس جدید', 'ریمیکس شده']],
  ['live', ['live', 'live version', 'زنده', 'اجرای زنده', 'لایو']],
  ['acoustic', ['acoustic', 'acoustic version', 'آکوستیک', 'آکوستیک ورژن']],
  ['instrumental', ['instrumental', 'بی کلام', 'بیکلام', 'بدون کلام', 'instrumental version']],
  ['feat', ['feat', 'ft', 'feat.', 'ft.', 'featuring', 'با همکاری']],
  ['cover', ['cover', 'cover version', 'کاور', 'بازخوانی']],
  ['spedup', ['sped up', 'spedup', 'speed up', 'تند']],
  ['slowed', ['slowed', 'slowed reverb', 'reverb', 'آهسته']],
  ['nightcore', ['nightcore', 'نایتکور']],
  ['extended', ['extended', 'extended mix', 'ورژن بلند']]
]

const NOISE_PHRASES = [
  'دانلود آهنگ جدید',
  'دانلود آهنگ',
  'دانلود موزیک',
  'آهنگ جدید',
  'موزیک جدید',
  'دانلود',
  'آهنگ',
  'موزیک',
  'ترانه',
  'دانلود کنید',
  'با متن',
  'همراه با متن',
  'متن آهنگ',
  'با کیفیت',
  'کیفیت',
  'اورجینال',
  'پخش آنلاین',
  'لینک مستقیم',
  'لینک دانلود',
  'دانلود رایگان',
  'رایگان',
  'جدید',
  'new song',
  'new music',
  'download',
  'free download',
  'full song',
  'original quality',
  'high quality',
  'official audio',
  'official video',
  'lyrics',
  'audio',
  'music',
  'song',
  'mp3',
  'm4a',
  'aac',
  'flac',
  'kbps',
  'hq',
  'lq',
  '128',
  '256',
  '320'
]

const NOISE_SORTED = [...NOISE_PHRASES].sort((a, b) => b.length - a.length)

function toLatinDigits(input: string): string {
  let out = ''
  for (const ch of input) {
    const p = PERSIAN_DIGITS.indexOf(ch)
    if (p >= 0) {
      out += String(p)
      continue
    }
    const a = ARABIC_DIGITS.indexOf(ch)
    if (a >= 0) {
      out += String(a)
      continue
    }
    out += ch
  }
  return out
}

export function unifyPersian(input: string): string {
  let out = input.normalize('NFKC')
  out = out.replace(/[\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
  out = out.replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
  out = Array.from(out)
    .map((ch) => ARABIC_PERSIAN_MAP[ch] ?? ch)
    .join('')
  out = toLatinDigits(out)
  return out
}

function collapse(input: string): string {
  return input.replace(/\s+/g, ' ').trim()
}

export function stripPunctuation(input: string): string {
  return collapse(input.replace(/[^\p{L}\p{N}\s]+/gu, ' '))
}

export interface NormalizedTitle {
  normalized: string
  flags: VersionFlag[]
}

export function extractFlags(input: string): NormalizedTitle {
  let text = ` ${stripPunctuation(unifyPersian(input).toLowerCase())} `
  const flags = new Set<VersionFlag>()
  for (const [flag, phrases] of FLAG_PHRASES) {
    for (const phrase of phrases) {
      const needle = ` ${stripPunctuation(phrase)} `
      if (text.includes(needle)) {
        flags.add(flag)
        text = text.split(needle).join(' ')
      }
    }
  }
  return { normalized: collapse(text), flags: [...flags].sort() }
}

export function stripNoise(input: string): string {
  let text = ` ${input} `
  for (const phrase of NOISE_SORTED) {
    const needle = ` ${phrase} `
    if (text.includes(needle)) {
      text = text.split(needle).join(' ')
    }
  }
  text = text.replace(/\s+/g, ' ')
  return text.trim()
}

export function normalize(input: string, opts: { stripNoise?: boolean } = {}): string {
  let out = stripPunctuation(unifyPersian(input).toLowerCase())
  if (opts.stripNoise) out = stripNoise(out)
  return collapse(out)
}

export function normalizeForMatch(input: string): { text: string; flags: VersionFlag[] } {
  const { normalized, flags } = extractFlags(input)
  return { text: stripNoise(normalized), flags }
}

export function tokenize(input: string): string[] {
  return input.split(' ').filter(Boolean)
}

/** True when the text contains Persian/Arabic script characters. */
export function containsPersian(input: string): boolean {
  return /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(input)
}

function tokenSets(a: string, b: string): [Set<string>, Set<string>] {
  return [new Set(tokenize(a)), new Set(tokenize(b))]
}

export function tokenSetRatio(a: string, b: string): number {
  if (!a && !b) return 1
  if (!a || !b) return 0
  const [setA, setB] = tokenSets(a, b)
  let intersection = 0
  for (const token of setA) if (setB.has(token)) intersection += 1
  const dice = (2 * intersection) / (setA.size + setB.size)
  const sortedA = [...setA].sort().join(' ')
  const sortedB = [...setB].sort().join(' ')
  const lev = levenshteinRatio(sortedA, sortedB)
  return Math.max(dice, lev)
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m
  let prev = new Array<number>(n + 1)
  let curr = new Array<number>(n + 1)
  for (let j = 0; j <= n; j += 1) prev[j] = j
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= n; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return prev[n]
}

export function levenshteinRatio(a: string, b: string): number {
  if (a === b) return 1
  const maxLen = Math.max(a.length, b.length)
  if (maxLen === 0) return 1
  return 1 - levenshtein(a, b) / maxLen
}

export function similarity(a: string, b: string): number {
  const na = normalizeForMatch(a).text
  const nb = normalizeForMatch(b).text
  if (na === nb) return na.length > 0 ? 1 : 0
  return tokenSetRatio(na, nb)
}
