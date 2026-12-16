// Showcase components: pure functions from props to HTML strings with plain inline SVG. No chart library, no
// framework, no network. Every component that shows a number shows its unit; a comparison without a baseline is
// refused (throws), not drawn. Styling lives in deckCss(); components only emit classes.
import type { Brand, Palette } from '../src/brand.ts'

export type Better = 'lower' | 'higher'
export type BeforeAfter = { label: string; unit: string; before: number; after: number; better: Better; note?: string }
export type Kpi = { label: string; value: string | number; unit?: string; note?: string }
export type CardProps = {
  n: number
  badge: string
  title: string
  stat: BeforeAfter
  partner: string
  agents: string
  source: string
}
export type RankedProps = { title: string; unit: string; items: Array<{ label: string; value: number }>; source: string; note?: string }
export type SparkProps = { title: string; unit: string; points: Array<{ label: string; value: number }>; source: string; note?: string }
export type PhoneProps = { caption: string; title: string; src?: string; srcdoc?: string }

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = (s: unknown): string => String(s).replace(/[&<>"']/g, (c) => ESC[c])

export const fmt = (n: number, locale = 'en'): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: n !== 0 && Math.abs(n) < 10 ? 1 : 0 }).format(n)

const r1 = (n: number) => Math.round(n * 10) / 10

