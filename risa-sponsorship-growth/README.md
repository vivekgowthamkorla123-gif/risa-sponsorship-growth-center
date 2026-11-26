# Sponsorship Growth Center — RISA Labs Growth APM (Challenge B)

**Korla Vivek Gowtham · Roll No. 22EC39039**
Challenge B: *Maximise the sponsorship cash collected before the festival.* City: **Bengaluru**.

| Deliverable | Where |
|---|---|
| 3-slide strategy (PDF) | `docs/Korla_Vivek_Gowtham_22EC39039_Sponsorship_Strategy.pdf` (source: `docs/slides.html`) |
| Working product (dashboard + campaign/task manager + AI copilot) | this repo: `node server.js` locally, or deploy to Vercel (steps below) |
| README (research, assumptions, calculations, setup, limitations) | this file |
| Target model (reproducible) | `scripts/strategy_model.py` → `docs/model.json` |
| Test suite (61 checks) | `node tests/run-tests.js` |

---

## 1. Summary

* **Target:** ₹31.2 L sponsorship **cash collected before the festival** (base) and ₹53.6 L (stretch). Last cycle signed ₹20.0 L of cash deals (₹22.4 L including in-kind). If about 75% of that was collected before the event, last cycle collected roughly ₹15 L pre-event (this 75% is an assumption).
* **What the data says:** all **24 of 24** confirmed partnerships came from **warm channels**: warm introductions, creator referrals and the inbound partner form. **Cold** email, LinkedIn and revival outreach went to 148 brands with 322 sends. That produced 24 meetings and **0 signed**, and left ₹14.4 L of deals stuck in the pipeline.
* **Bets, ranked:** (1) cash-first tiered packages, (2) renewal and upsell sprint, (3) alumni and partner "Give-2" introductions, (4) creator and inbound magnet, (5) stalled-deal rescue plus a capped cold list (deprioritised). Rejected: mass cold blasts, in-kind-only deals, a title-sponsor-first strategy, and paid ads.
* **Product:** a zero-dependency web app. It reads the provided dataset, replays team edits on top of it, and shows the funnel, campaign health, pipeline, cash/receivables, forecast, diagnosis and tasks **at any as-of date** without leaking future data. It includes a **Gemini function-calling copilot** that answers from live data through 19 tools. The copilot proposes actions, and you confirm them in the app.

---

## 2. Research: why Bengaluru, and who we sell to

**City choice: Bengaluru.**
* The dataset's sponsor industries are food and beverage, consumer products, mobility, education and media. These match Bengaluru's concentration of D2C, consumer-tech, edtech, mobility and quick-commerce companies, whose customers are 18–24 year-olds.
* Startup marketing teams there decide quickly and are reachable through alumni. Warm access matters because, in the data, warm access is the only route that converts.
* Many colleges sit within one metro, which gives sponsors a single place to sample products, drive app installs and build a campus-hiring brand.

These are qualitative reasons, not measured figures. I did not use market-size statistics in the model because I could not source them reliably. The model is anchored on the dataset instead.

**Sponsor selection criteria.** A brand qualifies if it:
* sells to 18–24s in Bengaluru,
* has a decision-maker we can reach warmly,
* has a likely budget of ₹50k or more,
* has no category clash with an existing sponsor.

**Priority order:** past partners → warm-introducible brands → creator / inbound brands → a capped cold ICP (ideal customer profile) list.

**What sponsors want:** product sampling, app installs, campus-hiring visibility, and creator content.

---

## 3. Data analysis of the provided dataset (CampusFest 2025, fictional)

### 3.1 How the data is processed (follows the dataset's "Read me")

* **Snapshot date:** every selected date means **end of day IST**. Anything stamped later is excluded, so there is no leakage. Withdrawals, later responses and post-event receipts all stay out of earlier snapshots. The tests check this.
* **Duplicate rows:** import-retry rows with identical payloads and the same ID are removed: 3 interactions, 1 qualification row and 2 opportunity-history rows.
* **History tables:** these hold the full state at each version. The app takes the **latest version ≤ cutoff** per brand or opportunity (ties broken by `history_id`) and never sums across versions.
* **Separate populations:** touches, contacts, brands reached, brands that replied, qualified brands, opportunities and confirmed partnerships are counted separately. Counts at brand level are de-duplicated.
* **Reported value is not cash:** `confirmed_value_inr` is the reported deal value, **not** a bank receipt. Activations show that a sponsor was linked to a campaign, **not** that it caused uplift. Campaign attribution is observational.

