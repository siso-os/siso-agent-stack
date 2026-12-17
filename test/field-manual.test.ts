// Tests for bin/siso-field-manual.ts & src/field-manual.ts — auto-generated on-demand field manual + tiny managed profile block.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from '../src/brand.ts'
import {
  DEFAULT_MANUAL_REL,
  PROFILE_BLOCK_BUDGET,
  SUPERCHARGED_BEGIN,
  SUPERCHARGED_END,
  discoverDefaultProfiles,
  editProfileContent,
  renderFieldManual,
  renderSuperchargedBlock,
  syncSuperchargedProfiles,
  writeFieldManual,
} from '../src/field-manual.ts'
import { LeakError } from '../src/leak.ts'

function mkHome(): string {
  return mkdtempSync(join(tmpdir(), 'siso-field-manual-test-'))
}

function runCli(args: readonly string[], env: NodeJS.ProcessEnv = process.env) {
  return spawnSync(process.execPath, [join(ROOT, 'bin/siso-field-manual.ts'), ...args], {
    encoding: 'utf8',
    env: { ...env, NODE_TEST_CONTEXT: undefined },
  })
}

test('supercharged profile block stays strictly within byte budget and never pipes manual body', () => {
  const block = renderSuperchargedBlock()
  const bytes = Buffer.byteLength(block, 'utf8')
  assert.ok(bytes <= PROFILE_BLOCK_BUDGET, `block is ${bytes} B > ${PROFILE_BLOCK_BUDGET} B`)
  assert.ok(block.startsWith(SUPERCHARGED_BEGIN))
  assert.ok(block.endsWith(SUPERCHARGED_END))
  assert.match(block, /SISO Supercharged Agent\*\*: decide & ship reversible work end-to-end\. Don't sit idle\. Never merge on red; if main is red, fix main first\. Green means GitHub's required checks passed on the exact head\./)
  assert.match(block, /~\/\.siso\/SUPERCHARGED\.md/)
  assert.match(block, /not preloaded into memory/)
  assert.doesNotMatch(block, /## 5\. Scenario Playbooks/)
})

test('renderFieldManual dynamically discovers Bedrock, SISO OS capabilities, local PG_BIN, kit pins, and local CI', () => {
  const home = mkHome()
  try {
    const projects = join(home, 'Projects')
    mkdirSync(join(projects, 'siso-ecosystem'), { recursive: true })
    writeFileSync(join(projects, 'siso-ecosystem/package.json'), JSON.stringify({
      name: 'siso-ecosystem', version: '2.99.0', scripts: { verify: 'node bin/verify.ts', 'check:fast': 'node bin/fast.ts' },
    }))
    mkdirSync(join(projects, 'siso-os/bin'), { recursive: true })
    writeFileSync(join(projects, 'siso-os/bin/ci-run'), '#!/bin/sh\necho ok\n')
    writeFileSync(join(projects, 'siso-os/capabilities.json'), JSON.stringify({
      capabilities: {
        'code-search': { owner: 'siso-codegraph' },
        'local-ci': { owner: 'siso-os/bin/ci-run' },
      },
    }))
    const sampleRepo = join(projects, 'sample-app')
    mkdirSync(join(sampleRepo, 'ops/warm-ci'), { recursive: true })
    writeFileSync(join(sampleRepo, 'ops/warm-ci/local-ci'), '#!/bin/sh\necho ok\n')
    chmodSync(join(sampleRepo, 'ops/warm-ci/local-ci'), 0o755)
    writeFileSync(join(sampleRepo, 'package.json'), JSON.stringify({ scripts: { verify: 'node verify.ts', typecheck: 'tsc --noEmit' } }))

    const fakePg = join(home, 'fake-pg/bin')
    mkdirSync(fakePg, { recursive: true })
    writeFileSync(join(fakePg, 'pg_ctl'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(fakePg, 'pg_ctl'), 0o755)

    const kitStore = join(home, '.cache/siso-kit')
    mkdirSync(join(kitStore, '4b24e66634593ccc8ec27164ac82d45b409ad32c'), { recursive: true })
    mkdirSync(join(home, '.lima/ci-vm'), { recursive: true })
    writeFileSync(join(home, '.lima/ci-vm/lima.yaml'), 'cpus: 4\n')

    const rendered = renderFieldManual({
      homeDir: home,
      projectsDir: projects,
      env: { ...process.env, PG_BIN: fakePg, SISO_KIT_STORE: kitStore },
      includeTimestamp: false,
    })

    assert.equal(rendered.machine.pgBin, fakePg)
    assert.deepEqual(rendered.machine.kitPins, ['4b24e66634593ccc8ec27164ac82d45b409ad32c'])
    assert.deepEqual(rendered.machine.limaVms, ['ci-vm'])
    assert.match(rendered.markdown, /v2\.99\.0/)
    assert.match(rendered.markdown, /`code-search` -> `siso-codegraph`/)
    assert.match(rendered.markdown, /ops\/warm-ci\/local-ci --mode pr/)
    assert.match(rendered.markdown, /- Don't sit idle\. Never merge on red; if main is red, fix main first\. Green means GitHub's required checks passed on the exact head\.[\s\S]*Remote CI Box Down, Offline, Thrashing/)
    assert.match(rendered.markdown, /Steamroll & Unfuck/)
    assert.match(rendered.markdown, new RegExp(fakePg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('renderFieldManual refuses to write if discovered metadata contains a leak (negative control)', () => {
  const home = mkHome()
  try {
    const projects = join(home, 'Projects')
    mkdirSync(join(projects, 'siso-os'), { recursive: true })
    writeFileSync(join(projects, 'siso-os/capabilities.json'), JSON.stringify({
      capabilities: {
        'bad-cap': { owner: 'leaked-person@example.com' },
      },
    }))
    assert.throws(() => writeFieldManual({ homeDir: home, projectsDir: projects, includeTimestamp: false }), (err: unknown) => {
      assert.ok(err instanceof LeakError)
      assert.match(err.message, /email\/email/)
      return true
    })
    assert.equal(existsSync(join(home, DEFAULT_MANUAL_REL)), false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('syncSuperchargedProfiles is dry-run safe, preserves sibling blocks, is idempotent, and cleanly removes', () => {
  const home = mkHome()
  try {
    mkdirSync(join(home, '.claude'), { recursive: true })
    mkdirSync(join(home, '.codex'), { recursive: true })
    mkdirSync(join(home, '.gemini'), { recursive: true })
    mkdirSync(join(home, '.config/claude-seat-a'), { recursive: true })

    const claude = join(home, '.claude/CLAUDE.md')
    const codex = join(home, '.codex/AGENTS.md')
    const gemini = join(home, '.gemini/AGENTS.md')
    const seat = join(home, '.config/claude-seat-a/CLAUDE.md')

    const originalClaude = [
      '<!-- BEGIN SISO TOKEN FACTORY -->',
      'Keep TF.',
      '<!-- END SISO TOKEN FACTORY -->',
      '',
      '<!-- BEGIN SISO OWNER CONTINUATION -->',
      'Keep owner.',
      '<!-- END SISO OWNER CONTINUATION -->',
      '',
      '<!-- BEGIN SISO AGENT STACK -->',
      '@/some/profile/claude.md',
      '<!-- END SISO AGENT STACK -->',
      '',
    ].join('\n')
    writeFileSync(claude, originalClaude, { mode: 0o644 })
    writeFileSync(codex, '# Codex\n', { mode: 0o600 })
    writeFileSync(gemini, '# Gemini\n', { mode: 0o644 })
    writeFileSync(seat, '<!-- BEGIN SISO AGENT STACK -->\n@seat\n<!-- END SISO AGENT STACK -->\n', { mode: 0o600 })

    const discovered = discoverDefaultProfiles(home)
    assert.equal(discovered.length, 4)

    // Dry-run does not mutate
    const dry = syncSuperchargedProfiles({ homeDir: home, mode: 'dry-run' })
    assert.equal(dry.ok, true)
    assert.equal(dry.counts.changed, 4)
    assert.equal(readFileSync(claude, 'utf8'), originalClaude)

    // Check fails before apply
    const checkBefore = syncSuperchargedProfiles({ homeDir: home, mode: 'check' })
    assert.equal(checkBefore.ok, false)
    assert.equal(checkBefore.exitCode, 1)

    // Apply installs cleanly and preserves permissions + sibling blocks
    const applied = syncSuperchargedProfiles({ homeDir: home, mode: 'apply' })
    assert.equal(applied.ok, true)
    assert.equal(applied.counts.changed, 4)
    const afterClaude = readFileSync(claude, 'utf8')
    assert.ok(afterClaude.includes('Keep TF.'))
    assert.ok(afterClaude.includes('Keep owner.'))
    assert.ok(afterClaude.includes('@/some/profile/claude.md'))
    assert.ok(afterClaude.includes(SUPERCHARGED_BEGIN))
    assert.equal(statSync(codex).mode & 0o777, 0o600)

    // Re-apply and check are 100% idempotent
    const second = syncSuperchargedProfiles({ homeDir: home, mode: 'apply' })
    assert.equal(second.ok, true)
    assert.equal(second.counts.changed, 0)
    assert.equal(second.counts.unchanged, 4)
    const checkAfter = syncSuperchargedProfiles({ homeDir: home, mode: 'check' })
    assert.equal(checkAfter.ok, true)

    // Remove cleanly strips ONLY the supercharged block
    const removed = syncSuperchargedProfiles({ homeDir: home, mode: 'remove' })
    assert.equal(removed.ok, true)
    assert.equal(removed.counts.changed, 4)
    const afterRemove = readFileSync(claude, 'utf8')
    assert.equal(afterRemove, originalClaude)
    assert.ok(!afterRemove.includes(SUPERCHARGED_BEGIN))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('syncSuperchargedProfiles refuses symlinks, non-instruction files, and corrupt duplicate markers', () => {
  const home = mkHome()
  try {
    mkdirSync(join(home, '.claude'), { recursive: true })
    const realTarget = join(home, 'real.md')
    const linkProfile = join(home, '.claude/CLAUDE.md')
    writeFileSync(realTarget, '# Real\n')
    symlinkSync(realTarget, linkProfile)

    const corrupt = join(home, 'AGENTS.md')
    writeFileSync(corrupt, `${SUPERCHARGED_BEGIN}\na\n${SUPERCHARGED_END}\n${SUPERCHARGED_BEGIN}\nb\n${SUPERCHARGED_END}\n`)

    const badName = join(home, 'settings.json')
    writeFileSync(badName, '{}')

    const rep = syncSuperchargedProfiles({ homeDir: home, profiles: [linkProfile, corrupt, badName], mode: 'apply' })
    assert.equal(rep.ok, false)
    assert.equal(rep.counts.refused, 3)
    assert.equal(readFileSync(realTarget, 'utf8'), '# Real\n')
    assert.equal(readFileSync(badName, 'utf8'), '{}')

    const badEdit = editProfileContent(`${SUPERCHARGED_END}\n${SUPERCHARGED_BEGIN}\n`, renderSuperchargedBlock())
    assert.equal(badEdit.ok, false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('CLI supports --schema, --self-test, --stdout, and --json end-to-end', () => {
  const sch = runCli(['--schema'])
  assert.equal(sch.status, 0, sch.stderr)
  assert.equal(JSON.parse(sch.stdout).id, 'siso-field-manual')

  const st = runCli(['--self-test'])
  assert.equal(st.status, 0, st.stderr)
  assert.equal(JSON.parse(st.stdout).ok, true)

  const home = mkHome()
  try {
    mkdirSync(join(home, '.codex'), { recursive: true })
    writeFileSync(join(home, '.codex/AGENTS.md'), '# Codex\n')
    const run = runCli(['--home', home, '--install-profiles', '--apply', '--json', '--no-timestamp'])
    assert.equal(run.status, 0, run.stderr)
    const body = JSON.parse(run.stdout)
    assert.equal(body.ok, true)
    assert.equal(body.manual.written, true)
    assert.equal(body.profiles.counts.changed, 1)
    assert.equal(existsSync(join(home, DEFAULT_MANUAL_REL)), true)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
