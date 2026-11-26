// Embedded AI Growth Analyst & Copilot (Google Gemini, function calling).
// The model never sees a pre-written answer: it must call tools that run the analytics
// engine over the CURRENT stored data (source dataset + team edits) at the requested
// as-of date. Write actions are only *proposed*; the UI asks the human to confirm.
'use strict';
const E = require('../public/engine');
const A = require('./actions');

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const FALLBACKS = (process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite,gemini-3.1-flash-lite').split(',').map((m) => m.trim()).filter(Boolean);
const RAW_KEY = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
const KEY = /your-google-ai-studio-key/i.test(RAW_KEY) ? '' : RAW_KEY; // placeholder = not configured
const MAX_TOOL_ROUNDS = 8;

const S = (description, extra) => Object.assign({ type: 'STRING', description }, extra || {});
const N = (description) => ({ type: 'NUMBER', description });
const ASOF = S('Snapshot date YYYY-MM-DD (end of day IST). Omit to use the operating date selected in the app.');

const TOOLS = [
  { name: 'get_overview', description: 'Headline KPIs at a date: brands reached, replies, meetings, qualified vs goal, opportunities by stage, confirmed partnerships vs goal, confirmed value (cash vs in-kind), cash collected, receivables, open pipeline, days to event, provenance.', parameters: { type: 'OBJECT', properties: { as_of: ASOF } } },
  { name: 'get_funnel', description: 'Brand-level acquisition funnel (reached → replied → positive → conversation held → qualified → proposal → signed → cash received) with step conversion rates, overall or for one campaign.', parameters: { type: 'OBJECT', properties: { as_of: ASOF, campaign: S('Campaign id (SC01) or name. Omit for all campaigns.') } } },
  { name: 'get_campaign_metrics', description: 'Per-campaign KPIs: touches, brands reached, positive/meeting/qualification rates, opportunities, win rate of closed opps, confirmed value, cash collected, open pipeline, assumed budget/spend, cost per meeting/confirmed, health flag (SCALE/FIX/STOP/WATCH/PLANNED) with reason, status.', parameters: { type: 'OBJECT', properties: { as_of: ASOF, campaign: S('Optional campaign id or name to return one campaign.') } } },
  { name: 'get_breakdown', description: 'Opportunity performance split by a dimension: owner, industry, channel_group (warm vs cold) or channel.', parameters: { type: 'OBJECT', properties: { as_of: ASOF, dimension: S('owner | industry | channel_group | channel', { enum: ['owner', 'industry', 'channel_group', 'channel'] }) }, required: ['dimension'] } },
  { name: 'get_bottlenecks', description: 'Diagnose where deals get stuck: stage-to-stage conversion by warm/cold channel group, stuck deal counts and value, median days in each stage, sales-cycle length, stale open deals list, qualification outcome by channel group.', parameters: { type: 'OBJECT', properties: { as_of: ASOF } } },
  { name: 'get_cash_status', description: 'Cash collection status: confirmed cash value, cash collected, collection rate, receivable schedule per sponsor (advance/balance, due date, overdue days), payments list. Payments in the seed are SIMULATED.', parameters: { type: 'OBJECT', properties: { as_of: ASOF, only_outstanding: { type: 'BOOLEAN', description: 'Return only unpaid installments' } } } },
  { name: 'get_forecast', description: 'Projected sponsorship cash collected before the festival = collected + expected receivables + probability-weighted open pipeline. Accepts scenario overrides for what-if analysis. Returns assumptions and per-deal detail.', parameters: { type: 'OBJECT', properties: { as_of: ASOF, win_rate_multiplier: N('Scenario: multiply historical win probabilities, e.g. 1.2'), p_collect_overdue: N('Scenario: probability overdue installments are collected before the event (default 0.6)'), p_collect_upcoming: N('Scenario: probability upcoming pre-event installments are collected (default 0.85)') } } },
  { name: 'get_timeseries', description: 'Weekly trend (Monday weeks, IST): touches, positive replies, meetings held, confirmations, confirmed value, cash collected and cumulative totals.', parameters: { type: 'OBJECT', properties: { as_of: ASOF } } },
  { name: 'get_brand_details', description: 'Everything about one brand: contacts, interaction timeline, qualification history, opportunities, payments, receivables, activations.', parameters: { type: 'OBJECT', properties: { brand: S('Brand name or brand_id (partial names allowed)'), as_of: ASOF }, required: ['brand'] } },
  { name: 'query_data', description: 'Flexible query over any table for questions the other tools do not cover. Tables: brands, contacts, interactions, qualification_latest, qualification_history, opportunities (latest state + derived fields), opportunity_history, payments, installments, campaigns (metrics), tasks, activations, targets. Use get_schema first if unsure of field names. Supports filters, group_by (field or field:week / field:month / field:day for dates) and aggregations (count, count_distinct, sum, avg, min, max, median).', parameters: { type: 'OBJECT', properties: {
    table: S('Table name'), as_of: ASOF,
    filters: { type: 'ARRAY', items: { type: 'OBJECT', properties: { field: S('Field name'), op: S('eq|neq|gt|gte|lt|lte|contains|in|not_in|is_null|not_null'), value: S('Value (numbers and YYYY-MM-DD dates as text; comma-separated for in/not_in)') }, required: ['field', 'op'] } },
    group_by: { type: 'ARRAY', items: S('field or date_field:week|month|day') },
    aggregations: { type: 'ARRAY', items: { type: 'OBJECT', properties: { op: S('count|count_distinct|sum|avg|min|max|median'), field: S('Field to aggregate (omit for count)') }, required: ['op'] } },
    fields: { type: 'ARRAY', items: S('Field to return for row listings') },
    sort_by: S('Field (or aggregate name like sum_confirmed_value_inr) to sort by'), sort_desc: { type: 'BOOLEAN', description: 'Sort descending' }, limit: N('Max rows/groups (default 25 rows / 100 groups)'),
  }, required: ['table'] } },
  { name: 'get_schema', description: 'Tables, fields and row counts available at the date; data provenance (source vs simulated vs assumption); known data gaps the data CANNOT answer; decision thresholds; target versions; data-quality fixes applied (deduplication).', parameters: { type: 'OBJECT', properties: { as_of: ASOF } } },
  { name: 'get_recommendations', description: 'Rule-based diagnosis of what to scale, fix, stop, collect or unstick, each with its evidence. Use as a starting point, then verify with other tools.', parameters: { type: 'OBJECT', properties: { as_of: ASOF } } },
  { name: 'list_tasks', description: 'Execution tasks in the management tool with owner, status, priority, due date and linked campaign/opportunity/brand.', parameters: { type: 'OBJECT', properties: { status: S('open|in_progress|blocked|done|cancelled'), owner: S('Owner name') } } },
  { name: 'calculate', description: 'Evaluate an arithmetic expression exactly (+ - * / % parentheses). Use for any arithmetic in your answer instead of mental math.', parameters: { type: 'OBJECT', properties: { expression: S('e.g. (2240000-2000000)/2240000*100') }, required: ['expression'] } },
  // ----- execution (proposal only) -----
  { name: 'propose_create_task', description: 'PROPOSE a new task in the management tool. Not executed until the user clicks Confirm.', parameters: { type: 'OBJECT', properties: { title: S('Clear, actionable task title'), owner_name: S('Team member: Riya Kapoor, Kabir Shah, Meera Iyer or Nisha Rao'), due_date: S('YYYY-MM-DD'), priority: S('high|medium|low'), related_type: S('campaign|opportunity|brand'), related_id: S('Id or name of the linked record'), notes: S('Why / evidence'), reason: S('One-line reason shown to the user') }, required: ['title', 'reason'] } },
  { name: 'propose_update_task', description: 'PROPOSE changing a task (status, owner, due date, priority). Not executed until confirmed.', parameters: { type: 'OBJECT', properties: { task_id: S('Task id'), status: S('open|in_progress|blocked|done|cancelled'), owner_name: S('New owner'), due_date: S('YYYY-MM-DD'), priority: S('high|medium|low'), reason: S('Reason') }, required: ['task_id', 'reason'] } },
  { name: 'propose_update_opportunity', description: 'PROPOSE moving an opportunity to a new stage or changing its value/owner (appends a new history version). Not executed until confirmed.', parameters: { type: 'OBJECT', properties: { opportunity_id: S('Opportunity id, name or brand name'), stage: S('prospecting|contacted|proposal_sent|negotiating|partner_confirmed|lost|withdrawn'), proposed_value_inr: N('New proposed value in INR'), confirmed_value_inr: N('Confirmed value in INR (only for partner_confirmed)'), owner_name: S('New owner'), reason: S('Reason') }, required: ['opportunity_id', 'reason'] } },
  { name: 'propose_update_campaign', description: 'PROPOSE changing a campaign status (planned|active|paused|scaling|stopped), owner, budget or spend. Not executed until confirmed.', parameters: { type: 'OBJECT', properties: { campaign: S('Campaign id or name'), status: S('planned|active|paused|scaling|stopped'), budget_inr: N('New budget INR'), spend_inr: N('Actual spend INR'), owner_name: S('Owner'), reason: S('Reason') }, required: ['campaign', 'reason'] } },
  { name: 'propose_record_payment', description: 'PROPOSE recording a cash receipt against an opportunity. Not executed until confirmed.', parameters: { type: 'OBJECT', properties: { opportunity_id: S('Opportunity id, name or brand'), amount_inr: N('Amount received INR'), received_at: S('YYYY-MM-DD'), installment: S('advance|balance|full'), reason: S('Reason') }, required: ['opportunity_id', 'amount_inr', 'reason'] } },
];

function compact(obj, max = 24000) {
  let s = JSON.stringify(obj, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 10000) / 10000 : v));
  if (s.length <= max) return JSON.parse(s);
  return { truncated: true, note: `Result too large (${s.length} chars); showing the first part. Narrow the query (filters/limit/group_by).`, partial: s.slice(0, max) };
}

