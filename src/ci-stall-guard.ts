// src/ci-stall-guard.ts — Zero-token CI-stall detector & PreToolUse hook redirect (OSS-clean, fail-open).
// Detects passive CI waits against repos with 0 online runners (or missing label) and redirects to local verification.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { CAST_ABI_SCHEMA, EXIT_FAIL, EXIT_OK } from './forge/forge-core.ts'
import { isExecutableFile } from './field-manual-scan.ts'

export interface RunnerRecord {
  readonly name: string
  readonly status: string
  readonly busy: boolean
  readonly labels: readonly string[]
}

export interface RunnerProbe {
  readonly ok: boolean
  readonly repo: string
  readonly total: number
  readonly online: number
  readonly busy: number
  readonly offline: number
  readonly onlineLabels: readonly string[]
  readonly cached: boolean
  readonly error?: string
}

export interface StallEvaluation {
  readonly schema: typeof CAST_ABI_SCHEMA
  readonly ok: boolean
  readonly exitCode: number
  readonly scriptId: 'siso-ci-stall-guard'
  readonly repo: string
  readonly label: string | null
  readonly stalled: boolean
  readonly reason: string
  readonly runnerProbe: RunnerProbe
  readonly localVerifiers: readonly string[]
  readonly advisory: string | null
  readonly wallMs: number
  readonly tokens: 0
  readonly costUsd: 0
}

export interface WaitMatch {
  readonly matched: boolean
  readonly repoHint: string | null
  readonly reason: string | null
}

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/
const PR_URL_RE = /github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/\d+/
const REPO_FLAG_RE = /(?:--repo|-R)(?:=|\s+)["']?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)["']?/

export function isPassiveCiWait(toolName: string, toolInput: Record<string, unknown>): WaitMatch {
  if (toolName === 'watch_pull_request' || toolName.endsWith('__watch_pull_request')) {
    const url = typeof toolInput.url === 'string' ? toolInput.url : ''
    const repoField = typeof toolInput.repository === 'string' ? toolInput.repository : ''
    const m = url.match(PR_URL_RE)
    const repoHint = m?.[1] ?? (REPO_RE.test(repoField) ? repoField : null)
    return { matched: true, repoHint, reason: 'watch_pull_request' }
  }
  if (toolName === 'Bash' || toolName === 'run_command') {
    const cmd = typeof toolInput.command === 'string' ? toolInput.command : typeof toolInput.CommandLine === 'string' ? toolInput.CommandLine : ''
    if (!cmd) return { matched: false, repoHint: null, reason: null }
    const isGhWatch = /\bgh\s+(?:pr\s+checks\b[^\n]*--watch\b|run\s+watch\b)/.test(cmd)
    const isSleepPoll = /\bsleep\b[^\n]*\bgh\s+(?:pr\s+checks|run\s+(?:view|list))\b/.test(cmd)
    if (!isGhWatch && !isSleepPoll) return { matched: false, repoHint: null, reason: null }
    const m = cmd.match(REPO_FLAG_RE)
    return { matched: true, repoHint: m?.[1] ?? null, reason: isGhWatch ? 'gh-watch' : 'sleep-poll' }
  }
  return { matched: false, repoHint: null, reason: null }
}

export function detectGitHubRepo(cwd: string = process.cwd()): string | null {
  try {
    const res = spawnSync('git', ['-C', cwd, 'remote', 'get-url', 'origin'], { encoding: 'utf8', timeout: 800 })
    if (res.status !== 0) return null
    const url = res.stdout.trim()
    const m = url.match(/github\.com[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/)
    return m?.[1] ?? null
  } catch {
    return null
  }
}

export function detectLocalVerifiers(cwd: string = process.cwd()): string[] {
  const root = resolve(cwd)
  const out: string[] = []
  if (existsSync(join(root, 'ops/ci/halo-ci'))) out.push('ops/ci/halo-ci pr')
  else if (existsSync(join(root, 'ops/ci/halo-ci.ts'))) out.push('TZ=UTC node ops/ci/halo-ci.ts pr')
  if (existsSync(join(root, 'ops/ci/local-verify.ts'))) out.push('node ops/ci/local-verify.ts --verify-only')
  const warmDir = join(root, 'ops/warm-ci')
  try {
    for (const ent of readdirSync(warmDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.isFile() && !ent.name.includes('.') && isExecutableFile(join(warmDir, ent.name))) {
        out.push(`ops/warm-ci/${ent.name} --mode focus`)
        break
      }
    }
  } catch { /* ignore */ }
  if (existsSync(join(root, 'ops/ci-v3/verify-all.ts'))) out.push('TZ=UTC node ops/ci-v3/verify-all.ts --mode pr-fast --base origin/main')
  if (existsSync(join(root, 'bin/ci-run'))) out.push('bin/ci-run --changed')
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, unknown> }
    if (typeof pkg.scripts?.verify === 'string') out.push('TZ=UTC npm run verify')
    else if (typeof pkg.scripts?.test === 'string' && out.length === 0) out.push('npm test')
  } catch { /* ignore */ }
  return out
}

