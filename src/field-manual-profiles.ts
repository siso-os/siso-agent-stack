// src/field-manual-profiles.ts — Idempotent manager for the tiny (<600 B) SISO SUPERCHARGED profile pointer block.
// Never touches sibling managed blocks, symlinks, non-instruction files, or credential paths.
import { closeSync, existsSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { CAST_ABI_SCHEMA, EXIT_FAIL, EXIT_OK, SECRET_PATH_RE } from './forge/forge-core.ts'
import { listSubdirs } from './field-manual-scan.ts'

export const SUPERCHARGED_BEGIN = '<!-- BEGIN SISO SUPERCHARGED -->'
export const SUPERCHARGED_END = '<!-- END SISO SUPERCHARGED -->'
export const PROFILE_BLOCK_BUDGET = 600
export const DEFAULT_MANUAL_REL = '.siso/SUPERCHARGED.md'

export type ProfileActionKind = 'insert' | 'update' | 'remove' | 'unchanged' | 'skip-missing' | 'refused'
export interface ProfileSyncAction {
  readonly path: string
  readonly kind: ProfileActionKind
  readonly applied: boolean
  readonly reason?: string
}

export interface ProfileSyncReport {
  readonly schema: typeof CAST_ABI_SCHEMA
  readonly ok: boolean
  readonly exitCode: number
  readonly scriptId: 'siso-field-manual'
  readonly mode: 'apply' | 'dry-run' | 'check' | 'remove'
  readonly blockBytes: number
  readonly manualRef: string
  readonly counts: {
    readonly total: number
    readonly changed: number
    readonly unchanged: number
    readonly refused: number
    readonly skipped: number
  }
  readonly actions: readonly ProfileSyncAction[]
  readonly wallMs: number
  readonly tokens: 0
  readonly costUsd: 0
}

/** Tiny (<600 B) prompt block injected into global agent profiles. Never inlines the field manual itself. */
export function renderSuperchargedBlock(manualRef: string = `~/${DEFAULT_MANUAL_REL}`): string {
  const ref = manualRef.trim() || `~/${DEFAULT_MANUAL_REL}`
  const block = [
    SUPERCHARGED_BEGIN,
    "You are a **SISO Supercharged Agent**: decide & ship reversible work end-to-end. Don't sit idle. Never merge on red; if main is red, fix main first. Green means GitHub's required checks passed on the exact head. Pause ONLY for ⛔: (1) money/billing, (2) physical/credential/secret step, (3) message/public publish as owner, (4) irreversible deletion or client wall. Never end in a question unless ⛔.",
    `On-demand field manual (not preloaded into memory): \`${ref}\` (refresh: \`siso-field-manual\`).`,
    SUPERCHARGED_END,
  ].join('\n')
  const bytes = Buffer.byteLength(block, 'utf8')
  if (bytes > PROFILE_BLOCK_BUDGET) {
    throw new Error(`supercharged profile block is ${bytes} B, over ${PROFILE_BLOCK_BUDGET} B budget`)
  }
  return block
}

export function editProfileContent(
  original: string,
  block: string,
  remove = false,
): { ok: true; next: string; kind: 'insert' | 'update' | 'remove' | 'unchanged' } | { ok: false; reason: string } {
  const norm = original.replaceAll('\r\n', '\n')
  const beginCount = norm.split(SUPERCHARGED_BEGIN).length - 1
  const endCount = norm.split(SUPERCHARGED_END).length - 1
  if (beginCount === 0 && endCount === 0) {
    if (remove) return { ok: true, next: norm, kind: 'unchanged' }
    const sep = norm.length === 0 ? '' : norm.endsWith('\n\n') ? '' : norm.endsWith('\n') ? '\n' : '\n\n'
    return { ok: true, next: `${norm}${sep}${block}\n`, kind: 'insert' }
  }
  if (beginCount !== 1 || endCount !== 1) {
    return { ok: false, reason: 'duplicate or incomplete SISO SUPERCHARGED marker' }
  }
  const start = norm.indexOf(SUPERCHARGED_BEGIN)
  const endIdx = norm.indexOf(SUPERCHARGED_END)
  if (endIdx < start) return { ok: false, reason: 'inverted SISO SUPERCHARGED marker order' }
  const stop = endIdx + SUPERCHARGED_END.length
  const before = norm.slice(0, start)
  const after = norm.slice(stop)
  if (remove) {
    const trimmedBefore = before.replace(/\n+$/, '')
    const trimmedAfter = after.replace(/^\n+/, '')
    const next = trimmedBefore && trimmedAfter ? `${trimmedBefore}\n\n${trimmedAfter}` : trimmedBefore ? `${trimmedBefore}\n` : trimmedAfter
    return { ok: true, next, kind: 'remove' }
  }
  if (norm.slice(start, stop) === block) return { ok: true, next: norm, kind: 'unchanged' }
  return { ok: true, next: `${before}${block}${after}`, kind: 'update' }
}

export function discoverDefaultProfiles(homeDir: string = homedir()): string[] {
  const candidates = new Set<string>()
  for (const rel of ['.claude/CLAUDE.md', '.claude-siso/CLAUDE.md', '.codex/AGENTS.md', '.gemini/AGENTS.md', '.gemini/GEMINI.md']) {
    const abs = join(homeDir, rel)
    if (existsSync(abs)) candidates.add(abs)
  }
  const cfgDir = join(homeDir, '.config')
  for (const name of listSubdirs(cfgDir)) {
    if (name.startsWith('claude-')) {
      const p = join(cfgDir, name, 'CLAUDE.md')
      if (existsSync(p)) candidates.add(p)
    } else if (name.startsWith('codex-')) {
      const p = join(cfgDir, name, 'AGENTS.md')
      if (existsSync(p)) candidates.add(p)
    }
  }
  return [...candidates].sort()
}

function atomicWritePreservingMode(target: string, content: string, mode: number): void {
  const tmpPath = `${target}.siso-supercharged-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.tmp`
  let fd: number | null = null
  try {
    fd = openSync(tmpPath, 'wx', mode)
    writeSync(fd, content, 0, 'utf8')
    fsyncSync(fd)
    closeSync(fd)
    fd = null
    renameSync(tmpPath, target)
  } catch (e) {
    if (fd !== null) { try { closeSync(fd) } catch { /* ignore */ } }
    try { rmSync(tmpPath, { force: true }) } catch { /* ignore */ }
    throw e
  }
}

export function syncSuperchargedProfiles(opts: {
  readonly homeDir?: string
  readonly profiles?: readonly string[]
  readonly manualRef?: string
  readonly mode: 'apply' | 'dry-run' | 'check' | 'remove'
}): ProfileSyncReport {
  const t0 = performance.now()
  const homeDir = opts.homeDir ?? homedir()
  const manualRef = opts.manualRef ?? `~/${DEFAULT_MANUAL_REL}`
  const block = renderSuperchargedBlock(manualRef)
  const blockBytes = Buffer.byteLength(block, 'utf8')
  const targets = opts.profiles && opts.profiles.length > 0 ? opts.profiles.map((p) => resolve(p)) : discoverDefaultProfiles(homeDir)
  const actions: ProfileSyncAction[] = []
  let changed = 0, unchanged = 0, refused = 0, skipped = 0

  for (const target of targets) {
    const name = basename(target)
    if (SECRET_PATH_RE.test(target) || !['CLAUDE.md', 'AGENTS.md', 'GEMINI.md'].includes(name)) {
      actions.push({ path: target, kind: 'refused', applied: false, reason: 'only CLAUDE.md, AGENTS.md, or GEMINI.md instruction files are allowed' })
      refused++
      continue
    }
    if (!existsSync(target)) {
      actions.push({ path: target, kind: 'skip-missing', applied: false, reason: 'file does not exist' })
      skipped++
      continue
    }
    const lst = lstatSync(target)
    if (lst.isSymbolicLink() || !lst.isFile()) {
      actions.push({ path: target, kind: 'refused', applied: false, reason: 'refusing symlink or non-regular file' })
      refused++
      continue
    }
    const edit = editProfileContent(readFileSync(target, 'utf8'), block, opts.mode === 'remove')
    if (!edit.ok) {
      actions.push({ path: target, kind: 'refused', applied: false, reason: edit.reason })
      refused++
      continue
    }
    if (edit.kind === 'unchanged') {
      actions.push({ path: target, kind: 'unchanged', applied: false })
      unchanged++
      continue
    }
    const willWrite = opts.mode === 'apply' || opts.mode === 'remove'
    if (willWrite) atomicWritePreservingMode(target, edit.next, lst.mode & 0o777)
    actions.push({ path: target, kind: edit.kind, applied: willWrite })
    changed++
  }

  const ok = refused === 0 && (opts.mode !== 'check' || changed === 0)
  return {
    schema: CAST_ABI_SCHEMA,
    ok,
    exitCode: ok ? EXIT_OK : EXIT_FAIL,
    scriptId: 'siso-field-manual',
    mode: opts.mode,
    blockBytes,
    manualRef,
    counts: { total: targets.length, changed, unchanged, refused, skipped },
    actions,
    wallMs: +(performance.now() - t0).toFixed(3),
    tokens: 0,
    costUsd: 0,
  }
}
