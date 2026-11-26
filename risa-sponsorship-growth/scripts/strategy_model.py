"""Sponsorship cash target model (Challenge B) — Korla Vivek Gowtham, 22EC39039.
Run: python3 scripts/strategy_model.py   -> prints tables + writes docs/model.json
Anchors come from the provided dataset (CampusFest 2025); everything else is an explicit assumption."""
import json, os
# ---- anchors measured from Sponsor_Dataset.xlsx (see README section 3) ----
HIST = dict(warm_brands=44, warm_meetings=36, warm_opps=25, warm_signed=24, warm_closed=25,
            cold_brands=148, cold_meetings=24, cold_opps=33, cold_signed=0,
            confirmed=24, confirmed_value=2240000, cash_value=2000000, cash_deals=20, median_cycle_days=10)
CASH_SHARE = HIST['cash_value'] / HIST['confirmed_value']          # 0.893 of value is cash
# ---- channel funnels: prospects -> conversations -> proposals -> signed ----
def ch(name, prospects, conv, prop, win, deal, src):
    c = round(prospects * conv); p = round(c * prop); s = round(p * win)
    return dict(channel=name, prospects=prospects, conv_rate=conv, conversations=c, prop_rate=prop, proposals=p, win_rate=win, signed=s, avg_deal=deal, signed_value=s * deal, basis=src)
def scenario(name, chans, extra_deals, collect):
    rows = chans
    signed_value = sum(r['signed_value'] for r in rows) + sum(d['value'] for d in extra_deals)
    signed = sum(r['signed'] for r in rows) + len(extra_deals)
    cash_signed = signed_value * CASH_SHARE
    collected = cash_signed * collect
    return dict(name=name, channels=rows, extra_deals=extra_deals, signed=signed, signed_value=signed_value,
                cash_share=CASH_SHARE, cash_signed=cash_signed, collection_rate=collect, cash_collected=collected,
                prospects=sum(r['prospects'] for r in rows), conversations=sum(r['conversations'] for r in rows), proposals=sum(r['proposals'] for r in rows))
base = scenario('Base', [
    ch('Renewals & upsell (last cycle\'s 24 partners)', 24, 0.75, 0.90, 0.65, 110000, 'renewal rate assumption; deal = hist cash avg ₹1.0L +10% upsell'),
    ch('Alumni/partner "Give-2" warm intros', 30, 0.85, 0.80, 0.70, 95000, 'hist warm-intro: 8/9 met, 8/9 won → haircut for scale'),
    ch('Creator & community referrals', 25, 0.75, 0.75, 0.65, 85000, 'hist creator: 15/19 met, 9/9 won; deal ₹87k'),
    ch('Inbound partner page', 25, 0.75, 0.60, 0.70, 95000, 'hist inbound: 13/17 met, 7/7 won; deal ₹96k'),
    ch('Cold outbound — ICP-only, capped', 60, 0.15, 0.60, 0.20, 60000, 'hist cold: 24/148 met, 0/8 closed won → small hope, capped'),
], [], 0.85)
stretch = scenario('Stretch', [
    ch('Renewals & upsell (last cycle\'s 24 partners)', 24, 0.85, 0.90, 0.75, 120000, 'tiered upsell, higher renewal'),
    ch('Alumni/partner "Give-2" warm intros', 40, 0.85, 0.80, 0.75, 100000, '2 intros from every partner + alumni leads'),
    ch('Creator & community referrals', 30, 0.80, 0.75, 0.70, 90000, 'more creators onboarded'),
    ch('Inbound partner page', 30, 0.75, 0.60, 0.75, 95000, 'activation case-study content'),
    ch('Cold outbound — ICP-only, capped', 60, 0.20, 0.60, 0.25, 60000, 'better targeting'),
], [dict(deal='Title sponsor', value=400000), dict(deal='Powered-by partner', value=200000)], 0.92)
status_quo = dict(name='Status-quo replay of 2025', signed=24, signed_value=2240000, cash_signed=2000000, collection_rate=0.75, cash_collected=2000000 * 0.75)
# ---- capacity check ----
team = 4; weeks = 12
cap = dict(owners=team, weeks=weeks, max_conversations=team * 4 * 10, base_conversations=base['conversations'], stretch_conversations=stretch['conversations'],
           last_signing_for_advance_days_before_event=7 + 3, proposal_deadline_days_before_event=7 + HIST['median_cycle_days'] + 3)
# ---- five bets: incremental pre-festival cash (base case), confidence, effort (person-weeks), budget ----
def cash(v): return v * CASH_SHARE * base['collection_rate']
ch_ = {r['channel'].split(' ')[0]: r for r in base['channels']}
bets = [
  dict(name='Cash-first tiered packages', impact=round(base['cash_signed'] * (0.85 - 0.75) + 0.10 * cash(base['signed_value'] - base['channels'][4]['signed_value']) * 0.4), conf=0.7, effort=1.5, budget=10000, timeline='Wk 1–2 build, live all cycle'),
  dict(name='Renewal & upsell sprint', impact=round(cash(base['channels'][0]['signed_value'])), conf=0.8, effort=3, budget=25000, timeline='Wk 1–6'),
  dict(name='Alumni & partner "Give-2" intro engine', impact=round(cash(base['channels'][1]['signed_value'])), conf=0.65, effort=4, budget=30000, timeline='Wk 1–9'),
  dict(name='Creator & inbound magnet', impact=round(cash(base['channels'][2]['signed_value'] + base['channels'][3]['signed_value'])), conf=0.55, effort=5, budget=45000, timeline='Wk 2–9'),
  dict(name='Stalled-deal rescue + capped ICP outbound', impact=round(cash(base['channels'][4]['signed_value']) + cash(2 * 90000 * 0.15 * 0.5)), conf=0.3, effort=2, budget=5000, timeline='Weekly, from Wk 3'),
]
for b in bets: b['score'] = round(b['impact'] / 1e5 * b['conf'] / b['effort'], 2)
bets.sort(key=lambda b: -b['score'])
out = dict(hist=HIST, base=base, stretch=stretch, status_quo=status_quo, capacity=cap, bets=bets)
os.makedirs('docs', exist_ok=True); json.dump(out, open('docs/model.json', 'w'), indent=1, default=float)
L = lambda v: f"₹{v/1e5:.1f} L"
for sc in (base, stretch):
    print(f"\n== {sc['name']} ==")
    for r in sc['channels']: print(f"{r['channel'][:40]:40} {r['prospects']:3} → {r['conversations']:3} → {r['proposals']:3} → {r['signed']:3} × {r['avg_deal']/1e3:.0f}k = {L(r['signed_value'])}")
    for d in sc['extra_deals']: print(f"  + {d['deal']} {L(d['value'])}")
    print(f"signed {sc['signed']} deals, value {L(sc['signed_value'])}, cash signed {L(sc['cash_signed'])}, collected pre-fest @{sc['collection_rate']:.0%} = {L(sc['cash_collected'])}")
print('\nstatus quo cash', L(status_quo['cash_collected']))
print('capacity', cap)
for i, b in enumerate(bets, 1): print(i, b['name'], L(b['impact']), b['conf'], b['effort'], b['score'])
