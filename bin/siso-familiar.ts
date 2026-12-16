#!/usr/bin/env node
// siso-familiar: Familiar v1 — T3-native autonomous codebase autopilot CLI.
// Exit codes: 0 ok/clean, 1 gate refused/violation, 2 usage.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  assertCrossVendor, checkTitheBudget, defaultFamiliarPolicy, execInMembrane, findCantripCandidates,
  loadFamiliarPolicy, recordCycleSpend, recordPrOutcome, recordTraceStep, renderFamiliarReport,
  runPreflight, scanObjectives, snapshotOracles, verifyScarVaccine, type OracleSnapshot,
} from '../src/familiar.ts'
import {
  emitError, parseFiniteNum, parseIntVal, runGuardCheckCli, runInstallWorkflowCli, runShipPrCli, runSyncOutcomesCli,
} from '../src/familiar-cli-ops.ts'
import { emitEvidenceEcho, evaluateStewardWake } from '../src/spell-observe.ts'

const USAGE = `usage: siso-familiar init <repo> [--author-instance <id> --author-model <m> --author-vendor <v>] [--judge-instance <id> --judge-model <m> --judge-vendor <v>] [--force]
       siso-familiar preflight <repo> [--lane-used-pct <n>] [--open-prs <n>] [--allow-local-head] [--allow-deflation-only] [--idempotent-scratch] [--scratch-base <dir> --run-id <id> --worker-id <id>] [--json]
       siso-familiar radar <repo> [--min-emv <n>] [--no-verify-probe] [--no-gh] [--json]
       siso-familiar snapshot <repo> --out <snapshot.json>
       siso-familiar guard-check <repo> --snapshot <snapshot.json> [--changed <rel> ...] [--author <v> --judge <v>] [--receipt <file>] [--json]
       siso-familiar exec <repo> --snapshot <snapshot.json> --scratch <dir> [--allow-net] [--allow-host-fallback] [--json] -- <cmd...>
       siso-familiar ship-pr <worktree> --repo <mainRepo> --run-id <id> --meta <meta.json> [--draft] [--kind <work|tithe>] [--label <l> ...] [--tokens <n>] [--json]
       siso-familiar sync-outcomes <repo> [--json]
       siso-familiar echo <repo> --spell <id> [--severity <normal|scar>] (--exit-code <1..255> | --trace-sha <hex64> | --metric-delta <n>)
       siso-familiar trace <repo> --run <id> --step <name> --tool <t> --side-effect <none|reversible|irreversible> --exit <n> [--duration-ms <n>]
       siso-familiar cantrips <repo> [--min-runs <n>] [--json]
       siso-familiar tithe-check <repo> --tokens <n> [--spell <id>] [--record-wake] [--json]
       siso-familiar record-spend <repo> --cycle <id> --kind <work|tithe> --tokens <n> [--self-pr]
       siso-familiar record-outcome <repo> --pr <url> --category <cat> --dir <d> --outcome <merged|closed>
       siso-familiar vaccine-check <vaccine.json> [--json]
       siso-familiar install-workflow --repo <path> [--out <~/.t3/workflows/familiar.ts>] [--environment <id>] [--scratch-base <dir>] [--dry-run]`

const VALUE_FLAGS = new Set([
  '--author-instance', '--author-model', '--author-vendor', '--judge-instance', '--judge-model', '--judge-vendor',
  '--lane-used-pct', '--open-prs', '--scratch-base', '--run-id', '--worker-id', '--min-emv', '--out', '--snapshot',
  '--changed', '--author', '--judge', '--receipt', '--scratch', '--run', '--step', '--tool', '--side-effect', '--exit',
  '--duration-ms', '--min-runs', '--tokens', '--spell', '--cycle', '--kind', '--pr', '--category', '--dir', '--outcome',
  '--repo', '--environment', '--nightly-at', '--tithe-at', '--severity', '--exit-code', '--trace-sha', '--metric-delta',
  '--meta', '--label',
])
const BOOL_FLAGS = new Set([
  '--force', '--allow-local-head', '--allow-deflation-only', '--idempotent-scratch', '--no-verify-probe', '--no-gh',
  '--draft', '--json', '--allow-net', '--allow-host-fallback', '--self-pr', '--record-wake', '--dry-run', '--help', '-h',
])

function parse(argv: string[]): { pos: string[]; flags: Map<string, string[]>; restCmd: string[] } | string {
  const pos: string[] = [], flags = new Map<string, string[]>(), restCmd: string[] = []
  let afterDash = false
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (afterDash) { restCmd.push(a); continue }
    if (a === '--') { afterDash = true; continue }
    if (VALUE_FLAGS.has(a)) {
      const v = argv[++i]
      if (v === undefined) return `${a} needs a value`
      flags.set(a, [...(flags.get(a) ?? []), v])
    } else if (BOOL_FLAGS.has(a)) flags.set(a, ['true'])
    else if (a.startsWith('-')) return `unknown argument: ${a}`
    else pos.push(a)
  }
  return { pos, flags, restCmd }
}

