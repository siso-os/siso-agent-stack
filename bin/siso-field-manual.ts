#!/usr/bin/env -S node --no-warnings=ExperimentalWarning
// bin/siso-field-manual.ts — Generate the on-demand SISO Supercharged Agent Field Manual (~/.siso/SUPERCHARGED.md)
// and optionally install/check/remove the tiny (<600 B) pointer block across local agent profiles.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_MANUAL_REL,
  PROFILE_BLOCK_BUDGET,
  refreshFieldManualIfStale,
  renderFieldManual,
  renderSuperchargedBlock,
  syncSuperchargedProfiles,
  writeFieldManual,
} from '../src/field-manual.ts'
import { CAST_ABI_SCHEMA, EXIT_FAIL, EXIT_OK, EXIT_USAGE } from '../src/forge/forge-core.ts'

export const META = {
  schema: CAST_ABI_SCHEMA,
  abi: CAST_ABI_SCHEMA,
  id: 'siso-field-manual',
  title: 'SISO Supercharged Agent Field Manual & Profile Pointer',
  description: 'Auto-generates the on-demand ~/.siso/SUPERCHARGED.md reference from live Bedrock/Agent Stack/SISO OS/local-CI state and manages the tiny (<600 B) prompt pointer block across agent profiles.',
  tier: 'T0-cantrip',
  tokens: 0,
  costUsd: 0,
  exitCodes: { 0: 'pass', 1: 'domain-fail', 2: 'usage-error' },
  inputs: {
    out: { type: 'path', default: `~/.siso/SUPERCHARGED.md`, allowAbsolute: true, description: 'Destination path for the auto-generated field manual' },
    stdout: { type: 'boolean', default: false, description: 'Print the rendered manual to stdout without writing disk' },
    'dry-run': { type: 'boolean', default: false, description: 'Plan manual/profile updates without mutating disk' },
    'install-profiles': { type: 'boolean', default: false, description: 'Manage the tiny SISO SUPERCHARGED pointer block in local agent profiles' },
    apply: { type: 'boolean', default: false, description: 'Apply profile updates when --install-profiles is set' },
    check: { type: 'boolean', default: false, description: 'Verify profiles contain the current pointer block (exit 1 on drift)' },
    remove: { type: 'boolean', default: false, description: 'Remove the SISO SUPERCHARGED block from target profiles' },
    profile: { type: 'path', allowAbsolute: true, description: 'Explicit profile path (repeatable); defaults to auto-discovered Claude/Codex/Gemini profiles' },
    json: { type: 'boolean', default: false, description: 'Emit structured JSON report' },
  },
} as const