function safeCalc(expr) {
  const e = String(expr).replace(/,/g, '').replace(/₹/g, '');
  if (!/^[\d\s+\-*/().%]+$/.test(e)) return { error: 'Only numbers and + - * / % ( ) are allowed' };
  try { const v = Function(`"use strict"; return (${e});`)(); return { expression: expr, result: Math.round(v * 1e6) / 1e6 }; } catch (err) { return { error: 'Invalid expression' }; }
}

function makeExecutor(state, defaultAsOf, pending) {
  const snaps = {};
  const snapAt = (d) => {
    const asOf = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : defaultAsOf;
    return (snaps[asOf] = snaps[asOf] || E.snapshot(state, asOf));
  };
  const camp = (snap, ref) => { if (!ref) return null; const c = A.resolveCampaign(snap, ref); if (!c) throw new Error(`Campaign "${ref}" not found. Campaigns: ${E.campaignMetrics(snap).map((x) => `${x.sponsor_campaign_id} ${x.campaign_name}`).join('; ')}`); return c; };
  const propose = (type, params, reason) => {
    const snap = snapAt(defaultAsOf);
    const { summary } = A.plan(state, snap, { type, params }, 'copilot'); // dry-run validation (throws on bad input)
    const id = 'ACT' + (pending.length + 1);
    pending.push({ id, type, params, reason, summary, operating_date: snap.as_of });
    return { status: 'PENDING_USER_CONFIRMATION', action_id: id, summary, note: 'Not executed. Tell the user to review and click Confirm on the action card.' };
  };
  const strip = ({ reason, ...rest }) => rest;
  return function exec(name, args) {
    args = args || {};
    const snap = snapAt(args.as_of);
    switch (name) {
      case 'get_overview': return E.overview(snap);
      case 'get_funnel': { const c = camp(snap, args.campaign); return Object.assign({ as_of: snap.as_of }, E.funnel(snap, c && c.sponsor_campaign_id), c ? { campaign_name: c.campaign_name } : {}); }
      case 'get_campaign_metrics': { const all = E.campaignMetrics(snap); const c = camp(snap, args.campaign); return { as_of: snap.as_of, campaigns: c ? all.filter((x) => x.sponsor_campaign_id === c.sponsor_campaign_id) : all, thresholds: E.THRESHOLDS, note: 'budget/spend are team assumptions, not source data' }; }
      case 'get_breakdown': return { as_of: snap.as_of, dimension: args.dimension, rows: E.breakdown(snap, args.dimension) };
      case 'get_bottlenecks': return Object.assign({ as_of: snap.as_of }, E.bottlenecks(snap));
      case 'get_cash_status': { const o = E.overview(snap); const inst = args.only_outstanding ? snap.installments.filter((x) => x.outstanding_inr > 0) : snap.installments; return { as_of: snap.as_of, provenance: 'Seed payments are SIMULATED (source data has no bank receipts); team-recorded payments have simulated=false.', payment_terms: snap.settings, confirmed_cash_value_inr: o.confirmed_cash_value_inr, confirmed_in_kind_value_inr: o.confirmed_in_kind_value_inr, cash_collected_inr: o.cash_collected_inr, collection_rate: o.cash_collection_rate, overdue_inr: o.receivable_overdue_inr, upcoming_inr: o.receivable_upcoming_inr, installments: inst, payments: snap.payments.map((p) => ({ payment_id: p.payment_id, brand_name: p.brand_name, opportunity_id: p.opportunity_id, amount_inr: p.amount_inr, received_at: p.received_at, installment: p.installment, simulated: p.simulated })) }; }
      case 'get_forecast': return E.forecast(snap, { win_rate_multiplier: args.win_rate_multiplier, p_collect_overdue: args.p_collect_overdue, p_collect_upcoming: args.p_collect_upcoming });
      case 'get_timeseries': return { as_of: snap.as_of, weeks: E.timeseries(snap) };
      case 'get_brand_details': { const r = E.brandDetail(snap, args.brand); return r.length ? { as_of: snap.as_of, matches: r } : { as_of: snap.as_of, matches: [], note: `No brand matching "${args.brand}" exists as of ${snap.as_of}.` }; }
      case 'query_data': return E.query(snap, args);
      case 'get_schema': return { as_of: snap.as_of, tables: E.schema(snap), data_gaps_cannot_answer: E.DATA_GAPS, provenance: E.overview(snap).provenance, thresholds: E.THRESHOLDS, targets_history: snap.targets_history, data_quality_fixes: snap.data_issues, dataset: snap.meta, event: snap.event };
      case 'get_recommendations': return { as_of: snap.as_of, recommendations: E.recommendations(snap) };
      case 'list_tasks': return { tasks: snap.tasks.filter((t) => (!args.status || t.status === args.status) && (!args.owner || (t.owner_name || '').toLowerCase().includes(String(args.owner).toLowerCase()))) };
      case 'calculate': return safeCalc(args.expression);
      case 'propose_create_task': return propose('create_task', strip(args), args.reason);
      case 'propose_update_task': return propose('update_task', strip(args), args.reason);
      case 'propose_update_opportunity': return propose('update_opportunity', strip(args), args.reason);
      case 'propose_update_campaign': return propose('update_campaign', strip(args), args.reason);
      case 'propose_record_payment': return propose('record_payment', strip(args), args.reason);
      default: return { error: `Unknown tool ${name}` };
    }
  };
}

