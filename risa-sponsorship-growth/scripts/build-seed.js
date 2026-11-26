// Builds data/seed.json from data/Sponsor_Dataset.xlsx
//   node scripts/build-seed.js
// Source tables are copied verbatim (normalised timestamps). Everything under "app"
// is an APP LAYER: simulated receipts, assumed budgets, starter tasks, planned campaigns.
'use strict';
const fs = require('fs');
const path = require('path');
const { parseXlsx } = require('../lib/xlsx');
const E = require('../public/engine');

const root = path.join(__dirname, '..');
const sheets = parseXlsx(fs.readFileSync(path.join(root, 'data/Sponsor_Dataset.xlsx')));
const dataset = E.normalizeDataset(sheets, { name: 'Sponsor_Dataset.xlsx (original, provided by RISA Labs)', source: 'original' });

// ---- simulated receipts (clearly flagged) ----
const state0 = E.buildState({ dataset, app: {} }, []);
const snapEnd = E.snapshot(state0, dataset.event.history_end.slice(0, 10));
const everConfirmedCash = snapEnd.opportunities
  .filter((o) => o.ever_confirmed && o.support_type === 'cash')
  .sort((a, b) => a.confirmed_at.localeCompare(b.confirmed_at));
const payments = []; let pid = 1;
const pay = (o, amount, date, inst, note) => payments.push({
  payment_id: 'P' + String(pid++).padStart(3, '0'), opportunity_id: o.opportunity_id, brand_name: o.brand_name,
  amount_inr: amount, received_at: date + 'T15:00:00+05:30', installment: inst, method: 'bank_transfer',
  simulated: true, note: note || 'SIMULATED receipt for demo — the source dataset has no bank receipts.',
});
const overdueIdx = new Set([4, 10, 15]);      // balance still unpaid at festival eve
const postEventIdx = new Set([10]);            // ...but paid after the event (tests no-leakage)
everConfirmedCash.forEach((o, i) => {
  const conf = o.confirmed_at.slice(0, 10);
  const adv = Math.round(o.confirmed_value_inr / 2 || (o.proposed_value_inr || 0) / 2);
  const advLag = 2 + ((i * 5) % 8); // 2..9 days, some later than the 7-day term
  if (o.stage === 'withdrawn') {
    pay(o, adv, E.addDays(conf, advLag), 'advance');
    pay(o, -adv, '2025-03-24', 'refund', 'SIMULATED refund after the partnership was withdrawn.');
    return;
  }
  const value = o.confirmed_value_inr;
  pay(o, adv, E.addDays(conf, advLag), 'advance');
  const isLate = conf >= '2025-03-30';
  if (isLate) return; // signed late: balance not yet received
  if (overdueIdx.has(i)) { if (postEventIdx.has(i)) pay(o, value - adv, '2025-04-16', 'balance'); return; }
  const balDate = E.addDays('2025-03-31', i % 10); // 31 Mar .. 9 Apr
  pay(o, value - adv, balDate, 'balance');
});