### 3.2 Key facts (as of 2025-04-20, all from the source data)

| Metric | Value |
|---|---|
| Brands / contacts / sponsor campaigns | 180 / 270 / 6 |
| Interactions after removing duplicates | 950 |
| Brands reached → replied → positive reply → meeting held | 180 → 109 → 74 → 60 |
| Qualified brands (latest version) vs goal | **60 / 55** (revised plan, 15 Mar). Launch plan was 40 |
| Opportunities by latest stage | 24 partner_confirmed, 8 negotiating, 6 proposal_sent, 6 contacted, 6 prospecting, 7 lost, 1 withdrawn |
| Confirmed partnerships vs goal | **24 / 28** (86%) |
| Confirmed value | **₹22.40 L**: ₹20.00 L cash (20 deals) + ₹2.40 L in-kind (4 deals) |
| Average confirmed deal | ₹93,333 overall; ₹1.0 L for cash deals |
| Open pipeline | ₹14.40 L in 26 deals. All 26 came from cold channels, and 25 had been idle more than 14 days by festival eve |
| Median prospecting → confirmed | 10 days |
| Withdrawn after confirmation | Cobalt Learning, ₹80k (confirmed 25 Feb, withdrawn 20 Mar) |

**Results by campaign:**

| Campaign | Channel | Brands reached | Positive | Meetings | Qualified | Opportunities | Signed | Confirmed ₹ |
|---|---|---|---|---|---|---|---|---|
| SC01 Brand Discovery Email | email (cold) | 91 (224 sends) | 14 | 7 | 7 | 11 | **0** | 0 |
| SC02 Warm Partner Introductions | intro (warm) | 8 | 8 | 8 | 8 | 9 | **8** | 7.85 L |
| SC03 Brand Leader LinkedIn | linkedin (cold) | 37 (54 sends) | 13 | 10 | 10 | 12 | **0** | 0 |
| SC04 Partner Interest Form | inbound (warm) | 17 | 14 | 13 | 13 | 7 | **7** | 6.70 L |
| SC05 Creator Network Referrals | intro (warm) | 19 | 17 | 15 | 15 | 9 | **9** | 7.85 L |
| SC06 Past Conversation Revival | email (cold) | 20 (44 sends) | 8 | 7 | 7 | 10 | **0** | 0 |

**Diagnosis.**
* The pipeline does not leak at qualification: 60 brands qualified against a goal of 55.
* It leaks after the meeting, and only on cold-sourced deals. Among closed deals, P(signed | reached negotiating) is **100% warm (n=24) vs 0% cold (n=7)**.
* The goal was missed because there were **too few warm deals**, not because qualification was weak.

---

## 4. Assumptions (all labelled in the app)

| Type | Assumption | Why |
|---|---|---|
| SIMULATED | 38 seed payment receipts (advances and balances, one refund) for the 20 cash deals. Some are late, 5 balances (₹2.75 L) are still unpaid on festival eve, and 1 of those is paid after the event (this tests that no future data leaks). | The goal is *cash collected*, but the source has no receipts. They are flagged `simulated: true` everywhere, and real receipts recorded in the app are `simulated: false`. |
| ASSUMPTION | Payment terms: 50% advance due 7 days after signing; balance due 2025-04-05 (T-7). | Typical event-sponsorship terms. Editable on the Cash tab. |
| ASSUMPTION | Campaign budgets and spend (SC01 ₹18k … SC05 ₹32k). | The source has no spend data. Editable. |
| ASSUMPTION | Forecast: an open deal's win probability is the historical P(signed \| stage) for its channel group, halved if the deal is stale. Overdue installments are collected before the event with p = 0.6; upcoming ones with p = 0.85. | Uses evidence where it exists. Adjustable with what-if sliders. |
| ASSUMPTION | Decision thresholds. SCALE: at least 3 signed and at least 50% win rate on closed deals. STOP: at least 30 brands reached, at least 2 closed deals, 0 signed. FIX: at least 3 meetings and 0 signed. Stale: idle more than 14 days. | Sized for this dataset's volumes. Defined in `public/engine.js` → `THRESHOLDS`. |
| PLAN | SC07–SC11 are the five strategy initiatives (status *planned*), plus 6 starter tasks. | They show campaign and task management working. |