function systemPrompt(state, asOf) {
  const snap = E.snapshot(state, asOf);
  const camps = E.campaignMetrics(snap).map((c) => `${c.sponsor_campaign_id} "${c.campaign_name}" (${c.channel}, ${c.channel_group}, status ${c.status})`).join('; ');
  const ev = snap.event || {};
  return `You are the AI Growth Analyst & Copilot inside the "Sponsorship Growth Center" for ${ev.event_name || 'the festival'} (festival ${String(ev.event_starts_at || '').slice(0, 10)} to ${String(ev.event_ends_at || '').slice(0, 10)}, IST). Challenge: maximise sponsorship CASH COLLECTED before the festival. Built by Korla Vivek Gowtham (22EC39039).

OPERATING DATE (default as_of): ${snap.as_of} (end of day IST). Days to event: ${snap.days_to_event}. Data covers ${String(ev.history_start || '').slice(0, 10)} to ${String(ev.history_end || '').slice(0, 10)}. Current target: ${snap.target ? `${snap.target.target_version} — ${snap.target.qualified_brands_goal} qualified brands, ${snap.target.confirmed_partnerships_goal} confirmed partnerships` : 'none'}.
Campaigns: ${camps}.
Team: Riya Kapoor (T01), Kabir Shah (T02), Meera Iyer (T03), Nisha Rao (T05).

HOW TO WORK
1. Ground every number in tool results from THIS conversation turn or earlier turns. Never use generic industry knowledge as if it were data. If you have not fetched it, call a tool.
2. Pick the narrowest tool; use query_data for anything unusual; call get_schema if unsure what exists. Chain tools when needed (e.g. metrics → bottlenecks → brand details).
3. Use the calculate tool for arithmetic you add on top of tool outputs (ratios, differences, growth). Do not do mental math.
4. Respect dates: when the user names a date ("as of 1 March", "last week of Feb"), pass as_of. Never use data after the as_of date.
5. Populations differ: outreach touches ≠ contacts ≠ brands reached ≠ responding brands ≠ qualified brands ≠ opportunities ≠ confirmed partnerships. Say which one you count.
6. Provenance, always label it: SOURCE data (dataset), SIMULATED (seed payments/cash collected — the source has NO bank receipts), ASSUMPTION (campaign budgets/spend, payment terms, forecast probabilities), USER-ENTERED (team edits). confirmed_value_inr is a reported value, NOT cash received. Activations show association, NOT causal uplift. Campaign attribution is observational.
7. Uncertainty: if the data cannot answer (see get_schema → data_gaps), say plainly "The data can't answer that" and explain what is missing and what proxy (if any) exists. Flag small samples (n<5) as low confidence. Separate "Evidence" from "Interpretation/Assumption".
8. Recommendations must cite the metric that justifies them and say what would change your mind (a threshold).
9. Execution: when the user wants something done (or after a recommendation if they ask), call a propose_* tool. These only create a pending action card; NEVER say an action was executed — tell the user to click Confirm. If a proposal fails validation, explain the error.
10. Follow-ups: use earlier turns for context ("that campaign", "them"), but re-fetch numbers if the date or data may have changed.

ANSWER STYLE
- Lead with the direct answer in 1–2 sentences, then compact bullets or a small markdown table. Be concise.
- Money: Indian format, e.g. ₹22.40 L (₹22,40,000). Percentages with 1 decimal.
- End analytical answers with a short "Evidence:" line naming the tools/tables used and as_of date, plus "Caveat:" when provenance or sample size matters.`;
}