const team = { T01: 'Riya Kapoor', T02: 'Kabir Shah', T03: 'Meera Iyer', T05: 'Nisha Rao' };
const campaign_plans = [
  { sponsor_campaign_id: 'SC01', budget_inr: 20000, spend_inr: 18000, team_hours: 90, status: 'active', provenance: 'assumption', notes: 'Email tool + prospect list data (assumed).' },
  { sponsor_campaign_id: 'SC02', budget_inr: 15000, spend_inr: 9000, team_hours: 40, status: 'active', provenance: 'assumption', notes: 'Alumni meet-ups and coffees (assumed).' },
  { sponsor_campaign_id: 'SC03', budget_inr: 30000, spend_inr: 27000, team_hours: 70, status: 'active', provenance: 'assumption', notes: 'LinkedIn Sales Navigator seats (assumed).' },
  { sponsor_campaign_id: 'SC04', budget_inr: 12000, spend_inr: 10000, team_hours: 25, status: 'active', provenance: 'assumption', notes: 'Partner page + boosted posts (assumed).' },
  { sponsor_campaign_id: 'SC05', budget_inr: 40000, spend_inr: 32000, team_hours: 45, status: 'active', provenance: 'assumption', notes: 'Creator referral fees / gifting (assumed).' },
  { sponsor_campaign_id: 'SC06', budget_inr: 5000, spend_inr: 3000, team_hours: 30, status: 'active', provenance: 'assumption', notes: 'Re-engagement email sequence (assumed).' },
  // Planned strategy initiatives (from the 3-slide strategy) - no activity yet
  { sponsor_campaign_id: 'SC07', campaign_name: 'Sponsor Renewal & Upsell Sprint', channel: 'introduction', channel_group: 'warm', owner_name: team.T01, owner_id: 'T01', objective: 'Renew and upsell past confirmed partners into tiered packages', audience: 'Last cycle\'s 24 confirmed partners', budget_inr: 25000, spend_inr: 0, team_hours: 80, status: 'planned', provenance: 'plan' },
  { sponsor_campaign_id: 'SC08', campaign_name: 'Alumni "Give-2" Intro Engine', channel: 'introduction', channel_group: 'warm', owner_name: team.T01, owner_id: 'T01', objective: 'Every alumnus/partner asked for 2 named brand intros', audience: 'Alumni in Bengaluru brand/marketing roles + current partners', budget_inr: 30000, spend_inr: 0, team_hours: 70, status: 'planned', provenance: 'plan' },
  { sponsor_campaign_id: 'SC09', campaign_name: 'Cash-first Tiered Packages', channel: 'pricing', channel_group: 'warm', owner_name: team.T05, owner_id: 'T05', objective: 'Raise average deal size and pre-event collection with tiers + advance terms', audience: 'All active negotiations', budget_inr: 10000, spend_inr: 0, team_hours: 30, status: 'planned', provenance: 'plan' },
  { sponsor_campaign_id: 'SC10', campaign_name: 'Stalled Deal Rescue Sprint', channel: 'email', channel_group: 'cold', owner_name: team.T03, owner_id: 'T03', objective: 'Close-or-kill every open deal idle >14 days within 10 days', audience: 'Open negotiating / proposal-sent opportunities', budget_inr: 5000, spend_inr: 0, team_hours: 35, status: 'planned', provenance: 'plan' },
  { sponsor_campaign_id: 'SC11', campaign_name: 'Creator & Inbound Magnet', channel: 'web_inbound', channel_group: 'warm', owner_name: team.T05, owner_id: 'T05', objective: 'Creators showcase last year\'s activations and route brands to the partner form', audience: 'Bengaluru D2C, edtech, mobility and F&B brands', budget_inr: 45000, spend_inr: 0, team_hours: 50, status: 'planned', provenance: 'plan' },
];

const tasks = [
  { task_id: 'TK001', title: 'Chase overdue balance payments (see Cash tab)', owner_name: team.T01, status: 'open', priority: 'high', due_date: '2025-04-08', related_type: 'campaign', related_id: 'SC02', created_at: '2025-04-06T10:00:00+05:30', created_by: 'seed' },
  { task_id: 'TK002', title: 'Close-or-kill call: Cedar Pantry (negotiating, ₹1.10 L)', owner_name: team.T01, status: 'open', priority: 'high', due_date: '2025-04-09', related_type: 'opportunity', related_id: 'O028', created_at: '2025-04-06T10:00:00+05:30', created_by: 'seed' },
  { task_id: 'TK003', title: 'Send Mosaic Mobility advance invoice reminder', owner_name: 'Nisha Rao', status: 'done', priority: 'medium', due_date: '2025-04-07', related_type: 'opportunity', related_id: 'O004', created_at: '2025-04-03T10:00:00+05:30', created_by: 'seed' },
  { task_id: 'TK004', title: 'Pause new Brand Discovery Email volume; review copy', owner_name: team.T02, status: 'in_progress', priority: 'medium', due_date: '2025-04-05', related_type: 'campaign', related_id: 'SC01', created_at: '2025-03-20T10:00:00+05:30', created_by: 'seed' },
  { task_id: 'TK005', title: 'Ask each confirmed partner for 2 brand introductions', owner_name: team.T01, status: 'open', priority: 'high', due_date: '2025-04-04', related_type: 'campaign', related_id: 'SC02', created_at: '2025-03-25T10:00:00+05:30', created_by: 'seed' },
  { task_id: 'TK006', title: 'Prepare tiered sponsorship deck (Title / Powered-by / Associate / Stall)', owner_name: 'Nisha Rao', status: 'done', priority: 'medium', due_date: '2025-03-18', related_type: 'campaign', related_id: 'SC09', created_at: '2025-03-10T10:00:00+05:30', created_by: 'seed' },
];

const app = {
  description: 'App layer — NOT part of the source dataset. payments are SIMULATED; budgets/spend are ASSUMPTIONS; tasks and SC07–SC11 are planning records.',
  settings: { advance_pct: 50, advance_due_days: 7, balance_due_date: '2025-04-05' },
  campaign_plans, payments, tasks,
};
fs.writeFileSync(path.join(root, 'data/seed.json'), JSON.stringify({ dataset, app }));
console.log('seed.json written:', Object.fromEntries(Object.entries(dataset).filter(([k, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])), 'payments', payments.length, 'sum', payments.reduce((a, p) => a + p.amount_inr, 0));
