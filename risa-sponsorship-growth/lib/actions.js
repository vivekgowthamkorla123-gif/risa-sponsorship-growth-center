// Write actions shared by the UI and the AI copilot.
// Every action is validated against the CURRENT state, converted into append-only
// records, and paired with an audit entry. The copilot can only *propose* actions;
// they are executed only when a human clicks "Confirm" in the UI (POST /api/action).
'use strict';
const E = require('../public/engine');

const STAGES = ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed', 'lost', 'withdrawn'];
const QUAL = ['unreviewed', 'engaged', 'qualified', 'unqualified', 'dormant'];
const TASK_STATUS = ['open', 'in_progress', 'blocked', 'done', 'cancelled'];
const PRIORITY = ['high', 'medium', 'low'];
const CAMPAIGN_STATUS = ['planned', 'active', 'paused', 'scaling', 'stopped'];

const ACTION_TYPES = ['create_task', 'update_task', 'update_opportunity', 'create_opportunity', 'update_qualification', 'log_interaction', 'record_payment', 'update_campaign', 'create_campaign', 'update_settings', 'set_target'];

function fail(msg) { const e = new Error(msg); e.status = 400; throw e; }
function stamp(asOf) {
  // Edits are stamped on the selected operating date (end of day IST) so that they show
  // up in that snapshot and every later one, but never leak into earlier snapshots.
  const now = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(11, 19);
  return `${asOf}T${now < '23:00:00' ? '23:00:00' : now}+05:30`;
}
const uid = (p) => p + Date.now().toString(36).toUpperCase() + Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(2, '0');
function resolveCampaign(snap, ref) {
  if (!ref) return null; const r = String(ref).toLowerCase();
  const cms = E.campaignMetrics(snap);
  return cms.find((c) => c.sponsor_campaign_id.toLowerCase() === r) || cms.find((c) => (c.campaign_name || '').toLowerCase() === r) || cms.find((c) => (c.campaign_name || '').toLowerCase().includes(r)) || null;
}
function resolveOpp(snap, ref) {
  if (!ref) return null; const r = String(ref).toLowerCase();
  return snap.opportunities.find((o) => o.opportunity_id.toLowerCase() === r) || snap.opportunities.find((o) => o.opportunity_name.toLowerCase() === r)
    || snap.opportunities.filter((o) => o.brand_name.toLowerCase() === r).sort((a, b) => (b.is_open - a.is_open))[0]
    || snap.opportunities.find((o) => o.opportunity_name.toLowerCase().includes(r)) || null;
}
function resolveBrand(snap, ref) {
  if (!ref) return null; const r = String(ref).toLowerCase();
  return snap.brands.find((b) => b.brand_id.toLowerCase() === r) || snap.brands.find((b) => b.brand_name.toLowerCase() === r) || null;
}
const num = (v, name) => { if (v == null || v === '') return undefined; const n = Number(v); if (isNaN(n) || n < 0) fail(`${name} must be a non-negative number`); return n; };
const date = (v, name) => { if (v == null || v === '') return undefined; if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v).slice(0, 10))) fail(`${name} must be YYYY-MM-DD`); return String(v).slice(0, 10); };