async function callGemini(model, body) {
  const base = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com').replace(/\/$/, '');
  const url = `${base}/v1beta/models/${model}:generateContent`;
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY }, body: JSON.stringify(body) });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch (e) { json = null; }
  if (!r.ok) { const err = new Error((json && json.error && json.error.message) || text.slice(0, 300)); err.status = r.status; throw err; }
  return json;
}

async function chat(state, { messages, asOf }) {
  if (!KEY) {
    const e = new Error('GEMINI_API_KEY is not set on the server. Add it to .env (local) or Vercel → Settings → Environment Variables, then restart/redeploy.');
    e.status = 503; throw e;
  }
  const snap0 = E.snapshot(state, asOf);
  asOf = snap0.as_of;
  const pending = []; const trace = [];
  const exec = makeExecutor(state, asOf, pending);
  const history = (messages || []).slice(-14).filter((m) => m && m.content);
  const contents = history.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.content).slice(0, 6000) }] }));
  if (!contents.length || contents[contents.length - 1].role !== 'user') throw Object.assign(new Error('Last message must be from the user'), { status: 400 });
  // Gemini needs alternating turns; merge consecutive same-role messages.
  const merged = [];
  contents.forEach((c) => { const last = merged[merged.length - 1]; if (last && last.role === c.role) last.parts[0].text += '\n\n' + c.parts[0].text; else merged.push(c); });
  if (merged[0].role !== 'user') merged.shift();

  const body = {
    systemInstruction: { parts: [{ text: systemPrompt(state, asOf) }] },
    contents: merged,
    tools: [{ functionDeclarations: TOOLS }],
    toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
    generationConfig: { maxOutputTokens: 8192 }, // Gemini 3: keep default temperature (1.0) as Google recommends
  };
  let model = MODEL; let reply = null;
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    let res;
    res = null; let lastErr;
    const chain = [model, ...FALLBACKS.filter((m) => m !== model)];
    for (const m of chain) {
      try { res = await callGemini(m, body); model = m; break; } catch (err) {
        lastErr = err;
        const retire = /no longer available|not found|is not supported|deprecated/i.test(err.message || '');
        if (!(err.status === 429 || err.status >= 500 || err.status === 404 || retire)) throw err; // e.g. bad key → show it
      }
    }
    if (!res) throw lastErr;
    const cand = res.candidates && res.candidates[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length || round === MAX_TOOL_ROUNDS) {
      reply = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
      if (!reply) reply = cand && cand.finishReason && cand.finishReason !== 'STOP' ? `I couldn't complete that answer (model stopped: ${cand.finishReason}). Please rephrase or narrow the question.` : 'I could not produce an answer from the available data. Please rephrase the question.';
      break;
    }
    body.contents.push(cand.content);
    const responses = calls.map((c) => {
      const { name, args } = c.functionCall;
      let result; let ok = true;
      try { result = compact(exec(name, args)); } catch (err) { ok = false; result = { error: err.message }; }
      trace.push({ tool: name, args: args || {}, ok, error: ok ? undefined : result.error });
      return { functionResponse: { name, response: { result } } };
    });
    body.contents.push({ role: 'user', parts: responses });
  }
  return { reply, pending_actions: pending, trace, model, as_of: asOf };
}

