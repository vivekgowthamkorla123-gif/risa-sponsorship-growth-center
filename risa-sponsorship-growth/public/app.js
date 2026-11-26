/* Sponsorship Growth Center — frontend (vanilla JS, no build step)
 * Korla Vivek Gowtham · 22EC39039 · RISA Labs Growth APM (Challenge B)
 */
'use strict';
const G = { seed: null, records: [], state: null, snap: null, asOf: null, view: 'overview', llm: 'not-configured', storage: '', filters: { stage: '', campaign: '', owner: '', group: '', stale: false, q: '' }, taskFilter: { status: 'active', owner: '' }, scenario: { win_rate_multiplier: 1, p_collect_overdue: 0.6, p_collect_upcoming: 0.85 }, chat: { messages: [], pending: {} } };
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = Engine.inr, pct = Engine.pct;
const OWNERS = ['Riya Kapoor', 'Kabir Shah', 'Meera Iyer', 'Nisha Rao'];
const store = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } } };

// ---------------- data ----------------
async function api(path, body) {
  const r = await fetch('/api/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  let j = {}; try { j = await r.json(); } catch (e) { /* not json */ }
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}
async function load() {
  const j = await api('state');
  G.seed = j.seed; G.records = j.records; G.llm = j.llm; G.storage = j.storage; G.model = j.model;
  G.state = Engine.buildState(G.seed, G.records);
  const ev = G.state.dataset.event || {};
  const end = (ev.history_end || '').slice(0, 10);
  if (!G.asOf) G.asOf = store.get('asOf', end) || end;
  $('#asof').min = (ev.history_start || '').slice(0, 10); $('#asof').max = end;
  if (G.asOf > end) G.asOf = end;
  refresh();
}
function refresh() {
  G.snap = Engine.snapshot(G.state, G.asOf);
  $('#asof').value = G.asOf;
  const ev = G.snap.event || {};
  const d = G.snap.days_to_event;
  $('#event-line').innerHTML = `${esc(ev.event_name || '')} · festival ${esc((ev.event_starts_at || '').slice(0, 10))} → ${esc((ev.event_ends_at || '').slice(0, 10))} · <b>${d > 0 ? d + ' days to festival' : d === 0 ? 'festival day' : 'festival started ' + -d + ' days ago (pre-festival cash window closed)'}</b> · data: ${esc(G.snap.meta.name || '')}`;
  const pill = $('#status-pill');
  pill.textContent = `${G.storage === 'supabase' ? 'Supabase' : 'Local file'} storage · ${G.llm === 'gemini' ? 'Gemini ready' : 'Gemini key missing'}`;
  pill.className = 'pill' + (G.llm === 'gemini' ? '' : ' warn');
  $('#chat-model').textContent = G.llm === 'gemini' ? `${G.model} · grounded on live app data` : 'Set GEMINI_API_KEY on the server to enable';
  const quick = [['02-15', 'Mid-Feb'], ['03-15', 'Target revision'], ['04-11', 'Festival eve'], [null, 'Latest']];
  const yr = (ev.event_starts_at || '2025').slice(0, 4);
  $('#quick').innerHTML = quick.map(([md, l]) => { const v = md ? `${yr}-${md}` : (ev.history_end || '').slice(0, 10); return `<button class="btn small ${v === G.asOf ? 'gold' : ''}" data-asof="${v}">${l}</button>`; }).join('');
  render();
}
function setAsOf(v) { if (!v) return; G.asOf = v; store.set('asOf', v); refresh(); }
async function doAction(action, actor, asOfOverride) {
  try {
    const r = await api('action', { as_of: asOfOverride || G.asOf, action, actor: actor || 'user' });
    toast('Saved: ' + r.summaries.join('; '));
    await load();
    return r;
  } catch (e) { toast(e.message, true); throw e; }
}
function toast(msg, err) { const t = $('#toast'); t.textContent = msg; t.className = 'toast show' + (err ? ' err' : ''); clearTimeout(toast._t); toast._t = setTimeout(() => (t.className = 'toast'), 3800); }

// ---------------- charts (SVG, no library) ----------------
function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; }
const tickFmt = (v) => (Math.abs(v) >= 10 || Number.isInteger(v) ? Math.round(v) : Math.round(v * 10) / 10);
const COLORS = ['#2c6e5f', '#8a5cf6', '#c27c0e', '#2563eb', '#b23a3a', '#4f9c86'];
function lineChart(labels, series, opts = {}) {
  const W = 640, H = opts.h || 220, P = { l: 58, r: 12, t: 10, b: 28 };
  const all = series.flatMap((s) => s.values).concat(opts.hlines ? opts.hlines.map((h) => h.v) : []);
  const max = niceMax(Math.max(1, ...all) * 1.04); const n = labels.length;
  const x = (i) => P.l + (n <= 1 ? 0 : (i * (W - P.l - P.r)) / (n - 1)); const y = (v) => H - P.b - (v / max) * (H - P.t - P.b);
  const fmt = opts.fmt || tickFmt;
  let g = `<line class="axis" x1="${P.l}" y1="${H - P.b}" x2="${W - P.r}" y2="${H - P.b}"/>`;
  for (let k = 0; k <= 4; k++) { const v = (max / 4) * k; g += `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" stroke="#f0ede6"/><text x="${P.l - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`; }
  const step = Math.ceil(n / 8); labels.forEach((l, i) => { if (i % step === 0 || i === n - 1) g += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(l)}</text>`; });
  (opts.hlines || []).forEach((h) => { g += `<line x1="${P.l}" x2="${W - P.r}" y1="${y(h.v)}" y2="${y(h.v)}" stroke="${h.color || '#b23a3a'}" stroke-dasharray="5 4"/><text x="${W - P.r}" y="${y(h.v) - 5}" text-anchor="end" fill="${h.color || '#b23a3a'}">${esc(h.label)}</text>`; });
  series.forEach((s, si) => {
    const c = s.color || COLORS[si];
    const pts = s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    g += `<polyline fill="none" stroke="${c}" stroke-width="2.5" points="${pts}" ${s.dash ? 'stroke-dasharray="6 4"' : ''}/>`;
    s.values.forEach((v, i) => { g += `<circle cx="${x(i)}" cy="${y(v)}" r="3" fill="${c}"><title>${esc(s.name)} · ${esc(labels[i])}: ${fmt(v)}</title></circle>`; });
  });
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}">${g}</svg><div class="legend">${series.map((s, i) => `<span><i style="background:${s.color || COLORS[i]}"></i>${esc(s.name)}</span>`).join('')}</div></div>`;
}
function barChart(labels, series, opts = {}) {
  const W = 640, H = opts.h || 230, P = { l: 58, r: 10, t: 10, b: opts.rot ? 70 : 30 };
  const max = niceMax(Math.max(1, ...series.flatMap((s) => s.values)) * 1.04); const n = labels.length; const bw = (W - P.l - P.r) / n; const inner = (bw * 0.72) / series.length;
  const y = (v) => H - P.b - (v / max) * (H - P.t - P.b); const fmt = opts.fmt || tickFmt;
  let g = `<line class="axis" x1="${P.l}" y1="${H - P.b}" x2="${W - P.r}" y2="${H - P.b}"/>`;
  for (let k = 0; k <= 4; k++) { const v = (max / 4) * k; g += `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" stroke="#f0ede6"/><text x="${P.l - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`; }
  labels.forEach((l, i) => {
    const x0 = P.l + i * bw + bw * 0.14;
    series.forEach((s, si) => { const v = s.values[i] || 0; const c = (s.colors && s.colors[i]) || s.color || COLORS[si]; g += `<rect x="${x0 + si * inner}" y="${y(v)}" width="${inner - 2}" height="${Math.max(0, H - P.b - y(v))}" rx="3" fill="${c}"><title>${esc(l)} · ${esc(s.name)}: ${fmt(v)}</title></rect>`; });
    const cx = P.l + i * bw + bw / 2;
    g += opts.rot ? `<text transform="translate(${cx},${H - P.b + 12}) rotate(-28)" text-anchor="end">${esc(l)}</text>` : `<text x="${cx}" y="${H - 10}" text-anchor="middle">${esc(l)}</text>`;
  });
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}">${g}</svg>${series.length > 1 || opts.legend ? `<div class="legend">${(opts.legend || series.map((s, i) => [s.name, s.color || COLORS[i]])).map(([nm, c]) => `<span><i style="background:${c}"></i>${esc(nm)}</span>`).join('')}</div>` : ''}</div>`;
}
const shortInr = (v) => (v >= 1e5 ? (v / 1e5).toFixed(v >= 1e6 ? 0 : 1) + 'L' : v >= 1e3 ? Math.round(v / 1e3) + 'k' : Math.round(v));

