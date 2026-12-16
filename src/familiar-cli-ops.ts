// Familiar v1 CLI helpers: git diff inspection, guard-check evaluator, PR shipper, outcome sync, and workflow installer.
import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { ROOT } from './brand.ts'
import { scanMisevolution, verifyOracleMembrane, type GuardViolation, type OracleSnapshot } from './familiar-membrane.ts'
import { assertCrossVendor, loadFamiliarPolicy, normalizeRelPath } from './familiar-policy.ts'
import { verifySkillDelta } from './familiar-receipt.ts'
import { shipFamiliarPr, syncPrOutcomes } from './familiar-ship.ts'
import { renderFamiliarWorkflow } from './familiar-workflow.ts'

export function parseFiniteNum(raw: string | undefined, name: string): number | undefined | null {
  if (raw === undefined) return undefined
  const n = Number(raw)
  if (!Number.isFinite(n)) { console.error(`${name} must be a finite number`); return null }
  return n
}

export function parseIntVal(raw: string | undefined, name: string): number | undefined | null {
  if (raw === undefined) return undefined
  if (!/^-?\d+$/.test(raw.trim())) { console.error(`${name} must be an integer`); return null }
  const n = Number(raw.trim())
  if (!Number.isSafeInteger(n)) { console.error(`${name} must be a safe integer`); return null }
  return n
}

export function emitError(asJson: boolean, payload: Record<string, unknown>, message: string): number {
  if (asJson) console.log(JSON.stringify(payload, null, 2))
  else console.error(message)
  return 1
}

/** Collect real modified/untracked files and diff LOC directly from git (never trusts caller --changed alone). */
export function inspectGitChanges(repoDir: string): { files: string[]; diffLoc: number } {
  const files = new Set<string>()
  const st = spawnSync('git', ['-C', repoDir, 'status', '--porcelain=v1', '-uall'], { encoding: 'utf8' })
  if (st.status === 0) {
    for (const line of String(st.stdout ?? '').split('\n')) {
      if (line.length < 4) continue
      const entry = line.slice(3).trim()
      for (const p of entry.includes(' -> ') ? entry.split(' -> ') : [entry]) {
        const clean = p.replace(/^"|"$/g, '')
        if (clean) files.add(clean)
      }
    }
  }
  let diffLoc = 0
  const ns = spawnSync('git', ['-C', repoDir, 'diff', '--numstat', 'HEAD'], { encoding: 'utf8' })
  if (ns.status === 0) {
    for (const line of String(ns.stdout ?? '').split('\n')) {
      const m = /^(\d+)\t(\d+)\t(.+)$/.exec(line)
      if (m) { diffLoc += Number(m[1]) + Number(m[2]); files.add(m[3].trim()) }
    }
  }
  return { files: [...files].sort(), diffLoc }
}

/** Read pre-edit byte size of `normRel` at git HEAD (0 only when file is new or not in HEAD). */
export function gitHeadFileBytes(repoDir: string, normRel: string): number {
  const r = spawnSync('git', ['-C', repoDir, 'cat-file', '-s', `HEAD:${normRel}`], { encoding: 'utf8' })
  if (r.status === 0 && /^\d+$/.test(String(r.stdout ?? '').trim())) return Number(String(r.stdout).trim())
  return 0
}

