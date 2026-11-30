import type { Health, SourceInfo } from '@shared/types'
import type { AppSettings } from '@shared/types'
import { logger } from '../logger'
import { RadiojavanClient } from '../radiojavan/client'
import type { HttpLike } from './base/http-like'
import { HtmlSearchAdapter } from './base/HtmlSearchAdapter'
import { WordPressAdapter, type WordPressConfig } from './base/WordPressAdapter'
import { RadiojavanSource } from './radiojavan'
import { SongsaraAdapter } from './songsara'
import { WaakmanAdapter } from './waakman'
import { AudiusAdapter } from './audius'
import { YtDlpSource } from './ytdlp'
import type { YtDlpClient } from '../tools/ytdlp'
import type { SourceAdapter } from './types'

const DEFAULT_OFF_REASONS: Record<string, string> = {
  songsara: 'HTTP 401 at last check — needs a live key/session',
  music320: 'Unreachable at last check',
  mybia2music: 'No usable audio found at last check',
  bia2melody: 'Feed returned no results at last check',
  msbmusic: 'Unreachable at last check',
  melodyfa: 'Cloudflare 403 at last check',
  dibasmusic: 'Only compilations, no useful per-track results',
  goodmusics: 'Compilation posts, not per-track results',
  waakman: 'Geo/availability varies; enable after a fixture check',
  musicfa: 'Unverified audio extraction',
  nex1music: 'Unverified audio extraction',
  'archive-org': 'Public-domain/CC only; unverified'
}

interface SiteSpec {
  id: string
  name: string
  baseUrl: string
  priority: number
  capabilities: WordPressConfig['capabilities']
  enabled: boolean
  tier: 'A' | 'B'
  preferRss?: boolean
  searchPath?: string
}

const WORDPRESS_SITES: SiteSpec[] = [
  {
    id: 'musicdel',
    name: 'MusicDel',
    baseUrl: 'https://musicdel.ir',
    priority: 20,
    capabilities: ['iranian', 'foreign', 'wordpress'],
    enabled: true,
    tier: 'A',
    preferRss: true
  },
  {
    id: 'upmusics',
    name: 'UpMusics',
    baseUrl: 'https://upmusics.com',
    priority: 30,
    capabilities: ['iranian', 'wordpress'],
    enabled: true,
    tier: 'A'
  },
  {
    id: 'music320',
    name: '320Music',
    baseUrl: 'https://320music.com',
    priority: 40,
    capabilities: ['iranian', 'foreign', 'wordpress'],
    enabled: false,
    tier: 'A',
    preferRss: true
  },
  {
    id: 'mybia2music',
    name: 'MyBia2Music',
    baseUrl: 'https://mybia2music.com',
    priority: 45,
    capabilities: ['iranian', 'foreign', 'rss', 'wordpress'],
    enabled: false,
    tier: 'A',
    preferRss: true
  },
  {
    id: 'dibasmusic',
    name: 'DibasMusic',
    baseUrl: 'https://dibasmusic.com',
    priority: 50,
    capabilities: ['iranian', 'foreign', 'wordpress'],
    enabled: false,
    tier: 'A'
  },
  {
    id: 'goodmusics',
    name: 'GoodMusics',
    baseUrl: 'https://goodmusics.ir',
    priority: 55,
    capabilities: ['iranian', 'foreign', 'wordpress'],
    enabled: false,
    tier: 'A',
    preferRss: true
  },
  // Unverified endpoints — kept available but off by default until a live check passes.
  {
    id: 'behmelody',
    name: 'BehMelody',
    baseUrl: 'https://behmelody.in',
    priority: 60,
    capabilities: ['iranian', 'foreign', 'wordpress'],
    enabled: true,
    tier: 'A'
  },
  {
    id: 'bia2melody',
    name: 'Bia2Melody',
    baseUrl: 'https://bia2melody.ir',
    priority: 65,
    capabilities: ['iranian', 'foreign', 'wordpress'],
    enabled: false,
    tier: 'A'
  },
  {
    id: 'msbmusic',
    name: 'MSBMusic',
    baseUrl: 'https://msbmusic.com',
    priority: 70,
    capabilities: ['iranian', 'foreign', 'wordpress'],
    enabled: false,
    tier: 'A'
  },
  {
    id: 'melodyfa',
    name: 'Melodyfa',
    baseUrl: 'https://melodyfa.com',
    priority: 120,
    capabilities: ['iranian', 'foreign', 'wordpress'],
    enabled: false,
    tier: 'B'
  }
]

export interface AdapterRegistry {
  adapters: SourceAdapter[]
}