const one = (f: Map<string, string[]>, k: string) => f.get(k)?.at(-1)
const many = (f: Map<string, string[]>, k: string) => f.get(k) ?? []
const has = (f: Map<string, string[]>, k: string) => f.has(k)

export function main(argv: string[]): number {
  const parsed = parse(argv)
  if (typeof parsed === 'string') { console.error(`${parsed}\n${USAGE}`); return 2 }
  const { pos, flags, restCmd } = parsed
  const [cmd, ...rest] = pos
  if (!cmd || has(flags, '--help') || has(flags, '-h')) { console[cmd ? 'log' : 'error'](USAGE); return cmd ? 0 : 2 }
  const asJson = has(flags, '--json')

  try {
    switch (cmd) {
      case 'init': {
        if (rest.length !== 1) { console.error(USAGE); return 2 }
        const dest = join(resolve(rest[0]), '.familiar', 'policy.json')
        if (existsSync(dest) && !has(flags, '--force')) { console.error(`REFUSED: ${dest} already exists (pass --force)`); return 1 }
        const d = defaultFamiliarPolicy()
        const policy = defaultFamiliarPolicy({
          lanes: {
            author: { ...d.lanes.author, instanceId: one(flags, '--author-instance') ?? d.lanes.author.instanceId, model: one(flags, '--author-model') ?? d.lanes.author.model, vendor: one(flags, '--author-vendor') ?? d.lanes.author.vendor },
            judge: { ...d.lanes.judge, instanceId: one(flags, '--judge-instance') ?? d.lanes.judge.instanceId, model: one(flags, '--judge-model') ?? d.lanes.judge.model, vendor: one(flags, '--judge-vendor') ?? d.lanes.judge.vendor },
          },
        })
        const xv = assertCrossVendor(policy.lanes.author.vendor, policy.lanes.judge.vendor)
        if (!xv.ok) { console.error(`REFUSED: ${xv.error}`); return 1 }
        mkdirSync(dirname(dest), { recursive: true })
        writeFileSync(dest, `${JSON.stringify(policy, null, 2)}\n`)
        console.log(`initialized ${dest} (author=${policy.lanes.author.instanceId}/${xv.authorFamily}, judge=${policy.lanes.judge.instanceId}/${xv.judgeFamily})`)
        return 0
      }
      case 'preflight': {
        if (rest.length !== 1) { console.error(USAGE); return 2 }
        const laneUsedPct = parseFiniteNum(one(flags, '--lane-used-pct'), '--lane-used-pct')
        const openPrs = parseIntVal(one(flags, '--open-prs'), '--open-prs')
        if (laneUsedPct === null || openPrs === null) return 2
        const loaded = loadFamiliarPolicy(resolve(rest[0]))
        if (!loaded.ok || !loaded.policy) return emitError(asJson, { ok: false, blockers: loaded.errors, warnings: [], scratchDir: null }, `REFUSED policy: ${loaded.errors.join('; ')}`)
        const res = runPreflight(resolve(rest[0]), loaded.policy, {
          laneUsedPct, openPrs, allowLocalHead: has(flags, '--allow-local-head'), allowDeflationOnly: has(flags, '--allow-deflation-only'),
          idempotentScratch: has(flags, '--idempotent-scratch'), scratchBase: one(flags, '--scratch-base'), runId: one(flags, '--run-id'), workerId: one(flags, '--worker-id'),
        })
        if (asJson) console.log(JSON.stringify(res, null, 2))
        else console.log(res.ok ? `preflight: OK (${res.warnings.length} warning(s))` : `preflight: BLOCKED (${res.blockers.join('; ')})`)
        return res.ok ? 0 : 1
      }
      case 'radar': {
        if (rest.length !== 1) { console.error(USAGE); return 2 }
        const minEmv = parseFiniteNum(one(flags, '--min-emv'), '--min-emv')
        if (minEmv === null) return 2
        const loaded = loadFamiliarPolicy(resolve(rest[0]))
        if (!loaded.ok || !loaded.policy) return emitError(asJson, { status: 'quiet-settle', objective: null, candidates: [], quietReason: `policy refused: ${loaded.errors.join('; ')}` }, `REFUSED policy: ${loaded.errors.join('; ')}`)
        const res = scanObjectives(resolve(rest[0]), loaded.policy, {
          minEmv, runVerifyProbe: !has(flags, '--no-verify-probe'), includeGhIssues: !has(flags, '--no-gh'),
        })
        if (asJson) console.log(JSON.stringify(res, null, 2))
        else console.log(res.status === 'selected' && res.objective ? `radar: SELECTED ${res.objective.id} (EMV=${res.objective.emv}) — ${res.objective.title}` : `radar: QUIET-SETTLE — ${res.quietReason}`)
        return 0
      }
      case 'snapshot': {
        const outPath = one(flags, '--out')
        if (rest.length !== 1 || !outPath) { console.error(USAGE); return 2 }
        const loaded = loadFamiliarPolicy(resolve(rest[0]))
        if (!loaded.ok || !loaded.policy) { console.error(`REFUSED policy: ${loaded.errors.join('; ')}`); return 1 }
        const snap = snapshotOracles(resolve(rest[0]), loaded.policy.frozenPaths)
        const dest = resolve(outPath)
        mkdirSync(dirname(dest), { recursive: true })
        writeFileSync(dest, `${JSON.stringify(snap, null, 2)}\n`)
        console.log(`snapshot: ${Object.keys(snap.files).length} frozen oracle file(s) -> ${dest}`)
        return 0
      }
      case 'guard-check': {
        const snapPath = one(flags, '--snapshot')
        if (rest.length !== 1 || !snapPath) { console.error(USAGE); return 2 }
        return runGuardCheckCli({ repoDir: resolve(rest[0]), snapPath, extraChanged: many(flags, '--changed'), author: one(flags, '--author'), judge: one(flags, '--judge'), receiptPath: one(flags, '--receipt'), asJson })
      }
      case 'exec': {
        const snapPath = one(flags, '--snapshot'), scratchDir = one(flags, '--scratch')
        if (rest.length !== 1 || !snapPath || !scratchDir || restCmd.length === 0) { console.error(USAGE); return 2 }
        if (!existsSync(snapPath)) return emitError(asJson, { ok: false, exitCode: 1, error: `snapshot missing: ${snapPath}` }, `REFUSED: snapshot missing: ${snapPath}`)
        const r = execInMembrane(resolve(rest[0]), JSON.parse(readFileSync(snapPath, 'utf8')) as OracleSnapshot, restCmd, {
          scratchDir, allowNet: has(flags, '--allow-net'), allowHostFallback: has(flags, '--allow-host-fallback'),
        })
        if (asJson) console.log(JSON.stringify(r, null, 2))
        else { if (r.stdout) process.stdout.write(r.stdout); if (r.stderr) process.stderr.write(r.stderr) }
        return r.ok ? 0 : 1
      }
      case 'ship-pr': {
        const mainRepo = one(flags, '--repo'), runId = one(flags, '--run-id'), metaPath = one(flags, '--meta')
        const kindRaw = one(flags, '--kind') ?? 'work'
        const tokens = parseIntVal(one(flags, '--tokens'), '--tokens')
        if (rest.length !== 1 || !mainRepo || !runId || !metaPath || (kindRaw !== 'work' && kindRaw !== 'tithe') || tokens === null) { console.error(USAGE); return 2 }
        return runShipPrCli({
          worktreeDir: resolve(rest[0]), mainRepoDir: resolve(mainRepo), runId, metaPath: resolve(metaPath),
          draft: has(flags, '--draft'), kind: kindRaw, extraLabels: many(flags, '--label'), tokens, asJson,
        })
      }
      case 'sync-outcomes': {
        if (rest.length !== 1) { console.error(USAGE); return 2 }
        return runSyncOutcomesCli(resolve(rest[0]), asJson)
      }
      case 'echo': {
        const spellId = one(flags, '--spell')
        if (rest.length !== 1 || !spellId) { console.error(USAGE); return 2 }
        const exitCode = parseIntVal(one(flags, '--exit-code'), '--exit-code'), metricDelta = parseFiniteNum(one(flags, '--metric-delta'), '--metric-delta')
        if (exitCode === null || metricDelta === null) return 2
        console.log(JSON.stringify(emitEvidenceEcho(join(resolve(rest[0]), '.siso', 'spell-observations.jsonl'), {
          id: spellId, severity: one(flags, '--severity') === 'scar' ? 'scar' : 'normal', exitCode, trace_sha: one(flags, '--trace-sha'), metricDelta,
        })))
        return 0
      }
      case 'trace': {
        const runId = one(flags, '--run'), step = one(flags, '--step'), tool = one(flags, '--tool')
        const sideEffect = one(flags, '--side-effect') as 'none' | 'reversible' | 'irreversible' | undefined
        const exitCode = parseIntVal(one(flags, '--exit'), '--exit'), durationMs = parseIntVal(one(flags, '--duration-ms'), '--duration-ms')
        if (rest.length !== 1 || !runId || !step || !tool || !sideEffect || exitCode === undefined || exitCode === null || durationMs === null) { console.error(USAGE); return 2 }
        console.log(JSON.stringify(recordTraceStep(resolve(rest[0]), { runId, step, tool, sideEffect, exitCode, durationMs: durationMs ?? 0 })))
        return 0
      }
      case 'cantrips': {
        if (rest.length !== 1) { console.error(USAGE); return 2 }
        const minRuns = parseIntVal(one(flags, '--min-runs'), '--min-runs')
        if (minRuns === null) return 2
        const candidates = findCantripCandidates(resolve(rest[0]), minRuns ?? 3)
        if (asJson) console.log(JSON.stringify({ candidates }, null, 2))
        else console.log(candidates.length ? candidates.map((c) => `cantrip-ready (${c.runs}): ${c.signature}`).join('\n') : 'cantrips: none ready yet')
        return 0
      }
      case 'tithe-check': {
        const tokens = parseIntVal(one(flags, '--tokens'), '--tokens')
        if (rest.length !== 1 || tokens === undefined || tokens === null) { console.error(USAGE); return 2 }
        const repoDir = resolve(rest[0]), loaded = loadFamiliarPolicy(repoDir)
        if (!loaded.ok || !loaded.policy) return emitError(asJson, { ok: false, budget: { ok: false, reason: `policy refused: ${loaded.errors.join('; ')}`, remainingTitheTokens: 0 }, steward: { wake: false, echoes: 0 } }, `REFUSED policy: ${loaded.errors.join('; ')}`)
        const budget = checkTitheBudget(repoDir, loaded.policy, tokens)
        const steward = evaluateStewardWake(join(repoDir, '.siso', 'spell-observations.jsonl'), join(repoDir, '.siso', 'steward-wakes.jsonl'), one(flags, '--spell') ?? 'familiar', {
          minEchoes: loaded.policy.tithe.minEchoes, cooldownMs: loaded.policy.tithe.cooldownHours * 3_600_000, record: has(flags, '--record-wake') && budget.ok,
        })
        const ok = budget.ok && steward.wake
        if (asJson) console.log(JSON.stringify({ ok, budget, steward }, null, 2))
        else console.log(ok ? `tithe-check: AUTHORIZED (${budget.remainingTitheTokens} tokens left, ${steward.echoes} echo(es))` : `tithe-check: REFUSED`)
        return ok ? 0 : 1
      }
      case 'record-spend': {
        const cycleId = one(flags, '--cycle'), kind = one(flags, '--kind') as 'work' | 'tithe' | undefined, tokens = parseIntVal(one(flags, '--tokens'), '--tokens')
        if (rest.length !== 1 || !cycleId || !kind || tokens === undefined || tokens === null) { console.error(USAGE); return 2 }
        console.log(JSON.stringify(recordCycleSpend(resolve(rest[0]), { cycleId, kind, tokens, selfPrOpened: has(flags, '--self-pr') })))
        return 0
      }
      case 'record-outcome': {
        const prUrl = one(flags, '--pr'), category = one(flags, '--category'), outcome = one(flags, '--outcome') as 'merged' | 'closed' | undefined
        if (rest.length !== 1 || !prUrl || !category || !outcome) { console.error(USAGE); return 2 }
        console.log(JSON.stringify(recordPrOutcome(resolve(rest[0]), { prUrl, category, dir: one(flags, '--dir') ?? '.', outcome })))
        return 0
      }
      case 'vaccine-check': {
        if (rest.length !== 1 || !existsSync(rest[0])) { console.error(USAGE); return 2 }
        const res = verifyScarVaccine(JSON.parse(readFileSync(rest[0], 'utf8')))
        if (asJson) console.log(JSON.stringify(res, null, 2))
        else console.log(res.ok ? 'vaccine-check: PASS' : `vaccine-check: FAIL (${res.errors.join('; ')})`)
        return res.ok ? 0 : 1
      }
      case 'install-workflow': {
        const repo = one(flags, '--repo')
        if (!repo) { console.error(`--repo <path> is required\n${USAGE}`); return 2 }
        return runInstallWorkflowCli({ repo, out: one(flags, '--out'), environment: one(flags, '--environment'), scratchBase: one(flags, '--scratch-base'), nightlyAt: one(flags, '--nightly-at'), titheAt: one(flags, '--tithe-at'), dryRun: has(flags, '--dry-run') })
      }
      default:
        console.error(`unknown command: ${cmd}\n${USAGE}`)
        return 2
    }
  } catch (e) {
    return emitError(asJson, { ok: false, error: (e as Error).message }, `FAIL: ${(e as Error).message}`)
  }
}

export { renderFamiliarReport }
if (import.meta.main) process.exit(main(process.argv.slice(2)))
