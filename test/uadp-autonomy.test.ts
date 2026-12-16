// Tests for UADP autonomy parity across Claude, Codex, Gemini profiles and owner-continuation skill.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ROOT } from '../src/brand.ts'
import { PROFILE_BLOCK_BUDGET, renderFieldManual, renderSuperchargedBlock, syncSuperchargedProfiles } from '../src/field-manual.ts'

test('UADP supercharged block stays within budget and renders identically across Claude, Codex, and Gemini', () => {
  const block = renderSuperchargedBlock()
  assert.ok(Buffer.byteLength(block, 'utf8') <= PROFILE_BLOCK_BUDGET)
  assert.match(block, /Pause ONLY for ⛔/)
  assert.match(block, /Never end in a question unless ⛔/)
  const home = mkdtempSync(join(tmpdir(), 'siso-uadp-parity-'))
  try {
    for (const dir of ['.claude', '.codex', '.gemini']) mkdirSync(join(home, dir), { recursive: true })
    const targets = [join(home, '.claude/CLAUDE.md'), join(home, '.codex/AGENTS.md'), join(home, '.gemini/GEMINI.md')]
    for (const f of targets) writeFileSync(f, '# Existing\n')
    const res = syncSuperchargedProfiles({ homeDir: home, mode: 'apply' })
    assert.equal(res.ok, true)
    assert.equal(res.counts.changed, 3)
    for (const f of targets) assert.ok(readFileSync(f, 'utf8').includes(block), `${f} missing UADP block`)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

test('field manual and owner-continuation skill enforce the 4 UADP walls without vague approval pauses', () => {
  const home = mkdtempSync(join(tmpdir(), 'siso-uadp-manual-'))
  try {
    const manual = renderFieldManual({ homeDir: home, includeTimestamp: false }).markdown
    assert.match(manual, /Pause ONLY on the 4 UADP walls/)
    assert.match(manual, /never end in a question unless ⛔/)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
  const skill = readFileSync(join(ROOT, 'profiles/owner-continuation/SKILL.md'), 'utf8')
  assert.match(skill, /Pause ONLY for the 4 UADP walls/)
  assert.doesNotMatch(skill, /This guide grants no authority/i)
  assert.doesNotMatch(skill, /personal decisions, approvals/i)
})