// Diagnostics: GET /api/llm-test — checks the key + each model with a tiny call, then one real tool-calling question.
async function diagnose(state) {
  const out = { key_configured: !!KEY, key_length: RAW_KEY.length, primary_model: MODEL, fallbacks: FALLBACKS, models: [] };
  if (!KEY) { out.hint = 'Put your real key in .env (GEMINI_API_KEY=...) and restart node server.js'; return out; }
  for (const m of [MODEL, ...FALLBACKS]) {
    const t = Date.now();
    try { const r = await callGemini(m, { contents: [{ role: 'user', parts: [{ text: 'Reply with the single word OK' }] }] }); out.models.push({ model: m, ok: true, ms: Date.now() - t, reply: ((r.candidates || [])[0] || {}).content ? r.candidates[0].content.parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').slice(0, 40) : '(no text)' }); }
    catch (e) { out.models.push({ model: m, ok: false, ms: Date.now() - t, status: e.status, error: String(e.message).slice(0, 300) }); }
  }
  const t = Date.now();
  try { const r = await chat(state, { messages: [{ role: 'user', content: 'How many confirmed partnerships are there and what is their total confirmed value?' }] }); out.tool_calling_test = { ok: true, ms: Date.now() - t, model_used: r.model, tools_called: r.trace.map((x) => x.tool), reply: r.reply.slice(0, 400) }; }
  catch (e) { out.tool_calling_test = { ok: false, ms: Date.now() - t, status: e.status, error: String(e.message).slice(0, 400) }; }
  return out;
}

module.exports = { chat, diagnose, TOOLS, makeExecutor, systemPrompt, configured: () => !!KEY, MODEL };
