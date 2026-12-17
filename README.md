# SISO agent stack

Use this repository to give a project the same agent instructions and reusable guides.
An install copies one boot file, eleven skills and ten reference guides into a directory
you choose. The project's own instructions can then point agents to `AGENTS.stack.md`.
You can read the guides in this repository or run `npm run check` without installing anything.

The project installer leaves your global agent configuration alone. It does not provision machines,
create accounts or launch agents. The presentation tool and client handover tool run from
this source checkout and stay out of the installed copy. Use Node 22.18 or newer.

## Check or install the guides

```sh
node bin/siso-install.ts --check
node bin/siso-install.ts --target /path/to/project --dry-run
node bin/siso-install.ts --target /path/to/project
```

The check compares the two guide lists with the filesystem, validates each guide and
checks its command references. A dry run lists planned changes without writing them.
The install checks first and stops on a conflict. Review local edits before using
`--force`. Use `--mode symlink` only for a local copy that should follow the source.

New copies keep a SHA-256 inventory in `siso-install-receipt.json`. Existing copies
continue using their original receipt. If both names exist, compare the inventories
and keep the one matching your installation before trying the upgrade again.

### Upgrade and retire old guides

Preview an upgrade with `node bin/siso-install.ts --target /path/to/project --dry-run`.
A `remove` action retires an unchanged managed copy or its exact installed link when a guide
leaves the source. Directories stay in place. If the retired guide has been edited or replaced,
the entire upgrade stops even with `--force`. Save your version separately and resolve the
blocked path before running the installer again.

The installer rechecks its plan before applying changes and publishes the receipt last.
If a write fails it attempts to restore the previous files. When a concurrent change prevents
restoration, it reports the retained backup directory. Avoid concurrent installs to one target.

## Owner continuation across projects

The project boot file routes to the owner guide and has a fallback for portable installs.
Change the decision rule in [one file](profiles/owner-continuation/SKILL.md). The personal
profile block is a stable pointer. Updating the guide leaves those instructions untouched.

For all projects using a personal agent profile, the optional [owner installer](bin/siso-owner-profile.py)
places [the full guide](profiles/owner-continuation/SKILL.md) in the user skill directory and adds a
marked rule to the existing instruction files you select. It can link other existing skill catalogs to
the same guide. Use Python 3.9 or newer on a Unix host. Run separately for each authorized user.
The installer never selects profiles by scanning the machine.

For example, to preview a single Codex profile and then install it, run

```sh
python3 bin/siso-owner-profile.py --check --profile .codex/AGENTS.md
python3 bin/siso-owner-profile.py --apply --profile .codex/AGENTS.md
python3 bin/siso-owner-profile.py --check
```

Paths are relative to the user's home. Repeat `--profile` for each profile. For Claude Code, use
`--profile .claude/CLAUDE.md --catalog .claude/skills`. For Antigravity, use
`--profile .gemini/AGENTS.md --catalog .gemini/config/skills`. Select only the existing paths
that each host loads. The profile installer changes no provider settings or permissions.
The [evidence helper](profiles/owner-continuation/EVIDENCE.md) is read-only. This guide can
change the next action during a turn. A finished session still needs a real return event to resume.

- A plain run or `--check` reads the selected profiles plus the local inventory. Exit 0 means
  current, 1 means changes are pending, and 2 means a conflict or invalid input.
- On updates, run `--apply` without paths to refresh the recorded installation. It keeps
  unrelated instructions and refuses modified managed text, conflicting links or edited copies.
  A pre-existing matching guide stays outside installer ownership unless `--adopt-matching`
  is specified with `--apply`. Only adopt copies intended to be updated and removed together.
- `--remove` removes the managed blocks, owned guide files and catalog links for this user.
  The local inventory at `.local/share/siso-owner-profile/managed.json` stores paths and hashes.
  No existing instruction text is copied into the inventory. Run one install at a time per home.
- If an old instruction file or catalog directory disappears, an update reports and retires
  that missing target. Explicitly requested missing files, a missing last profile or a conflicting
  link still require attention. Locally modified files are never silently retired.
- Run `python3 -B -m unittest discover -s test -p 'test_*.py'` for installation, recovery,
  coverage and offline two-machine rehearsals. Check discovery separately in each runtime.

### Maintain more than one machine

Run `bin/siso-owner-sync --check build-host` from the clean main checkout. Replace
`build-host` with an authorized SSH alias. Omit it to check only this machine.
After updating the local checkout to the reviewed origin/main revision,
`bin/siso-owner-sync --apply build-host` preflights both installations, applies and
checks them. Repeating it on the same revision should report no changes.