// ---------------- shared UI bits ----------------
const stg = (s) => `<span class="st ${esc(s)}">${esc(String(s).replace(/_/g, ' '))}</span>`;
const kpi = (label, value, detail, cls, tag) => `<div class="kpi ${cls || ''}"><div class="l"><span>${label}</span>${tag ? `<span class="tag ${tag}">${{ src: 'SOURCE', sim: 'SIM', asm: 'ASSUMED', usr: 'USER' }[tag]}</span>` : ''}</div><div class="v">${value}</div><div class="d">${detail || ''}</div></div>`;
const brandLink = (name, id) => `<span class="brand-link" data-brand="${esc(id || name)}">${esc(name)}</span>`;
function campaignOptions(sel, includeAll) { const cms = Engine.campaignMetrics(G.snap); return (includeAll ? '<option value="">All campaigns</option>' : '') + cms.map((c) => `<option value="${c.sponsor_campaign_id}" ${c.sponsor_campaign_id === sel ? 'selected' : ''}>${c.sponsor_campaign_id} · ${esc(c.campaign_name)}</option>`).join(''); }
function ownerOptions(sel, includeAll) { return (includeAll ? '<option value="">All owners</option>' : '') + OWNERS.map((o) => `<option ${o === sel ? 'selected' : ''}>${o}</option>`).join(''); }

