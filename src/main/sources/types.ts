import type { Health, SourceCandidate, SourceCapability, SourceQuery } from '@shared/types'

export interface SourceAdapter {
  readonly id: string
  readonly name: string
  readonly baseUrl: string
  readonly capabilities: SourceCapability[]
  readonly enabledByDefault: boolean
  readonly priority: number
  readonly version: string
  readonly tier: 'A' | 'B'
  readonly disabledReason?: string
  healthCheck(signal?: AbortSignal): Promise<Health>
  search(query: SourceQuery, signal: AbortSignal): Promise<SourceCandidate[]>
  resolve(pageUrl: string, signal: AbortSignal): Promise<SourceCandidate | null>
}