---

## 5. Detailed calculations (target model)

Reproduce with `python3 scripts/strategy_model.py`.

* **Cash share** = ₹20.0 L cash ÷ ₹22.4 L confirmed = **0.893**.
* **Cash collected** = Σ(signed value) × 0.893 × pre-festival collection rate.

**Base case funnel:**

| Channel | Prospects | Conversation % | Conversations | Proposal % | Proposals | Win % | Signed | Average deal | Value |
|---|---|---|---|---|---|---|---|---|---|
| Renewals and upsell | 24 | 75% | 18 | 90% | 16 | 65% | 10 | ₹1.10 L | ₹11.0 L |
| Give-2 warm intros | 30 | 85% | 26 | 80% | 21 | 70% | 15 | ₹95k | ₹14.2 L |
| Creator referrals | 25 | 75% | 19 | 75% | 14 | 65% | 9 | ₹85k | ₹7.7 L |
| Inbound page | 25 | 75% | 19 | 60% | 11 | 70% | 8 | ₹95k | ₹7.6 L |
| Cold ICP (capped) | 60 | 15% | 9 | 60% | 5 | 20% | 1 | ₹60k | ₹0.6 L |
| **Total** | **164** | | **91** | | **67** | **64%** | **43** | ₹96k | **₹41.1 L** |

**Base:** ₹41.1 L signed × 0.893 = ₹36.7 L cash signed. × 85% collected = **₹31.2 L**.

**Where the rates come from:**
* Renewals use a 65% renewal rate on last cycle's 24 partners (an assumption) and a +10% tier upsell on the ₹1.0 L historical cash average.
* Warm-intro rates are the historical figures (8/9 met, 8/9 won) with a 15–25% haircut for scaling volume.
* Creator and inbound rates are historical (15/19 and 13/17 met; 9/9 and 7/7 won) with a haircut.
* Cold is kept near its history (16% of brands met, 0 of 8 closed deals won).

**Stretch:** 40 intros, 30 creator referrals, 30 inbound; renewal win rate 75% and average deal ₹1.2 L; plus a title sponsor (₹4 L) and a powered-by deal (₹2 L).
* That gives 61 deals and ₹65.2 L signed, of which ₹58.2 L is cash.
* At 92% collection (cash-first terms), **₹53.6 L** is collected before the festival.

**Capacity and timeline.**
* Capacity: 4 owners × about 4 conversations a week × 10 weeks ≈ 160 conversations. The base case needs 91 and the stretch needs 112, so warm-lead supply is the real constraint, not team time.
* Timeline: the median cycle is 10 days and the advance is due 7 days after signing. So proposals must go out by **T-20 days**, and the last signing that still collects an advance is **T-10**.

**Prioritisation score** = incremental pre-festival cash (₹ L) × confidence ÷ effort (person-weeks):

| Bet | Incremental cash | Confidence | Effort | Score |
|---|---|---|---|---|
| Cash-first tiered packages | ₹4.9 L (collection +10 points on ₹36.7 L, plus upsell) | 0.70 | 1.5 | **2.29** |
| Renewal and upsell sprint | ₹8.3 L | 0.80 | 3 | **2.23** |
| Alumni and partner Give-2 | ₹10.8 L | 0.65 | 4 | **1.76** |
| Creator and inbound magnet | ₹11.6 L | 0.55 | 5 | **1.27** |
| Stalled rescue + capped ICP | ₹0.6 L | 0.30 | 2 | 0.08 |

The bets add up to about ₹36 L. They overlap (tiers lift every channel, and renewals feed the intro engine), so the net base case is ₹31 L.

---

## 6. The product

### 6.1 Features, mapped to the brief