Use only on machines that already have the user profile and the same repository in
`~/Projects/siso-agent-stack`. An older clean peer checkout is fast-forwarded during
preflight only if the remote main matches the selected revision. This step can advance
the peer checkout before a profile conflict is discovered. Updates are local transactions.
If a machine goes offline during a release, rerun the same command when it returns.
The script never starts a model or changes a provider setting.

For evidence checks, `cases` now requires the independent receiver digest for a
successful default exit. Existing coverage-only diagnostics must pass `--coverage-only`.
A missing return path is visible immediately for a waiting case. Agents still need
to check the current event source. See the [evidence contract](profiles/owner-continuation/EVIDENCE.md).

## Use personal guides and Agent Kit in one project

Use a separate install directory when your personal catalog already contains
names such as `correct`. In a fresh Git project, set `PROJECT`, `STACK` and `KIT`
to the absolute paths of the project, this checkout and the Agent Kit source
in the SISO ecosystem checkout. The following commands install both tools.

```sh
test -d "${PROJECT:?Set PROJECT}" && test -d "${STACK:?Set STACK}" && test -d "${KIT:?Set KIT}" || exit 1
version=$(node -p 'require(process.argv[1]).version' "$KIT/package.json")
node "$STACK/bin/siso-install.ts" --target "$PROJECT/.siso/portable"
node "$KIT/bin/siso-agent-kit.ts" sync "$PROJECT" --source "$KIT" \
  --kit-version "$version" --targets claude,codex,t3
node "$STACK/bin/siso-install.ts" --check --root "$PROJECT/.siso/portable"
node "$KIT/bin/siso-agent-kit.ts" doctor "$PROJECT" --upstream "$version"
node "$KIT/bin/siso-agent-kit.ts" route-check "$PROJECT"
```

Add this line once to the project’s existing `AGENTS.md`.

```md
Use [the project guides](.siso/portable/AGENTS.stack.md) for project-specific workflows.
```

Resolve guide paths from `.siso/portable/`. For example, open
`.siso/portable/skills/correct/SKILL.md` for the project's version of `correct`.
Keep the same installation root and Kit targets on updates.

If you want all eleven portable skills in Codex's catalog, use `.agents/` in place
of `.siso/portable/` on a fresh project. Check for personal names that overlap
first. Our offline Codex 0.177.1 test listed both copies, including skills marked
opt-in. Use explicit paths when a name occurs twice. The hub links
to the ten packets in either layout.

## Where to start

- [Project instructions](AGENTS.stack.md) list the eleven skills in under 2,048 bytes.
- [Bedrock Hub](skills/bedrock-hub/SKILL.md) is the one default route. Its ten reference
  guides and the remaining ten skills are opt-in.
- `clients/<acme|siso>/brand.json` contains the colors, typography and audience for a deck.
  The renderer checks contrast, design constraints and privacy before writing anything.

## Spells 2.0

A spell is one canonical file pair, `spells/<id>/SPELL.md` plus `spells/<id>/spell.json` (`siso.spell/1`).
`bin/siso-spell.ts` verifies the pair and projects `SPELL.md` into each runtime as a **zero-copy symlink**
named `SKILL.md`, so Claude and Codex read the same bytes and nothing can drift. `spells/spellbook.json`
(`siso.spellbook/1`) lists the active set, at most 7. The existing `skills/` and `packets/` are unchanged.

| Spell | School / tier | Use |
|---|---|---|
| `superintelligence` | meta-magic / T2-high | First-principles kernel with on-demand realm lookup |
| `spell-evolve` | meta-magic / T1-ritual | Async steward that folds observations back into spells under a 120-line ratchet |
| `siso-poteto-mode` | transmutation / T2-high | One defect, reproduced red, fixed, proven on a real artifact tier |

```sh
node bin/siso-spell.ts verify .                       # seal, size, reviewBy, fuses, command block, anti-hype scan
node bin/siso-spell.ts compile <project> --source . --dry-run
node bin/siso-spell.ts compile <project> --source .   # .claude/skills/<id>/SKILL.md and .agents/skills/<id>/SKILL.md -> spells/<id>/SPELL.md
node bin/siso-spell.ts compile <project> --source . --check   # exit 1 on drift
node bin/siso-spell.ts observe --spell <id> --kind scar --evidence "<cmd or log>" --delta "<one line>" [--exit-code 1]
node bin/siso-spell.ts echo --spell <id> --kind scar --evidence "<cmd or log>" --delta "<one line>" --exit-code 1   # evidence-only steward echo; refuses prose without a scalar proof
node bin/siso-spell.ts steward-check <id> --json [--record-wake]   # { wake, reason, count, echoes, hasScar }
node bin/siso-spell.ts compile <home> --source . --grimoire live-core --targets claude,codex,codexHome,gemini
node bin/siso-spell.ts coalesce                       # pending observations grouped per spell
node bin/siso-spell.ts seal <id>                      # rewrite spellSha256 after a reviewed SPELL.md edit
```

