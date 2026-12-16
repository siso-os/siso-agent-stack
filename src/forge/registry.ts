// src/forge/registry.ts — Compact registry index (<5ms menu lookup) and casts.jsonl telemetry log.
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { ROOT } from '../brand.ts'
import { resolveSafeEntrypoint, type SpellEntrypoint } from '../spell-entrypoint.ts'

export const INDEX_SCHEMA = 'siso.cast.index/1'
const KEBAB_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/

export interface CastTelemetryEntry {
  readonly ts: string; readonly id: string; readonly exitCode: number; readonly wallMs: number
  readonly deopt: boolean; readonly ok: boolean; readonly savedTokensEst?: number; readonly savedWallMsEst?: number
}

export interface IndexEntry {
  readonly id: string; readonly title: string; readonly description: string; readonly tier: 'T0-cantrip'
  readonly triggers: readonly string[]; readonly inputs: readonly string[]
  readonly targetCastMs: number; readonly savedTokensEst: number; readonly savedWallMsEst: number
  readonly runRelPath: string; readonly sha256: string; readonly runAbsPath?: string
}

export interface RegistryIndex {
  readonly schema: typeof INDEX_SCHEMA; readonly generatedAt: string; readonly count: number; readonly scripts: readonly IndexEntry[]
}

export const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex')

export function atomicWriteFile(filePath: string, content: string): void {
  const abs = resolve(filePath)
  mkdirSync(dirname(abs), { recursive: true })
  const tmp = `${abs}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
  writeFileSync(tmp, content, 'utf8')
  renameSync(tmp, abs)
}

/** Rebuild compact index at <registryDir>/index.json for <5ms siso-cast menu & nudge lookups. */
export function rebuildRegistryIndex(registryDir: string): RegistryIndex {
  const root = resolve(registryDir), spellsDir = join(root, 'spells'), entries: IndexEntry[] = []
  if (existsSync(spellsDir)) {
    const dirs = readdirSync(spellsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && KEBAB_RE.test(d.name)).map((d) => d.name).sort()
    for (const id of dirs) {
      const sdir = join(spellsDir, id)
      const spellJsonPath = join(sdir, 'spell.json'), runPath = join(sdir, 'run.ts'), forgeMetaPath = join(sdir, 'forge.json')
      if (!existsSync(spellJsonPath) || !existsSync(runPath)) continue
      try {
        const spell = JSON.parse(readFileSync(spellJsonPath, 'utf8')) as Record<string, unknown>
        const fmeta = existsSync(forgeMetaPath) ? (JSON.parse(readFileSync(forgeMetaPath, 'utf8')) as Record<string, unknown>) : {}
        const inputsObj = (fmeta.inputs && typeof fmeta.inputs === 'object' ? fmeta.inputs : {}) as Record<string, { required?: boolean }>
        const inputs = Object.entries(inputsObj).map(([k, v]) => (v.required ? `${k}*` : `${k}?`))
        const mana = (spell.mana && typeof spell.mana === 'object' ? spell.mana : {}) as Record<string, unknown>
        const inv = (spell.invocation && typeof spell.invocation === 'object' ? spell.invocation : {}) as Record<string, unknown>
        const triggers = Array.isArray(inv.triggers) ? inv.triggers.filter((t): t is string => typeof t === 'string') : []
        entries.push({
          id, title: typeof spell.title === 'string' ? spell.title : id,
          description: typeof fmeta.description === 'string' ? fmeta.description : (typeof spell.title === 'string' ? spell.title : id),
          tier: 'T0-cantrip', triggers, inputs,
          targetCastMs: typeof mana.targetCastMs === 'number' ? mana.targetCastMs : 50,
          savedTokensEst: typeof fmeta.savedTokensEst === 'number' ? fmeta.savedTokensEst : 800,
          savedWallMsEst: typeof fmeta.savedWallMsEst === 'number' ? fmeta.savedWallMsEst : 2500,
          runRelPath: `spells/${id}/run.ts`, sha256: sha256(readFileSync(runPath, 'utf8')).slice(0, 16),
        })
      } catch { /* skip corrupted entries */ }
    }
  }
  const index: RegistryIndex = { schema: INDEX_SCHEMA, generatedAt: new Date().toISOString(), count: entries.length, scripts: entries }
  mkdirSync(root, { recursive: true })
  atomicWriteFile(join(root, 'index.json'), `${JSON.stringify(index, null, 2)}\n`)
  return index
}

export function loadRegistryIndex(registryDir: string): RegistryIndex {
  const indexPath = join(resolve(registryDir), 'index.json')
  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, 'utf8')) as RegistryIndex
      if (parsed.schema === INDEX_SCHEMA && Array.isArray(parsed.scripts)) return parsed
    } catch { /* rebuild */ }
  }
  return rebuildRegistryIndex(registryDir)
}

/** Discover built-in sealed T0-cantrip spells with verified entrypoints under repoRoot/spells/. */
export function loadBuiltinT0Entries(repoRoot: string = ROOT): IndexEntry[] {
  const spellsDir = join(resolve(repoRoot), 'spells')
  if (!existsSync(spellsDir)) return []
  const out: IndexEntry[] = []
  const dirs = readdirSync(spellsDir, { withFileTypes: true }).filter((d) => d.isDirectory() && KEBAB_RE.test(d.name)).map((d) => d.name).sort()
  for (const id of dirs) {
    const p = join(spellsDir, id, 'spell.json')
    if (!existsSync(p)) continue
    try {
      const s = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
      const ep = s.entrypoint as SpellEntrypoint | undefined
      if (!ep || ep.kind !== 't0-cantrip') continue
      const absBin = resolveSafeEntrypoint(repoRoot, ep)
      const mana = (s.mana && typeof s.mana === 'object' ? s.mana : {}) as Record<string, unknown>
      const inv = (s.invocation && typeof s.invocation === 'object' ? s.invocation : {}) as Record<string, unknown>
      const triggers = Array.isArray(inv.triggers) ? inv.triggers.filter((t): t is string => typeof t === 'string') : []
      out.push({
        id, title: typeof s.title === 'string' ? s.title : id,
        description: typeof s.title === 'string' ? s.title : id,
        tier: 'T0-cantrip', triggers, inputs: [],
        targetCastMs: typeof mana.targetCastMs === 'number' ? mana.targetCastMs : 50,
        savedTokensEst: 1200, savedWallMsEst: 3000,
        runRelPath: ep.bin, runAbsPath: absBin, sha256: sha256(readFileSync(absBin, 'utf8')).slice(0, 16),
      })
    } catch { /* skip invalid entrypoint */ }
  }
  return out
}

export function appendCastTelemetry(registryDir: string, entry: CastTelemetryEntry): void {
  const root = resolve(registryDir)
  mkdirSync(root, { recursive: true })
  appendFileSync(join(root, 'casts.jsonl'), `${JSON.stringify(entry)}\n`, 'utf8')
}

export function readCastTelemetry(registryDir: string): CastTelemetryEntry[] {
  const p = join(resolve(registryDir), 'casts.jsonl')
  if (!existsSync(p)) return []
  const out: CastTelemetryEntry[] = []
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    if (!line.trim()) continue
    try { const obj = JSON.parse(line) as CastTelemetryEntry; if (typeof obj.id === 'string' && typeof obj.exitCode === 'number') out.push(obj) } catch { /* ignore */ }
  }
  return out
}

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4)
