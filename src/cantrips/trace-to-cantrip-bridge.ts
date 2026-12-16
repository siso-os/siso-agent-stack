// trace-to-cantrip-bridge.ts — Compile recurring passing agent TraceStep runs into a $0 T0-cantrip ES module.
// Zero external dependencies. Node 22+ native TypeScript. Fail-closed membrane on shell interpolation & secret paths.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, posix, resolve } from 'node:path'

export interface TraceStep {
  readonly runId: string; readonly spell: string; readonly seq: number
  readonly kind: 'bash' | 'check' | 'tool' | 'edit' | 'hook'
  readonly command?: string | null; readonly argv?: readonly string[] | null; readonly path?: string | null
  readonly exitCode: number; readonly passed: boolean; readonly wallMs?: number; readonly tokens?: number
}
export interface CompiledStep { readonly cmd: string; readonly args: readonly string[]; readonly params: readonly string[] }
export interface CompileOptions {
  readonly spell?: string; readonly minRuns?: number
  readonly allowedBins?: ReadonlySet<string>; readonly cantripImportPath?: string
}
export interface CompileResult {
  readonly spell: string; readonly runsAnalyzed: number; readonly traceSha256: string
  readonly steps: readonly CompiledStep[]; readonly params: readonly string[]
  readonly sampleParams: Readonly<Record<string, string>>
  readonly rejectedSteps: readonly { readonly runId: string; readonly seq: number; readonly reason: string }[]
  readonly cantripSource: string; readonly negativeControlTestSource: string
  readonly baselineStats: { readonly meanWallMs: number; readonly meanTokens: number }
}