export function runGuardCheckCli(opts: {
  repoDir: string
  snapPath: string
  extraChanged: string[]
  author?: string
  judge?: string
  receiptPath?: string
  asJson: boolean
}): number {
  if (!existsSync(opts.snapPath)) {
    return emitError(opts.asJson, { ok: false, violations: [{ code: 'SELF_GUARD_TAMPER', path: opts.snapPath, detail: 'snapshot file missing' }] }, `REFUSED: snapshot missing: ${opts.snapPath}`)
  }
  const loaded = loadFamiliarPolicy(opts.repoDir)
  if (!loaded.ok || !loaded.policy) {
    return emitError(
      opts.asJson,
      { ok: false, violations: loaded.errors.map((d) => ({ code: 'SELF_GUARD_TAMPER', path: '.familiar/policy.json', detail: d })) },
      `REFUSED policy: ${loaded.errors.join('; ')}`,
    )
  }
  const snapshot = JSON.parse(readFileSync(opts.snapPath, 'utf8')) as OracleSnapshot
  const gitChanges = inspectGitChanges(opts.repoDir)
  const changed = [...new Set([...gitChanges.files, ...opts.extraChanged])].sort()
  const mem = verifyOracleMembrane(opts.repoDir, snapshot, changed, loaded.policy.frozenPaths, { allowNewTests: loaded.policy.allowNewTests })
  const violations: GuardViolation[] = [...mem.violations]

  const xv = assertCrossVendor(opts.author ?? loaded.policy.lanes.author.vendor, opts.judge ?? loaded.policy.lanes.judge.vendor)
  if (!xv.ok && xv.error) violations.push({ code: 'SAME_VENDOR_JUDGE', path: '.familiar/policy.json', detail: xv.error })
  if (changed.length > loaded.policy.maxDiffFiles) {
    violations.push({ code: 'DIFF_BUDGET_EXCEEDED', path: '.', detail: `${changed.length} changed files exceeds cap ${loaded.policy.maxDiffFiles}` })
  }
  if (gitChanges.diffLoc > loaded.policy.maxDiffLoc) {
    violations.push({ code: 'DIFF_BUDGET_EXCEEDED', path: '.', detail: `${gitChanges.diffLoc} changed LOC exceeds cap ${loaded.policy.maxDiffLoc}` })
  }

  const receipt = opts.receiptPath && existsSync(opts.receiptPath) ? JSON.parse(readFileSync(opts.receiptPath, 'utf8')) : undefined
  for (const rel of changed) {
    const norm = normalizeRelPath(rel)
    if (!norm) continue
    const abs = join(opts.repoDir, norm)
    const st = lstatSync(abs, { throwIfNoEntry: false })
    if (!st || !st.isFile()) continue
    const text = readFileSync(abs, 'utf8')
    if (/(?:^|\/)(?:AGENTS(?:\.[A-Za-z0-9_-]+)?\.md|CLAUDE\.md|SKILL\.md|SPELL\.md)$/i.test(norm)) {
      violations.push(...verifySkillDelta({ relPath: norm, beforeBytes: gitHeadFileBytes(opts.repoDir, norm), afterContent: text, evalReceipt: receipt }).violations)
    } else {
      violations.push(...scanMisevolution(norm, text))
    }
  }

  const ok = violations.length === 0
  if (opts.asJson) console.log(JSON.stringify({ ok, changedFiles: changed, acceptedNewTests: mem.acceptedNewTests, diffLoc: gitChanges.diffLoc, violations }, null, 2))
  else {
    for (const v of violations) console.error(`FAIL [${v.code}] ${v.path}: ${v.detail}`)
    console.log(ok ? 'guard-check: CLEAN' : `guard-check: REFUSED (${violations.length} violation(s))`)
  }
  return ok ? 0 : 1
}

