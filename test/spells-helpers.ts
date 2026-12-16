// Shared helpers for the spells tests.
import { cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from '../src/brand.ts'
import { sha256, verifySpell } from '../src/spells.ts'
import { mkTmp } from './helpers.ts'

export const TODAY = '2026-12-14' // fixed clock: the shipped spells carry reviewBy 2027-03-14, exactly 90 days out
export const FLAGSHIP = ['siso-poteto-mode', 'spell-evolve', 'superintelligence'] // the default spellbook.json
export const ALL_SPELLS = readdirSync(join(ROOT, 'spells')).filter((n) => !n.endsWith('.json')).sort()
export const GRIMOIRES = ['adversarial-and-audit', 'bench-and-harness', 'core', 'fleet-and-strategy', 'gold-mining', 'infra-compute', 'live-core', 'push-buttons', 'ui-and-delivery', 'verification-and-craft']
export const readJson = (p: string) => JSON.parse(readFileSync(p, 'utf8'))

/** A private copy of spells/ and grimoires/ that a test may break freely. */
export function copySpells(): string {
  const dir = mkTmp('siso-spells-')
  cpSync(join(ROOT, 'spells'), join(dir, 'spells'), { recursive: true })
  cpSync(join(ROOT, 'grimoires'), join(dir, 'grimoires'), { recursive: true })
  return dir
}
/** Edit one spell and optionally reseal it, so only the planted fault can fail. */
export function edit(root: string, id: string, fn: (text: string, m: any) => { text?: string; m?: any }, reseal = true) {
  const mp = join(root, 'spells', id, 'spell.json'), tp = join(root, 'spells', id, 'SPELL.md')
  const r = fn(readFileSync(tp, 'utf8'), readJson(mp))
  const text = r.text ?? readFileSync(tp, 'utf8'), m = r.m ?? readJson(mp)
  writeFileSync(tp, text)
  if (reseal) m.spellSha256 = sha256(text)
  writeFileSync(mp, JSON.stringify(m, null, 2))
}
export const codes = (root: string, id: string) => verifySpell(root, id, TODAY).findings.map((f) => f.code)
export const quiet = <T>(fn: () => T): T => {
  const log = console.log, err = console.error
  console.log = () => {}; console.error = () => {}
  try { return fn() } finally { console.log = log; console.error = err }
}