export function createRegistry(
  http: HttpLike,
  radiojavanClient: RadiojavanClient,
  ytdlp: YtDlpClient
): AdapterRegistry {
  const adapters: SourceAdapter[] = []

  adapters.push(new SongsaraAdapter(http))
  adapters.push(new RadiojavanSource(http, radiojavanClient))
  adapters.push(new YtDlpSource(http, ytdlp))
  adapters.push(new AudiusAdapter(http))
  adapters.push(
    new HtmlSearchAdapter(http, {
      id: 'ahaang',
      name: 'Ahaang',
      baseUrl: 'https://ahaang.com',
      capabilities: ['iranian', 'foreign'],
      enabledByDefault: true,
      priority: 35,
      version: '1.0.0',
      tier: 'A',
      fetchPosts: true,
      maxPostFetches: 6
    })
  )

  for (const site of WORDPRESS_SITES) {
    adapters.push(
      new WordPressAdapter(http, {
        id: site.id,
        name: site.name,
        baseUrl: site.baseUrl,
        capabilities: site.capabilities,
        enabledByDefault: site.enabled,
        priority: site.priority,
        version: '1.0.0',
        tier: site.tier,
        preferRss: site.preferRss,
        searchPath: site.searchPath
      })
    )
  }

  adapters.push(new WaakmanAdapter(http))

  adapters.sort((a, b) => a.priority - b.priority)
  return { adapters }
}

export function defaultSourceIds(registry: AdapterRegistry): string[] {
  return registry.adapters.map((a) => a.id)
}

export class SourceManager {
  private health = new Map<string, Health>()
  private sessionDisabled = new Map<string, number>()
  private failureCount = new Map<string, number>()

  constructor(
    private registry: AdapterRegistry,
    private settings: AppSettings
  ) {}

  setSettings(settings: AppSettings): void {
    this.settings = settings
  }

  all(): SourceAdapter[] {
    return this.registry.adapters
  }

  get(id: string): SourceAdapter | undefined {
    return this.registry.adapters.find((a) => a.id === id)
  }

  isEnabled(id: string): boolean {
    if (this.sessionDisabled.has(id)) return false
    const adapter = this.get(id)
    if (!adapter) return false
    if (this.settings.enabledSources.includes(id)) return true
    // Defaults apply when the user has never customized the enabled set.
    return this.settings.enabledSources.length === 0 && adapter.enabledByDefault
  }

  enabledAdapters(): SourceAdapter[] {
    const order = this.settings.sourceOrder
    const rank = (id: string): number => {
      const idx = order.indexOf(id)
      return idx >= 0 ? idx : 1000
    }
    return this.registry.adapters
      .filter((a) => this.isEnabled(a.id))
      .sort((a, b) => rank(a.id) - rank(b.id) || a.priority - b.priority)
  }

  list(): SourceInfo[] {
    return this.registry.adapters
      .map((a) => ({
        id: a.id,
        name: a.name,
        baseUrl: a.baseUrl,
        capabilities: [...a.capabilities],
        enabledByDefault: a.enabledByDefault,
        priority: a.priority,
        version: a.version,
        tier: a.tier,
        enabled: this.isEnabled(a.id),
        health: this.health.get(a.id),
        disabledReason: this.isEnabled(a.id)
          ? undefined
          : this.isSessionDisabled(a.id)
            ? 'Disabled for this session after repeated failures'
            : DEFAULT_OFF_REASONS[a.id]
      }))
      .sort((a, b) => a.priority - b.priority)
  }

  async checkHealth(id?: string, signal?: AbortSignal): Promise<SourceInfo[]> {
    const targets = id ? this.registry.adapters.filter((a) => a.id === id) : this.registry.adapters
    await Promise.all(
      targets.map(async (adapter) => {
        const health = await adapter.healthCheck(signal ?? AbortSignal.timeout(20000))
        this.health.set(adapter.id, health)
        if (health.status === 'ok') this.failureCount.delete(adapter.id)
      })
    )
    return this.list()
  }

  getHealth(id: string): Health | undefined {
    return this.health.get(id)
  }

  recordFailure(id: string): void {
    const count = (this.failureCount.get(id) ?? 0) + 1
    this.failureCount.set(id, count)
    if (count >= 3 && !this.sessionDisabled.has(id)) {
      this.sessionDisabled.set(id, Date.now())
      logger.warn(`Source ${id} disabled for this session after ${count} consecutive failures`)
    }
  }

  recordSuccess(id: string): void {
    this.failureCount.delete(id)
  }

  isSessionDisabled(id: string): boolean {
    return this.sessionDisabled.has(id)
  }
}
