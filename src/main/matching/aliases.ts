import aliasData from './aliases.json'
import { normalizeForMatch, tokenSetRatio } from '@shared/normalize'

interface AliasFile {
  groups: string[][]
  titleGroups?: string[][]
}

export class AliasIndex {
  private groupByAlias = new Map<string, number>()
  private titleGroupByAlias = new Map<string, number>()
  private titleGroups: string[][]

  constructor(
    groups: string[][] = (aliasData as AliasFile).groups,
    titleGroups: string[][] = (aliasData as AliasFile).titleGroups ?? []
  ) {
    groups.forEach((group, index) => {
      for (const alias of group) {
        const key = normalizeForMatch(alias).text
        if (key) this.groupByAlias.set(key, index)
      }
    })
    this.titleGroups = titleGroups
    titleGroups.forEach((group, index) => {
      for (const alias of group) {
        const key = normalizeForMatch(alias).text
        if (key) this.titleGroupByAlias.set(key, index)
      }
    })
  }

  groupOf(artist: string): number | undefined {
    return this.groupByAlias.get(normalizeForMatch(artist).text)
  }

  sameGroup(a: string, b: string): boolean {
    const ga = this.groupOf(a)
    const gb = this.groupOf(b)
    return ga !== undefined && gb !== undefined && ga === gb
  }

  sameTitleGroup(a: string, b: string): boolean {
    const ga = this.titleGroupByAlias.get(normalizeForMatch(a).text)
    const gb = this.titleGroupByAlias.get(normalizeForMatch(b).text)
    return ga !== undefined && gb !== undefined && ga === gb
  }

  titleAliases(title: string): string[] {
    const group = this.titleGroupByAlias.get(normalizeForMatch(title).text)
    if (group === undefined) return []
    const self = normalizeForMatch(title).text
    return this.titleGroups[group].filter((alias) => normalizeForMatch(alias).text !== self)
  }

  canonical(artist: string): string {
    const group = this.groupOf(artist)
    if (group === undefined) return artist
    return (aliasData as AliasFile).groups[group][0]
  }
}

export function similarText(a: string, b: string): number {
  const na = normalizeForMatch(a).text
  const nb = normalizeForMatch(b).text
  if (!na && !nb) return 0.5
  if (!na || !nb) return 0
  if (na === nb) return 1
  return tokenSetRatio(na, nb)
}
