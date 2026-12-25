// src/prompt-os-hub.ts — Self-contained interactive Prompts OS Hub HTML renderer.
import { HUB_BASE_CSS, HUB_CLIENT_SCRIPT, STANDALONE_THEME_CSS } from './prompt-os-hub-assets.ts'
import type { LeaderboardRow, PromptsCatalog } from './prompt-os.ts'

export interface HubRenderOptions {
  readonly embedded?: boolean
  readonly title?: string
}

const esc = (s: string): string =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export function renderPromptsHubHtml(
  catalog: PromptsCatalog,
  leaderboard: { missions: LeaderboardRow[]; bricks: LeaderboardRow[]; totalReceipts: number },
  opts: HubRenderOptions = {},
): string {
  const embedded = Boolean(opts.embedded)
  const title = opts.title ?? 'SISO Prompts OS — Composable Super-Prompt Hub'
  const payload = JSON.stringify({
    domains: catalog.domains,
    missions: catalog.missions,
    bricks: catalog.bricks,
    leaderboard: leaderboard.missions,
    totalReceipts: leaderboard.totalReceipts,
  }).replaceAll('</script>', '<\\/script>')

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<style>
${embedded ? '' : STANDALONE_THEME_CSS}
${HUB_BASE_CSS}
</style>
</head>
<body>
<div class="wrap">
  <div class="stats">
    <div class="stat">
      <div class="stat-k">Super-Missions</div>
      <div class="stat-v" id="st-missions">${catalog.missions.length}</div>
      <div class="stat-sub">10 Theo + 6 SISO</div>
    </div>
    <div class="stat">
      <div class="stat-k">Composable Bricks</div>
      <div class="stat-v" id="st-bricks">${catalog.bricks.length}</div>
      <div class="stat-sub">5 orthogonal slots</div>
    </div>
    <div class="stat">
      <div class="stat-k">Domains</div>
      <div class="stat-v" id="st-domains">${catalog.domains.length}</div>
      <div class="stat-sub">perf · ci · evals · ui</div>
    </div>
    <div class="stat">
      <div class="stat-k">Run Receipts</div>
      <div class="stat-v" id="st-receipts">${leaderboard.totalReceipts}</div>
      <div class="stat-sub">ablation ratchet</div>
    </div>
  </div>

  <div class="tabs" role="tablist">
    <button class="tab active" data-tab="missions" type="button">1. Super-Missions (${catalog.missions.length})</button>
    <button class="tab" data-tab="composer" id="tab-composer" type="button">2. Live Mashup Composer</button>
    <button class="tab" data-tab="leaderboard" type="button">3. Proof Leaderboard (${leaderboard.totalReceipts})</button>
  </div>

  <div class="panel" id="view-missions">
    <div class="panel-head">
      <h2 class="panel-title">Domain Super-Missions (click 1 or mash multiple)</h2>
      <div class="toolbar">
        <span class="muted" id="sel-summary">1 selected</span>
        <button class="btn" id="btn-go-compose" type="button">Compose Selected →</button>
      </div>
    </div>
    <div class="pills" id="domain-pills"></div>
    <div class="grid" id="mission-grid"></div>
  </div>

  <div class="panel hidden" id="view-composer">
    <div class="panel-head">
      <h2 class="panel-title">Live Mashup Composer (5-Slot Brick Mixer)</h2>
      <div class="toolbar">
        <span class="meter" id="budget-meter">0 / 3600 chars · ~0 tok</span>
        <button class="btn ghost" id="btn-reset" type="button">Reset</button>
        <button class="btn" id="btn-copy" type="button">Copy Super-Prompt</button>
      </div>
    </div>
    <div class="composer-inputs">
      <div class="field"><label for="in-repo">Target Repo / Scope</label><input id="in-repo" value="acme-app" placeholder="e.g. acme-app or siso-agent-stack" /></div>
      <div class="field"><label for="in-goal">Concrete Mission Goal (optional)</label><input id="in-goal" placeholder="e.g. Cut startup latency and verify on DEV" /></div>
      <div class="field"><label for="in-walls">Hard Walls (comma-separated)</label><input id="in-walls" value="DEV only (prod frozen), Heavy runs off-laptop" /></div>
      <div class="field"><label for="in-cli">Equivalent CLI Command</label><input id="in-cli" readonly /></div>
    </div>
    <div class="slots" id="brick-slots"></div>
    <div class="out-box" id="composed-out"></div>
  </div>

  <div class="panel hidden" id="view-leaderboard">
    <div class="panel-head">
      <h2 class="panel-title">Eval &amp; Proof Leaderboard (siso how 13)</h2>
      <span class="muted">Log runs: <code>siso-prompt receipt --mission &lt;id&gt; --outcome win --delta "..." --baseline</code></span>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Mission</th><th>Status</th><th>Runs</th><th>Win Rate</th><th>PRs</th><th>Latest Delta</th></tr></thead>
        <tbody id="lb-body"></tbody>
      </table>
    </div>
  </div>
</div>
<script>
const DATA = ${payload};
${HUB_CLIENT_SCRIPT}
</script>
</body>
</html>`
}
