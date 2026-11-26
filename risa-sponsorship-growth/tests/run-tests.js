// Offline test-suite:  node tests/run-tests.js
// Verifies engine numbers against an independent pandas computation of the source data,
// as-of / no-leakage behaviour, write actions, dataset import, every copilot tool, and the
// full chat tool-loop against a mock Gemini endpoint.
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
process.env.LOCAL_STORE_FILE = path.join(os.tmpdir(), 'gc-test-store.json');
try { fs.unlinkSync(process.env.LOCAL_STORE_FILE); } catch (e) { /* none */ }
process.env.GEMINI_API_KEY = 'test-key';
process.env.GEMINI_BASE_URL = 'http://127.0.0.1:4556';

const E = require('../public/engine');
const A = require('../lib/actions');
const seed = require('../data/seed.json');
const { parseXlsx } = require('../lib/xlsx');
let pass = 0, fail = 0;
const ok = (cond, name, got) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗', name, got !== undefined ? '→ got ' + JSON.stringify(got) : ''); } };

(async () => {
  console.log('1. Source metrics (expected values computed independently with pandas)');
  const st = E.buildState(seed, []);
  const end = E.snapshot(st, '2025-04-20'); const o = E.overview(end);
  ok(end.brands.length === 180, '180 brands');
  ok(end.contacts.length === 270, '270 contacts');
  ok(end.interactions.length === 950, '953 interaction rows − 3 import retries = 950', end.interactions.length);
  ok(end.qualification_history.length === 433, 'qualification history deduped to 433', end.qualification_history.length);
  ok(end.opportunity_history.length === 228, 'opportunity history deduped to 228', end.opportunity_history.length);
  ok(o.brands_qualified === 60, '60 qualified brands (latest version)', o.brands_qualified);
  ok(o.confirmed_partnerships === 24, '24 confirmed partnerships', o.confirmed_partnerships);
  ok(o.confirmed_value_inr === 2240000, 'confirmed value ₹22,40,000', o.confirmed_value_inr);
  ok(o.confirmed_cash_value_inr === 2000000 && o.confirmed_in_kind_value_inr === 240000, 'cash ₹20.0 L + in-kind ₹2.4 L');
  ok(JSON.stringify(o.opportunity_stage_counts) === JSON.stringify({ lost: 7, partner_confirmed: 24, negotiating: 8, prospecting: 6, contacted: 6, withdrawn: 1, proposal_sent: 6 }), 'stage counts', o.opportunity_stage_counts);
  ok(o.open_pipeline_inr === 1440000, 'open pipeline ₹14.4 L', o.open_pipeline_inr);
  ok(o.qualified_brands_goal === 55 && o.confirmed_partnerships_goal === 28, 'revised targets 55 / 28');
  const cm = Object.fromEntries(E.campaignMetrics(end).map((c) => [c.sponsor_campaign_id, c]));
  ok(cm.SC01.outreach_sent === 224 && cm.SC01.brands_reached === 91 && cm.SC01.confirmed === 0, 'Brand Discovery Email: 224 sends, 91 brands, 0 signed');
  ok(cm.SC02.confirmed === 8 && cm.SC04.confirmed === 7 && cm.SC05.confirmed === 9, 'warm channels 8 + 7 + 9 signed');
  ok(cm.SC05.confirmed_value_inr === 785000 && cm.SC04.confirmed_value_inr === 670000, 'creator ₹7.85 L, inbound ₹6.70 L');
  ok(cm.SC02.health === 'SCALE' && cm.SC03.health === 'STOP' && cm.SC01.health === 'STOP', 'health flags', [cm.SC01.health, cm.SC02.health, cm.SC03.health]);

  console.log('2. As-of snapshots and no leakage');
  const m15 = E.overview(E.snapshot(st, '2025-03-15'));
  ok(m15.confirmed_partnerships === 17 && m15.confirmed_value_inr === 1505000 && m15.brands_qualified === 55, '15 Mar: 17 confirmed, ₹15.05 L, 55 qualified', [m15.confirmed_partnerships, m15.confirmed_value_inr, m15.brands_qualified]);
  const f15 = E.overview(E.snapshot(st, '2025-02-15'));
  ok(f15.confirmed_partnerships === 2 && f15.confirmed_value_inr === 170000 && f15.qualified_brands_goal === 40, '15 Feb: 2 confirmed, launch target 40/20 active', [f15.confirmed_partnerships, f15.qualified_brands_goal]);
  const cob = E.snapshot(st, '2025-03-01').opportunities.find((x) => x.opportunity_id === 'O006');
  ok(cob.stage === 'partner_confirmed', 'Cobalt Learning still confirmed on 1 Mar (withdrawal on 20 Mar must not leak)');
  ok(E.snapshot(st, '2025-04-11').payments.every((p) => p.received_at <= '2025-04-11T23:59:59+05:30'), 'no payments after cutoff in festival-eve snapshot');
  ok(E.overview(E.snapshot(st, '2025-04-11')).cash_collected_inr < o.cash_collected_inr, 'post-event receipt only visible after the event');

  console.log('3. Generic query engine');
  const q = E.query(end, { table: 'opportunities', filters: [{ field: 'stage', op: 'eq', value: 'partner_confirmed' }], group_by: ['channel_group'], aggregations: [{ op: 'count' }, { op: 'sum', field: 'confirmed_value_inr' }] });
  ok(q.groups.length === 1 && q.groups[0].channel_group === 'warm' && q.groups[0].count === 24, '100% of confirmed deals are warm-channel', q.groups);
  const q2 = E.query(end, { table: 'interactions', filters: [{ field: 'event_type', op: 'eq', value: 'replied' }], group_by: ['outcome'], aggregations: [{ op: 'count' }] });
  ok(q2.groups.find((g) => g.outcome === 'positive').count === 79, '79 positive reply events');
  ok(!!E.query(end, { table: 'nope' }).error && !!E.query(end, { table: 'brands', filters: [{ field: 'bad', op: 'eq', value: 1 }] }).error, 'unknown table/field produce helpful errors');

  console.log('4. Actions (append-only, dated on the operating date)');
  const snap11 = E.snapshot(st, '2025-04-11');
  const p1 = A.plan(st, snap11, { type: 'update_opportunity', params: { opportunity_id: 'Cedar Pantry', stage: 'partner_confirmed' } }, 'user');
  const st2 = E.buildState(seed, p1.records.map((r, i) => Object.assign({ id: i + 1 }, r)));
  ok(E.overview(E.snapshot(st2, '2025-04-11')).confirmed_partnerships === 25, 'stage change counts on 11 Apr');
  ok(E.overview(E.snapshot(st2, '2025-04-10')).confirmed_partnerships === 24, '…but not on 10 Apr');
  let threw = false; try { A.plan(st, snap11, { type: 'update_opportunity', params: { opportunity_id: 'X', stage: 'won' } }, 'user'); } catch (e) { threw = true; }
  ok(threw, 'invalid action is rejected');
  threw = false; try { A.plan(st, snap11, { type: 'record_payment', params: { opportunity_id: 'O004', amount_inr: 5000, received_at: '2025-05-01' } }, 'user'); } catch (e) { threw = true; }
  ok(threw, 'cannot record a receipt dated after the operating date');

  console.log('5. Import of a changed workbook');
  const sheets = parseXlsx(fs.readFileSync(path.join(__dirname, '../data/Sponsor_Dataset.xlsx')));
  const oh = sheets['Opportunity history'];
  const extra = Object.assign({}, oh.find((r) => r.history_id === 'OH00217'), { history_id: 'OHX001', stage: 'partner_confirmed', confirmed_value_inr: 135000, effective_at: 45755.5 }); // 2025-04-08 12:00 IST
  sheets['Opportunity history'] = oh.concat([extra]);
  const ds2 = E.normalizeDataset(sheets, { name: 'changed' });
  const st3 = E.buildState(seed, [{ id: 1, collection: 'dataset', data: ds2 }]);
  const o3 = E.overview(E.snapshot(st3, '2025-04-20'));
  ok(o3.confirmed_partnerships === 25 && o3.confirmed_value_inr === 2375000, 'changed data flows into analytics (25 confirmed, ₹23.75 L)', [o3.confirmed_partnerships, o3.confirmed_value_inr]);
  ok(E.normalizeDataset(sheets).opportunity_history.find((r) => r.history_id === 'OHX001').effective_at === '2025-04-08T12:00:00+05:30', 'Excel serial dates converted to IST');

  console.log('6. Copilot tools (all executed against live state)');
  const C = require('../lib/chat');
  const pending = []; const ex = C.makeExecutor(st, '2025-04-11', pending);
  const toolNames = C.TOOLS.map((t) => t.name);
  const sample = { get_breakdown: { dimension: 'owner' }, get_brand_details: { brand: 'Beardo' }, query_data: { table: 'brands', group_by: ['industry'] }, calculate: { expression: '2240000/24' }, propose_create_task: { title: 'Call Beardo', reason: 'test' }, propose_update_task: { task_id: 'TK001', status: 'done', reason: 'x' }, propose_update_opportunity: { opportunity_id: 'O039', stage: 'lost', reason: 'x' }, propose_update_campaign: { campaign: 'SC03', status: 'stopped', reason: 'x' }, propose_record_payment: { opportunity_id: 'O004', amount_inr: 75000, reason: 'x' } };
  for (const n of toolNames) { let r, err; try { r = ex(n, sample[n] || {}); } catch (e) { err = e.message; } ok(!err && r && !r.error, `tool ${n}`, err || (r && r.error)); }
  ok(pending.length === 5 && pending.every((p) => p.summary), 'propose_* tools only queue pending actions (5)');
  ok(ex('calculate', { expression: '2240000/24' }).result === 93333.333333, 'calculate is exact');
  ok(ex('calculate', { expression: 'process.exit()' }).error, 'calculate rejects code');
  ok(ex('get_brand_details', { brand: 'Zzzz Corp' }).matches.length === 0, 'unknown brand → explicit no-match');

  console.log('7. Chat loop via mock Gemini + HTTP API');
  const { srv, calls } = require('./mock-gemini');
  await new Promise((r) => srv.listen(4556, r));
  const { handle } = require('../lib/router');
  const http = require('http');
  const app = http.createServer(handle); await new Promise((r) => app.listen(4557, r));
  const post = async (p, b) => { const r = await fetch('http://127.0.0.1:4557/api/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; };
  const c1 = await post('chat', { messages: [{ role: 'user', content: 'Which campaigns drive confirmed value?' }], as_of: '2025-04-11' });
  ok(c1.status === 200 && c1.body.reply.includes('MOCK ANSWER') && c1.body.trace.length === 3 && c1.body.trace.every((t) => t.ok), 'multi-tool answer', c1.body);
  const req1 = calls[0];
  ok(req1.tools[0].functionDeclarations.length === toolNames.length && req1.systemInstruction.parts[0].text.includes('2025-04-11'), 'request carries tools + operating date');
  ok(calls[1].contents.some((c) => c.role === 'model' && c.parts[0].thoughtSignature === 'sig0'), 'model turn (with thought signatures) echoed back verbatim');
  const c2 = await post('chat', { messages: [{ role: 'user', content: 'Which campaigns drive confirmed value?' }, { role: 'assistant', content: c1.body.reply }, { role: 'user', content: 'Create a task to chase overdue cash' }], as_of: '2025-04-11' });
  ok(c2.body.pending_actions.length === 1 && c2.body.pending_actions[0].type === 'create_task', 'follow-up proposes a task (pending)', c2.body.pending_actions);
  const before = (await (await fetch('http://127.0.0.1:4557/api/state')).json()).records.length;
  ok(before === 0, 'nothing written before confirmation', before);
  const conf = await post('action', { as_of: '2025-04-11', actor: 'copilot', action: { type: c2.body.pending_actions[0].type, params: c2.body.pending_actions[0].params } });
  ok(conf.status === 200, 'confirm executes action');
  const after = (await (await fetch('http://127.0.0.1:4557/api/state')).json()).records;
  ok(after.some((r) => r.collection === 'tasks') && after.some((r) => r.collection === 'audit' && r.data.actor.includes('copilot')), 'task + audit persisted');
  const c3 = await post('chat', { messages: [{ role: 'user', content: 'What was confirmed as of March 1?' }], as_of: '2025-04-11' });
  ok(c3.body.trace[0].tool === 'get_overview' && c3.body.trace[0].args.as_of === '2025-03-01' && c3.body.reply.includes('"confirmed_partnerships":10'), 'date-specific question answered at that date (10 confirmed on 1 Mar)');
  srv.close(); app.close();
  try { fs.unlinkSync(process.env.LOCAL_STORE_FILE); } catch (e) { /* none */ }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