| Brief | Where in the app |
|---|---|
| **Measure:** funnel, campaign KPIs, targets vs actuals, conversion, budgets, projected outcome | **Overview:** KPI cards, brand-level funnel, cumulative confirmed value vs cash. **Campaigns:** per-campaign funnel and economics. **Cash & Forecast:** projection. |
| **Diagnose:** winners, losers, bottlenecks, drivers | **Diagnose:** warm vs cold stage conversion, time in stage, stale deals, splits by owner and industry, weekly activity. Campaign **health flags** with reasons. |
| **Support decisions:** prioritise, allocate, scale/change/stop | "What to do next" rule engine (scale / stop / fix / collect / unstick / target gap), what-if forecast sliders, documented thresholds. |
| **Manage execution:** campaigns, tasks, owners, deadlines; changes update analytics | Create and edit campaigns (status, owner, budget, spend). Create and edit tasks. Update opportunity stage and value (saved as a new history version). Record receipts. Set payment terms and targets. **Every change is stored and immediately recalculated**, and it shows in the **change log**. |
| **AI copilot** | Right-hand drawer on every page (see 6.2). |
| **Changed data** | **Data → Import .xlsx** (same sheet names) swaps the source dataset. "Revert" and "Reset all" undo it. |

The **operating date** picker gives time travel: quick buttons for Mid-Feb, Target revision (15 Mar), Festival eve (11 Apr) and Latest. Edits are stamped on the operating date, so they appear from that date onward and never in earlier snapshots.

### 6.2 AI Growth Analyst & Copilot

* **Model:** Google Gemini (`gemini-3.8-flash`, falling back to `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite` on rate-limit, server or retired-model errors) using native function calling. It runs up to 8 tool rounds per question.
* **Grounding:** the model receives no data in the prompt beyond a short campaign list. For every number it must call one of **19 tools**, which run the same analytics engine on the **current stored data** at the requested `as_of` date:
  * `get_overview`, `get_funnel`, `get_campaign_metrics`, `get_breakdown`, `get_bottlenecks`, `get_cash_status`, `get_forecast` (accepts scenario overrides), `get_timeseries`, `get_brand_details`, `get_recommendations`, `list_tasks`, `get_schema` (tables, data gaps, provenance, thresholds)
  * `query_data`: a flexible filter / group-by / aggregate engine over 13 tables, for questions nobody anticipated
  * `calculate`: exact arithmetic
  * five `propose_*` actions
* **Execution with confirmation:** `propose_*` tools validate the action against live data and return `PENDING_USER_CONFIRMATION`. The UI shows an action card with Confirm / Dismiss. Only **Confirm** writes anything, through the same `/api/action` the UI uses, and it is logged as "copilot (confirmed by user)". The confirmation is passed back into the chat history, so follow-up questions know about it.
* **Handling uncertainty:**
  * The system prompt requires labelling every figure as SOURCE / SIMULATED / ASSUMPTION / USER, and flagging samples smaller than 5.
  * The copilot must say plainly when *the data can't answer*. `get_schema` returns a list of known data gaps: no receipts, spend, loss reasons, sponsor ROI, contact details, or data after `history_end`.
* **Evidence:** each answer has an expandable "Evidence" list showing the exact tool calls and arguments used.

**Demo workflow (insight → action):**
1. "How far are we from the confirmed-partnership target and what's the fastest way to close the gap?" The copilot uses overview, bottlenecks and recommendations.
2. Follow-up: "Which of those deals are warm?" It answers from the context of the earlier answer.
3. "Create close-or-kill tasks for the top 3 stale negotiating deals." The copilot proposes the tasks, you click **Confirm**, and they appear in **Tasks** and the change log.
4. "What ROI did sponsors get from activations?" The copilot explains that the data can't answer this: activations record an association only, with no uplift or attendee outcome.

Questions worth testing:
* "Confirmed value as of 1 March 2025?" Expected answer: ₹9.15 L, 10 deals.
* "Which owner has the most stale deals?"
* "Average proposed value of lost deals?"
* "How many brands opted out?" Expected answer: 7.
* "If win rates improve 20%, what is projected cash on 15 March?"
* "Why did Cobalt Learning withdraw?" The data has no reason recorded.
* Change a stage in **Pipeline**, then ask again. The new number appears.

### 6.3 Architecture

```
public/            static UI (index.html, app.js, styles.css) + engine.js (shared analytics, UMD)
lib/router.js      API: GET /api/state · POST /api/action · /api/chat · /api/import · /api/reset · GET /api/health
lib/actions.js     validated write actions → append-only records + audit entry
lib/chat.js        Gemini tool loop + 19 tool definitions/executors
lib/store.js       storage: Supabase REST (prod) or data/local-store.json (local)
lib/xlsx.js        dependency-free .xlsx reader (zlib)
data/seed.json     source dataset (normalised) + app layer (simulated receipts, assumed budgets, tasks)
api/index.js       Vercel serverless entry · vercel.json rewrites /api/* to it
server.js          local server, zero npm dependencies
```