/** Empirical break-even threshold from NEON-3: 3 passing casts -> compile in ~1.35 ms, break even at cast #4. */
export const DEFAULT_MIN_RUNS = 3
const DEFAULT_SAFE_BINS: ReadonlySet<string> = new Set([
  'node', 'git', 'python3', 'npm', 'npx', 'rg', 'fd', 'wc', 'diff', 'jq', 'shasum', 'tsc', 'pytest', 'go', 'cargo',
])
const SHELL_META_RE = /[;&|`$><\r\n]/
const SECRET_RE = /(?:^|\/)(?:\.env(?:\..+)?|\.credentials|id_rsa|id_ed25519|secrets?(?:\.[^/]+)?|[^/]+\.(?:pem|key|p12))$/i
const SENSITIVE_SUBPATH_RE = /(?:^|\/)(?:\.git\/config|\.credentials\/|etc\/|private\/etc\/)/i
const PARAM_SLOT_RE = /^\{\{p\d+\}\}$/
const VALID_KINDS = new Set(['bash', 'check', 'tool', 'edit', 'hook'])
const norm = (s: string): string => posix.normalize(s.replaceAll('\\', '/')).replace(/^\.\//, '')

/** Fail-closed token validator: blocks shell metacharacters, traversal, and secret paths. */
export function checkUnsafeToken(token: string, allowSlot = false): string | null {
  if (allowSlot && PARAM_SLOT_RE.test(token)) return null
  if (!token) return 'empty token'
  if (SHELL_META_RE.test(token) || token.includes('$(') || token.includes('${')) return `unsafe shell metacharacter in "${token}"`
  const n = norm(token)
  if (n.startsWith('..') || n.includes('/../') || token.startsWith('~') || token.startsWith('/etc') || token.startsWith('/private/etc')) return `path traversal or system path "${token}"`
  if (SECRET_RE.test(n) || SENSITIVE_SUBPATH_RE.test(n)) return `secret/protected path "${token}"`
  return null
}
export function parseTraceJsonl(jsonl: string): TraceStep[] {
  const steps: TraceStep[] = []
  for (const [idx, line] of jsonl.split('\n').entries()) {
    if (line.trim() === '') continue
    let raw: unknown
    try { raw = JSON.parse(line) } catch { throw new Error(`trace line ${idx + 1}: invalid JSON`) }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error(`trace line ${idx + 1}: expected JSON object`)
    const o = raw as Record<string, unknown>
    if (typeof o.runId !== 'string' || !o.runId) throw new Error(`trace line ${idx + 1}: missing runId`)
    if (typeof o.spell !== 'string' || !o.spell) throw new Error(`trace line ${idx + 1}: missing spell`)
    if (typeof o.seq !== 'number' || !Number.isInteger(o.seq) || o.seq < 0) throw new Error(`trace line ${idx + 1}: bad seq`)
    if (typeof o.kind !== 'string' || !VALID_KINDS.has(o.kind)) throw new Error(`trace line ${idx + 1}: bad kind`)
    if (typeof o.exitCode !== 'number' || !Number.isInteger(o.exitCode)) throw new Error(`trace line ${idx + 1}: bad exitCode`)
    if (typeof o.passed !== 'boolean') throw new Error(`trace line ${idx + 1}: bad passed`)
    steps.push({
      runId: o.runId, spell: o.spell, seq: o.seq, kind: o.kind as TraceStep['kind'],
      command: typeof o.command === 'string' ? o.command : null,
      argv: Array.isArray(o.argv) && o.argv.every((x) => typeof x === 'string') ? o.argv : null,
      path: typeof o.path === 'string' ? o.path : null, exitCode: o.exitCode, passed: o.passed,
      wallMs: typeof o.wallMs === 'number' ? o.wallMs : undefined, tokens: typeof o.tokens === 'number' ? o.tokens : undefined,
    })
  }
  if (steps.length === 0) throw new Error('trace stream is empty')
  return steps
}

function splitSafeCommand(cmd: string): { argv: string[] } | { reject: string } {
  if (SHELL_META_RE.test(cmd) || cmd.includes('$(') || cmd.includes('${')) return { reject: `unsafe shell interpolation: ${cmd.slice(0, 60)}` }
  const tokens: string[] = []
  let cur = '', quote: '"' | "'" | null = null
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]!
    if (quote) { if (ch === quote) quote = null; else cur += ch }
    else if (ch === '"' || ch === "'") quote = ch
    else if (/\s/.test(ch)) { if (cur) { tokens.push(cur); cur = '' } }
    else cur += ch
  }
  if (quote) return { reject: 'unterminated quote in command' }
  if (cur) tokens.push(cur)
  return tokens.length > 0 ? { argv: tokens } : { reject: 'empty command' }
}

function validateStepArgv(step: TraceStep, bins: ReadonlySet<string>): { argv: string[] } | { reject: string } {
  if (step.path) { const badPath = checkUnsafeToken(step.path); if (badPath) return { reject: badPath } }
  const parsed = step.argv ? { argv: [...step.argv] } : step.command ? splitSafeCommand(step.command) : { reject: 'no command or argv' }
  if ('reject' in parsed) return parsed
  const bin = parsed.argv[0] ?? ''
  if (!bins.has(bin)) return { reject: `disallowed executable "${bin}"` }
  for (const tok of parsed.argv) { const bad = checkUnsafeToken(tok); if (bad) return { reject: bad } }
  return parsed
}

const cmdShape = (argv: readonly string[]): string =>
  `${argv[0]}#${argv.length}:${argv.slice(1).map((a) => (a.startsWith('-') ? a : '*')).join('|')}`

function lcsIndices(a: readonly string[], b: readonly string[]): [number, number][] {
  const m = a.length, n = b.length, dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? 1 + dp[i + 1]![j + 1]! : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < m && j < n;) { if (a[i] === b[j]) pairs.push([i++, j++]); else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) i++; else j++ }
  return pairs
}
function alignRuns(runs: readonly (readonly string[][])[]): string[][][] {
  let aligned: string[][][] = runs[0]!.map((cmd) => [cmd])
  for (let r = 1; r < runs.length; r++) aligned = lcsIndices(aligned.map((c) => cmdShape(c[0]!)), runs[r]!.map(cmdShape)).map(([i, j]) => [...aligned[i]!, runs[r]![j]!])
  return aligned
}

function parameterizeAligned(aligned: readonly string[][][]) {
  const paramValues = new Map<string, string>(), params: string[] = [], sampleParams: Record<string, string> = {}, steps: CompiledStep[] = []
  for (const col of aligned) {
    const cmd = col[0]![0]!, args: string[] = [], used = new Set<string>()
    for (let k = 1; k < col[0]!.length; k++) {
      const vals = col.map((argv) => argv[k]!)
      if (vals.every((v) => v === vals[0])) { args.push(vals[0]!); continue }
      const key = vals.join('\0')
      let name = paramValues.get(key)
      if (!name) { name = `p${params.length}`; paramValues.set(key, name); params.push(name); sampleParams[name] = vals[0]! }
      args.push(`{{${name}}}`); used.add(name)
    }
    steps.push({ cmd, args, params: [...used] })
  }
  return { steps, params, sampleParams }
}