// Returns { records: [...], summary } without writing anything (used for dry-run validation too)
function plan(state, snap, action, actor) {
  const p = action.params || {}; const asOf = snap.as_of; const recs = []; let summary;
  const t = action.type;
  if (!ACTION_TYPES.includes(t)) fail(`Unknown action type "${t}"`);
  if (t === 'create_task') {
    if (!p.title || String(p.title).trim().length < 3) fail('Task title is required');
    if (p.priority && !PRIORITY.includes(p.priority)) fail(`priority must be one of ${PRIORITY.join(', ')}`);
    let relatedType = p.related_type || null, relatedId = p.related_id || null;
    if (relatedId && relatedType === 'opportunity') { const o = resolveOpp(snap, relatedId); if (!o) fail(`Opportunity "${relatedId}" not found`); relatedId = o.opportunity_id; }
    if (relatedId && relatedType === 'campaign') { const c = resolveCampaign(snap, relatedId); if (!c) fail(`Campaign "${relatedId}" not found`); relatedId = c.sponsor_campaign_id; }
    if (relatedId && relatedType === 'brand') { const b = resolveBrand(snap, relatedId); if (!b) fail(`Brand "${relatedId}" not found`); relatedId = b.brand_id; }
    const task = { task_id: uid('TK'), title: String(p.title).trim(), owner_name: p.owner_name || 'Unassigned', status: 'open', priority: p.priority || 'medium', due_date: date(p.due_date, 'due_date') || E.addDays(asOf, 3), related_type: relatedType, related_id: relatedId, notes: p.notes || null, created_at: new Date().toISOString(), created_by: actor };
    recs.push({ collection: 'tasks', rec_id: task.task_id, data: task });
    summary = `Create task "${task.title}" for ${task.owner_name}, due ${task.due_date}${relatedId ? ` (linked to ${relatedType} ${relatedId})` : ''}`;
  } else if (t === 'update_task') {
    const task = (state.app.tasks || []).find((x) => x.task_id === p.task_id); if (!task) fail(`Task ${p.task_id} not found`);
    if (p.status && !TASK_STATUS.includes(p.status)) fail(`status must be one of ${TASK_STATUS.join(', ')}`);
    if (p.priority && !PRIORITY.includes(p.priority)) fail(`priority must be one of ${PRIORITY.join(', ')}`);
    const ch = { task_id: task.task_id }; ['status', 'owner_name', 'priority', 'title', 'notes'].forEach((k) => { if (p[k] != null) ch[k] = p[k]; });
    if (p.due_date) ch.due_date = date(p.due_date, 'due_date');
    ch.updated_at = new Date().toISOString();
    recs.push({ collection: 'tasks', rec_id: task.task_id, data: ch });
    summary = `Update task ${task.task_id} "${task.title}": ${Object.entries(ch).filter(([k]) => !['task_id', 'updated_at'].includes(k)).map(([k, v]) => `${k} → ${v}`).join(', ')}`;
  } else if (t === 'update_opportunity') {
    const o = resolveOpp(snap, p.opportunity_id || p.opportunity || p.brand); if (!o) fail(`Opportunity "${p.opportunity_id || p.opportunity || p.brand}" not found as of ${asOf}`);
    if (p.stage && !STAGES.includes(p.stage)) fail(`stage must be one of ${STAGES.join(', ')}`);
    const stage = p.stage || o.stage;
    const proposed = num(p.proposed_value_inr, 'proposed_value_inr') ?? o.proposed_value_inr;
    let confirmed = num(p.confirmed_value_inr, 'confirmed_value_inr');
    if (stage === 'partner_confirmed') confirmed = confirmed ?? (o.confirmed_value_inr || proposed); else confirmed = 0;
    const h = { opportunity_name: o.opportunity_name, brand_name: o.brand_name, stage, proposed_value_inr: proposed, confirmed_value_inr: confirmed, owner_name: p.owner_name || o.owner_name, effective_at: stamp(asOf), history_id: uid('UH'), opportunity_id: o.opportunity_id, brand_id: o.brand_id, owner_id: o.owner_id };
    recs.push({ collection: 'opportunity_history', rec_id: h.history_id, data: h });
    summary = `${o.opportunity_name}: ${o.stage} → ${stage}, proposed ${E.inr(proposed)}${stage === 'partner_confirmed' ? `, confirmed ${E.inr(confirmed)}` : ''}${p.owner_name ? `, owner ${p.owner_name}` : ''} (new history version effective ${asOf})`;
  } else if (t === 'create_opportunity') {
    const b = resolveBrand(snap, p.brand_id || p.brand); if (!b) fail(`Brand "${p.brand_id || p.brand}" not found as of ${asOf}`);
    const c = resolveCampaign(snap, p.sponsor_campaign_id || p.campaign); if (!c) fail('A valid originating campaign is required');
    const id = uid('UO'); const created = stamp(asOf);
    const value = num(p.proposed_value_inr, 'proposed_value_inr') || 0;
    const opp = { opportunity_name: p.opportunity_name || `${b.brand_name} festival partnership`, brand_name: b.brand_name, primary_contact_name: p.primary_contact_name || null, originating_campaign_name: c.campaign_name, support_type: p.support_type === 'in_kind' ? 'in_kind' : 'cash', created_at: created, opportunity_id: id, brand_id: b.brand_id, primary_contact_id: null, sponsor_campaign_id: c.sponsor_campaign_id };
    recs.push({ collection: 'opportunities', rec_id: id, data: opp });
    recs.push({ collection: 'opportunity_history', rec_id: id + 'H', data: { opportunity_name: opp.opportunity_name, brand_name: b.brand_name, stage: 'prospecting', proposed_value_inr: value, confirmed_value_inr: 0, owner_name: p.owner_name || b.owner_name, effective_at: created, history_id: uid('UH'), opportunity_id: id, brand_id: b.brand_id, owner_id: null } });
    summary = `Create opportunity "${opp.opportunity_name}" (${opp.support_type}, ${E.inr(value)}) from ${c.campaign_name}`;
  } else if (t === 'update_qualification') {
    const b = resolveBrand(snap, p.brand_id || p.brand); if (!b) fail(`Brand "${p.brand_id || p.brand}" not found`);
    if (!QUAL.includes(p.qualification_status)) fail(`qualification_status must be one of ${QUAL.join(', ')}`);
    const prev = snap.qualification_latest.find((q) => q.brand_id === b.brand_id) || {};
    const h = { brand_name: b.brand_name, qualification_status: p.qualification_status, reason: p.reason || 'Updated by team in Growth Center.', source_campaign_name: prev.source_campaign_name || null, effective_at: stamp(asOf), history_id: uid('UQ'), brand_id: b.brand_id, sponsor_campaign_id: prev.sponsor_campaign_id || null };
    recs.push({ collection: 'qualification_history', rec_id: h.history_id, data: h });
    summary = `${b.brand_name} qualification: ${prev.qualification_status || 'none'} → ${p.qualification_status}`;
  } else if (t === 'log_interaction') {
    const b = resolveBrand(snap, p.brand_id || p.brand); if (!b) fail('Brand not found');
    const c = resolveCampaign(snap, p.sponsor_campaign_id || p.campaign); if (!c || !c.is_source_campaign) fail('A valid source campaign is required');
    const types = ['outreach_sent', 'delivered', 'replied', 'meeting_booked', 'meeting_held', 'opt_out', 'introduction_received', 'web_inbound'];
    if (!types.includes(p.event_type)) fail(`event_type must be one of ${types.join(', ')}`);
    const contact = snap.contacts.find((x) => x.brand_id === b.brand_id && (!p.contact_id || x.contact_id === p.contact_id)) || {};
    const id = uid('UI');
    const it = { brand_name: b.brand_name, contact_name: contact.contact_name || null, campaign_name: c.campaign_name, channel: c.channel, event_type: p.event_type, outcome: p.outcome || null, summary: p.summary || 'Logged in Growth Center.', occurred_at: stamp(asOf), interaction_id: id, attempt_id: p.attempt_id || id, origin_interaction_id: null, brand_id: b.brand_id, contact_id: contact.contact_id || null, sponsor_campaign_id: c.sponsor_campaign_id, owner_id: null };
    recs.push({ collection: 'interactions', rec_id: id, data: it });
    summary = `Log ${p.event_type}${p.outcome ? ' (' + p.outcome + ')' : ''} for ${b.brand_name} in ${c.campaign_name}`;
  } else if (t === 'record_payment') {
    const o = resolveOpp(snap, p.opportunity_id || p.opportunity || p.brand); if (!o) fail('Opportunity not found');
    const amt = Number(p.amount_inr); if (!amt || isNaN(amt)) fail('amount_inr is required');
    const d = date(p.received_at, 'received_at') || asOf;
    if (d > asOf) fail(`received_at ${d} is after the operating date ${asOf}`);
    const pay = { payment_id: uid('UP'), opportunity_id: o.opportunity_id, brand_name: o.brand_name, amount_inr: amt, received_at: `${d}T18:00:00+05:30`, installment: p.installment || 'balance', method: p.method || 'bank_transfer', simulated: false, note: p.note || 'Recorded by team in Growth Center.' };
    recs.push({ collection: 'payments', rec_id: pay.payment_id, data: pay });
    summary = `Record ${E.inr(amt)} ${pay.installment} received from ${o.brand_name} on ${d}`;
  } else if (t === 'update_campaign') {
    const c = resolveCampaign(snap, p.sponsor_campaign_id || p.campaign); if (!c) fail(`Campaign "${p.sponsor_campaign_id || p.campaign}" not found`);
    if (p.status && !CAMPAIGN_STATUS.includes(p.status)) fail(`status must be one of ${CAMPAIGN_STATUS.join(', ')}`);
    const ch = { sponsor_campaign_id: c.sponsor_campaign_id };
    ['status', 'owner_name', 'notes'].forEach((k) => { if (p[k] != null) ch[k] = p[k]; });
    ['budget_inr', 'spend_inr', 'team_hours'].forEach((k) => { const v = num(p[k], k); if (v !== undefined) ch[k] = v; });
    if (Object.keys(ch).length < 2) fail('Nothing to change');
    recs.push({ collection: 'campaign_plans', rec_id: c.sponsor_campaign_id, data: ch });
    summary = `Update campaign ${c.campaign_name}: ${Object.entries(ch).filter(([k]) => k !== 'sponsor_campaign_id').map(([k, v]) => `${k} → ${typeof v === 'number' && k.endsWith('_inr') ? E.inr(v) : v}`).join(', ')}`;
  } else if (t === 'create_campaign') {
    if (!p.campaign_name) fail('campaign_name is required');
    const ids = E.campaignMetrics(snap).map((c) => c.sponsor_campaign_id).concat((state.app.campaign_plans || []).map((c) => c.sponsor_campaign_id));
    let n = 1; ids.forEach((id) => { const m = /^SC(\d+)$/.exec(id); if (m) n = Math.max(n, +m[1] + 1); });
    const id = 'SC' + String(n).padStart(2, '0');
    const camp = { sponsor_campaign_id: id, campaign_name: p.campaign_name, channel: p.channel || 'introduction', channel_group: ['introduction', 'web_inbound'].includes(p.channel) ? 'warm' : 'cold', owner_name: p.owner_name || null, objective: p.objective || null, audience: p.audience || null, budget_inr: num(p.budget_inr, 'budget_inr') || 0, spend_inr: 0, status: p.status || 'planned', provenance: 'plan' };
    recs.push({ collection: 'campaign_plans', rec_id: id, data: camp });
    summary = `Create campaign ${id} "${camp.campaign_name}" (${camp.channel}, budget ${E.inr(camp.budget_inr)}, ${camp.status})`;
  } else if (t === 'update_settings') {
    const ch = {}; const a = num(p.advance_pct, 'advance_pct'); if (a !== undefined) { if (a > 100) fail('advance_pct ≤ 100'); ch.advance_pct = a; }
    const d = num(p.advance_due_days, 'advance_due_days'); if (d !== undefined) ch.advance_due_days = d;
    const bd = date(p.balance_due_date, 'balance_due_date'); if (bd) ch.balance_due_date = bd;
    if (!Object.keys(ch).length) fail('Nothing to change');
    recs.push({ collection: 'settings', rec_id: 'settings', data: ch });
    summary = `Payment terms: ${Object.entries(ch).map(([k, v]) => `${k} → ${v}`).join(', ')}`;
  } else if (t === 'set_target') {
    const q = num(p.qualified_brands_goal, 'qualified_brands_goal'), c = num(p.confirmed_partnerships_goal, 'confirmed_partnerships_goal');
    const cur = snap.target || {};
    const tg = { effective_at: stamp(asOf), qualified_brands_goal: q ?? cur.qualified_brands_goal, confirmed_partnerships_goal: c ?? cur.confirmed_partnerships_goal, target_version: p.target_version || `Team update ${asOf}` };
    recs.push({ collection: 'targets', rec_id: tg.target_version, data: tg });
    summary = `New target version "${tg.target_version}": ${tg.qualified_brands_goal} qualified brands, ${tg.confirmed_partnerships_goal} confirmed partnerships`;
  }
  recs.push({ collection: 'audit', rec_id: null, data: { at: new Date().toISOString(), operating_date: asOf, actor, action: t, params: p, summary, reason: action.reason || null } });
  return { records: recs, summary };
}

module.exports = { plan, ACTION_TYPES, STAGES, QUAL, TASK_STATUS, PRIORITY, CAMPAIGN_STATUS, resolveCampaign, resolveOpp, resolveBrand };