* **Persistence model:** an append-only change log (`records` table). History-type tables get new versions appended; entity tables (tasks, campaign plans) are upserted on replay. This keeps changes auditable, makes snapshots by date correct, and lets **Reset** clear them safely.
* **Charts:** hand-written SVG, with no CDN or library.

---

## 7. Setup

### 7.1 Run locally (VS Code). Needs Node 18+; no `npm install` required

```bash
cd risa-sponsorship-growth-center
cp .env.example .env          # then put your Gemini key in GEMINI_API_KEY; delete the SUPABASE lines for local use
node server.js                # http://localhost:3000
node tests/run-tests.js       # 61 offline checks (uses a mock Gemini)
```

* **Gemini key:** get one free from [Google AI Studio](https://aistudio.google.com/apikey).
* **Local saving:** without Supabase, changes are saved to `data/local-store.json`.

### 7.2 Deploy (Vercel + Supabase, free tiers)

1. **Supabase:** create a project. In the SQL Editor, run `supabase/schema.sql`. Copy the *Project URL* and the *service_role* key from Settings → API.
2. **GitHub:** push this folder to a GitHub repo.
3. **Vercel:** choose New Project → import the repo. Framework preset: **Other**. No build command is needed; `vercel.json` sets `outputDirectory: public` and the `/api/*` rewrite.
4. In Vercel, add these environment variables, then deploy:
   * `GEMINI_API_KEY`
   * `GEMINI_MODEL=gemini-3.8-flash`
   * `SUPABASE_URL`
   * `SUPABASE_SERVICE_ROLE_KEY`
5. Open `/api/health`. It should report `storage: supabase` and `llm: gemini`.

**Security:**
* The service-role key is used **only server-side**. Row-level security (RLS) is enabled, so the public anon key cannot read or write.
* There is no user login, so anyone with the link can edit. That is intended for the evaluation demo. "Reset ALL changes" restores the original data.

---

## 8. Tools used

* **App code:** VS Code and Node.js 18+ (built-ins only: `http`, `fs`, `zlib`, `fetch`). Vanilla HTML/CSS/JS with no framework or build step.
* **AI model:** Google Gemini API (AI Studio), `gemini-3.8-flash`.
* **Hosting:** Vercel (Hobby) for static files and serverless functions; Supabase (Free) Postgres for saved changes.
* **Analysis:** Python (pandas) to cross-check every headline number independently. The figures in section 3 match both pandas and the JS engine, and `tests/run-tests.js` asserts them.
* **Slides:** an HTML deck rendered to PDF with headless Chrome (Playwright).
* **AI assistance:** I used Claude (Anthropic) as a coding and writing assistant. I reviewed, ran and tested the code and numbers: the test suite, a headless-browser UI check, and pandas cross-checks.
* **Reused code:** none from templates or open-source libraries. Everything in the repo was written for this assignment.

---

## 9. Known limitations

* **Cash collected is simulated** in the seed, because the source has no receipts. The app keeps simulated and user-recorded receipts separate, and every cash KPI is tagged.
* **Budgets and spend are assumptions**, so cost-per-deal and value-per-rupee are indicative only.
* **Gemini free-tier rate limits** (requests per minute) can slow multi-tool answers. The app falls back to Flash-Lite models on 429 errors. Answers are generated by an LLM: tools make the numbers reliable, but wording can vary between runs.
* **Edits are timestamped:**
  * An edit is stamped on the operating date. Editing while viewing a past date writes a version that is effective on that past date.
  * Importing a new workbook drops earlier edits to source tables. Tasks and plans are kept.
* **No authentication or role permissions.** Concurrent edits are last-write-wins on replay.
* **Small samples:** the decision thresholds are tuned for this dataset's volumes (n ≈ 6 campaigns, 58 opportunities). Small-sample results are labelled as such.
* **Untested against the live Gemini API:** the network was not reachable from my build environment, so the chat loop was tested with a mock that follows Gemini's request and response format (`functionCall` / `functionResponse`, with thought signatures echoed back). Run one live question after deploying to confirm it works.