// ---------------- views ----------------
const instRow = (x) => `<tr><td>${esc(x.brand_name)}</td><td>${esc(x.installment)}</td><td>${esc(x.owner_name || '')}</td><td class="num">${inr(x.amount_inr)}</td><td>${esc(x.due_date)}</td><td class="num">${inr(x.paid_inr)}</td><td class="num">${x.outstanding_inr ? inr(x.outstanding_inr) : '—'}</td><td>${stg(x.status)}${x.days_overdue ? ` <span class="small muted">${x.days_overdue}d</span>` : ''}</td><td style="white-space:nowrap">${x.outstanding_inr ? `<button class="btn small" data-pay="${x.opportunity_id}" data-amt="${x.outstanding_inr}" data-inst="${x.installment}">₹ Receipt</button> <button class="btn small ghost" data-chase="${x.opportunity_id}">Chase task</button>` : ''}</td></tr>`;
const VIEWS = {
  overview() {
    const s = G.snap; const o = Engine.overview(s); const f = Engine.forecast(s); const fn = Engine.funnel(s); const ts = Engine.timeseries(s); const recs = Engine.recommendations(s); const cms = Engine.campaignMetrics(s).filter((c) => c.is_source_campaign);
    const t = o.confirmed_partnerships_goal;
    const maxF = Math.max(...fn.steps.map((x) => x.value), 1);
    return `
    <div class="kpis">
      ${kpi('Cash collected', inr(o.cash_collected_inr), `${pct(o.cash_collection_rate)} of ${inr(o.confirmed_cash_value_inr)} signed cash`, 'sim', 'sim')}
      ${kpi('Projected pre-festival cash', inr(f.projected_pre_event_cash_inr), s.days_to_event > 0 ? `+${inr(f.expected_from_receivables_inr)} receivables, +${inr(f.expected_from_open_pipeline_inr)} pipeline` : 'window closed — equals collected before festival', '', 'asm')}
      ${kpi('Confirmed partnerships', `${o.confirmed_partnerships}${t ? ' / ' + t : ''}`, t ? `${pct(o.confirmed_attainment, 0)} of ${esc(o.target_version)} · gap ${o.confirmed_gap}` : '', o.confirmed_attainment >= 1 ? 'good' : 'bad', 'src')}
      ${kpi('Confirmed value', inr(o.confirmed_value_inr), `cash ${inr(o.confirmed_cash_value_inr)} · in-kind ${inr(o.confirmed_in_kind_value_inr)}`, '', 'src')}
      ${kpi('Qualified brands', `${o.brands_qualified}${o.qualified_brands_goal ? ' / ' + o.qualified_brands_goal : ''}`, o.qualified_brands_goal ? pct(o.qualified_attainment, 0) + ' of goal' : '', o.qualified_attainment >= 1 ? 'good' : 'warn', 'src')}
      ${kpi('Overdue receivables', inr(o.receivable_overdue_inr), `${s.installments.filter((x) => x.status === 'overdue').length} installments past due`, o.receivable_overdue_inr ? 'bad' : 'good', 'sim')}
      ${kpi('Open pipeline', inr(o.open_pipeline_inr), `${o.open_opportunities} open · ${o.stale_open_opportunities} idle >${Engine.THRESHOLDS.stale_days}d`, o.stale_open_opportunities ? 'warn' : '', 'src')}
    </div>
    <div class="grid g2">
      <div class="card"><div class="card-h"><h2>Sponsor funnel (brand-level, de-duplicated)</h2><span class="muted small">prospects → conversations → proposals → signed → cash</span></div>
        ${fn.steps.map((x) => `<div class="funnel-row"><div>${esc(x.step)}</div><div class="funnel-bar"><div style="width:${Math.max(4, (x.value / maxF) * 100)}%">${x.value}</div></div><div class="small muted num">${x.conversion_from_previous == null ? '' : pct(x.conversion_from_previous, 0)}</div></div>`).join('')}
        <div class="small muted" style="margin-top:8px">Proposed value of proposals ${inr(fn.value.proposed_value_of_proposals_inr)} → confirmed ${inr(fn.value.confirmed_value_inr)} → cash ${inr(fn.value.cash_collected_inr)} <span class="tag sim">SIM</span></div>
      </div>
      <div class="card"><div class="card-h"><h2>Cumulative confirmed value vs cash collected</h2><span class="muted small">weekly · as of ${esc(s.as_of)}</span></div>
        ${ts.length ? lineChart(ts.map((w) => w.week_start.slice(5)), [{ name: 'Confirmed value (source)', values: ts.map((w) => w.cumulative_confirmed_value_inr) }, { name: 'Cash collected (simulated + user)', values: ts.map((w) => w.cumulative_cash_collected_inr), color: '#8a5cf6' }], { fmt: shortInr }) : '<div class="empty">No activity yet at this date</div>'}
      </div>
    </div>
    <div class="grid g2">
      <div class="card"><div class="card-h"><h2>What to do next</h2><span class="muted small">rule-based from live data · turn any into a task</span></div>
        ${recs.length ? recs.map((r, i) => `<div class="rec"><div class="ic ${r.type}">${{ scale: '↑', stop: '■', fix: '⚙', collect: '₹', unstick: '⏱', target: '◎' }[r.type] || '•'}</div><div class="grow"><div class="t">${esc(r.title)}</div><div class="e">${esc(r.evidence)}</div><div class="a">→ ${esc(r.action)}</div></div><button class="btn small" data-rec-task="${i}">+ Task</button></div>`).join('') : '<div class="empty">No signals yet.</div>'}
      </div>
      <div class="card"><div class="card-h"><h2>Campaign health</h2><a data-goto="campaigns" class="small">Manage campaigns →</a></div>
        <div class="tbl-wrap"><table><tr><th>Campaign</th><th>Group</th><th class="num">Brands</th><th class="num">Signed</th><th class="num">Value</th><th>Health</th></tr>
        ${cms.map((c) => `<tr><td>${esc(c.campaign_name)}</td><td class="${c.channel_group}">${c.channel_group}</td><td class="num">${c.brands_reached}</td><td class="num">${c.confirmed}</td><td class="num">${inr(c.confirmed_value_inr)}</td><td><span class="badge b-${c.health}" title="${esc(c.health_reason)}">${c.health}</span></td></tr>`).join('')}</table></div>
        <div class="small muted" style="margin-top:8px">Warm channels (introductions, inbound) produced <b>${cms.filter((c) => c.channel_group === 'warm').reduce((a, c) => a + c.confirmed, 0)}</b> of ${o.confirmed_partnerships} confirmed partnerships.</div>
      </div>
    </div>`;
  },

  campaigns() {
    const s = G.snap; const cms = Engine.campaignMetrics(s); const src = cms.filter((c) => c.is_source_campaign);
    return `
    <div class="card"><div class="card-h"><h2>Campaigns — performance, budget &amp; decision</h2><div><button class="btn gold" id="new-campaign">+ New campaign</button></div></div>
      <div class="tbl-wrap camp-tbl"><table>
      <tr><th>Campaign</th><th>Channel</th><th>Owner</th><th>Status</th><th class="num">Touches</th><th class="num">Brands reached</th><th class="num">Positive</th><th class="num">Meetings</th><th class="num">Qualified</th><th class="num">Opps</th><th class="num">Win (closed)</th><th class="num">Signed</th><th class="num">Confirmed ₹</th><th class="num">Cash ₹ <span class="tag sim">SIM</span></th><th class="num">Spend ₹ <span class="tag asm">ASM</span></th><th class="num">₹ per signed</th><th>Health</th><th></th></tr>
      ${cms.map((c) => `<tr>
        <td><b>${esc(c.campaign_name)}</b><div class="small muted">${c.sponsor_campaign_id}${c.is_source_campaign ? '' : ' · app plan'}</div></td>
        <td>${esc(c.channel || '')}<div class="small ${c.channel_group}">${c.channel_group}</div></td><td>${esc(c.owner_name || '')}</td><td>${stg(c.status)}</td>
        <td class="num">${c.touches}</td><td class="num">${c.brands_reached}</td><td class="num">${c.brands_positive}<div class="small muted">${pct(c.positive_rate, 0)}</div></td>
        <td class="num">${c.brands_meeting_held}<div class="small muted">${pct(c.meeting_rate, 0)}</div></td><td class="num">${c.brands_qualified}</td><td class="num">${c.opportunities}</td>
        <td class="num">${pct(c.win_rate_closed, 0)}</td><td class="num"><b>${c.confirmed}</b></td><td class="num">${inr(c.confirmed_value_inr)}</td><td class="num">${inr(c.cash_collected_inr)}</td>
        <td class="num">${inr(c.spend_inr)}<div class="small muted">of ${inr(c.budget_inr)}</div></td><td class="num">${c.cost_per_confirmed_inr == null ? (c.confirmed === 0 && c.spend_inr ? '∞' : '—') : inr(c.cost_per_confirmed_inr)}</td>
        <td><span class="badge b-${c.health}" title="${esc(c.health_reason)}">${c.health}</span></td>
        <td style="white-space:nowrap"><button class="btn small" data-edit-campaign="${c.sponsor_campaign_id}">Edit</button> <button class="btn small ghost" data-funnel="${c.sponsor_campaign_id}">Funnel</button></td></tr>${c.is_source_campaign ? `<tr class="sub-row"><td colspan="18" class="small muted">↳ ${esc(c.health_reason)}</td></tr>` : ''}`).join('')}
      </table></div>
      <div class="note" style="margin-top:10px">Decision rules: <b>SCALE</b> ≥${Engine.THRESHOLDS.scale.min_confirmed} signed and ≥${pct(Engine.THRESHOLDS.scale.min_win_rate, 0)} win rate on closed opps · <b>STOP</b> ≥${Engine.THRESHOLDS.stop.min_brands_reached} brands reached, ≥${Engine.THRESHOLDS.stop.min_closed_opps} closed opps and 0 signed · <b>FIX</b> ≥${Engine.THRESHOLDS.fix.min_meetings} meetings but 0 signed · otherwise <b>WATCH</b> (small sample). Spend/budget are team assumptions — the source has no spend data.</div>
    </div>
    <div class="grid g2">
      <div class="card"><h2>Confirmed value by campaign</h2>${barChart(src.map((c) => c.campaign_name.split(' ').slice(0, 2).join(' ')), [{ name: 'Confirmed value', values: src.map((c) => c.confirmed_value_inr), colors: src.map((c) => (c.channel_group === 'warm' ? '#2c6e5f' : '#b23a3a')) }], { fmt: shortInr, rot: true, legend: [['Warm channel', '#2c6e5f'], ['Cold channel', '#b23a3a']] })}</div>
      <div class="card"><h2>Brand conversion by campaign</h2>${barChart(src.map((c) => c.campaign_name.split(' ').slice(0, 2).join(' ')), [{ name: 'Brands reached', values: src.map((c) => c.brands_reached) }, { name: 'Meetings held', values: src.map((c) => c.brands_meeting_held), color: '#c27c0e' }, { name: 'Signed', values: src.map((c) => c.confirmed), color: '#8a5cf6' }], { rot: true })}</div>
    </div>
    <div id="campaign-funnel"></div>`;
  },

  pipeline() {
    const s = G.snap; const F = G.filters;
    let rows = s.opportunities.slice();
    if (F.stage) rows = rows.filter((o) => (F.stage === 'open' ? o.is_open : o.stage === F.stage));
    if (F.campaign) rows = rows.filter((o) => o.sponsor_campaign_id === F.campaign);
    if (F.owner) rows = rows.filter((o) => o.owner_name === F.owner);
    if (F.group) rows = rows.filter((o) => o.channel_group === F.group);
    if (F.stale) rows = rows.filter((o) => o.is_open && o.days_since_update > Engine.THRESHOLDS.stale_days);
    if (F.q) rows = rows.filter((o) => (o.opportunity_name + o.brand_name).toLowerCase().includes(F.q.toLowerCase()));
    rows.sort((a, b) => Engine.STAGES.indexOf(b.stage) - Engine.STAGES.indexOf(a.stage) || (b.proposed_value_inr || 0) - (a.proposed_value_inr || 0));
    const counts = {}; s.opportunities.forEach((o) => { counts[o.stage] = counts[o.stage] || { n: 0, v: 0 }; counts[o.stage].n++; counts[o.stage].v += o.stage === 'partner_confirmed' ? o.confirmed_value_inr : o.proposed_value_inr || 0; });
    const order = ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed', 'lost', 'withdrawn'];
    return `
    <div class="kpis">${order.map((st) => kpi(st.replace(/_/g, ' '), counts[st] ? counts[st].n : 0, inr(counts[st] ? counts[st].v : 0), st === 'partner_confirmed' ? 'good' : st === 'lost' || st === 'withdrawn' ? 'bad' : '')).join('')}</div>
    <div class="card"><div class="card-h"><h2>Opportunities (latest version ≤ ${esc(s.as_of)})</h2><button class="btn gold" id="new-opp">+ New opportunity</button></div>
      <div class="filters">
        <input type="text" id="f-q" placeholder="Search brand…" value="${esc(F.q)}"/>
        <select id="f-stage"><option value="">All stages</option><option value="open" ${F.stage === 'open' ? 'selected' : ''}>Open only</option>${order.map((x) => `<option value="${x}" ${F.stage === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
        <select id="f-campaign">${campaignOptions(F.campaign, true)}</select>
        <select id="f-owner">${ownerOptions(F.owner, true)}</select>
        <select id="f-group"><option value="">Warm + cold</option><option value="warm" ${F.group === 'warm' ? 'selected' : ''}>Warm</option><option value="cold" ${F.group === 'cold' ? 'selected' : ''}>Cold</option></select>
        <label class="small"><input type="checkbox" id="f-stale" ${F.stale ? 'checked' : ''}/> Stale only (&gt;${Engine.THRESHOLDS.stale_days}d idle)</label>
        <span class="muted small">${rows.length} shown</span>
      </div>
      <div class="tbl-wrap"><table><tr><th>Opportunity</th><th>Stage</th><th>Origin</th><th>Owner</th><th>Type</th><th class="num">Proposed</th><th class="num">Confirmed</th><th class="num">Cash rcvd</th><th class="num">Idle days</th><th></th></tr>
      ${rows.map((o) => `<tr><td>${brandLink(o.brand_name, o.brand_id)}<div class="small muted">${esc(o.opportunity_id)} · ${esc(o.industry || '')}${o.user_edited ? ' · <span class="tag usr">USER</span>' : ''}</div></td><td>${stg(o.stage)}</td><td>${esc(o.originating_campaign_name)}<div class="small ${o.channel_group}">${o.channel_group}</div></td><td>${esc(o.owner_name || '')}</td><td>${esc(o.support_type)}</td><td class="num">${inr(o.proposed_value_inr)}</td><td class="num">${o.confirmed_value_inr ? inr(o.confirmed_value_inr) : '—'}</td><td class="num">${o.cash_received_inr ? inr(o.cash_received_inr) : '—'}</td><td class="num" style="${o.is_open && o.days_since_update > Engine.THRESHOLDS.stale_days ? 'color:var(--stop);font-weight:600' : ''}">${o.is_open ? o.days_since_update : ''}</td><td style="white-space:nowrap"><button class="btn small" data-edit-opp="${o.opportunity_id}">Update</button>${o.stage === 'partner_confirmed' && o.support_type === 'cash' ? ` <button class="btn small" data-pay="${o.opportunity_id}">₹ Receipt</button>` : ''} <button class="btn small ghost" data-opp-task="${o.opportunity_id}">+ Task</button></td></tr>`).join('')}
      </table></div>
    </div>`;
  },

  cash() {
    const s = G.snap; const o = Engine.overview(s); const f = Engine.forecast(s, G.scenario); const inst = s.installments.slice().sort((a, b) => ({ overdue: 0, upcoming: 1, paid: 2 }[a.status] - { overdue: 0, upcoming: 1, paid: 2 }[b.status]) || b.outstanding_inr - a.outstanding_inr);
    const S = G.scenario;
    return `
    <div class="note" style="margin-bottom:12px"><b>Why this tab exists:</b> the challenge goal is <i>cash collected before the festival</i>, but the source data only has <i>confirmed_value_inr</i> (reported value, not bank receipt). Seed receipts are <span class="tag sim">SIMULATED</span>; record real receipts with “₹ Receipt”. Terms are an <span class="tag asm">ASSUMPTION</span> you can change.</div>
    <div class="kpis">
      ${kpi('Signed cash value', inr(o.confirmed_cash_value_inr), `${s.opportunities.filter((x) => x.stage === 'partner_confirmed' && x.support_type === 'cash').length} cash deals · in-kind ${inr(o.confirmed_in_kind_value_inr)} excluded`, '', 'src')}
      ${kpi('Cash collected', inr(o.cash_collected_inr), pct(o.cash_collection_rate) + ' collection rate', 'sim', 'sim')}
      ${kpi('Overdue', inr(o.receivable_overdue_inr), 'past due per terms', o.receivable_overdue_inr ? 'bad' : 'good', 'sim')}
      ${kpi('Upcoming receivables', inr(o.receivable_upcoming_inr), 'not yet due', '', 'asm')}
      ${kpi('Projected pre-festival cash', inr(f.projected_pre_event_cash_inr), 'with scenario below', 'good', 'asm')}
    </div>
    <div class="grid g2">
      <div class="card"><div class="card-h"><h2>Forecast scenario (what-if)</h2><button class="btn small" id="reset-scn">Reset</button></div>
        <div class="slider"><span>Win-rate multiplier on open deals</span><input type="range" min="0" max="2" step="0.1" value="${S.win_rate_multiplier}" data-scn="win_rate_multiplier"/><b>${S.win_rate_multiplier.toFixed(1)}×</b></div>
        <div class="slider"><span>P(collect overdue before festival)</span><input type="range" min="0" max="1" step="0.05" value="${S.p_collect_overdue}" data-scn="p_collect_overdue"/><b>${pct(S.p_collect_overdue, 0)}</b></div>
        <div class="slider"><span>P(collect upcoming before festival)</span><input type="range" min="0" max="1" step="0.05" value="${S.p_collect_upcoming}" data-scn="p_collect_upcoming"/><b>${pct(S.p_collect_upcoming, 0)}</b></div>
        <table style="margin-top:8px"><tr><td>Collected to date</td><td class="num">${inr(f.cash_collected_to_date_inr)}</td></tr><tr><td>+ Expected from receivables</td><td class="num">${inr(f.expected_from_receivables_inr)}</td></tr><tr><td>+ Expected from open pipeline</td><td class="num">${inr(f.expected_from_open_pipeline_inr)}</td></tr><tr><td><b>Projected cash before festival</b></td><td class="num"><b>${inr(f.projected_pre_event_cash_inr)}</b></td></tr></table>
        <details class="small muted" style="margin-top:8px"><summary>Assumptions</summary><ul>${f.assumptions.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></details>
      </div>
      <div class="card"><div class="card-h"><h2>Payment terms</h2><button class="btn small" id="edit-terms">Edit terms</button></div>
        <div class="kv"><div>Advance</div><div>${s.settings.advance_pct}% due ${s.settings.advance_due_days} days after confirmation</div><div>Balance due</div><div>${esc(s.settings.balance_due_date)} (or advance due date if later)</div><div>Festival starts</div><div>${esc((s.event.event_starts_at || '').slice(0, 16).replace('T', ' '))} IST</div></div>
        <h3 style="margin-top:14px">Open deals — expected pre-festival cash</h3>
        <div class="tbl-wrap"><table><tr><th>Deal</th><th>Stage</th><th class="num">Value</th><th class="num">P(win)</th><th class="num">Exp. cash</th></tr>${f.pipeline_detail.slice(0, 8).map((r) => `<tr><td>${esc(r.brand_name)} <span class="small ${r.channel_group}">${r.channel_group}</span></td><td>${stg(r.stage)}</td><td class="num">${inr(r.proposed_value_inr)}</td><td class="num" title="${esc(r.probability_basis)}">${pct(r.win_probability, 0)}</td><td class="num">${inr(r.expected_pre_event_cash_inr)}</td></tr>`).join('') || '<tr><td colspan=5 class="muted">No open deals</td></tr>'}</table></div>
      </div>
    </div>
    <div class="card"><div class="card-h"><h2>Receivables schedule</h2><span class="small muted">${inst.filter((x) => x.outstanding_inr > 0).length} unpaid of ${inst.length} installments</span></div>
      <div class="tbl-wrap"><table><tr><th>Sponsor</th><th>Installment</th><th>Owner</th><th class="num">Amount</th><th>Due</th><th class="num">Paid</th><th class="num">Outstanding</th><th>Status</th><th></th></tr>
      ${inst.filter((x) => x.outstanding_inr > 0).map(instRow).join('') || '<tr><td colspan=9 class="muted">Nothing outstanding 🎉</td></tr>'}
      </table></div>
      <details style="margin-top:8px"><summary class="small">Show ${inst.filter((x) => !x.outstanding_inr).length} paid installments</summary><div class="tbl-wrap"><table>${inst.filter((x) => !x.outstanding_inr).map(instRow).join('')}</table></div></details>
    </div>
    <div class="card"><div class="card-h"><h2>Payments received (≤ ${esc(s.as_of)})</h2><span class="small muted">${s.payments.length} receipts · ${inr(o.cash_collected_inr)}</span></div><details><summary class="small">Show receipts</summary><div class="tbl-wrap"><table><tr><th>Date</th><th>Sponsor</th><th>Installment</th><th class="num">Amount</th><th>Provenance</th></tr>${s.payments.slice().sort((a, b) => b.received_at.localeCompare(a.received_at)).map((p) => `<tr><td>${esc(p.received_at.slice(0, 10))}</td><td>${esc(p.brand_name)}</td><td>${esc(p.installment)}</td><td class="num">${inr(p.amount_inr)}</td><td>${p.simulated ? '<span class="tag sim">SIMULATED</span>' : '<span class="tag usr">USER</span>'}</td></tr>`).join('')}</table></div></details></div>`;
  },

  diagnose() {
    const s = G.snap; const bn = Engine.bottlenecks(s); const ts = Engine.timeseries(s); const wr = Engine.stageWinRates(s);
    const byOwner = Engine.breakdown(s, 'owner'); const byInd = Engine.breakdown(s, 'industry');
    const sc = bn.stage_conversion;
    return `
    <div class="grid g2">
      <div class="card"><h2>Where deals stall — stage conversion</h2>
        <div class="tbl-wrap"><table><tr><th>Step</th><th class="num">Warm</th><th class="num">Cold</th><th class="num">Stuck now (cold)</th></tr>
        ${Engine.STAGES.slice(0, 4).map((st, i) => { const w = sc.find((x) => x.from === st && x.channel_group === 'warm'); const c = sc.find((x) => x.from === st && x.channel_group === 'cold'); return `<tr><td>${st.replace(/_/g, ' ')} → ${Engine.STAGES[i + 1].replace(/_/g, ' ')}</td><td class="num">${w.advanced}/${w.reached} <span class="small muted">${pct(w.rate, 0)}</span></td><td class="num">${c.advanced}/${c.reached} <span class="small muted">${pct(c.rate, 0)}</span></td><td class="num">${c.currently_stuck} · ${inr(c.stuck_value_inr)}</td></tr>`; }).join('')}
        </table></div>
        <div class="small muted" style="margin-top:8px">P(signed | reached negotiating): warm ${pct(wr.warm.negotiating.p, 0)} (n=${wr.warm.negotiating.n}) vs cold ${pct(wr.cold.negotiating.p, 0)} (n=${wr.cold.negotiating.n}) among closed deals. Median sales cycle for signed deals: <b>${bn.sales_cycle_days_confirmed.median ?? '—'} days</b>.</div>
      </div>
      <div class="card"><h2>Time in stage before moving on (median days)</h2>
        ${barChart(Object.keys(bn.stage_dwell).filter((k) => Engine.OPEN.includes(k)), [{ name: 'Median days', values: Object.keys(bn.stage_dwell).filter((k) => Engine.OPEN.includes(k)).map((k) => bn.stage_dwell[k].median_days) }], { h: 200 })}
        <div class="small muted">Qualification outcome by channel group: ${Object.entries(bn.qualification_by_channel_group).map(([g, v]) => `<b>${g}</b> ${Object.entries(v).map(([k, n]) => `${k} ${n}`).join(', ')}`).join(' · ')}</div>
      </div>
    </div>
    <div class="card"><h2>Weekly activity</h2>${ts.length ? lineChart(ts.map((w) => w.week_start.slice(5)), [{ name: 'Root touches (outreach / intro / inbound)', values: ts.map((w) => w.touches) }, { name: 'Positive replies', values: ts.map((w) => w.positive_replies), color: '#c27c0e' }, { name: 'Meetings held', values: ts.map((w) => w.meetings_held), color: '#2563eb' }, { name: 'Confirmations', values: ts.map((w) => w.confirmations), color: '#8a5cf6' }], { h: 230 }) : '<div class="empty">No data</div>'}</div>
    <div class="card"><div class="card-h"><h2>Stale open deals (idle &gt; ${bn.stale_threshold_days} days)</h2><button class="btn small" id="bulk-stale-task" ${bn.stale_open_opportunities.length ? '' : 'disabled'}>Create close-or-kill task for top 5</button></div>
      <div class="tbl-wrap"><table><tr><th>Brand</th><th>Stage</th><th>Origin</th><th>Owner</th><th class="num">Value</th><th class="num">Idle days</th></tr>${bn.stale_open_opportunities.map((o) => `<tr><td>${brandLink(o.brand_name, o.brand_name)}</td><td>${stg(o.stage)}</td><td>${esc(o.originating_campaign_name)} <span class="small ${o.channel_group}">${o.channel_group}</span></td><td>${esc(o.owner_name)}</td><td class="num">${inr(o.proposed_value_inr)}</td><td class="num">${o.days_since_update}</td></tr>`).join('') || '<tr><td colspan=6 class="muted">None</td></tr>'}</table></div></div>
    <div class="grid g2">
      <div class="card"><h2>By owner</h2><table><tr><th>Owner</th><th class="num">Opps</th><th class="num">Open</th><th class="num">Signed</th><th class="num">Win</th><th class="num">Confirmed</th><th class="num">Stale</th></tr>${byOwner.map((r) => `<tr><td>${esc(r.owner)}</td><td class="num">${r.opportunities}</td><td class="num">${r.open}</td><td class="num">${r.confirmed}</td><td class="num">${pct(r.win_rate_closed, 0)}</td><td class="num">${inr(r.confirmed_value_inr)}</td><td class="num">${r.stale_open}</td></tr>`).join('')}</table></div>
      <div class="card"><h2>By industry</h2><table><tr><th>Industry</th><th class="num">Opps</th><th class="num">Signed</th><th class="num">Win</th><th class="num">Confirmed</th><th class="num">Open ₹</th></tr>${byInd.map((r) => `<tr><td>${esc(r.industry)}</td><td class="num">${r.opportunities}</td><td class="num">${r.confirmed}</td><td class="num">${pct(r.win_rate_closed, 0)}</td><td class="num">${inr(r.confirmed_value_inr)}</td><td class="num">${inr(r.open_pipeline_inr)}</td></tr>`).join('')}</table></div>
    </div>`;
  },

  tasks() {
    const s = G.snap; const F = G.taskFilter;
    let tasks = s.tasks.slice();
    if (F.status === 'active') tasks = tasks.filter((t) => !['done', 'cancelled'].includes(t.status)); else if (F.status) tasks = tasks.filter((t) => t.status === F.status);
    if (F.owner) tasks = tasks.filter((t) => t.owner_name === F.owner);
    tasks.sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority] - { high: 0, medium: 1, low: 2 }[b.priority]) || String(a.due_date).localeCompare(String(b.due_date)));
    const label = (t) => { if (!t.related_id) return ''; if (t.related_type === 'opportunity') { const o = s.oppById[t.related_id]; return o ? `opp · ${esc(o.brand_name)}` : esc(t.related_id); } if (t.related_type === 'campaign') { const c = Engine.campaignMetrics(s).find((x) => x.sponsor_campaign_id === t.related_id); return c ? `campaign · ${esc(c.campaign_name)}` : esc(t.related_id); } if (t.related_type === 'brand') { const b = s.brandById[t.related_id]; return b ? `brand · ${esc(b.brand_name)}` : esc(t.related_id); } return esc(t.related_id); };
    const all = s.tasks; const open = all.filter((t) => !['done', 'cancelled'].includes(t.status));
    return `
    <div class="kpis">${kpi('Open tasks', open.length, `${open.filter((t) => t.priority === 'high').length} high priority`)}${kpi('Overdue tasks', open.filter((t) => t.due_date && t.due_date < G.asOf).length, 'due before operating date', open.some((t) => t.due_date < G.asOf) ? 'bad' : 'good')}${kpi('Done', all.filter((t) => t.status === 'done').length, '')}${kpi('Created by copilot', all.filter((t) => String(t.created_by).includes('copilot')).length, 'after user confirmation', '', 'usr')}</div>
    <div class="card"><div class="card-h"><h2>Tasks</h2><button class="btn gold" id="new-task">+ New task</button></div>
      <div class="filters"><select id="t-status"><option value="active" ${F.status === 'active' ? 'selected' : ''}>Active</option><option value="" ${F.status === '' ? 'selected' : ''}>All</option>${['open', 'in_progress', 'blocked', 'done', 'cancelled'].map((x) => `<option ${F.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select><select id="t-owner">${ownerOptions(F.owner, true)}</select></div>
      <div class="tbl-wrap"><table><tr><th>Task</th><th>Owner</th><th>Priority</th><th>Due</th><th>Linked to</th><th>Status</th><th>By</th><th></th></tr>
      ${tasks.map((t) => `<tr><td><b>${esc(t.title)}</b>${t.notes ? `<div class="small muted">${esc(t.notes)}</div>` : ''}</td><td>${esc(t.owner_name)}</td><td>${stg(t.priority)}</td><td style="${t.due_date < G.asOf && !['done', 'cancelled'].includes(t.status) ? 'color:var(--stop);font-weight:600' : ''}">${esc(t.due_date)}</td><td class="small">${label(t)}</td>
      <td><select data-task-status="${t.task_id}">${['open', 'in_progress', 'blocked', 'done', 'cancelled'].map((x) => `<option ${x === t.status ? 'selected' : ''}>${x}</option>`).join('')}</select></td><td class="small muted">${esc(t.created_by || '')}</td><td><button class="btn small" data-edit-task="${t.task_id}">Edit</button></td></tr>`).join('') || '<tr><td colspan=8 class="empty">No tasks</td></tr>'}
      </table></div>
    </div>
    <div class="card"><h2>Change log (audit)</h2><div class="tbl-wrap"><table><tr><th>When</th><th>Operating date</th><th>Actor</th><th>Change</th></tr>${s.audit.slice().reverse().slice(0, 60).map((a) => `<tr><td class="small">${esc((a.at || '').slice(0, 19).replace('T', ' '))}</td><td class="small">${esc(a.operating_date || '')}</td><td class="small">${esc(a.actor)}</td><td>${esc(a.summary)}${a.reason ? `<div class="small muted">Reason: ${esc(a.reason)}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan=4 class="muted">No changes yet — edits from any tab or confirmed copilot actions appear here.</td></tr>'}</table></div></div>`;
  },

  data() {
    const s = G.snap; const sch = Engine.schema(s);
    return `
    <div class="grid g2">
      <div class="card"><h2>Dataset</h2>
        <div class="kv"><div>Active dataset</div><div><b>${esc(s.meta.name)}</b></div><div>Event</div><div>${esc(s.event.event_name)} · ${esc((s.event.event_starts_at || '').slice(0, 10))}</div><div>History</div><div>${esc((s.event.history_start || '').slice(0, 10))} → ${esc((s.event.history_end || '').slice(0, 10))}</div><div>Storage</div><div>${esc(G.storage)} · ${G.records.length} change records</div><div>Data-quality fixes</div><div>${s.data_issues.map((d) => `${d.table}: ${d.identical_duplicates_removed} identical import-retry rows removed`).join('<br>') || 'none needed'}</div></div>
        <h3 style="margin-top:16px">Import changed data (.xlsx, same sheet names)</h3>
        <div class="filters"><input type="file" id="imp-file" accept=".xlsx"/><label class="small"><input type="checkbox" id="imp-reset"/> also clear simulated payments &amp; seed tasks</label><button class="btn primary" id="imp-go">Import</button></div>
        <div class="small muted">Analytics and the copilot switch to the imported workbook immediately. Team edits made before the import on source tables are dropped; tasks/campaign plans are kept.</div>
        <h3 style="margin-top:16px">Reset</h3>
        <div class="filters"><button class="btn" id="reset-dataset">Revert to original dataset</button><button class="btn danger" id="reset-all">Reset ALL changes</button></div>
      </div>
      <div class="card"><h2>Provenance &amp; what the data cannot tell us</h2>
        <p><span class="tag src">SOURCE</span> brands, contacts, sponsor campaigns, interactions, qualification history, opportunities + history, targets, activations (Sponsor_Dataset.xlsx).</p>
        <p><span class="tag sim">SIMULATED</span> seed payment receipts (cash collected) — needed because the goal is cash, but the source has no receipts.</p>
        <p><span class="tag asm">ASSUMPTION</span> campaign budgets/spend, payment terms, forecast probabilities, decision thresholds.</p>
        <p><span class="tag usr">USER</span> anything edited in the app (stage changes, receipts, tasks, campaign status) — stored as append-only records.</p>
        <h3>Known data gaps</h3><ul class="small">${Engine.DATA_GAPS.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
      </div>
    </div>
    <div class="grid g2">
      <div class="card"><div class="card-h"><h2>Targets</h2><button class="btn small" id="set-target">New target version</button></div><table><tr><th>Effective</th><th>Version</th><th class="num">Qualified goal</th><th class="num">Confirmed goal</th></tr>${s.targets_history.map((t) => `<tr><td>${esc(t.effective_at.slice(0, 10))}</td><td>${esc(t.target_version)}</td><td class="num">${t.qualified_brands_goal}</td><td class="num">${t.confirmed_partnerships_goal}</td></tr>`).join('')}</table></div>
      <div class="card"><h2>Tables available to the copilot (as of ${esc(s.as_of)})</h2><table><tr><th>Table</th><th class="num">Rows</th><th>Fields</th></tr>${Object.entries(sch).map(([k, v]) => `<tr><td><b>${k}</b></td><td class="num">${v.rows}</td><td class="small muted">${esc(v.fields.slice(0, 14).join(', '))}${v.fields.length > 14 ? '…' : ''}</td></tr>`).join('')}</table></div>
    </div>`;
  },
};

function render() {
  $('#view-title').textContent = { overview: 'Overview', campaigns: 'Campaigns', pipeline: 'Pipeline', cash: 'Cash & Forecast', diagnose: 'Diagnose', tasks: 'Tasks & Change Log', data: 'Data' }[G.view];
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === G.view));
  $('#view').innerHTML = VIEWS[G.view]();
}

// ---------------- modal forms ----------------
function openForm(title, fields, onSubmit, submitLabel) {
  $('#modal').innerHTML = `<h2>${esc(title)}</h2><form id="mf">${fields.map((f) => `<div class="form-row"><label>${esc(f.label)}</label>${f.type === 'select' ? `<select name="${f.name}">${f.options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(v)}" ${String(v) === String(f.value) ? 'selected' : ''}>${esc(l)}</option>`; }).join('')}</select>` : f.type === 'textarea' ? `<textarea name="${f.name}" rows="3">${esc(f.value || '')}</textarea>` : f.type === 'html' ? f.html : `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value == null ? '' : f.value)}" ${f.step ? `step="${f.step}"` : ''}/>`}</div>`).join('')}<div class="modal-f"><button type="button" class="btn" id="mf-cancel">Cancel</button><button class="btn primary">${esc(submitLabel || 'Save')}</button></div></form>`;
  $('#modal-bg').classList.add('show');
  $('#mf-cancel').onclick = closeModal;
  $('#mf').onsubmit = async (e) => { e.preventDefault(); const data = Object.fromEntries(new FormData(e.target).entries()); Object.keys(data).forEach((k) => { if (data[k] === '') delete data[k]; }); try { await onSubmit(data); closeModal(); } catch (err) { /* toast shown */ } };
}
function closeModal() { $('#modal-bg').classList.remove('show'); }
const linkOpts = () => [['', '— none —'], ...Engine.campaignMetrics(G.snap).map((c) => ['campaign:' + c.sponsor_campaign_id, 'Campaign · ' + c.campaign_name]), ...G.snap.opportunities.map((o) => ['opportunity:' + o.opportunity_id, 'Opp · ' + o.brand_name + ' (' + o.stage + ')'])];
function taskForm(prefill = {}) {
  openForm('New task', [
    { name: 'title', label: 'Task', value: prefill.title },
    { name: 'owner_name', label: 'Owner', type: 'select', options: OWNERS, value: prefill.owner_name || OWNERS[0] },
    { name: 'priority', label: 'Priority', type: 'select', options: ['high', 'medium', 'low'], value: prefill.priority || 'medium' },
    { name: 'due_date', label: 'Due date', type: 'date', value: prefill.due_date || Engine.addDays(G.asOf, 3) },
    { name: 'link', label: 'Linked to', type: 'select', options: linkOpts(), value: prefill.link || '' },
    { name: 'notes', label: 'Notes / evidence', type: 'textarea', value: prefill.notes },
  ], (d) => { const [rt, rid] = (d.link || ':').split(':'); delete d.link; return doAction({ type: 'create_task', params: Object.assign(d, rt ? { related_type: rt, related_id: rid } : {}) }); }, 'Create task');
}
function oppForm(id) {
  const o = G.snap.oppById[id];
  openForm(`Update ${o.opportunity_name}`, [
    { type: 'html', label: 'Current', html: `<div>${stg(o.stage)} · proposed ${inr(o.proposed_value_inr)} · owner ${esc(o.owner_name)} · last change ${esc(o.last_update_at.slice(0, 10))}</div>` },
    { name: 'stage', label: 'New stage', type: 'select', options: ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed', 'lost', 'withdrawn'], value: o.stage },
    { name: 'proposed_value_inr', label: 'Proposed value (₹)', type: 'number', value: o.proposed_value_inr },
    { name: 'confirmed_value_inr', label: 'Confirmed value (₹, only if partner_confirmed — defaults to proposed)', type: 'number', value: o.confirmed_value_inr || '' },
    { name: 'owner_name', label: 'Owner', type: 'select', options: OWNERS, value: o.owner_name },
  ], (d) => doAction({ type: 'update_opportunity', params: Object.assign({ opportunity_id: id }, d) }), `Save as new version on ${G.asOf}`);
}
function payForm(id, amt, inst) {
  const o = G.snap.oppById[id];
  openForm(`Record receipt — ${o.brand_name}`, [
    { name: 'amount_inr', label: 'Amount (₹)', type: 'number', value: amt || '' },
    { name: 'received_at', label: 'Received on', type: 'date', value: G.asOf },
    { name: 'installment', label: 'Installment', type: 'select', options: ['advance', 'balance', 'full'], value: inst || 'balance' },
    { name: 'note', label: 'Note (UTR / reference)', type: 'text' },
  ], (d) => doAction({ type: 'record_payment', params: Object.assign({ opportunity_id: id }, d) }), 'Record receipt');
}
function campaignForm(id) {
  const c = Engine.campaignMetrics(G.snap).find((x) => x.sponsor_campaign_id === id);
  openForm(`Edit ${c.campaign_name}`, [
    { name: 'status', label: 'Status', type: 'select', options: ['planned', 'active', 'paused', 'scaling', 'stopped'], value: c.status },
    { name: 'owner_name', label: 'Owner', type: 'select', options: OWNERS, value: c.owner_name },
    { name: 'budget_inr', label: 'Budget (₹) — assumption', type: 'number', value: c.budget_inr },
    { name: 'spend_inr', label: 'Spend to date (₹) — assumption', type: 'number', value: c.spend_inr },
    { name: 'notes', label: 'Notes', type: 'textarea' },
  ], (d) => doAction({ type: 'update_campaign', params: Object.assign({ sponsor_campaign_id: id }, d) }));
}

// ---------------- brand drawer ----------------
function showBrand(ref) {
  const r = Engine.brandDetail(G.snap, ref)[0];
  if (!r) return toast('Brand not found at this date', true);
  const b = r.brand;
  $('#modal').innerHTML = `<h2>${esc(b.brand_name)} <span class="small muted">${esc(b.brand_id)} · ${esc(b.industry)} · owner ${esc(b.owner_name)}</span></h2>
    <div class="kv"><div>Qualification</div><div>${r.qualification_latest ? stg(r.qualification_latest.qualification_status) + ' ' + esc(r.qualification_latest.reason) : '—'}</div><div>Contacts</div><div>${r.contacts.map((c) => `${esc(c.contact_name)} (${esc(c.job_title)})`).join(', ')}</div></div>
    <h3 style="margin-top:12px">Opportunities</h3>${r.opportunities.map((o) => `<div>${stg(o.stage)} ${esc(o.opportunity_name)} · ${inr(o.proposed_value_inr)} · cash rcvd ${inr(o.cash_received_inr)}</div>`).join('') || '<div class="muted">None</div>'}
    <h3 style="margin-top:12px">Interaction timeline</h3><div class="tbl-wrap"><table>${r.interactions.map((i) => `<tr><td class="small">${esc(i.occurred_at.slice(0, 16).replace('T', ' '))}</td><td class="small">${esc(i.campaign_name)}</td><td>${esc(i.event_type)}${i.outcome ? ' · ' + esc(i.outcome) : ''}</td><td class="small muted">${esc(i.contact_name || '')}</td></tr>`).join('') || '<tr><td class="muted">None</td></tr>'}</table></div>
    <div class="modal-f"><button class="btn" id="b-ask">Ask copilot about this brand</button><button class="btn primary" id="b-close">Close</button></div>`;
  $('#modal-bg').classList.add('show');
  $('#b-close').onclick = closeModal;
  $('#b-ask').onclick = () => { closeModal(); openChat(); sendChat(`Give me a status summary of ${b.brand_name} and the single best next action.`); };
}

// ---------------- events ----------------
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-view],[data-asof],[data-goto],[data-rec-task],[data-edit-opp],[data-pay],[data-opp-task],[data-edit-campaign],[data-funnel],[data-chase],[data-edit-task],[data-brand],[data-confirm],[data-dismiss],[data-sugg]');
  if (!t) return;
  const d = t.dataset;
  if (d.view) { G.view = d.view; render(); window.scrollTo(0, 0); }
  else if (d.asof) setAsOf(d.asof);
  else if (d.goto) { G.view = d.goto; render(); }
  else if (d.recTask != null) { const r = Engine.recommendations(G.snap)[+d.recTask]; taskForm({ title: r.title, notes: `${r.evidence}\nAction: ${r.action}`, priority: 'high' }); }
  else if (d.editOpp) oppForm(d.editOpp);
  else if (d.pay) payForm(d.pay, d.amt, d.inst);
  else if (d.oppTask) { const o = G.snap.oppById[d.oppTask]; taskForm({ title: `Next step on ${o.brand_name} (${o.stage.replace(/_/g, ' ')})`, owner_name: o.owner_name, link: 'opportunity:' + o.opportunity_id }); }
  else if (d.chase) { const o = G.snap.oppById[d.chase]; taskForm({ title: `Chase payment from ${o.brand_name}`, owner_name: o.owner_name, priority: 'high', due_date: Engine.addDays(G.asOf, 1), link: 'opportunity:' + o.opportunity_id }); }
  else if (d.editCampaign) campaignForm(d.editCampaign);
  else if (d.funnel) { const fn = Engine.funnel(G.snap, d.funnel); const c = Engine.campaignMetrics(G.snap).find((x) => x.sponsor_campaign_id === d.funnel); const mx = Math.max(1, ...fn.steps.map((x) => x.value)); $('#campaign-funnel').innerHTML = `<div class="card"><h2>Funnel — ${esc(c.campaign_name)}</h2>${fn.steps.map((x) => `<div class="funnel-row"><div>${esc(x.step)}</div><div class="funnel-bar"><div style="width:${Math.max(4, (x.value / mx) * 100)}%">${x.value}</div></div><div class="small muted num">${x.conversion_from_previous == null ? '' : pct(x.conversion_from_previous, 0)}</div></div>`).join('')}</div>`; $('#campaign-funnel').scrollIntoView({ behavior: 'smooth' }); }
  else if (d.editTask) { const tk = G.snap.tasks.find((x) => x.task_id === d.editTask); openForm('Edit task', [{ name: 'title', label: 'Task', value: tk.title }, { name: 'owner_name', label: 'Owner', type: 'select', options: OWNERS, value: tk.owner_name }, { name: 'priority', label: 'Priority', type: 'select', options: ['high', 'medium', 'low'], value: tk.priority }, { name: 'due_date', label: 'Due', type: 'date', value: tk.due_date }, { name: 'status', label: 'Status', type: 'select', options: ['open', 'in_progress', 'blocked', 'done', 'cancelled'], value: tk.status }, { name: 'notes', label: 'Notes', type: 'textarea', value: tk.notes }], (x) => doAction({ type: 'update_task', params: Object.assign({ task_id: tk.task_id }, x) })); }
  else if (d.brand) showBrand(d.brand);
  else if (d.confirm) confirmAction(d.confirm);
  else if (d.dismiss) dismissAction(d.dismiss);
  else if (d.sugg) sendChat(d.sugg);
});
document.addEventListener('change', (e) => {
  const t = e.target; const F = G.filters;
  if (t.id === 'asof') setAsOf(t.value);
  else if (t.id === 'f-stage') { F.stage = t.value; render(); } else if (t.id === 'f-campaign') { F.campaign = t.value; render(); }
  else if (t.id === 'f-owner') { F.owner = t.value; render(); } else if (t.id === 'f-group') { F.group = t.value; render(); } else if (t.id === 'f-stale') { F.stale = t.checked; render(); }
  else if (t.id === 't-status') { G.taskFilter.status = t.value; render(); } else if (t.id === 't-owner') { G.taskFilter.owner = t.value; render(); }
  else if (t.dataset.taskStatus) doAction({ type: 'update_task', params: { task_id: t.dataset.taskStatus, status: t.value } });
});
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'f-q') { G.filters.q = t.value; clearTimeout(t._d); t._d = setTimeout(() => { render(); const el = $('#f-q'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); }, 250); }
  if (t.dataset.scn) { G.scenario[t.dataset.scn] = Number(t.value); render(); }
});
document.addEventListener('click', async (e) => {
  const id = e.target.id;
  if (id === 'new-task') taskForm();
  if (id === 'new-opp') openForm('New opportunity', [{ name: 'brand', label: 'Brand', type: 'select', options: G.snap.brands.map((b) => [b.brand_id, b.brand_name]).sort((a, b) => a[1].localeCompare(b[1])) }, { name: 'sponsor_campaign_id', label: 'Originating campaign', type: 'select', options: Engine.campaignMetrics(G.snap).map((c) => [c.sponsor_campaign_id, c.campaign_name]) }, { name: 'support_type', label: 'Type', type: 'select', options: ['cash', 'in_kind'] }, { name: 'proposed_value_inr', label: 'Proposed value (₹)', type: 'number' }, { name: 'owner_name', label: 'Owner', type: 'select', options: OWNERS }], (d) => doAction({ type: 'create_opportunity', params: d }), 'Create');
  if (id === 'new-campaign') openForm('New campaign', [{ name: 'campaign_name', label: 'Name' }, { name: 'channel', label: 'Channel', type: 'select', options: ['introduction', 'web_inbound', 'email', 'linkedin', 'event', 'pricing'] }, { name: 'objective', label: 'Objective' }, { name: 'audience', label: 'Audience' }, { name: 'owner_name', label: 'Owner', type: 'select', options: OWNERS }, { name: 'budget_inr', label: 'Budget (₹)', type: 'number' }, { name: 'status', label: 'Status', type: 'select', options: ['planned', 'active'] }], (d) => doAction({ type: 'create_campaign', params: d }), 'Create');
  if (id === 'edit-terms') { const st = G.snap.settings; openForm('Payment terms (assumption)', [{ name: 'advance_pct', label: 'Advance %', type: 'number', value: st.advance_pct }, { name: 'advance_due_days', label: 'Advance due (days after confirmation)', type: 'number', value: st.advance_due_days }, { name: 'balance_due_date', label: 'Balance due date', type: 'date', value: st.balance_due_date }], (d) => doAction({ type: 'update_settings', params: d })); }
  if (id === 'reset-scn') { G.scenario = { win_rate_multiplier: 1, p_collect_overdue: 0.6, p_collect_upcoming: 0.85 }; render(); }
  if (id === 'set-target') { const t = G.snap.target || {}; openForm('New target version', [{ name: 'target_version', label: 'Label', value: `Team update ${G.asOf}` }, { name: 'qualified_brands_goal', label: 'Qualified brands goal', type: 'number', value: t.qualified_brands_goal }, { name: 'confirmed_partnerships_goal', label: 'Confirmed partnerships goal', type: 'number', value: t.confirmed_partnerships_goal }], (d) => doAction({ type: 'set_target', params: d })); }
  if (id === 'bulk-stale-task') { const top = Engine.bottlenecks(G.snap).stale_open_opportunities.slice(0, 5); for (const o of top) await api('action', { as_of: G.asOf, action: { type: 'create_task', params: { title: `Close-or-kill: ${o.brand_name} (${o.stage.replace(/_/g, ' ')}, ${inr(o.proposed_value_inr)})`, owner_name: o.owner_name, priority: 'high', due_date: Engine.addDays(G.asOf, 2), related_type: 'opportunity', related_id: o.opportunity_id, notes: `Idle ${o.days_since_update} days; origin ${o.originating_campaign_name}` } } }); toast(`Created ${top.length} tasks`); await load(); }
  if (id === 'imp-go') { const f = $('#imp-file').files[0]; if (!f) return toast('Choose an .xlsx file first', true); const buf = await f.arrayBuffer(); let bin = ''; const bytes = new Uint8Array(buf); for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); try { const r = await api('import', { filename: f.name, base64: btoa(bin), reset_app_layer: $('#imp-reset').checked }); toast('Imported: ' + Object.entries(r.counts).map(([k, v]) => `${v} ${k}`).join(', ')); G.asOf = null; store.set('asOf', null); await load(); } catch (err) { toast(err.message, true); } }
  if (id === 'reset-dataset') { if (!confirm('Revert to the original dataset? Imported data will be removed.')) return; await api('reset', { scope: 'dataset' }); G.asOf = null; store.set('asOf', null); toast('Original dataset restored'); await load(); }
  if (id === 'reset-all') { if (!confirm('Delete ALL changes (edits, tasks you created, receipts, imports)? This cannot be undone.')) return; await api('reset', { scope: 'all' }); G.asOf = null; store.set('asOf', null); toast('All changes cleared'); await load(); }
});
$('#modal-bg').addEventListener('click', (e) => { if (e.target.id === 'modal-bg') closeModal(); });