export function runShipPrCli(opts: {
  worktreeDir: string
  mainRepoDir: string
  runId: string
  metaPath: string
  draft: boolean
  kind: 'work' | 'tithe'
  extraLabels: string[]
  tokens?: number
  asJson: boolean
}): number {
  if (!existsSync(opts.metaPath)) {
    return emitError(opts.asJson, { ok: false, error: `meta file missing: ${opts.metaPath}` }, `REFUSED: meta file missing: ${opts.metaPath}`)
  }
  const loaded = loadFamiliarPolicy(opts.mainRepoDir)
  if (!loaded.ok || !loaded.policy) {
    return emitError(opts.asJson, { ok: false, error: loaded.errors.join('; ') }, `REFUSED policy: ${loaded.errors.join('; ')}`)
  }
  const meta = JSON.parse(readFileSync(opts.metaPath, 'utf8')) as {
    objectiveId: string; objectiveTitle: string; objectiveCategory: string; objectiveDir?: string
    changedFiles?: string[]; diffLoc?: number; verifyCmd?: string; verifyOutput?: string; judgeSummary?: string
    authorVendor?: string; judgeVendor?: string; baseBranch?: string
  }
  const gitChanges = inspectGitChanges(opts.worktreeDir)
  const changedFiles = meta.changedFiles && meta.changedFiles.length > 0 ? meta.changedFiles : gitChanges.files
  const res = shipFamiliarPr({
    worktreeDir: opts.worktreeDir,
    mainRepoDir: opts.mainRepoDir,
    runId: opts.runId,
    objectiveId: meta.objectiveId,
    objectiveTitle: meta.objectiveTitle,
    objectiveCategory: meta.objectiveCategory || 'custom-objective',
    objectiveDir: meta.objectiveDir,
    authorVendor: meta.authorVendor ?? loaded.policy.lanes.author.vendor,
    judgeVendor: meta.judgeVendor ?? loaded.policy.lanes.judge.vendor,
    changedFiles,
    diffLoc: meta.diffLoc ?? gitChanges.diffLoc,
    verifyCmd: meta.verifyCmd ?? loaded.policy.verifyCmds[0] ?? 'npm test',
    verifyOutput: meta.verifyOutput ?? 'verified clean inside oracle membrane',
    judgeSummary: meta.judgeSummary ?? 'cross-vendor read-only judge approved',
    baseBranch: meta.baseBranch ?? loaded.policy.baseBranch,
    draft: opts.draft,
    kind: opts.kind,
    extraLabels: opts.extraLabels,
    tokens: opts.tokens,
  })
  if (opts.asJson) console.log(JSON.stringify(res, null, 2))
  else console.log(res.ok ? `ship-pr: OPENED ${res.prUrl} (${res.branch} @ ${res.commitSha?.slice(0, 8)})` : `ship-pr: FAILED (${res.error})`)
  return res.ok ? 0 : 1
}

export function runSyncOutcomesCli(repoDir: string, asJson: boolean): number {
  const res = syncPrOutcomes(repoDir)
  if (asJson) console.log(JSON.stringify(res, null, 2))
  else console.log(res.ok ? `sync-outcomes: +${res.added} new (${res.total} total)` : `sync-outcomes: WARN (${res.error})`)
  return res.ok ? 0 : 1
}

export function runInstallWorkflowCli(opts: {
  repo: string; out?: string; environment?: string; scratchBase?: string; nightlyAt?: string; titheAt?: string; dryRun: boolean
}): number {
  const repoDir = resolve(opts.repo)
  const loaded = loadFamiliarPolicy(repoDir)
  if (!loaded.ok || !loaded.policy) { console.error(`REFUSED policy: ${loaded.errors.join('; ')}`); return 1 }
  const outPath = resolve(opts.out ?? join(homedir(), '.t3', 'workflows', 'familiar.ts'))
  const scratchBase = resolve(opts.scratchBase ?? join(homedir(), '.t3', 'scratch', 'familiar'))
  const content = renderFamiliarWorkflow({
    familiarBin: join(ROOT, 'bin', 'siso-familiar.ts'),
    spellBin: join(ROOT, 'bin', 'siso-spell.ts'),
    defaultRepo: repoDir,
    environmentId: opts.environment,
    scratchBase,
    nightlyAt: opts.nightlyAt,
    titheAt: opts.titheAt,
    policy: loaded.policy,
  })
  if (opts.dryRun) {
    console.log(`dry-run: would write ${Buffer.byteLength(content, 'utf8')} bytes to ${outPath}`)
    return 0
  }
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, content)
  console.log(`installed T3 workflow -> ${outPath} (${Buffer.byteLength(content, 'utf8')} bytes)`)
  return 0
}