function need(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0

/** The change in words: "98% lower (better)", "up from zero (better)". */
export function deltaWords(s: BeforeAfter, locale = 'en'): string {
  const { before, after, better } = s
  if (before === after) return 'no change'
  const up = after > before
  const good = (better === 'higher') === up
  const verdict = good ? 'better' : 'worse'
  if (before === 0) return `up from zero to ${fmt(after, locale)} ${s.unit} (${verdict})`
  const pct = Math.abs(((after - before) / before) * 100)
  const pctTxt = pct >= 10 ? Math.round(pct).toString() : r1(pct).toString()
  return `${pctTxt}% ${up ? 'higher' : 'lower'} (${verdict})`
}

/** Same axis, same unit, baseline first. Throws when the baseline, the after value or the unit is missing. */
export function BeforeAfterBar(s: BeforeAfter, locale = 'en'): string {
  need(s && typeof s === 'object', 'BeforeAfterBar: props required')
  need(text(s.label), 'BeforeAfterBar: label required')
  need(finite(s.before), `BeforeAfterBar "${s.label}": refused, no baseline (before) value`)
  need(finite(s.after), `BeforeAfterBar "${s.label}": refused, no after value`)
  need(text(s.unit), `BeforeAfterBar "${s.label}": refused, no unit`)
  need(s.before >= 0 && s.after >= 0, `BeforeAfterBar "${s.label}": values must be >= 0 on a shared zero axis`)
  need(s.better === 'lower' || s.better === 'higher', `BeforeAfterBar "${s.label}": better must be lower|higher`)
  const max = Math.max(s.before, s.after) || 1
  const row = (cls: string, name: string, v: number) => {
    const w = r1(Math.max((v / max) * 100, v > 0 ? 0.8 : 0))
    return `<div class="ba-row ${cls}"><span class="ba-name">${name}</span><svg class="bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect class="track" x="0" y="0" width="100" height="10"/><rect class="fill" x="0" y="0" width="${w}" height="10"/></svg><span class="num">${esc(fmt(v, locale))}</span></div>`
  }
  const words = deltaWords(s, locale)
  const aria = `${s.label}: before ${fmt(s.before, locale)}, after ${fmt(s.after, locale)} ${s.unit}; ${words}`
  return `<figure class="ba" data-component="BeforeAfterBar" role="img" aria-label="${esc(aria)}">${row('before', 'Before', s.before)}${row('after', 'After', s.after)}<figcaption>${esc(s.label)}, ${esc(s.unit)}, same axis from zero: <strong>${esc(words)}</strong>${s.note ? `. ${esc(s.note)}` : ''}</figcaption></figure>`
}

/** Numbered one-point card: badge, Before→After headline stat, its bar, and the two "why" callouts. */
export function EditorialCard(p: CardProps, locale = 'en'): string {
  need(Number.isInteger(p.n) && p.n > 0, 'EditorialCard: n must be a positive integer')
  for (const k of ['badge', 'title', 'partner', 'agents', 'source'] as const) need(text(p[k]), `EditorialCard ${p.n}: ${k} required`)
  const bar = BeforeAfterBar(p.stat, locale) // throws first if the baseline is missing
  const s = p.stat
  return `<article class="card" data-component="EditorialCard" id="point-${p.n}"><div class="card-grid">
<header class="card-head"><span class="card-n" aria-label="Point ${p.n}">${String(p.n).padStart(2, '0')}</span><span class="badge">${esc(p.badge)}</span></header>
<h3 class="card-title">${esc(p.title)}</h3>
<p class="stat"><span class="stat-before">${esc(fmt(s.before, locale))}</span><span class="arrow" aria-label="to">→</span><span class="stat-after">${esc(fmt(s.after, locale))}</span><span class="stat-unit">${esc(s.unit)}</span></p>
${bar}
<div class="why">
<section class="why-partner"><h4>Why it matters to the partner</h4><p>${esc(p.partner)}</p></section>
<section class="why-agents"><h4>Why it supercharges agents</h4><p>${esc(p.agents)}</p></section>
</div>
<p class="src">Source: ${esc(p.source)}</p>
</div></article>`
}

/** Four metrics, one row. Exactly four, so the strip never reflows into an orphan. */
export function KpiStrip(items: Kpi[], locale = 'en'): string {
  need(Array.isArray(items) && items.length === 4, `KpiStrip: exactly 4 metrics, got ${items?.length ?? 0}`)
  const cells = items.map((k, i) => {
    need(text(k.label), `KpiStrip[${i}]: label required`)
    need(finite(k.value) || text(k.value), `KpiStrip[${i}]: value required`)
    const v = typeof k.value === 'number' ? fmt(k.value, locale) : k.value
    return `<div class="kpi"><dt>${esc(k.label)}</dt><dd><span class="kpi-v">${esc(v)}</span>${k.unit ? `<span class="kpi-u">${esc(k.unit)}</span>` : ''}${k.note ? `<small>${esc(k.note)}</small>` : ''}</dd></div>`
  })
  return `<dl class="kpis" data-component="KpiStrip">${cells.join('')}</dl>`
}

/** Horizontal bars, sorted high to low, one shared zero axis, the value printed on every bar. */
export function RankedBars(p: RankedProps, locale = 'en'): string {
  need(text(p.title), 'RankedBars: title required')
  need(text(p.unit), `RankedBars "${p.title}": refused, no unit`)
  need(text(p.source), `RankedBars "${p.title}": source required`)
  need(Array.isArray(p.items) && p.items.length >= 2, `RankedBars "${p.title}": 2+ items`)
  for (const it of p.items) need(text(it.label) && finite(it.value) && it.value >= 0, `RankedBars "${p.title}": bad item`)
  const items = [...p.items].sort((a, b) => b.value - a.value)
  const max = items[0].value || 1
  const rows = items.map((it, i) => {
    const w = r1(Math.max((it.value / max) * 100, it.value > 0 ? 0.8 : 0))
    return `<li class="rb-row${i === 0 ? ' top' : ''}"><span class="rb-label">${esc(it.label)}</span><svg class="bar" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect class="track" x="0" y="0" width="100" height="10"/><rect class="fill" x="0" y="0" width="${w}" height="10"/></svg><span class="num">${esc(fmt(it.value, locale))}</span></li>`
  })
  return `<figure class="chart ranked" data-component="RankedBars"><figcaption><h3>${esc(p.title)}</h3><span class="unit">${esc(p.unit)}</span></figcaption><ol>${rows.join('')}</ol>${p.note ? `<p class="note">${esc(p.note)}</p>` : ''}<p class="src">Source: ${esc(p.source)}</p></figure>`
}

/** A labelled trend line: first and last label, min, max and last value printed, so it is never decoration. */
export function Sparkline(p: SparkProps, locale = 'en'): string {
  need(text(p.title), 'Sparkline: title required')
  need(text(p.unit), `Sparkline "${p.title}": refused, no unit`)
  need(text(p.source), `Sparkline "${p.title}": source required`)
  need(Array.isArray(p.points) && p.points.length >= 2, `Sparkline "${p.title}": 2+ points`)
  for (const pt of p.points) need(text(pt.label) && finite(pt.value), `Sparkline "${p.title}": bad point`)
  const W = 320, H = 72, PAD = 6
  const vals = p.points.map((pt) => pt.value)
  const lo = Math.min(0, ...vals), hi = Math.max(...vals)
  const span = hi - lo || 1
  const x = (i: number) => r1(PAD + (i * (W - 2 * PAD)) / (vals.length - 1))
  const y = (v: number) => r1(H - PAD - ((v - lo) / span) * (H - 2 * PAD))
  const pts = vals.map((v, i) => `${x(i)},${y(v)}`).join(' ')
  const iMax = vals.indexOf(hi), last = vals.length - 1
  const svg = `<svg class="spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${p.title}: from ${fmt(vals[0], locale)} to ${fmt(vals[last], locale)} ${p.unit}, peak ${fmt(hi, locale)}`)}"><line class="axis" x1="${PAD}" y1="${y(lo)}" x2="${W - PAD}" y2="${y(lo)}"/><polyline class="line" points="${pts}"/><circle class="peak" cx="${x(iMax)}" cy="${y(hi)}" r="3.5"/><circle class="last" cx="${x(last)}" cy="${y(vals[last])}" r="3.5"/></svg>`
  const stats = `<dl class="spark-stats"><div><dt>Low</dt><dd>${esc(fmt(Math.min(...vals), locale))}</dd></div><div><dt>Peak</dt><dd>${esc(fmt(hi, locale))} <small>${esc(p.points[iMax].label)}</small></dd></div><div><dt>Last</dt><dd>${esc(fmt(vals[last], locale))} <small>${esc(p.points[last].label)}</small></dd></div></dl>`
  return `<figure class="chart sparkline" data-component="Sparkline"><figcaption><h3>${esc(p.title)}</h3><span class="unit">${esc(p.unit)}</span></figcaption>${svg}<div class="spark-ends"><span>${esc(p.points[0].label)}</span><span>${esc(p.points[last].label)}</span></div>${stats}${p.note ? `<p class="note">${esc(p.note)}</p>` : ''}<p class="src">Source: ${esc(p.source)}</p></figure>`
}