function emitCantripModule(spell: string, steps: readonly CompiledStep[], params: readonly string[], sha: string): string {
  return `// Auto-compiled $0 T0-cantrip for spell "${spell}" (trace sha256=${sha.slice(0, 16)}). Zero LLM calls.
import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
export const META = ${JSON.stringify({ tier: 'T0-cantrip', spell, costUsd: 0, tokens: 0, traceSha256: sha, params })} as const;
const STEPS = ${JSON.stringify(steps)} as const;
const META_RE = /[;&|\`$><\\r\\n]/;
const SEC_RE = /(?:^|\\/)(?:\\.env(?:\\..+)?|\\.credentials|id_rsa|id_ed25519|secrets?(?:\\.[^/]+)?|[^/]+\\.(?:pem|key|p12))$/i;
const SUB_RE = /(?:^|\\/)(?:\\.git\\/config|\\.credentials\\/|etc\\/|private\\/etc\\/)/i;
function assertSafeParam(k: string, v: string): string {
  if (!v || META_RE.test(v) || v.includes('$(') || v.includes('\${')) throw new Error(\`membrane: unsafe param \${k}\`);
  const n = posix.normalize(v.replaceAll('\\\\', '/')).replace(/^\\.\\//, '');
  if (n.startsWith('..') || n.includes('/../') || v.startsWith('~') || v.startsWith('/') || SEC_RE.test(n) || SUB_RE.test(n))
    throw new Error(\`membrane: forbidden path in param \${k}\`);
  return v;
}
export function runCantrip(opts: { cwd: string; params?: Record<string, string> }) {
  const t0 = performance.now(), bound = new Map<string, string>(), env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const p of META.params) bound.set(p, assertSafeParam(p, opts.params?.[p] ?? ''));
  const results: { cmd: string; args: string[]; exitCode: number; wallMs: number; stdout: string; stderr: string }[] = [];
  for (const s of STEPS) {
    const args = s.args.map((a) => (a.startsWith('{{') && a.endsWith('}}') ? bound.get(a.slice(2, -2))! : a));
    const st = performance.now();
    try {
      const stdout = execFileSync(s.cmd, args, { cwd: opts.cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
      results.push({ cmd: s.cmd, args, exitCode: 0, wallMs: +(performance.now() - st).toFixed(3), stdout, stderr: '' });
    } catch (err: unknown) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      results.push({ cmd: s.cmd, args, exitCode: e.status ?? 1, wallMs: +(performance.now() - st).toFixed(3), stdout: String(e.stdout ?? ''), stderr: String(e.stderr ?? '') });
      return { ok: false, exitCode: e.status ?? 1, failedStep: results.length - 1, steps: results, wallMs: +(performance.now() - t0).toFixed(3), tokens: 0, costUsd: 0 };
    }
  }
  return { ok: true, exitCode: 0, failedStep: null, steps: results, wallMs: +(performance.now() - t0).toFixed(3), tokens: 0, costUsd: 0 };
}
`
}

function emitNegControlTest(spell: string, importPath: string, params: readonly string[], sample: Record<string, string>): string {
  const p0 = params[0] ?? 'p0'
  return `// Companion planted-defect & membrane negative-control test for "${spell}" T0-cantrip.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { META, runCantrip } from ${JSON.stringify(importPath)};
test('negative control: planted defect causes cantrip to bite (ok=false)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cantrip-neg-'));
  try {
    const bad = { ...${JSON.stringify(sample)} };
    if (META.params.length > 0) { bad[${JSON.stringify(p0)}] = 'planted_defect.mjs'; writeFileSync(join(dir, 'planted_defect.mjs'), 'export function broken( {\\n'); }
    const r = runCantrip({ cwd: dir, params: bad });
    assert.equal(r.ok, false, 'cantrip must fail on planted defect'); assert.notEqual(r.exitCode, 0); assert.equal(r.tokens, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('negative control: membrane refuses shell injection and secret paths', () => {
  if (META.params.length === 0) return;
  assert.throws(() => runCantrip({ cwd: process.cwd(), params: { ...${JSON.stringify(sample)}, [${JSON.stringify(p0)}]: 'a.mjs; id' } }), /membrane/);
  assert.throws(() => runCantrip({ cwd: process.cwd(), params: { ...${JSON.stringify(sample)}, [${JSON.stringify(p0)}]: '.env' } }), /membrane/);
});
`
}