function runBuiltinSelfTest(): number {
  const t0 = performance.now()
  const home = mkdtempSync(join(tmpdir(), 'siso-field-manual-selftest-'))
  try {
    mkdirSync(join(home, '.claude'), { recursive: true })
    mkdirSync(join(home, '.codex'), { recursive: true })
    const claudeMd = join(home, '.claude/CLAUDE.md')
    const codexMd = join(home, '.codex/AGENTS.md')
    writeFileSync(claudeMd, '<!-- BEGIN SISO AGENT STACK -->\nKeep me.\n<!-- END SISO AGENT STACK -->\n')
    writeFileSync(codexMd, '# Existing\n')

    const manualPath = join(home, DEFAULT_MANUAL_REL)
    const gen = writeFieldManual({ homeDir: home, outPath: manualPath, includeTimestamp: false })
    const block = renderSuperchargedBlock()
    const underBudget = Buffer.byteLength(block, 'utf8') <= PROFILE_BLOCK_BUDGET

    const dry = syncSuperchargedProfiles({ homeDir: home, mode: 'dry-run' })
    const applied = syncSuperchargedProfiles({ homeDir: home, mode: 'apply' })
    const checked = syncSuperchargedProfiles({ homeDir: home, mode: 'check' })
    const preservedSibling = readFileSync(claudeMd, 'utf8').includes('<!-- BEGIN SISO AGENT STACK -->')
    const removed = syncSuperchargedProfiles({ homeDir: home, mode: 'remove' })
    const stillPreserved = readFileSync(claudeMd, 'utf8').includes('Keep me.') && !readFileSync(claudeMd, 'utf8').includes('BEGIN SISO SUPERCHARGED')

    const ok = gen.ok && gen.written && underBudget && dry.counts.changed === 2 && applied.ok && applied.counts.changed === 2 && checked.ok && preservedSibling && removed.ok && stillPreserved
    process.stdout.write(`${JSON.stringify({
      schema: CAST_ABI_SCHEMA,
      ok,
      exitCode: ok ? 0 : 1,
      manualBytes: gen.bytes,
      blockBytes: Buffer.byteLength(block, 'utf8'),
      underBudget,
      preservedSibling,
      stillPreserved,
      wallMs: +(performance.now() - t0).toFixed(3),
      tokens: 0,
      costUsd: 0,
    })}\n`)
    return ok ? EXIT_OK : EXIT_FAIL
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

export function main(argv: readonly string[]): number {
  if (argv.includes('--help') || argv.includes('-h') || argv.includes('--schema')) {
    process.stdout.write(`${JSON.stringify(META)}\n`)
    return EXIT_OK
  }
  if (argv.includes('--self-test')) return runBuiltinSelfTest()

  let outPath: string | undefined
  let homeDir: string | undefined
  let manualRef: string | undefined
  let wantStdout = false
  let wantJson = false
  let dryRun = false
  let installProfiles = false
  let apply = false
  let check = false
  let remove = false
  let includeTimestamp = true
  let quiet = false
  let refreshIfStaleSec: number | null = null
  const profiles: string[] = []
  const extraScanRoots: string[] = []

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--stdout') { wantStdout = true; continue }
    if (a === '--json') { wantJson = true; continue }
    if (a === '--quiet') { quiet = true; continue }
    if (a === '--dry-run') { dryRun = true; continue }
    if (a === '--install-profiles') { installProfiles = true; continue }
    if (a === '--apply') { apply = true; continue }
    if (a === '--check') { check = true; continue }
    if (a === '--remove') { remove = true; continue }
    if (a === '--no-timestamp') { includeTimestamp = false; continue }
    if (a === '--refresh-if-stale') { refreshIfStaleSec = Number(argv[++i]); continue }
    if (a.startsWith('--refresh-if-stale=')) { refreshIfStaleSec = Number(a.slice('--refresh-if-stale='.length)); continue }
    if (a === '--out') { outPath = argv[++i]; continue }
    if (a.startsWith('--out=')) { outPath = a.slice('--out='.length); continue }
    if (a === '--home') { homeDir = argv[++i]; continue }
    if (a.startsWith('--home=')) { homeDir = a.slice('--home='.length); continue }
    if (a === '--manual-ref') { manualRef = argv[++i]; continue }
    if (a.startsWith('--manual-ref=')) { manualRef = a.slice('--manual-ref='.length); continue }
    if (a === '--profile') { const p = argv[++i]; if (p) profiles.push(p); continue }
    if (a.startsWith('--profile=')) { profiles.push(a.slice('--profile='.length)); continue }
    if (a === '--scan-root') { const r = argv[++i]; if (r) extraScanRoots.push(r); continue }
    if (a.startsWith('--scan-root=')) { extraScanRoots.push(a.slice('--scan-root='.length)); continue }
    console.error(`siso-field-manual: unknown arg ${a}`)
    return EXIT_USAGE
  }

  const effectiveHome = homeDir ?? homedir()

  if (wantStdout) {
    const rendered = renderFieldManual({ homeDir: effectiveHome, includeTimestamp, extraScanRoots })
    process.stdout.write(rendered.markdown)
    return EXIT_OK
  }

  if (refreshIfStaleSec !== null) {
    if (!Number.isFinite(refreshIfStaleSec) || refreshIfStaleSec < 0) {
      console.error('siso-field-manual: --refresh-if-stale requires a non-negative number of seconds')
      return EXIT_USAGE
    }
    const st = refreshFieldManualIfStale({ homeDir: effectiveHome, outPath, maxAgeSeconds: refreshIfStaleSec, dryRun, includeTimestamp, extraScanRoots })
    if (wantJson) {
      process.stdout.write(`${JSON.stringify({ schema: CAST_ABI_SCHEMA, ok: true, exitCode: 0, scriptId: 'siso-field-manual', refreshed: st.refreshed, ageSeconds: st.ageSeconds, outPath: st.outPath, tokens: 0, costUsd: 0 })}\n`)
    } else if (!quiet) {
      process.stdout.write(st.refreshed ? `siso-field-manual: refreshed ${st.outPath}\n` : `siso-field-manual: fresh (${st.ageSeconds}s < ${refreshIfStaleSec}s)\n`)
    }
    return EXIT_OK
  }

  const profileRequested = installProfiles || check || remove || profiles.length > 0
  let manualReport: ReturnType<typeof writeFieldManual> | null = null
  if (!remove && !check) {
    manualReport = writeFieldManual({ homeDir: effectiveHome, outPath, dryRun, includeTimestamp, extraScanRoots })
  }

  let profileReport: ReturnType<typeof syncSuperchargedProfiles> | null = null
  if (profileRequested) {
    const mode = remove ? 'remove' : check ? 'check' : apply && !dryRun ? 'apply' : 'dry-run'
    profileReport = syncSuperchargedProfiles({
      homeDir: effectiveHome,
      profiles,
      manualRef,
      mode,
    })
  }

  const ok = (manualReport ? manualReport.ok : true) && (profileReport ? profileReport.ok : true)
  const exitCode = ok ? EXIT_OK : EXIT_FAIL

  if (wantJson) {
    const out: Record<string, unknown> = {
      schema: CAST_ABI_SCHEMA,
      ok,
      exitCode,
      scriptId: 'siso-field-manual',
      tokens: 0,
      costUsd: 0,
    }
    if (manualReport) {
      out.manual = {
        outPath: manualReport.outPath,
        bytes: manualReport.bytes,
        sha256: manualReport.sha256,
        written: manualReport.written,
        dryRun: manualReport.dryRun,
        machine: manualReport.machine,
      }
    }
    if (profileReport) out.profiles = profileReport
    process.stdout.write(`${JSON.stringify(out)}\n`)
    return exitCode
  }

  if (manualReport) {
    const verb = manualReport.dryRun ? 'planned' : 'wrote'
    process.stdout.write(`siso-field-manual: ${verb} ${manualReport.outPath} (${manualReport.bytes} B, sha256=${manualReport.sha256.slice(0, 12)})\n`)
  }
  if (profileReport) {
    for (const a of profileReport.actions) {
      process.stdout.write(`${a.kind.padEnd(13)} ${a.path}${a.reason ? ` (${a.reason})` : ''}\n`)
    }
    process.stdout.write(`profiles (${profileReport.mode}, block=${profileReport.blockBytes} B): changed=${profileReport.counts.changed} unchanged=${profileReport.counts.unchanged} refused=${profileReport.counts.refused} skipped=${profileReport.counts.skipped}\n`)
  }
  return exitCode
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