function summarizeRunners(repo: string, runners: readonly RunnerRecord[], cached: boolean): RunnerProbe {
  let online = 0, busy = 0, offline = 0
  const labels = new Set<string>()
  for (const r of runners) {
    if (r.status === 'online') {
      online++
      if (r.busy) busy++
      for (const l of r.labels) labels.add(l)
    } else offline++
  }
  return { ok: true, repo, total: runners.length, online, busy, offline, onlineLabels: [...labels].sort(), cached }
}

export type RunnerFetcher = (repo: string) => { ok: true; runners: RunnerRecord[] } | { ok: false; error: string }

function defaultGhRunnerFetcher(repo: string): { ok: true; runners: RunnerRecord[] } | { ok: false; error: string } {
  const res = spawnSync('gh', ['api', `repos/${repo}/actions/runners`], { encoding: 'utf8', timeout: 1500 })
  if (res.error) return { ok: false, error: res.error.message }
  if (res.status !== 0) return { ok: false, error: (res.stderr || `gh exit ${res.status}`).trim().slice(0, 160) }
  try {
    const raw = JSON.parse(res.stdout) as { runners?: Array<{ name?: string; status?: string; busy?: boolean; labels?: Array<{ name?: string }> }> }
    const list = (raw.runners ?? []).map((r) => ({
      name: String(r.name ?? ''),
      status: String(r.status ?? 'offline'),
      busy: Boolean(r.busy),
      labels: (r.labels ?? []).map((l) => String(l.name ?? '')).filter(Boolean),
    }))
    return { ok: true, runners: list }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export function probeRunners(
  repo: string,
  opts: { readonly cacheDir?: string; readonly ttlSec?: number; readonly fetcher?: RunnerFetcher } = {},
): RunnerProbe {
  if (!REPO_RE.test(repo)) {
    return { ok: false, repo, total: 0, online: 0, busy: 0, offline: 0, onlineLabels: [], cached: false, error: 'invalid repo name' }
  }
  const cacheDir = opts.cacheDir ?? join(homedir(), '.cache/siso-ci-stall-guard')
  const ttlSec = opts.ttlSec ?? 60
  const cacheFile = join(cacheDir, `${repo.replace('/', '__')}.json`)
  if (ttlSec > 0 && existsSync(cacheFile)) {
    try {
      const ageSec = (Date.now() - statSync(cacheFile).mtimeMs) / 1000
      if (ageSec >= -5 && ageSec < ttlSec) {
        const cached = JSON.parse(readFileSync(cacheFile, 'utf8')) as { runners?: RunnerRecord[] }
        if (Array.isArray(cached.runners)) return summarizeRunners(repo, cached.runners, true)
      }
    } catch { /* ignore stale/corrupt cache */ }
  }
  const fetched = (opts.fetcher ?? defaultGhRunnerFetcher)(repo)
  if (!fetched.ok) {
    return { ok: false, repo, total: 0, online: 0, busy: 0, offline: 0, onlineLabels: [], cached: false, error: fetched.error }
  }
  if (ttlSec > 0) {
    try {
      mkdirSync(cacheDir, { recursive: true })
      writeFileSync(cacheFile, JSON.stringify({ repo, runners: fetched.runners }) + '\n')
    } catch { /* cache write is best-effort */ }
  }
  return summarizeRunners(repo, fetched.runners, false)
}

export function evaluateCiStall(opts: {
  readonly repo: string
  readonly label?: string | null
  readonly cwd?: string
  readonly cacheDir?: string
  readonly ttlSec?: number
  readonly fetcher?: RunnerFetcher
}): StallEvaluation {
  const t0 = performance.now()
  const label = opts.label?.trim() || null
  const runnerProbe = probeRunners(opts.repo, { cacheDir: opts.cacheDir, ttlSec: opts.ttlSec, fetcher: opts.fetcher })
  const localVerifiers = detectLocalVerifiers(opts.cwd ?? process.cwd())
  let stalled = false
  let reason = 'runners-online'
  if (!runnerProbe.ok) {
    reason = `probe-unavailable: ${runnerProbe.error ?? 'unknown'}`
  } else if (runnerProbe.total > 0 && runnerProbe.online === 0) {
    stalled = true
    reason = `0/${runnerProbe.total} self-hosted runners online for ${opts.repo}`
  } else if (label && !runnerProbe.onlineLabels.includes(label)) {
    stalled = true
    reason = `0 online runners match label "${label}" for ${opts.repo}`
  }
  const cmdHint = localVerifiers.length ? localVerifiers.slice(0, 2).join(' | ') : 'TZ=UTC npm run verify'
  const advisory = stalled
    ? `[SISO CI-STALL GUARD] ${reason}. Don't sit idle. Never merge on red; if main is red, fix main first. Green means GitHub's required checks passed on the exact head. Verify locally meanwhile (${cmdHint}); see ~/.siso/SUPERCHARGED.md.`
    : null
  return {
    schema: CAST_ABI_SCHEMA,
    ok: !stalled,
    exitCode: stalled ? EXIT_FAIL : EXIT_OK,
    scriptId: 'siso-ci-stall-guard',
    repo: opts.repo,
    label,
    stalled,
    reason,
    runnerProbe,
    localVerifiers,
    advisory,
    wallMs: +(performance.now() - t0).toFixed(3),
    tokens: 0,
    costUsd: 0,
  }
}

export function runPreToolHook(
  rawStdin: string,
  opts: { readonly cwd?: string; readonly cacheDir?: string; readonly ttlSec?: number; readonly fetcher?: RunnerFetcher } = {},
): string | null {
  let payload: { tool_name?: unknown; tool_input?: unknown; cwd?: unknown }
  try {
    payload = JSON.parse(rawStdin) as typeof payload
  } catch {
    return null
  }
  const toolName = typeof payload.tool_name === 'string' ? payload.tool_name : ''
  const toolInput = payload.tool_input && typeof payload.tool_input === 'object' ? (payload.tool_input as Record<string, unknown>) : {}
  const match = isPassiveCiWait(toolName, toolInput)
  if (!match.matched) return null
  const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : (opts.cwd ?? process.cwd())
  const repo = match.repoHint ?? detectGitHubRepo(cwd)
  if (!repo) return null
  const ev = evaluateCiStall({ repo, cwd, cacheDir: opts.cacheDir, ttlSec: opts.ttlSec, fetcher: opts.fetcher })
  if (!ev.stalled || !ev.advisory) return null
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      additionalContext: ev.advisory,
    },
  })
}