/** Compile >= minRuns passing casts of a recurring spell from traces.jsonl into a $0 T0-cantrip + negative control test. */
export function compileTraces(jsonl: string, opts: CompileOptions = {}): CompileResult {
  const all = parseTraceJsonl(jsonl)
  const spell = opts.spell ?? all[0]!.spell, minRuns = opts.minRuns ?? DEFAULT_MIN_RUNS, bins = opts.allowedBins ?? DEFAULT_SAFE_BINS
  const byRun = new Map<string, TraceStep[]>()
  for (const s of all) { if (s.spell !== spell) continue; const l = byRun.get(s.runId) ?? []; l.push(s); byRun.set(s.runId, l) }
  const passingArgvRuns: string[][][] = [], rejectedSteps: { runId: string; seq: number; reason: string }[] = []
  let sumWall = 0, sumTok = 0
  for (const [runId, steps] of byRun) {
    steps.sort((a, b) => a.seq - b.seq)
    if (!steps.every((s) => s.passed)) continue
    const cmdList: string[][] = []
    let runWall = 0, runTok = 0
    for (const s of steps) {
      runWall += s.wallMs ?? 0; runTok += s.tokens ?? 0
      if ((s.kind !== 'bash' && s.kind !== 'check') || s.exitCode !== 0) continue
      const v = validateStepArgv(s, bins)
      if ('reject' in v) rejectedSteps.push({ runId, seq: s.seq, reason: v.reject }); else cmdList.push(v.argv)
    }
    if (cmdList.length > 0) { passingArgvRuns.push(cmdList); sumWall += runWall; sumTok += runTok }
  }
  if (passingArgvRuns.length < minRuns) throw new Error(`need >= ${minRuns} passing runs for spell "${spell}", got ${passingArgvRuns.length}`)
  const aligned = alignRuns(passingArgvRuns)
  if (aligned.length === 0) throw new Error(`no invariant safe deterministic command sequence found for "${spell}"`)
  const { steps, params, sampleParams } = parameterizeAligned(aligned)
  const traceSha256 = createHash('sha256').update(jsonl).digest('hex')
  return {
    spell, runsAnalyzed: passingArgvRuns.length, traceSha256, steps, params, sampleParams, rejectedSteps,
    cantripSource: emitCantripModule(spell, steps, params, traceSha256),
    negativeControlTestSource: emitNegControlTest(spell, opts.cantripImportPath ?? './generated-cantrip.ts', params, sampleParams),
    baselineStats: { meanWallMs: +(sumWall / passingArgvRuns.length).toFixed(2), meanTokens: Math.round(sumTok / passingArgvRuns.length) },
  }
}

/** Emit cantrip + negative control test to outDir, run node --test with NODE_TEST_CONTEXT scrubbed, and return strict receipt. */
export function promoteTracesToDisk(tracesPath: string, outDir: string, opts: CompileOptions = {}) {
  const t0 = performance.now(), raw = readFileSync(resolve(tracesPath), 'utf8')
  const slug = (opts.spell ?? 'cantrip').replace(/[^a-z0-9-]+/gi, '-').toLowerCase()
  const cantripFile = `./${slug}.cantrip.ts`, emittedCantripPath = join(resolve(outDir), `${slug}.cantrip.ts`)
  const emittedTestPath = join(resolve(outDir), `${slug}.cantrip.test.ts`)
  const res = compileTraces(raw, { ...opts, cantripImportPath: cantripFile })
  mkdirSync(resolve(outDir), { recursive: true })
  writeFileSync(emittedCantripPath, res.cantripSource); writeFileSync(emittedTestPath, res.negativeControlTestSource)
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT
  let negControlPassed = false
  try { execFileSync('node', ['--test', emittedTestPath], { env, stdio: 'pipe', timeout: 30_000 }); negControlPassed = true } catch { negControlPassed = false }
  return {
    ok: negControlPassed, spell: res.spell, runsAnalyzed: res.runsAnalyzed, traceSha256: res.traceSha256,
    compileMs: +(performance.now() - t0).toFixed(3), negControlPassed, emittedCantripPath, emittedTestPath, tokens: 0, costUsd: 0,
  }
}
