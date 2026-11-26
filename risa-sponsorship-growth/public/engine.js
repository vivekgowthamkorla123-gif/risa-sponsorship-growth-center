/*
 * Sponsorship Growth Center - analytics engine (shared by browser and server).
 * Author: Korla Vivek Gowtham (22EC39039)
 *
 * Rules implemented from the dataset "Read me":
 *  - Every selected date means END of that day in Asia/Kolkata (IST, +05:30).
 *  - Exact repeated rows with the same stable ID are import retries -> deduplicated.
 *  - History tables are full-state versions -> take the latest version <= cutoff (never sum).
 *  - Nothing dated after the cutoff may leak into a snapshot.
 *  - Outreach attempts, contacts, responding brands, qualified brands and confirmed
 *    partnerships are different populations (brand-level de-duplication).
 *  - confirmed_value_inr is a reported value, NOT cash received. Cash received comes only
 *    from payment records (simulated in the seed, clearly flagged) or user-entered receipts.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Engine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const IST = '+05:30';
  const DAY = 86400000;
  const STAGES = ['prospecting', 'contacted', 'proposal_sent', 'negotiating', 'partner_confirmed'];
  const CLOSED = ['partner_confirmed', 'lost', 'withdrawn'];
  const OPEN = ['prospecting', 'contacted', 'proposal_sent', 'negotiating'];
  const WARM_CHANNELS = ['introduction', 'web_inbound'];
  const ROOT_EVENTS = ['outreach_sent', 'introduction_received', 'web_inbound'];

  // Decision thresholds (shown in UI + README). Tuned to the size of this dataset.
  const THRESHOLDS = {
    scale: { min_confirmed: 3, min_win_rate: 0.5 },
    stop: { min_brands_reached: 30, max_confirmed: 0, min_closed_opps: 2 },
    fix: { min_meetings: 3, max_confirmed: 0 },
    stale_days: 14,
    low_sample_n: 5,
  };

  // ---------- time helpers ----------
  function excelSerialToIST(n) {
    // Excel serial (days since 1899-12-30) holding IST wall-clock time.
    const ms = Math.round((n - 25569) * DAY);
    const d = new Date(ms); // treat as UTC wall clock
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}${IST}`;
  }
  function toISO(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return excelSerialToIST(v);
    if (v instanceof Date) return new Date(v.getTime() + 5.5 * 3600000).toISOString().slice(0, 19) + IST;
    let s = String(v).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s + 'T00:00:00' + IST;
    s = s.replace(' ', 'T');
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return (s.length === 16 ? s + ':00' : s) + IST;
    return s; // already has offset or Z
  }
  function ts(v) { if (!v) return NaN; const t = Date.parse(v); return t; }
  function cutoffMs(asOf) { return Date.parse(`${asOf}T23:59:59.999${IST}`); }
  function istDate(ms) { const d = new Date(ms + 5.5 * 3600000); return d.toISOString().slice(0, 10); }
  function addDays(dateStr, n) { return istDate(Date.parse(`${dateStr}T12:00:00${IST}`) + n * DAY); }
  function daysBetween(aMs, bMs) { return Math.floor((bMs - aMs) / DAY); }
  function weekStart(ms) { // Monday (IST)
    const d = new Date(ms + 5.5 * 3600000); const wd = (d.getUTCDay() + 6) % 7;
    return istDate(ms - wd * DAY);
  }

  // ---------- formatting ----------
  function inr(n) {
    if (n == null || isNaN(n)) return '—';
    const neg = n < 0; n = Math.abs(n);
    let s;
    if (n >= 1e7) s = '₹' + (n / 1e7).toFixed(2) + ' Cr';
    else if (n >= 1e5) s = '₹' + (n / 1e5).toFixed(2) + ' L';
    else s = '₹' + Math.round(n).toLocaleString('en-IN');
    return (neg ? '-' : '') + s;
  }
  function pct(x, d = 1) { return x == null || isNaN(x) ? '—' : (x * 100).toFixed(d) + '%'; }
  const r2 = (x) => (x == null || isNaN(x) ? null : Math.round(x * 1e4) / 1e4);

  // ---------- dataset normalisation ----------
  const SHEET_MAP = {
    'event': 'event', 'event.csv': 'event',
    'targets': 'targets', 'targets.csv': 'targets',
    'brands': 'brands', 'brands.csv': 'brands',
    'sponsor contacts': 'contacts', 'contacts': 'contacts', 'contacts.csv': 'contacts',
    'sponsor campaigns': 'campaigns', 'sponsor_campaigns.csv': 'campaigns', 'campaigns': 'campaigns',
    'sponsor interactions': 'interactions', 'sponsor_interactions.csv': 'interactions', 'interactions': 'interactions',
    'brand qualification': 'qualification_history', 'brand_qualification_history.csv': 'qualification_history', 'qualification_history': 'qualification_history',
    'partner opportunities': 'opportunities', 'opportunities.csv': 'opportunities', 'opportunities': 'opportunities',
    'opportunity history': 'opportunity_history', 'opportunity_history.csv': 'opportunity_history', 'opportunity_history': 'opportunity_history',
    'sponsor activations': 'activations', 'sponsor_activations.csv': 'activations', 'activations': 'activations',
  };
  const ID_FIELD = {
    brands: 'brand_id', contacts: 'contact_id', campaigns: 'sponsor_campaign_id', interactions: 'interaction_id',
    qualification_history: 'history_id', opportunities: 'opportunity_id', opportunity_history: 'history_id',
    activations: 'activation_id', targets: 'target_version', payments: 'payment_id', tasks: 'task_id',
  };
  const NUM_FIELDS = ['proposed_value_inr', 'confirmed_value_inr', 'qualified_brands_goal', 'confirmed_partnerships_goal', 'amount_inr', 'budget_inr', 'spend_inr', 'team_hours'];
  function isDateField(k) { return /(_at$|^history_start$|^history_end$)/.test(k); }

  function normalizeRow(row) {
    const o = {};
    for (const [k0, v] of Object.entries(row)) {
      const k = String(k0).trim();
      if (isDateField(k)) o[k] = toISO(v);
      else if (NUM_FIELDS.includes(k)) o[k] = v == null || v === '' ? null : Number(v);
      else if (typeof v === 'string') { const t = v.trim(); o[k] = t === '' ? null : t; }
      else o[k] = v;
    }
    return o;
  }
  // sheets: { sheetName: [rowObjects] }  -> canonical dataset
  function normalizeDataset(sheets, meta) {
    const ds = { meta: Object.assign({ name: 'Sponsor dataset', imported_at: new Date().toISOString() }, meta || {}) };
    const tables = ['event', 'targets', 'brands', 'contacts', 'campaigns', 'interactions', 'qualification_history', 'opportunities', 'opportunity_history', 'activations'];
    tables.forEach((t) => (ds[t] = []));
    const unknown = [];
    for (const [name, rows] of Object.entries(sheets)) {
      const key = SHEET_MAP[String(name).trim().toLowerCase()];
      if (!key) { unknown.push(name); continue; }
      ds[key] = (rows || []).map(normalizeRow).filter((r) => Object.values(r).some((v) => v != null));
    }
    ds.event = ds.event[0] || null;
    const missing = tables.filter((t) => t !== 'event' && !(ds[t] && ds[t].length));
    ds.meta.ignored_sheets = unknown;
    ds.meta.missing_tables = missing;
    return ds;
  }

  // ---------- dedupe ----------
  function dedupe(rows, idField, issues, table) {
    const seen = new Map(); let identical = 0, conflicting = 0;
    for (const r of rows) {
      const id = r[idField];
      if (id == null) { seen.set(Symbol('noid'), r); continue; }
      if (seen.has(id)) {
        if (JSON.stringify(seen.get(id)) === JSON.stringify(r)) identical++;
        else { conflicting++; seen.set(id, r); }
      } else seen.set(id, r);
    }
    if (issues && (identical || conflicting)) issues.push({ table, identical_duplicates_removed: identical, conflicting_ids_last_kept: conflicting });
    return [...seen.values()];
  }

  // ---------- merge source dataset + app layer + stored records ----------
  // seed = { dataset, app }, records = [{collection, rec_id, data, created_at}]
  function buildState(seed, records) {
    records = records || [];
    let dataset = seed.dataset;
    const importRec = records.filter((r) => r.collection === 'dataset').pop();
    if (importRec) dataset = importRec.data;
    const app = JSON.parse(JSON.stringify(seed.app || {}));
    const ds = JSON.parse(JSON.stringify(dataset));
    if (importRec && importRec.data && importRec.data.meta && importRec.data.meta.reset_app_layer) {
      app.payments = []; app.tasks = [];
    }
    const appendTo = { interactions: ds.interactions, qualification_history: ds.qualification_history, opportunity_history: ds.opportunity_history, activations: ds.activations, targets: ds.targets, payments: (app.payments = app.payments || []) };
    const upsertInto = { brands: ds.brands, contacts: ds.contacts, opportunities: ds.opportunities, campaigns: ds.campaigns, tasks: (app.tasks = app.tasks || []), campaign_plans: (app.campaign_plans = app.campaign_plans || []) };
    const upsertKey = Object.assign({}, ID_FIELD, { campaign_plans: 'sponsor_campaign_id' });
    app.audit = [];
    const importIdx = importRec ? records.indexOf(importRec) : -1;
    records.forEach((r, i) => {
      if (r.collection === 'dataset') return;
      // records written before the latest dataset import that target source tables are dropped
      const sourceTable = ['interactions', 'qualification_history', 'opportunity_history', 'activations', 'targets', 'brands', 'contacts', 'opportunities', 'campaigns'].includes(r.collection);
      if (sourceTable && i < importIdx) return;
      const data = normalizeRow(r.data || {});
      if (r.collection === 'audit') { app.audit.push(r.data); return; }
      if (r.collection === 'settings') { app.settings = Object.assign({}, app.settings, r.data); return; }
      if (appendTo[r.collection]) { appendTo[r.collection].push(Object.assign({ _user: true }, data)); return; }
      if (upsertInto[r.collection]) {
        const arr = upsertInto[r.collection]; const key = upsertKey[r.collection];
        const idx = arr.findIndex((x) => x[key] === data[key]);
        if (idx >= 0) arr[idx] = Object.assign({}, arr[idx], data, { _user: true });
        else arr.push(Object.assign({ _user: true }, data));
      }
    });
    return { dataset: ds, app };
  }

  // ---------- snapshot (as-of) ----------
  function snapshot(state, asOf) {
    const ds = state.dataset, app = state.app || {};
    const ev = ds.event || {};
    const histEnd = ev.history_end ? ev.history_end.slice(0, 10) : null;
    asOf = asOf || histEnd || istDate(Date.now());
    const cut = cutoffMs(asOf);
    const issues = [];
    const upto = (rows, f) => rows.filter((r) => { const t = ts(r[f]); return !isNaN(t) && t <= cut; });

    const brands = upto(dedupe(ds.brands, 'brand_id', issues, 'brands'), 'created_at');
    const contacts = upto(dedupe(ds.contacts, 'contact_id', issues, 'contacts'), 'created_at');
    const campaignsSrc = dedupe(ds.campaigns, 'sponsor_campaign_id', issues, 'campaigns');
    const interactions = upto(dedupe(ds.interactions, 'interaction_id', issues, 'interactions'), 'occurred_at')
      .sort((a, b) => ts(a.occurred_at) - ts(b.occurred_at));
    const qualHist = upto(dedupe(ds.qualification_history, 'history_id', issues, 'qualification_history'), 'effective_at');
    const opps = upto(dedupe(ds.opportunities, 'opportunity_id', issues, 'opportunities'), 'created_at');
    const oppHist = upto(dedupe(ds.opportunity_history, 'history_id', issues, 'opportunity_history'), 'effective_at');
    const activations = upto(dedupe(ds.activations, 'activation_id', issues, 'activations'), 'linked_at');
    const targetsAll = upto(ds.targets || [], 'effective_at').sort((a, b) => ts(a.effective_at) - ts(b.effective_at));
    const target = targetsAll[targetsAll.length - 1] || null;
    const payments = upto(dedupe(app.payments || [], 'payment_id', issues, 'payments'), 'received_at');

    const byId = (arr, k) => { const m = {}; arr.forEach((x) => (m[x[k]] = x)); return m; };
    const brandById = byId(brands, 'brand_id');
    const campById = byId(campaignsSrc, 'sponsor_campaign_id');
    const plans = byId(app.campaign_plans || [], 'sponsor_campaign_id');

    // latest version per entity (ties broken by history_id order)
    const latest = (rows, key) => {
      const m = {};
      rows.slice().sort((a, b) => ts(a.effective_at) - ts(b.effective_at) || String(a.history_id).localeCompare(String(b.history_id)))
        .forEach((r) => (m[r[key]] = r));
      return m;
    };
    const qualLatest = latest(qualHist, 'brand_id');
    const oppLatestMap = latest(oppHist, 'opportunity_id');
    const histByOpp = {};
    oppHist.forEach((h) => (histByOpp[h.opportunity_id] = histByOpp[h.opportunity_id] || []).push(h));
    Object.values(histByOpp).forEach((a) => a.sort((x, y) => ts(x.effective_at) - ts(y.effective_at)));

    const channelOf = (cid) => (campById[cid] ? campById[cid].channel : null);
    const groupOf = (cid) => { const ch = channelOf(cid); return ch ? (WARM_CHANNELS.includes(ch) ? 'warm' : 'cold') : 'unknown'; };

    const payByOpp = {};
    payments.forEach((p) => (payByOpp[p.opportunity_id] = (payByOpp[p.opportunity_id] || 0) + (p.amount_inr || 0)));

    const settings = Object.assign({ advance_pct: 50, advance_due_days: 7, balance_due_date: '2025-04-05' }, app.settings || {});

    const opportunities = opps.map((o) => {
      const l = oppLatestMap[o.opportunity_id];
      const hist = histByOpp[o.opportunity_id] || [];
      const reached = new Set(hist.map((h) => h.stage));
      const firstAt = hist[0] ? hist[0].effective_at : o.created_at;
      const lastAt = l ? l.effective_at : o.created_at;
      const stage = l ? l.stage : 'prospecting';
      const confirmedAt = (hist.find((h) => h.stage === 'partner_confirmed') || {}).effective_at || null;
      return {
        opportunity_id: o.opportunity_id, opportunity_name: o.opportunity_name, brand_id: o.brand_id,
        brand_name: (brandById[o.brand_id] || {}).brand_name || o.brand_name,
        industry: (brandById[o.brand_id] || {}).industry || null,
        stage, is_open: OPEN.includes(stage),
        proposed_value_inr: l ? l.proposed_value_inr : null,
        confirmed_value_inr: l ? l.confirmed_value_inr || 0 : 0,
        support_type: o.support_type, owner_name: l ? l.owner_name : null, owner_id: l ? l.owner_id : null,
        originating_campaign_name: o.originating_campaign_name, sponsor_campaign_id: o.sponsor_campaign_id,
        channel: channelOf(o.sponsor_campaign_id), channel_group: groupOf(o.sponsor_campaign_id),
        primary_contact_name: o.primary_contact_name, created_at: o.created_at,
        first_stage_at: firstAt, last_update_at: lastAt, confirmed_at: confirmedAt,
        days_since_update: daysBetween(ts(lastAt), cut),
        reached_stages: STAGES.filter((s) => reached.has(s)).concat(reached.has('lost') ? ['lost'] : [], reached.has('withdrawn') ? ['withdrawn'] : []),
        ever_confirmed: reached.has('partner_confirmed'),
        cash_received_inr: payByOpp[o.opportunity_id] || 0,
        user_edited: hist.some((h) => h._user),
      };
    });
    const oppById = byId(opportunities, 'opportunity_id');

    // brand-level qualification latest
    const qualificationLatest = Object.values(qualLatest).filter((q) => brandById[q.brand_id]);

    const snap = {
      as_of: asOf, cutoff_ms: cut, event: ev, settings, thresholds: THRESHOLDS,
      days_to_event: ev.event_starts_at ? Math.ceil((ts(ev.event_starts_at) - cut) / DAY) : null,
      target, targets_history: targetsAll,
      brands, contacts, interactions, qualification_history: qualHist, qualification_latest: qualificationLatest,
      opportunities, opportunity_history: oppHist, activations, payments,
      campaigns_source: campaignsSrc, plans, campById, brandById, oppById,
      tasks: (app.tasks || []).slice(), audit: (app.audit || []).slice(),
      data_issues: issues, meta: ds.meta || {},
      groupOf, channelOf,
    };
    snap.installments = buildInstallments(snap);
    return snap;
  }

  // ---------- receivables schedule (payment terms are an app assumption) ----------
  function buildInstallments(snap) {
    const s = snap.settings; const out = [];
    snap.opportunities.filter((o) => o.stage === 'partner_confirmed' && o.support_type === 'cash' && o.confirmed_value_inr > 0).forEach((o) => {
      const conf = (o.confirmed_at || o.last_update_at).slice(0, 10);
      const adv = Math.round((o.confirmed_value_inr * s.advance_pct) / 100);
      const advDue = addDays(conf, s.advance_due_days);
      let balDue = s.balance_due_date; if (balDue < advDue) balDue = advDue;
      let paid = o.cash_received_inr;
      const mk = (label, amount, due) => {
        const covered = Math.max(0, Math.min(amount, paid)); paid -= covered;
        const dueMs = cutoffMs(due);
        const outstanding = amount - covered;
        out.push({ opportunity_id: o.opportunity_id, brand_name: o.brand_name, owner_name: o.owner_name, installment: label, amount_inr: amount, due_date: due, paid_inr: covered, outstanding_inr: outstanding, status: outstanding <= 0 ? 'paid' : dueMs <= snap.cutoff_ms ? 'overdue' : 'upcoming', days_overdue: outstanding > 0 && dueMs <= snap.cutoff_ms ? daysBetween(dueMs, snap.cutoff_ms) : 0 });
      };
      mk('advance', adv, advDue); mk('balance', o.confirmed_value_inr - adv, balDue);
    });
    return out;
  }

  // ---------- core metrics ----------
  function campaignMetrics(snap) {
    const ids = new Set(snap.campaigns_source.map((c) => c.sponsor_campaign_id));
    Object.keys(snap.plans).forEach((k) => ids.add(k));
    const rows = [];
    for (const id of ids) {
      const c = snap.campById[id] || {}; const plan = snap.plans[id] || {};
      const I = snap.interactions.filter((i) => i.sponsor_campaign_id === id);
      const uniq = (arr, f) => new Set(arr.map((x) => x[f]).filter(Boolean)).size;
      const roots = I.filter((i) => ROOT_EVENTS.includes(i.event_type));
      const replies = I.filter((i) => i.event_type === 'replied');
      const posB = uniq(replies.filter((i) => i.outcome === 'positive'), 'brand_id');
      const meetB = uniq(I.filter((i) => i.event_type === 'meeting_held'), 'brand_id');
      const quals = snap.qualification_latest.filter((q) => q.sponsor_campaign_id === id);
      const qualified = quals.filter((q) => q.qualification_status === 'qualified').length;
      const O = snap.opportunities.filter((o) => o.sponsor_campaign_id === id);
      const confirmed = O.filter((o) => o.stage === 'partner_confirmed');
      const closed = O.filter((o) => CLOSED.includes(o.stage));
      const brandsReached = uniq(roots, 'brand_id');
      const confirmedValue = confirmed.reduce((a, o) => a + o.confirmed_value_inr, 0);
      const cashCollected = O.reduce((a, o) => a + o.cash_received_inr, 0);
      const spend = plan.spend_inr != null ? plan.spend_inr : null;
      const lastAct = I.length ? I[I.length - 1].occurred_at : null;
      const m = {
        sponsor_campaign_id: id, campaign_name: c.campaign_name || plan.campaign_name, channel: c.channel || plan.channel,
        channel_group: c.channel ? (WARM_CHANNELS.includes(c.channel) ? 'warm' : 'cold') : (plan.channel_group || 'planned'),
        owner_name: plan.owner_name || c.owner_name, status: plan.status || 'active', is_source_campaign: !!snap.campById[id],
        objective: c.objective || plan.objective, audience: c.audience || plan.audience,
        touches: roots.length, outreach_sent: I.filter((i) => i.event_type === 'outreach_sent').length,
        attempts: uniq(I, 'attempt_id'), contacts_touched: uniq(roots, 'contact_id'), brands_reached: brandsReached,
        brands_replied: uniq(replies, 'brand_id'), brands_positive: posB, brands_meeting_held: meetB,
        opt_outs: I.filter((i) => i.event_type === 'opt_out').length,
        brands_assessed: quals.length, brands_qualified: qualified,
        brands_dormant: quals.filter((q) => q.qualification_status === 'dormant').length,
        brands_unqualified: quals.filter((q) => q.qualification_status === 'unqualified').length,
        opportunities: O.length, proposals: O.filter((o) => o.reached_stages.includes('proposal_sent')).length,
        open_opportunities: O.filter((o) => o.is_open).length,
        open_pipeline_inr: O.filter((o) => o.is_open).reduce((a, o) => a + (o.proposed_value_inr || 0), 0),
        confirmed: confirmed.length, confirmed_value_inr: confirmedValue,
        confirmed_cash_value_inr: confirmed.filter((o) => o.support_type === 'cash').reduce((a, o) => a + o.confirmed_value_inr, 0),
        lost: O.filter((o) => o.stage === 'lost').length, withdrawn: O.filter((o) => o.stage === 'withdrawn').length,
        closed_opportunities: closed.length,
        cash_collected_inr: cashCollected,
        budget_inr: plan.budget_inr != null ? plan.budget_inr : null, spend_inr: spend,
        spend_provenance: plan.provenance || (spend != null ? 'assumption' : 'missing'),
        last_activity_at: lastAct,
      };
      m.positive_rate = brandsReached ? posB / brandsReached : null;
      m.meeting_rate = brandsReached ? meetB / brandsReached : null;
      m.qualification_rate = brandsReached ? qualified / brandsReached : null;
      m.win_rate_closed = closed.length ? confirmed.length / closed.length : null;
      m.brand_to_confirmed_rate = brandsReached ? confirmed.length / brandsReached : null;
      m.avg_deal_inr = confirmed.length ? confirmedValue / confirmed.length : null;
      m.cost_per_meeting_inr = spend != null && meetB ? spend / meetB : null;
      m.cost_per_confirmed_inr = spend != null && confirmed.length ? spend / confirmed.length : null;
      m.value_per_rupee = spend ? confirmedValue / spend : null;
      Object.assign(m, campaignHealth(m));
      rows.push(m);
    }
    return rows.sort((a, b) => String(a.sponsor_campaign_id).localeCompare(String(b.sponsor_campaign_id)));
  }

  function campaignHealth(m) {
    const T = THRESHOLDS; const why = [];
    if (!m.is_source_campaign && !m.brands_reached) return { health: 'PLANNED', health_reason: 'No activity recorded yet.' };
    if (m.status === 'stopped') return { health: 'STOPPED', health_reason: 'Marked stopped by the team.' };
    if (m.confirmed >= T.scale.min_confirmed && (m.win_rate_closed || 0) >= T.scale.min_win_rate) {
      why.push(`${m.confirmed} confirmed, win rate ${pct(m.win_rate_closed, 0)} of closed opps`);
      return { health: 'SCALE', health_reason: why.join('; ') };
    }
    if (m.brands_reached >= T.stop.min_brands_reached && m.confirmed <= T.stop.max_confirmed && m.closed_opportunities >= T.stop.min_closed_opps) {
      return { health: 'STOP', health_reason: `${m.brands_reached} brands reached, ${m.closed_opportunities} closed opps, 0 confirmed` };
    }
    if (m.brands_meeting_held >= T.fix.min_meetings && m.confirmed <= T.fix.max_confirmed) {
      return { health: 'FIX', health_reason: `${m.brands_meeting_held} brands met but 0 confirmed — conversion after the meeting is the bottleneck` };
    }
    return { health: 'WATCH', health_reason: `Small sample (${m.brands_reached} brands reached, ${m.closed_opportunities} closed opps)` };
  }

  function stageWinRates(snap) {
    // P(confirmed | reached stage S), among closed opps, by channel group
    const groups = ['all', 'warm', 'cold']; const out = {};
    groups.forEach((g) => {
      out[g] = {};
      const pool = snap.opportunities.filter((o) => (g === 'all' || o.channel_group === g) && CLOSED.includes(o.stage));
      STAGES.slice(0, 4).forEach((s) => {
        const reached = pool.filter((o) => o.reached_stages.includes(s));
        const won = reached.filter((o) => o.stage === 'partner_confirmed').length;
        out[g][s] = { n: reached.length, won, p: reached.length ? won / reached.length : null };
      });
    });
    return out;
  }

  function overview(snap) {
    const b = snap.brands, I = snap.interactions;
    const uniqB = (arr) => new Set(arr.map((x) => x.brand_id)).size;
    const roots = I.filter((i) => ROOT_EVENTS.includes(i.event_type));
    const O = snap.opportunities;
    const confirmed = O.filter((o) => o.stage === 'partner_confirmed');
    const confirmedValue = confirmed.reduce((a, o) => a + o.confirmed_value_inr, 0);
    const cashValue = confirmed.filter((o) => o.support_type === 'cash').reduce((a, o) => a + o.confirmed_value_inr, 0);
    const collected = snap.payments.reduce((a, p) => a + (p.amount_inr || 0), 0);
    const inst = snap.installments;
    const overdue = inst.filter((x) => x.status === 'overdue').reduce((a, x) => a + x.outstanding_inr, 0);
    const upcoming = inst.filter((x) => x.status === 'upcoming').reduce((a, x) => a + x.outstanding_inr, 0);
    const qualified = snap.qualification_latest.filter((q) => q.qualification_status === 'qualified').length;
    const open = O.filter((o) => o.is_open);
    const t = snap.target;
    const qs = {}; snap.qualification_latest.forEach((q) => (qs[q.qualification_status] = (qs[q.qualification_status] || 0) + 1));
    const stages = {}; O.forEach((o) => (stages[o.stage] = (stages[o.stage] || 0) + 1));
    return {
      as_of: snap.as_of, event_name: snap.event.event_name, event_starts_at: snap.event.event_starts_at, days_to_event: snap.days_to_event,
      brands_in_research: b.length, contacts: snap.contacts.length,
      outreach_touches: roots.length, brands_reached: uniqB(roots),
      brands_replied: uniqB(I.filter((i) => i.event_type === 'replied')),
      brands_positive: uniqB(I.filter((i) => i.event_type === 'replied' && i.outcome === 'positive')),
      brands_meeting_held: uniqB(I.filter((i) => i.event_type === 'meeting_held')),
      opt_outs: I.filter((i) => i.event_type === 'opt_out').length,
      qualification_status_counts: qs, brands_qualified: qualified,
      opportunities: O.length, opportunity_stage_counts: stages,
      proposals_sent: O.filter((o) => o.reached_stages.includes('proposal_sent')).length,
      confirmed_partnerships: confirmed.length, confirmed_brands: new Set(confirmed.map((o) => o.brand_id)).size,
      confirmed_value_inr: confirmedValue, confirmed_cash_value_inr: cashValue, confirmed_in_kind_value_inr: confirmedValue - cashValue,
      cash_collected_inr: collected, cash_collection_rate: cashValue ? collected / cashValue : null,
      receivable_overdue_inr: overdue, receivable_upcoming_inr: upcoming,
      open_opportunities: open.length, open_pipeline_inr: open.reduce((a, o) => a + (o.proposed_value_inr || 0), 0),
      stale_open_opportunities: open.filter((o) => o.days_since_update > THRESHOLDS.stale_days).length,
      target_version: t ? t.target_version : null,
      qualified_brands_goal: t ? t.qualified_brands_goal : null, confirmed_partnerships_goal: t ? t.confirmed_partnerships_goal : null,
      qualified_attainment: t && t.qualified_brands_goal ? qualified / t.qualified_brands_goal : null,
      confirmed_attainment: t && t.confirmed_partnerships_goal ? confirmed.length / t.confirmed_partnerships_goal : null,
      confirmed_gap: t ? Math.max(0, t.confirmed_partnerships_goal - confirmed.length) : null,
      activations: snap.activations.length,
      provenance: {
        source: 'brands, contacts, interactions, qualification, opportunities, history, targets, activations',
        simulated: 'payments / cash collected (seed receipts are simulated) + payment terms',
        assumption: 'campaign budgets & spend',
      },
    };
  }

  function funnel(snap, campaignId) {
    const I = snap.interactions.filter((i) => !campaignId || i.sponsor_campaign_id === campaignId);
    const uniqB = (arr) => new Set(arr.map((x) => x.brand_id)).size;
    const O = snap.opportunities.filter((o) => !campaignId || o.sponsor_campaign_id === campaignId);
    const Q = snap.qualification_latest.filter((q) => !campaignId || q.sponsor_campaign_id === campaignId);
    const confirmed = O.filter((o) => o.stage === 'partner_confirmed');
    const steps = [
      { step: 'Brands reached (prospects)', value: uniqB(I.filter((i) => ROOT_EVENTS.includes(i.event_type))) },
      { step: 'Brands replied', value: uniqB(I.filter((i) => i.event_type === 'replied')) },
      { step: 'Positive replies (brands)', value: uniqB(I.filter((i) => i.event_type === 'replied' && i.outcome === 'positive')) },
      { step: 'Conversations held (brands)', value: uniqB(I.filter((i) => i.event_type === 'meeting_held')) },
      { step: 'Qualified brands (latest)', value: Q.filter((q) => q.qualification_status === 'qualified').length },
      { step: 'Proposals sent (opps)', value: O.filter((o) => o.reached_stages.includes('proposal_sent')).length },
      { step: 'Signed / confirmed (opps)', value: confirmed.length },
      { step: 'Deals with cash received', value: confirmed.filter((o) => o.cash_received_inr > 0).length },
    ];
    steps.forEach((s, i) => { s.conversion_from_previous = i && steps[i - 1].value ? s.value / steps[i - 1].value : null; });
    const value = {
      proposed_value_of_proposals_inr: O.filter((o) => o.reached_stages.includes('proposal_sent')).reduce((a, o) => a + (o.proposed_value_inr || 0), 0),
      confirmed_value_inr: confirmed.reduce((a, o) => a + o.confirmed_value_inr, 0),
      cash_collected_inr: O.reduce((a, o) => a + o.cash_received_inr, 0),
    };
    return { campaign: campaignId || 'all', steps, value, note: 'Brand-level counts are de-duplicated; qualification uses the latest version ≤ as-of date; opportunities use latest stage.' };
  }

  function bottlenecks(snap) {
    const O = snap.opportunities; const res = [];
    for (let i = 0; i < STAGES.length - 1; i++) {
      const s = STAGES[i], n = STAGES[i + 1];
      ['warm', 'cold'].forEach((g) => {
        const reached = O.filter((o) => o.channel_group === g && o.reached_stages.includes(s));
        const adv = reached.filter((o) => o.reached_stages.includes(n));
        const stuck = reached.filter((o) => o.stage === s);
        res.push({ from: s, to: n, channel_group: g, reached: reached.length, advanced: adv.length, rate: reached.length ? adv.length / reached.length : null, currently_stuck: stuck.length, stuck_value_inr: stuck.reduce((a, o) => a + (o.proposed_value_inr || 0), 0) });
      });
    }
    // dwell time per stage
    const dwell = {};
    Object.values(groupBy(snap.opportunity_history, 'opportunity_id')).forEach((h) => {
      h.sort((a, b) => ts(a.effective_at) - ts(b.effective_at));
      for (let i = 0; i < h.length - 1; i++) (dwell[h[i].stage] = dwell[h[i].stage] || []).push((ts(h[i + 1].effective_at) - ts(h[i].effective_at)) / DAY);
    });
    const dwellStats = Object.fromEntries(Object.entries(dwell).map(([k, v]) => [k, { n: v.length, median_days: median(v), avg_days: r2(v.reduce((a, b) => a + b, 0) / v.length) }]));
    const cycle = O.filter((o) => o.stage === 'partner_confirmed').map((o) => (ts(o.confirmed_at) - ts(o.first_stage_at)) / DAY);
    const stale = O.filter((o) => o.is_open && o.days_since_update > THRESHOLDS.stale_days)
      .sort((a, b) => (b.proposed_value_inr || 0) - (a.proposed_value_inr || 0))
      .map((o) => pick(o, ['opportunity_id', 'brand_name', 'stage', 'proposed_value_inr', 'owner_name', 'originating_campaign_name', 'channel_group', 'days_since_update']));
    const qualFunnel = {};
    snap.qualification_latest.forEach((q) => { const g = snap.groupOf(q.sponsor_campaign_id); qualFunnel[g] = qualFunnel[g] || {}; qualFunnel[g][q.qualification_status] = (qualFunnel[g][q.qualification_status] || 0) + 1; });
    return { stage_conversion: res, stage_dwell: dwellStats, sales_cycle_days_confirmed: { n: cycle.length, median: median(cycle), min: cycle.length ? Math.min(...cycle) : null, max: cycle.length ? Math.max(...cycle) : null }, stale_open_opportunities: stale, qualification_by_channel_group: qualFunnel, stale_threshold_days: THRESHOLDS.stale_days };
  }

  function forecast(snap, overrides) {
    const ov = overrides || {};
    const wr = stageWinRates(snap);
    const s = snap.settings;
    const daysLeft = snap.days_to_event;
    const collectedToDate = snap.payments.reduce((a, p) => a + (p.amount_inr || 0), 0);
    const pOverdue = ov.p_collect_overdue != null ? ov.p_collect_overdue : 0.6;
    const pUpcoming = ov.p_collect_upcoming != null ? ov.p_collect_upcoming : 0.85;
    const preEvent = (x) => ts(`${x.due_date}T23:59:59${IST}`) <= ts(snap.event.event_starts_at);
    let expectedReceivables = 0;
    snap.installments.filter((x) => x.outstanding_inr > 0).forEach((x) => {
      if (daysLeft != null && daysLeft <= 0) return; // festival started: pre-festival window closed
      const p = x.status === 'overdue' ? pOverdue : preEvent(x) ? pUpcoming : 0.3;
      expectedReceivables += x.outstanding_inr * p;
    });
    const cycle = bottlenecks(snap).sales_cycle_days_confirmed.median || 10;
    const open = snap.opportunities.filter((o) => o.is_open);
    const rows = open.map((o) => {
      const g = wr[o.channel_group] && wr[o.channel_group][o.stage];
      const gAll = wr.all[o.stage];
      let p = g && g.n >= THRESHOLDS.low_sample_n ? g.p : gAll && gAll.n ? gAll.p : 0;
      const basis = g && g.n >= THRESHOLDS.low_sample_n ? `${o.channel_group} ${o.stage} history (n=${g.n})` : `all-channel ${o.stage} history (n=${gAll ? gAll.n : 0}, low sample)`;
      if (ov.win_rate_multiplier) p = Math.min(1, p * ov.win_rate_multiplier);
      const stalePenalty = o.days_since_update > THRESHOLDS.stale_days ? 0.5 : 1;
      const timeOk = daysLeft == null ? 1 : daysLeft > cycle + s.advance_due_days ? 1 : daysLeft > s.advance_due_days ? 0.5 : 0;
      const cashShare = o.support_type === 'cash' ? 1 : 0;
      const advShare = s.advance_pct / 100;
      const expectedCash = (o.proposed_value_inr || 0) * p * stalePenalty * cashShare * timeOk * (advShare + (1 - advShare) * 0.5);
      return { opportunity_id: o.opportunity_id, brand_name: o.brand_name, stage: o.stage, channel_group: o.channel_group, proposed_value_inr: o.proposed_value_inr, win_probability: r2(p * stalePenalty), probability_basis: basis + (stalePenalty < 1 ? '; halved because stale' : ''), expected_pre_event_cash_inr: Math.round(expectedCash) };
    });
    const pipelineCash = rows.reduce((a, r) => a + r.expected_pre_event_cash_inr, 0);
    return {
      as_of: snap.as_of, days_to_event: daysLeft,
      cash_collected_to_date_inr: collectedToDate,
      expected_from_receivables_inr: Math.round(expectedReceivables),
      expected_from_open_pipeline_inr: pipelineCash,
      projected_pre_event_cash_inr: Math.round(collectedToDate + expectedReceivables + pipelineCash),
      assumptions: [
        `Payment terms (app setting): ${s.advance_pct}% advance due ${s.advance_due_days} days after confirmation, balance due ${s.balance_due_date}.`,
        `Overdue installments collected before the event with p=${pOverdue}; upcoming pre-event installments p=${pUpcoming}.`,
        'Open-deal win probability = historical P(confirmed | reached stage) for the same channel group among closed opportunities; falls back to all-channel when n<5.',
        `Deals idle > ${THRESHOLDS.stale_days} days get half probability; deals that cannot finish the median ${cycle}-day cycle + advance window before the event are discounted.`,
        'Only cash deals count; balance of a newly-signed deal assumed 50% collected pre-event.',
      ],
      win_rates_used: wr, pipeline_detail: rows.sort((a, b) => b.expected_pre_event_cash_inr - a.expected_pre_event_cash_inr),
    };
  }

  function timeseries(snap) {
    const weeks = {};
    const add = (ms, k, v) => { const w = weekStart(ms); weeks[w] = weeks[w] || { week_start: w }; weeks[w][k] = (weeks[w][k] || 0) + v; };
    snap.interactions.forEach((i) => {
      const t = ts(i.occurred_at);
      if (ROOT_EVENTS.includes(i.event_type)) add(t, 'touches', 1);
      if (i.event_type === 'replied' && i.outcome === 'positive') add(t, 'positive_replies', 1);
      if (i.event_type === 'meeting_held') add(t, 'meetings_held', 1);
    });
    snap.opportunities.forEach((o) => { if (o.confirmed_at && ts(o.confirmed_at) <= snap.cutoff_ms) { add(ts(o.confirmed_at), 'confirmations', 1); add(ts(o.confirmed_at), 'confirmed_value_inr', o.confirmed_value_inr || (o.proposed_value_inr || 0)); } });
    snap.payments.forEach((p) => add(ts(p.received_at), 'cash_collected_inr', p.amount_inr || 0));
    const out = Object.values(weeks).sort((a, b) => a.week_start.localeCompare(b.week_start));
    let cv = 0, cc = 0, cn = 0;
    out.forEach((w) => { ['touches', 'positive_replies', 'meetings_held', 'confirmations', 'confirmed_value_inr', 'cash_collected_inr'].forEach((k) => (w[k] = w[k] || 0)); cv += w.confirmed_value_inr; cc += w.cash_collected_inr; cn += w.confirmations; w.cumulative_confirmed_value_inr = cv; w.cumulative_cash_collected_inr = cc; w.cumulative_confirmations = cn; });
    return out;
  }

  function breakdown(snap, dim) {
    // dim: owner | industry | channel_group | channel
    const key = { owner: 'owner_name', industry: 'industry', channel_group: 'channel_group', channel: 'channel' }[dim] || dim;
    const g = groupBy(snap.opportunities, key);
    return Object.entries(g).map(([k, O]) => {
      const conf = O.filter((o) => o.stage === 'partner_confirmed'); const closed = O.filter((o) => CLOSED.includes(o.stage));
      return { [dim]: k, opportunities: O.length, open: O.filter((o) => o.is_open).length, confirmed: conf.length, win_rate_closed: closed.length ? r2(conf.length / closed.length) : null, confirmed_value_inr: conf.reduce((a, o) => a + o.confirmed_value_inr, 0), open_pipeline_inr: O.filter((o) => o.is_open).reduce((a, o) => a + (o.proposed_value_inr || 0), 0), cash_collected_inr: O.reduce((a, o) => a + o.cash_received_inr, 0), stale_open: O.filter((o) => o.is_open && o.days_since_update > THRESHOLDS.stale_days).length };
    }).sort((a, b) => b.confirmed_value_inr - a.confirmed_value_inr);
  }

  function recommendations(snap) {
    const cm = campaignMetrics(snap); const ov = overview(snap); const bn = bottlenecks(snap); const recs = [];
    cm.filter((c) => c.health === 'SCALE').forEach((c) => recs.push({ priority: 1, type: 'scale', title: `Scale ${c.campaign_name}`, evidence: `${c.confirmed} confirmed of ${c.closed_opportunities} closed (${pct(c.win_rate_closed, 0)}), ${inr(c.confirmed_value_inr)} confirmed from ${c.brands_reached} brands reached.`, action: 'Add sourcing capacity (more intros/referrals) and protect owner time for these deals.' }));
    cm.filter((c) => c.health === 'STOP').forEach((c) => recs.push({ priority: 2, type: 'stop', title: `Stop or redesign ${c.campaign_name}`, evidence: `${c.outreach_sent} sends to ${c.brands_reached} brands → ${c.brands_meeting_held} meetings → 0 confirmed; ${c.open_opportunities} open opps worth ${inr(c.open_pipeline_inr)}.`, action: 'Pause new volume; give the open deals one closing push with a deadline, then redeploy hours to warm channels.' }));
    cm.filter((c) => c.health === 'FIX').forEach((c) => recs.push({ priority: 2, type: 'fix', title: `Fix post-meeting conversion in ${c.campaign_name}`, evidence: c.health_reason, action: 'Review the proposal / pricing used after meetings; test a tiered package with a cash-first advance.' }));
    const overdue = snap.installments.filter((x) => x.status === 'overdue');
    if (overdue.length) recs.push({ priority: 1, type: 'collect', title: `Collect ${inr(ov.receivable_overdue_inr)} overdue from ${new Set(overdue.map((x) => x.opportunity_id)).size} sponsors`, evidence: 'Installments past due per payment terms (payment data is simulated).', action: 'Owner calls + finance follow-up within 48h; hold activation assets until advance clears.' });
    if (bn.stale_open_opportunities.length) recs.push({ priority: 2, type: 'unstick', title: `Unstick ${bn.stale_open_opportunities.length} stale open deals`, evidence: `${inr(bn.stale_open_opportunities.reduce((a, o) => a + (o.proposed_value_inr || 0), 0))} face value idle > ${THRESHOLDS.stale_days} days.`, action: 'Assign a close-or-kill date per deal; prioritise negotiating stage first.' });
    if (ov.confirmed_gap > 0) recs.push({ priority: 1, type: 'target', title: `Close the gap of ${ov.confirmed_gap} partnerships to the ${ov.target_version}`, evidence: `${ov.confirmed_partnerships} confirmed vs goal ${ov.confirmed_partnerships_goal}; ${ov.days_to_event > 0 ? ov.days_to_event + ' days to event' : 'festival already started — lesson for the next cycle'}.`, action: ov.days_to_event > 0 ? 'Focus remaining capacity on warm negotiating deals and renewals with the shortest cycle.' : 'Carry the gap into next cycle planning: start warm sourcing earlier (median cycle ~10 days + 7-day advance window).' });
    return recs.sort((a, b) => a.priority - b.priority);
  }

  function brandDetail(snap, query) {
    const q = String(query || '').toLowerCase().trim();
    const matches = snap.brands.filter((b) => b.brand_id.toLowerCase() === q || (b.brand_name || '').toLowerCase() === q);
    const fuzzy = matches.length ? matches : snap.brands.filter((b) => (b.brand_name || '').toLowerCase().includes(q));
    return fuzzy.slice(0, 5).map((b) => ({
      brand: b,
      contacts: snap.contacts.filter((c) => c.brand_id === b.brand_id),
      qualification_latest: snap.qualification_latest.find((x) => x.brand_id === b.brand_id) || null,
      qualification_history: snap.qualification_history.filter((x) => x.brand_id === b.brand_id).sort((x, y) => ts(x.effective_at) - ts(y.effective_at)),
      interactions: snap.interactions.filter((i) => i.brand_id === b.brand_id).map((i) => pick(i, ['occurred_at', 'campaign_name', 'contact_name', 'event_type', 'outcome', 'summary', 'attempt_id'])),
      opportunities: snap.opportunities.filter((o) => o.brand_id === b.brand_id),
      payments: snap.payments.filter((p) => snap.opportunities.some((o) => o.brand_id === b.brand_id && o.opportunity_id === p.opportunity_id)),
      installments: snap.installments.filter((x) => snap.opportunities.some((o) => o.brand_id === b.brand_id && o.opportunity_id === x.opportunity_id)),
      activations: snap.activations.filter((a) => a.brand_id === b.brand_id),
    }));
  }

  // ---------- generic query (for unfamiliar questions) ----------
  function tableRows(snap, table) {
    const qualMap = {}; snap.qualification_latest.forEach((q) => (qualMap[q.brand_id] = q.qualification_status));
    const reached = {}; snap.interactions.forEach((i) => { if (ROOT_EVENTS.includes(i.event_type)) (reached[i.brand_id] = reached[i.brand_id] || new Set()).add(i.campaign_name); });
    switch (table) {
      case 'brands': return snap.brands.map((b) => Object.assign({}, b, { latest_qualification_status: qualMap[b.brand_id] || null, campaigns_touched: reached[b.brand_id] ? [...reached[b.brand_id]].join(', ') : null, n_contacts: snap.contacts.filter((c) => c.brand_id === b.brand_id).length }));
      case 'contacts': return snap.contacts;
      case 'interactions': return snap.interactions.map((i) => Object.assign({}, i, { channel_group: snap.groupOf(i.sponsor_campaign_id) }));
      case 'qualification_latest': return snap.qualification_latest.map((q) => Object.assign({}, q, { channel_group: snap.groupOf(q.sponsor_campaign_id), industry: (snap.brandById[q.brand_id] || {}).industry }));
      case 'qualification_history': return snap.qualification_history;
      case 'opportunities': return snap.opportunities.map((o) => { const x = Object.assign({}, o); x.reached_stages = o.reached_stages.join('>'); return x; });
      case 'opportunity_history': return snap.opportunity_history;
      case 'payments': return snap.payments;
      case 'installments': return snap.installments;
      case 'campaigns': return campaignMetrics(snap);
      case 'tasks': return snap.tasks;
      case 'activations': return snap.activations;
      case 'targets': return snap.targets_history;
      default: return null;
    }
  }
  const TABLES = ['brands', 'contacts', 'interactions', 'qualification_latest', 'qualification_history', 'opportunities', 'opportunity_history', 'payments', 'installments', 'campaigns', 'tasks', 'activations', 'targets'];

  function query(snap, spec) {
    const rows = tableRows(snap, spec.table);
    if (!rows) return { error: `Unknown table "${spec.table}". Available: ${TABLES.join(', ')}` };
    const fields = rows.length ? Object.keys(rows[0]) : [];
    const norm = (v) => (v == null ? v : typeof v === 'string' ? v.toLowerCase() : v);
    const num = (v) => (typeof v === 'number' ? v : v != null && v !== '' && !isNaN(Number(v)) && !/^\d{4}-/.test(String(v)) ? Number(v) : v);
    const cmpVal = (a) => (typeof a === 'string' && /^\d{4}-\d{2}-\d{2}/.test(a) ? ts(a.length === 10 ? a + 'T23:59:59' + IST : a) : a);
    const bad = [];
    let out = rows.filter((r) => (spec.filters || []).every((f) => {
      if (!(f.field in r)) { bad.push(f.field); return false; }
      const a = r[f.field]; const v = num(f.value);
      switch (f.op) {
        case 'eq': return norm(a) === norm(v) || a == v; // eslint-disable-line eqeqeq
        case 'neq': return !(norm(a) === norm(v) || a == v); // eslint-disable-line eqeqeq
        case 'gt': return cmpVal(a) > cmpVal(v);
        case 'gte': return cmpVal(a) >= cmpVal(v);
        case 'lt': return cmpVal(a) < cmpVal(v);
        case 'lte': return cmpVal(a) <= cmpVal(v);
        case 'contains': return String(a || '').toLowerCase().includes(String(f.value).toLowerCase());
        case 'in': return String(f.value).split(',').map((s) => s.trim().toLowerCase()).includes(String(a).toLowerCase());
        case 'not_in': return !String(f.value).split(',').map((s) => s.trim().toLowerCase()).includes(String(a).toLowerCase());
        case 'is_null': return a == null;
        case 'not_null': return a != null;
        default: return true;
      }
    }));
    if (bad.length) return { error: `Unknown field(s) ${[...new Set(bad)].join(', ')} in table ${spec.table}. Fields: ${fields.join(', ')}` };
    const aggs = spec.aggregations || [];
    if (spec.group_by && spec.group_by.length || aggs.length) {
      const gb = spec.group_by || [];
      const keyOf = (r) => gb.map((g) => { const [f, gran] = g.split(':'); const v = r[f]; if (gran && v) return gran === 'month' ? String(v).slice(0, 7) : gran === 'week' ? weekStart(ts(v)) : String(v).slice(0, 10); return v; });
      const groups = new Map();
      out.forEach((r) => { const k = JSON.stringify(keyOf(r)); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
      const useAggs = aggs.length ? aggs : [{ op: 'count' }];
      let res = [...groups.entries()].map(([k, rs]) => {
        const o = {}; JSON.parse(k).forEach((v, i) => (o[gb[i]] = v));
        useAggs.forEach((a) => {
          const vals = a.field ? rs.map((r) => r[a.field]).filter((v) => v != null) : rs;
          const nums = vals.map(Number).filter((v) => !isNaN(v));
          const name = a.op + (a.field ? '_' + a.field : '');
          o[name] = a.op === 'count' ? rs.length : a.op === 'count_distinct' ? new Set(vals).size : a.op === 'sum' ? nums.reduce((x, y) => x + y, 0) : a.op === 'avg' ? (nums.length ? r2(nums.reduce((x, y) => x + y, 0) / nums.length) : null) : a.op === 'min' ? (nums.length ? Math.min(...nums) : null) : a.op === 'max' ? (nums.length ? Math.max(...nums) : null) : a.op === 'median' ? median(nums) : null;
        });
        return o;
      });
      if (spec.sort_by) res.sort((a, b) => (spec.sort_desc ? -1 : 1) * ((a[spec.sort_by] > b[spec.sort_by]) - (a[spec.sort_by] < b[spec.sort_by])));
      return { table: spec.table, as_of: snap.as_of, matched_rows: out.length, groups: res.slice(0, spec.limit || 100) };
    }
    if (spec.sort_by) out = out.slice().sort((a, b) => (spec.sort_desc ? -1 : 1) * ((cmpVal(a[spec.sort_by]) > cmpVal(b[spec.sort_by])) - (cmpVal(a[spec.sort_by]) < cmpVal(b[spec.sort_by]))));
    const lim = Math.min(spec.limit || 25, 200);
    const sel = spec.fields && spec.fields.length ? out.map((r) => pick(r, spec.fields)) : out;
    return { table: spec.table, as_of: snap.as_of, matched_rows: out.length, returned: Math.min(lim, out.length), rows: sel.slice(0, lim) };
  }

  function schema(snap) {
    const s = {}; TABLES.forEach((t) => { const r = tableRows(snap, t); s[t] = { rows: r.length, fields: r.length ? Object.keys(r[0]).filter((k) => !k.startsWith('_')) : [] }; });
    return s;
  }

  // ---------- utils ----------
  function groupBy(arr, k) { const m = {}; arr.forEach((x) => { const v = x[k] == null ? 'unknown' : x[k]; (m[v] = m[v] || []).push(x); }); return m; }
  function median(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = Math.floor(s.length / 2); return r2(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); }
  function pick(o, ks) { const r = {}; ks.forEach((k) => (r[k] = o[k])); return r; }

  const DATA_GAPS = [
    'No real bank receipts: the source only has confirmed_value_inr (reported value). Cash collected uses SIMULATED seed payments plus any receipts the team records in the app.',
    'No spend or budget for sponsor campaigns in the source. Budgets/spend in the app are team ASSUMPTIONS (editable).',
    'No reasons for lost/withdrawn deals, no proposal documents, pricing tiers or package contents.',
    'No contact emails/phones, company size, or sponsor marketing budgets.',
    'No attendee numbers, footfall or ROI for sponsors; activations only record an association, not causal uplift.',
    'No data after history_end (2025-04-20); planned campaign dates are plans, not actuals.',
    'Interactions are attributed to one campaign each; multi-touch attribution is observational, not causal.',
  ];

  return { STAGES, OPEN, CLOSED, THRESHOLDS, TABLES, DATA_GAPS, normalizeDataset, buildState, snapshot, overview, funnel, campaignMetrics, stageWinRates, bottlenecks, forecast, timeseries, breakdown, recommendations, brandDetail, query, schema, inr, pct, toISO, cutoffMs, istDate, addDays, ts };
});