// ---------------- AI copilot chat ----------------
const SUGGESTIONS = [
  'How far are we from the confirmed-partnership target, and what is the fastest way to close the gap?',
  'Which campaigns should we scale and which should we stop? Show the evidence.',
  'Where is the funnel leaking for cold channels?',
  'How much cash is overdue and who should chase whom?',
  'What was our confirmed value as of 1 March 2025?',
  'What ROI did sponsors get from activations?',
];
function md(text) {
  const lines = esc(text).split('\n'); let html = ''; let inList = null; let tbl = [];
  const inline = (s) => s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<i>$2</i>').replace(/`([^`]+)`/g, '<code>$1</code>');
  const flushTbl = () => { if (!tbl.length) return; const rows = tbl; html += '<div class="tbl-wrap"><table>' + rows.map((r, i) => { const cells = r.trim().replace(/^\||\|$/g, '').split('|'); return '<tr>' + cells.map((c) => (i === 0 ? `<th>${inline(c.trim())}</th>` : `<td>${inline(c.trim())}</td>`)).join('') + '</tr>'; }).join('') + '</table></div>'; tbl = []; };
  const closeList = () => { if (inList) { html += `</${inList}>`; inList = null; } };
  for (const raw of lines) {
    const l = raw.trimEnd();
    if (/^\s*\|.*\|\s*$/.test(l)) { closeList(); if (/^\s*\|?[\s:|-]+\|?\s*$/.test(l)) continue; tbl.push(l); continue; } else flushTbl();
    let m;
    if ((m = l.match(/^\s*[-*•]\s+(.*)/))) { if (inList !== 'ul') { closeList(); html += '<ul>'; inList = 'ul'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^\s*\d+[.)]\s+(.*)/))) { if (inList !== 'ol') { closeList(); html += '<ol>'; inList = 'ol'; } html += `<li>${inline(m[1])}</li>`; }
    else if ((m = l.match(/^#{1,4}\s+(.*)/))) { closeList(); html += `<p><b>${inline(m[1])}</b></p>`; }
    else if (l.trim() === '') closeList();
    else { closeList(); html += `<p>${inline(l)}</p>`; }
  }
  flushTbl(); closeList(); return html;
}
function renderChat() {
  const body = $('#chat-body');
  if (!G.chat.messages.length) body.innerHTML = `<div class="msg bot"><p><b>Hi! I'm your AI Growth Analyst.</b> I answer from the live Growth Center data at the operating date (<b>${esc(G.asOf)}</b>) — campaigns, pipeline, cash, targets and tasks — and I say so when the data can't answer.</p><p>I can also propose actions (tasks, stage changes, campaign status, receipts). Nothing changes until you click <b>Confirm</b>.</p></div>`;
  else body.innerHTML = G.chat.messages.map((m, idx) => {
    if (m.role === 'user') return `<div class="msg user">${esc(m.content)}</div>`;
    if (m.role === 'sys') return `<div class="msg sys">${esc(m.content)}</div>`;
    if (m.role === 'error') return `<div class="msg bot err">${esc(m.content)}</div>`;
    const acts = (m.actions || []).map((a) => { const st = G.chat.pending[a.key] || 'pending'; return `<div class="action-card"><div class="t">Proposed action · ${esc(a.type.replace(/_/g, ' '))}</div><div>${esc(a.summary)}</div>${a.reason ? `<div class="r">Why: ${esc(a.reason)}</div>` : ''}${st === 'pending' ? `<button class="btn primary small" data-confirm="${a.key}">Confirm</button> <button class="btn small" data-dismiss="${a.key}">Dismiss</button>` : st === 'done' ? '<div class="done">✓ Confirmed and saved</div>' : st === 'error' ? '<div class="x">Failed — see toast</div>' : '<div class="x">Dismissed</div>'}</div>`; }).join('');
    const trace = m.trace && m.trace.length ? `<details class="trace"><summary>Evidence: ${m.trace.length} data call${m.trace.length > 1 ? 's' : ''} · as of ${esc(m.as_of)}</summary>${m.trace.map((t) => `<code>${t.ok ? '✓' : '✗'} ${esc(t.tool)}(${esc(JSON.stringify(t.args))})${t.error ? ' → ' + esc(t.error) : ''}</code>`).join('')}</details>` : '';
    return `<div class="msg bot" data-idx="${idx}">${md(m.content)}${acts}${trace}</div>`;
  }).join('');
  if (G.chat.busy) body.innerHTML += '<div class="typing">Analysing live data…</div>';
  body.scrollTop = body.scrollHeight;
  $('#chat-sugg').innerHTML = G.chat.messages.length ? '' : SUGGESTIONS.map((s) => `<button data-sugg="${esc(s)}">${esc(s)}</button>`).join('');
  store.set('chat', { messages: G.chat.messages, pending: G.chat.pending });
}
async function sendChat(text) {
  text = (text || '').trim(); if (!text || G.chat.busy) return;
  G.chat.messages.push({ role: 'user', content: text }); G.chat.busy = true; renderChat();
  const history = G.chat.messages.filter((m) => m.role === 'user' || m.role === 'assistant' || m.role === 'sys').map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.role === 'sys' ? `[App note: ${m.content}]` : m.content }));
  try {
    const r = await api('chat', { messages: history, as_of: G.asOf });
    const actions = (r.pending_actions || []).map((a) => Object.assign({ key: a.id + '-' + Date.now() + Math.random().toString(36).slice(2, 6) }, a));
    actions.forEach((a) => (G.chat.pending[a.key] = 'pending'));
    G.chat.messages.push({ role: 'assistant', content: r.reply, actions, trace: r.trace, as_of: r.as_of });
  } catch (e) { G.chat.messages.push({ role: 'error', content: e.message }); }
  G.chat.busy = false; renderChat();
}
function findAction(key) { for (const m of G.chat.messages) for (const a of m.actions || []) if (a.key === key) return a; return null; }
async function confirmAction(key) {
  const a = findAction(key); if (!a) return;
  try {
    await doAction({ type: a.type, params: a.params, reason: a.reason }, 'copilot', a.operating_date);
    G.chat.pending[key] = 'done';
    G.chat.messages.push({ role: 'sys', content: `User confirmed: ${a.summary}` });
  } catch (e) { G.chat.pending[key] = 'error'; }
  renderChat();
}
function dismissAction(key) { const a = findAction(key); G.chat.pending[key] = 'dismissed'; if (a) G.chat.messages.push({ role: 'sys', content: `User dismissed: ${a.summary}` }); renderChat(); }
function openChat() { $('#chat').classList.add('open'); store.set('chatOpen', true); renderChat(); setTimeout(() => $('#chat-input').focus(), 200); }
$('#chat-toggle').onclick = () => { if ($('#chat').classList.contains('open')) { $('#chat').classList.remove('open'); store.set('chatOpen', false); } else openChat(); };
$('#chat-close').onclick = () => { $('#chat').classList.remove('open'); store.set('chatOpen', false); };
$('#chat-clear').onclick = () => { G.chat = { messages: [], pending: {} }; renderChat(); };
$('#chat-form').onsubmit = (e) => { e.preventDefault(); const v = $('#chat-input').value; $('#chat-input').value = ''; sendChat(v); };
$('#chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chat-form').requestSubmit(); } });

// ---------------- boot ----------------
(async function boot() {
  const saved = store.get('chat', null); if (saved && saved.messages) { G.chat.messages = saved.messages; G.chat.pending = saved.pending || {}; }
  try { await load(); } catch (e) { $('#view').innerHTML = `<div class="card"><h2>Could not load data</h2><p>${esc(e.message)}</p><p class="muted">Start the API with <code>node server.js</code> (local) or check the Vercel function logs.</p></div>`; }
  if (store.get('chatOpen', window.innerWidth > 1280)) openChat(); else renderChat();
})();