/** A 390x844 phone viewport: a live https page (the show-page URL) or a self-contained srcdoc. */
export function PhoneFrame(p: PhoneProps): string {
  need(text(p.caption) && text(p.title), 'PhoneFrame: caption and title required')
  need(Boolean(p.src) !== Boolean(p.srcdoc), 'PhoneFrame: give exactly one of src or srcdoc')
  if (p.src) need(/^https:\/\/[^\s"'<>]+$/.test(p.src), 'PhoneFrame: src must be an https URL')
  const body = p.src
    ? `src="${esc(p.src)}" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"`
    : `srcdoc="${esc(p.srcdoc)}" sandbox=""`
  return `<figure class="phone" data-component="PhoneFrame"><div class="phone-scroll"><div class="phone-shell"><iframe title="${esc(p.title)}" width="390" height="844" loading="lazy" ${body}></iframe></div></div><figcaption>${esc(p.caption)} <span class="unit">390 × 844</span></figcaption></figure>`
}

const vars = (p: Palette, scheme: 'light' | 'dark') =>
  `color-scheme:${scheme};--bg:${p.bg};--surface:${p.surface};--fg:${p.fg};--muted:${p.muted};--accent:${p.accent};--line:${p.line};`

/** All component CSS, scoped to .cyto-deck so a fragment can sit inside any host page. */
export function deckCss(b: Brand): string {
  const L = vars(b.colors.light, 'light'), D = vars(b.colors.dark, 'dark')
  return `.cyto-deck{${L}--r:${b.radius}px;--display:${b.fonts.display};--body:${b.fonts.body};
--s1:4px;--s2:8px;--s3:12px;--s4:16px;--s5:24px;--s6:32px;--s7:48px;--s8:64px;--s9:96px;
--t-1:0.8125rem;--t0:1rem;--t1:1.333rem;--t2:1.777rem;--t3:2.369rem;--t4:clamp(2.369rem,1.6rem + 3.2vw,4.209rem);
background:var(--bg);color:var(--fg);font:400 var(--t0)/1.6 var(--body);font-variant-numeric:lining-nums tabular-nums;
padding:clamp(var(--s5),5vw,var(--s9)) clamp(var(--s4),5vw,var(--s8));-webkit-font-smoothing:antialiased}
.cyto-deck:has(#cyto-t-dark:checked){${D}}
@media (prefers-color-scheme:dark){.cyto-deck:has(#cyto-t-auto:checked){${D}}}
.cyto-deck *{box-sizing:border-box}
.cyto-deck .wrap{max-width:72rem;margin:0 auto;display:grid;gap:var(--s8)}
.cyto-deck .wrap>*,.cyto-deck .live>*,.cyto-deck .charts>*,.cyto-deck .card-grid>*{min-width:0}
.cyto-deck h1,.cyto-deck h2,.cyto-deck h3,.cyto-deck h4{font-family:var(--display);font-weight:600;margin:0;text-wrap:balance}
.cyto-deck p{margin:0;max-width:65ch}
.cyto-deck .masthead{display:grid;gap:var(--s4)}
.cyto-deck .eyebrow{font-size:var(--t-1);letter-spacing:.12em;text-transform:uppercase;color:var(--muted);display:flex;gap:var(--s4);flex-wrap:wrap;align-items:center}
.cyto-deck .eyebrow b{color:var(--accent);font-weight:600}
.cyto-deck h1{font-size:var(--t4);line-height:1.05;letter-spacing:-.015em;max-width:18ch}
.cyto-deck .dek{font-size:var(--t1);line-height:1.45;color:var(--muted)}
.cyto-deck .for{font-size:var(--t-1);color:var(--muted)}
.cyto-deck .theme{border:0;margin:0 0 0 auto;padding:0;display:inline-flex;gap:0;font-size:var(--t-1)}
.cyto-deck .theme input{position:absolute;opacity:0;pointer-events:none}
.cyto-deck .theme label{padding:var(--s1) var(--s3);border:1px solid var(--line);cursor:pointer;color:var(--muted);letter-spacing:.04em;text-transform:none}
.cyto-deck .theme label+input+label{border-left:0}
.cyto-deck .theme label:first-of-type{border-radius:var(--r) 0 0 var(--r)}
.cyto-deck .theme label:last-of-type{border-radius:0 var(--r) var(--r) 0}
.cyto-deck .theme input:checked+label{background:var(--fg);color:var(--bg)}
.cyto-deck .theme input:focus-visible+label{outline:2px solid var(--accent);outline-offset:2px}
.cyto-deck .kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin:0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.cyto-deck .kpi{padding:var(--s5) var(--s4) var(--s5) 0;display:grid;gap:var(--s2);align-content:start}
.cyto-deck .kpi+.kpi{padding-left:var(--s4);border-left:1px solid var(--line)}
.cyto-deck .kpi dt{font-size:var(--t-1);color:var(--muted);letter-spacing:.02em}
.cyto-deck .kpi dd{margin:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--s1) var(--s2)}
.cyto-deck .kpi-v{font:600 var(--t3)/1 var(--display)}
.cyto-deck .kpi-u{color:var(--muted);font-size:var(--t-1)}
.cyto-deck .kpi small{flex-basis:100%;color:var(--muted);font-size:var(--t-1)}
.cyto-deck .points{display:grid;gap:var(--s6)}
.cyto-deck .section-h{font-size:var(--t2);display:flex;align-items:baseline;gap:var(--s4)}
.cyto-deck .section-h small{font:400 var(--t-1)/1 var(--body);color:var(--muted)}
.cyto-deck .card{container-type:inline-size;background:var(--surface);border:1px solid var(--line);border-radius:var(--r);padding:clamp(var(--s5),4vw,var(--s7));animation:cyto-in .6s cubic-bezier(.22,1,.36,1) both}
.cyto-deck .card:nth-child(2){animation-delay:.06s}.cyto-deck .card:nth-child(3){animation-delay:.12s}.cyto-deck .card:nth-child(n+4){animation-delay:.18s}
.cyto-deck .card-grid{display:grid;gap:var(--s5);grid-template-columns:minmax(0,1fr)}
.cyto-deck .card-head{display:flex;align-items:center;gap:var(--s4)}
.cyto-deck .card-n{font:600 var(--t2)/1 var(--display);color:var(--accent)}
.cyto-deck .badge{font-size:var(--t-1);letter-spacing:.08em;text-transform:uppercase;color:var(--muted);border:1px solid var(--line);border-radius:999px;padding:2px var(--s3)}
.cyto-deck .card-title{font-size:var(--t2);line-height:1.15;max-width:24ch}
.cyto-deck .stat{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--s2) var(--s3);font-family:var(--display);max-width:none}
.cyto-deck .stat-before{font-size:var(--t3);color:var(--muted);text-decoration:line-through;text-decoration-thickness:1px}
.cyto-deck .arrow{font-size:var(--t2);color:var(--muted)}
.cyto-deck .stat-after{font-size:clamp(var(--t3),2rem + 3vw,4.5rem);line-height:1;color:var(--fg);font-weight:600}
.cyto-deck .stat-unit{font:400 var(--t0)/1 var(--body);color:var(--muted)}
.cyto-deck .ba,.cyto-deck .chart{margin:0;display:grid;gap:var(--s2)}
.cyto-deck .ba-row,.cyto-deck .rb-row{display:grid;grid-template-columns:7.5rem minmax(0,1fr) 5rem;align-items:center;gap:var(--s3)}
.cyto-deck .ba-name,.cyto-deck .rb-label{font-size:var(--t-1);color:var(--muted)}
.cyto-deck .num{font-size:var(--t-1);text-align:right;font-weight:600}
.cyto-deck svg.bar{width:100%;height:12px;display:block}
.cyto-deck svg .track{fill:color-mix(in srgb,var(--line) 70%,transparent)}
.cyto-deck .before svg .fill{fill:var(--muted)}
.cyto-deck .after svg .fill,.cyto-deck .rb-row.top svg .fill{fill:var(--accent)}
.cyto-deck .rb-row svg .fill{fill:var(--muted)}
.cyto-deck .ba figcaption{font-size:var(--t-1);color:var(--muted);max-width:65ch}
.cyto-deck .ba figcaption strong{color:var(--fg);font-weight:600}
.cyto-deck .why{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--s3)}
.cyto-deck .why section{border-radius:var(--r);padding:var(--s4) var(--s5);display:grid;gap:var(--s2)}
.cyto-deck .why-partner{background:color-mix(in oklch,var(--accent) 7%,var(--surface));border:1px solid color-mix(in oklch,var(--accent) 22%,var(--line))}
.cyto-deck .why-agents{background:color-mix(in srgb,var(--fg) 4%,var(--surface));border:1px solid var(--line)}
.cyto-deck .why h4{font:600 var(--t-1)/1.3 var(--body);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.cyto-deck .src,.cyto-deck .note{font-size:var(--t-1);color:var(--muted)}
.cyto-deck .note{font-style:italic}
@container (min-width:44rem){
.cyto-deck .card-grid{grid-template-columns:minmax(0,5fr) minmax(0,6fr);column-gap:var(--s7);align-items:start}
.cyto-deck .card-head,.cyto-deck .card-title,.cyto-deck .stat,.cyto-deck .card-grid>.ba{grid-column:1}
.cyto-deck .why{grid-column:2;grid-row:1 / span 4}
.cyto-deck .card-grid>.src{grid-column:1 / -1}}
.cyto-deck .charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr));gap:var(--s7)}
.cyto-deck .chart figcaption{display:flex;align-items:baseline;justify-content:space-between;gap:var(--s3);border-bottom:1px solid var(--line);padding-bottom:var(--s2)}
.cyto-deck .chart h3{font-size:var(--t1)}
.cyto-deck .unit{font-size:var(--t-1);color:var(--muted);white-space:nowrap}
.cyto-deck .ranked ol{list-style:none;margin:var(--s2) 0 0;padding:0;display:grid;gap:var(--s3)}
.cyto-deck svg.spark{width:100%;height:auto;display:block;margin-top:var(--s3)}
.cyto-deck .spark .line{fill:none;stroke:var(--accent);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}.cyto-deck .spark .axis{stroke:var(--line);stroke-width:1}
.cyto-deck .spark .peak{fill:var(--surface);stroke:var(--accent);stroke-width:2}.cyto-deck .spark .last{fill:var(--accent)}
.cyto-deck .spark-ends{display:flex;justify-content:space-between;font-size:var(--t-1);color:var(--muted)}
.cyto-deck .spark-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--s3);margin:var(--s2) 0 0}
.cyto-deck .spark-stats dt{font-size:var(--t-1);color:var(--muted)}.cyto-deck .spark-stats dd{margin:0;font:600 var(--t1)/1.2 var(--display)}.cyto-deck .spark-stats small{font:400 var(--t-1)/1 var(--body);color:var(--muted)}
.cyto-deck .live{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr));gap:var(--s7);align-items:start}
.cyto-deck .phone{margin:0;display:grid;gap:var(--s3);justify-items:start}
.cyto-deck .phone-scroll{max-width:100%;overflow:auto}
.cyto-deck .phone-shell{width:calc(390px + 2 * var(--s3));padding:var(--s3);border:1px solid var(--line);border-radius:calc(var(--r) + 28px);background:var(--surface)}
.cyto-deck .phone iframe{display:block;width:390px;height:844px;border:1px solid var(--line);border-radius:28px;background:var(--bg)}.cyto-deck .phone figcaption{font-size:var(--t-1);color:var(--muted)}
.cyto-deck .checked{display:grid;gap:var(--s3)}
.cyto-deck .checked ul{margin:0;padding-left:1.1em;display:grid;gap:var(--s2);color:var(--muted);max-width:65ch}
.cyto-deck footer{border-top:1px solid var(--line);padding-top:var(--s5);display:grid;gap:var(--s2);font-size:var(--t-1);color:var(--muted)}
.cyto-deck footer ol{margin:0;padding-left:1.4em;display:grid;gap:var(--s1)}
.cyto-deck.compact{padding:var(--s4)}.cyto-deck.compact .wrap{gap:var(--s5)}.cyto-deck.compact h1{font-size:var(--t3)}
@media (max-width:40rem){.cyto-deck .kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.cyto-deck .kpi:nth-child(3){padding-left:0;border-left:0}.cyto-deck .kpi:nth-child(n+3){border-top:1px solid var(--line)}
.cyto-deck .ba-row,.cyto-deck .rb-row{grid-template-columns:5.5rem minmax(0,1fr) 4rem}}
@keyframes cyto-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.cyto-deck .card{animation:none}}`
}