Rules that `verify` enforces: kebab-case `id` equal to its folder; `SPELL.md` at most 120 lines and sealed by the
SHA-256 in `spell.json`; `reviewBy` a real date, not expired and at most 90 days out; `invocation.maxActivePeers` in
1..7; `evolution.recursionDepthLimit` exactly 0; one executable `sh`/`node` block; no `!` or marketing words in prose.
`compile` writes `.siso/grimoire-<source-slug>.lock.json` (digests only, no timestamps; `--lock-name <slug>` renames it, `--legacy-lock` keeps the old single `.siso/grimoire.lock.json`) so two repos compiled into one home never retire each other's links. Targets: `claude`, `codex` (default), plus opt-in `codexHome` (`.codex/skills`) and `gemini` (`.gemini/config/skills`). A `<runtime>/<id>` folder that is already a directory symlink is reported as a conflict and never written through, never overwrites a real file, and retires
only links it created. Exit codes: 0 clean, 1 findings, 2 usage. Observations append to `.siso/spell-observations.jsonl`.

## Render a deck

```sh
node bin/siso-showcase.ts showcase/examples/acme-v3-stack.json --brand acme \
  --creator-hashes <acme-checkout>/ops/ci/real-creators.json
# -> out/acme-v3-stack/index.html     standalone page (light, dark, auto; no JS, no network)
# -> out/acme-v3-stack/fragment.html  one <section> with scoped CSS, for T3 html_render
show-page out/acme-v3-stack acme-v3-stack   # publish: privacy scan, Cloudflare Pages, URL after HTTP 200
```

Exit codes: 0 written, 1 bad brief/brand/usage, 2 refused by the leak scan (nothing written). The creator list is
read in place. You can also set `SISO_CREATOR_HASHES` to its path.

## Brief shape

`slug`, `eyebrow`, `title`, `dek`, `date`, `kpis` (exactly 4), `cards` (1-12, each with a `stat` that has a `before`
baseline, `unit` and `better: lower|higher`), optional `ranked`, `trend`, `phone` (`{ caption, card }` or
`{ caption, src: https }`), and `unchecked` (required: what you did not check).

## Test

```sh
node --test
```

## Test a client handover offline

The client supplies `roles.json`. Use `cockpit/roles.schema.json` and the synthetic example below.
Seat identifiers look like `seat-a1`. Keep names and emails out. Write budgets in integer cents.
The render command writes four files into the output directory.

```sh
node bin/siso-cockpit.ts render --roles examples/acme-roles.json --out rendered
node bin/siso-cockpit.ts exit-drill --roles examples/acme-roles.json --dir rendered
```

The offline drill checks the generated files for agency references and compares them
byte for byte with a new render. It returns 0 on success, 1 for bad input and 2 for a failed drill.
Clients keep a neutral generator identifier in their lock. O, S and R mean automatic edit
acceptance, approval required and read-only respectively.

## Earlier versions

The `cyto-install`, `cyto-showcase` and `cyto-cockpit` command names still work.
The installer retains an existing `cyto-install-receipt.json`. Both the old
`CYTO_CREATOR_HASHES` and current `SISO_CREATOR_HASHES` lists apply if supplied together.
Earlier cockpit locks are still checked against the original generator name. Existing
deck CSS selectors remain stable for embedded pages.

MIT licensed. See [LICENSE](LICENSE) for the original copyright notice.

### siso-spells-mcp

`bin/siso-spells-mcp.ts` is a zero-dependency stdio MCP server (JSON-RPC 2.0) with exactly two tools, so Turn 0 carries one small schema instead of one tool per spell.

| Tool | Input | Does |
| --- | --- | --- |
| `spell_query` | `{ domain: spells\|world\|pantheon\|gq\|corpus, query, kind?, limit? }` | Read-only search: sealed spells and grimoires, the world spellbook, Pantheon lookup or gaps (`query: "gaps"`), the God Questions atlas, the corpus |
| `spell_exec` | `{ action: cast\|echo\|steward_check\|gq_get, id, args? }` | `cast` returns the verified `SPELL.md` and manifest, `echo` appends a scalar-proof steward echo (prose is rejected), `steward_check` evaluates the wake gate, `gq_get` fetches one `GQ-`, `MGQ-` or `PGQ-` record |

No arbitrary shell: backends are fixed argv calls. Env: `SISO_SPELL_ROOTS` (default this repo, siso-ui-bank, siso-ecosystem), `SISO_WORLD_SPELLBOOK_DIR`, `SISO_GQ_ATLAS_DIR`, `SISO_CORPUS_DIR`, `SISO_SPELLS_STATE_DIR` (default `./.siso`). A missing backend returns a tool error, not a crash.
