# Hello to Cheers — Launch Readiness Register

**Authoritative prelaunch register.**  
**Created:** 2026-11-18  
**Last updated:** 2026-11-30 (FP-INV-EO closeout **IMPLEMENTED** on `fix/fp-inventory-eo-closeout`; Sandbox A–E pending auth; FP-CX Prod tip `6badef93` retained; NAV-PERF OPEN; commercial NOT GREEN)  
**Sandbox serving SHA (verified for FP-CX):** `6badef93b95ecdb10275c20a89e94e5c0a7f6ce0` (Deploy [46335714629](https://github.com/jlcormier612/wevenu-website/actions/runs/46335714629)) — closeout tip **not yet deployed**  
**Production venue-app:** `6badef93b95ecdb10275c20a89e94e5c0a7f6ce0` — Deploy [46339590998](https://github.com/jlcormier612/wevenu-website/actions/runs/46339590998) / ECS `:41` — **untouched this closeout**  
**Rollback target:** ECS `htc-sandbox-venue-app:1231` / image `c1b993f6…` (pre-7A); Prod venue prior `611ea680` / `:40`  
**Active workstream:** **FP-INV-EO** closeout (Sandbox auth required); NAV-PERF (Wave 7A kept). FP-CX Prod COMPLETE.  
**Production:** venue tip promoted for FP-CX only; commercial still dark; **no Prod migrate/deploy this pass**.

This file is the permanent Launch Readiness Register for coordinated prelaunch.  
Historical trackers (`docs/launch/MASTER-READINESS-TRACKER.md`, older release-readiness docs) remain archival; **do not treat them as current status** without cross-checking evidence here.

---

## 1. Overall launch readiness summary

| Dimension | Status |
|-----------|--------|
| Sandbox product surface (onboarding, Practice Run, migration, portals, contracts/payments, reporting, Luv lifecycle/privacy/redundancy, messaging safeguards, approved marketing) | **Substantial Sandbox acceptance** — see §2 |
| Venue navigation performance | **ACTIVE** — Wave 7A on Sandbox `75e88023` (KEEP); booking warm TTFB med **867** (was **1765** on Wave 6 booking baseline); identity≈**2553**; NAV-PERF OPEN (P1) |
| Production infrastructure / live Stripe / legal / ops | **OPEN** — Production gates not satisfied |
| Overall Production launch | **NOT READY** — Sandbox ≠ Production |

**Sandbox acceptance ≠ Production readiness.** GREEN rows below mean Sandbox (or documented local+DB) acceptance with evidence. They do **not** authorize Production.

---

## 2. Completed / accepted workstreams (Sandbox)

Preserve GREEN/CLOSED unless new regression evidence appears.

| ID | Workstream | Status | Environment | Evidence (summary) |
|----|------------|--------|-------------|-------------------|
| MS-B1…B3 / MS-INT | Bring Your Business import/migration | GREEN (Sandbox) | Sandbox on integrated release | MASTER tracker MS-B*/MS-INT; PR #78 / `deffb7d6` family; Willow smoke |
| MS-RPT | Reporting integrity | GREEN (Sandbox) | Sandbox | `~/Desktop/HTC-MS-RPT-acceptance/`; founder accepted 2026-11-17 |
| MS-C | Contract → booking → payment (historical import + native partials) | GREEN (Sandbox) | Sandbox | `~/Desktop/HTC-Phase-C-acceptance/`; founder accepted |
| MS-D | Planning materials import | GREEN (Sandbox) | Sandbox | `~/Desktop/HTC-Phase-D-acceptance/`; founder accepted |
| PM-01…PM-05 / ONB-FINAL | Onboarding / Setup Hub / Practice Run | GREEN (Sandbox) | Sandbox | `docs/qa/onboarding/onb-final/`; `~/Desktop/HTC-ONB-FINAL/`; PRs #80–#82 |
| LUV-FINAL | Luv lifecycle safety, Ask privacy, draft redundancy CTA | GREEN (Sandbox) | Sandbox `4787fbab` | PR #90/#91; lifecycle closure 2026-11-18; `~/Desktop/HTC-LUV-FINAL-PR91-ACCEPTANCE/`; unit matrix + live gates |
| LUV-OPTOUT | Venue-level Enable Luv master (default ON); OFF hides Luv UI and blocks Luv AI/generation while preserving history/nested prefs | GREEN/CLOSED (Sandbox) | Sandbox `cfeca21a` | PR [#111](https://github.com/jlcormier612/wevenu-website/pull/111) merge `cfeca21a` (head `a36fa488`); migration `20270204120000` ([44639439697](https://github.com/jlcormier612/wevenu-website/actions/runs/44639439697)); Deploy ([44639726149](https://github.com/jlcormier612/wevenu-website/actions/runs/44639726149)); ECS `:1237`/`:1215`/`:1216`/`:1164`. Evidence `docs/qa/luv-optout-sandbox-acceptance/FINAL-ACCEPTANCE.md`; Desktop `~/Desktop/HTC-LUV-OPTOUT-acceptance/` |
| PORTALS | Client and vendor portal (core) | GREEN (Sandbox) | Sandbox | Prior portal/vendor hospitality + Practice client portal evidence (ONB/PM); keep closed unless regression |
| REPORT-SUB | Reporting + SaaS subscription lifecycle (Test) | CONDITIONAL → Sandbox/Test | Sandbox / Stripe Test | Reporting GREEN via MS-RPT; SaaS Test WG checkout pass 2026-11-10 — **live Production Stripe not done** (see STRIPE-LIVE) |
| COMMS-SAFE | Communications / messaging safeguards | GREEN (Sandbox) with follow-ups | Sandbox | Luv never-sends + redundancy + A2P work landed in Sandbox; RESEND-SCALE GREEN/CLOSED; TWILIO-A2P remains for SMS identity |
| MKT-PAGES | Approved marketing website pages | GREEN (Sandbox marketing) | Sandbox marketing | Prior Getting Started / hospitality marketing acceptances; Production marketing cutover = LAUNCH-FINAL |

**Classification notes**

- LUV-FINAL Sandbox lifecycle/privacy/redundancy: founder-accepted on `4787fbab`. Residual **LUV-CONSENT** closed separately (PR #109) — not a reopen of LUV-FINAL.
- **LUV-OPTOUT** master switch closed separately (product PR #111) — does not reopen LUV-FINAL or LUV-CONSENT.
- REPORT-SUB: do not mark Production subscription lifecycle GREEN.
- Do not invent GREEN for areas without acceptance evidence.

---

## 3. Remaining launch blockers & prelaunch follow-ups

### Priority definitions

- **P0:** Must resolve before accepting live customers or payments.
- **P1:** Must resolve before launch unless founder explicitly accepts a documented exception.
- **P2:** Can defer without compromising safety or core customer experience.

### Outstanding register

| ID | Description | Priority | Status | Owner | Acceptance criteria | Evidence / reference | Dependency |
|----|-------------|----------|--------|-------|---------------------|----------------------|------------|
| **FP-CX** | Floor plan complementary CX (#225–#229): setups, capacity, EO wording, seating working layouts, Inventory Usage = working layouts only, client seating presentation | P1 | **GREEN/CLOSED — Production** at `6badef93` (Sandbox #227/#228/#229 retained; Prod migrate+deploy+accept PASS; Grace preserved) | Engineering + Founder | Prod serving SHA + focused accept + preservation | PR [#229](https://github.com/jlcormier612/wevenu-website/pull/229); Prod Deploy [46339590998](https://github.com/jlcormier612/wevenu-website/actions/runs/46339590998); `~/Desktop/HTC-LAUNCH-FINAL/FLOOR-PLAN-PRODUCTION-PROMOTION/PRODUCTION-CLOSEOUT.md` | Closed — founder Grace journey glance optional |
| **FP-INV-EO** | Space inherit + furniture independent of EO + inventory/EO reconciliation UX + EO/Inventory copy | P1 | **IMPLEMENTED — SANDBOX ACCEPTANCE PENDING AUTH** on `fix/fp-inventory-eo-closeout`; migration `20270407120000`; A–E not run | Engineering + Founder | Merge + Sandbox migrate + Deploy + scenarios A–E GREEN; no Prod | `~/Desktop/HTC-LAUNCH-FINAL/FP-INVENTORY-EO-CLOSEOUT/CLOSEOUT.md`; `docs/qa/fp-inventory-eo-closeout/` | **STOP** — founder authorize Sandbox release; then STOP again before Prod |
| **NAV-PERF** | Venue navigation performance — required for launch acceptance | P1 | **OPEN** (Wave 7A **KEEP** on Sandbox; launch bar not yet met; no Wave 7B) | Engineering | Founder-accepted launch feel after real-content remasure. Keep OPEN until accepted | Wave 7A PR [#101](https://github.com/jlcormier612/wevenu-website/pull/101) merge `75e88023`; stale-test PR [#100](https://github.com/jlcormier612/wevenu-website/pull/100) `f5131ba4`; deploy [44465522630](https://github.com/jlcormier612/wevenu-website/actions/runs/44465522630) → ECS `:1232` image `75e88023…`. Booking remasure (n=8 warm): TTFB med **867** / p90 **1916** vs Wave 6 booking baseline **1765** / **2700**; identity med **2553** vs **2629**; Cancel available with identity; OpenAI 0; functional acceptance PASS. Focus/dashboard launch bar still not closed. Evidence `docs/qa/launch-performance/nav-perf-wave7a/`; Desktop `~/Desktop/HTC-NAV-PERF-WAVE7A-SANDBOX/`. Rollback `:1231`/`c1b993f6`. | None — **ACTIVE** |
| **LUV-CONSENT** | Channel consent loaded into draft eligibility + accept boundary; send recheck preserved | P1 | **GREEN/CLOSED** | Engineering | Draft eligibility + accept/send use `communication_permissions`; read errors fail closed; no paid AI in acceptance | PR [#109](https://github.com/jlcormier612/wevenu-website/pull/109) merge `7cde5d97` (head `96c53986`); Deploy [44632487026](https://github.com/jlcormier612/wevenu-website/actions/runs/44632487026); ECS venue `:1236` image `7cde5d97…`. DB + browser acceptance GREEN. Evidence `docs/qa/luv-consent-sandbox-acceptance/FINAL-ACCEPTANCE.md`; Desktop `~/Desktop/HTC-LUV-CONSENT-SANDBOX/`. | Closed — preserved; LUV-OPTOUT closed separately |
| **LUV-OPTOUT** | Venue-level Enable Luv master switch (DEFAULT ON); OFF hides staff/client/guest Luv UI and blocks Luv AI/generation; preserves history + nested prefs | P1 | **GREEN/CLOSED** | Engineering | Master OFF/ON via Settings; API 403s; portal Ask 200 unavailable by design; isolation; re-enable restores prefs; 13 pending drafts retained | PR [#111](https://github.com/jlcormier612/wevenu-website/pull/111) merge `cfeca21abc933618d57c8f3835fc7405a18f28be` (head `a36fa488…`); migration [44639439697](https://github.com/jlcormier612/wevenu-website/actions/runs/44639439697); Deploy [44639726149](https://github.com/jlcormier612/wevenu-website/actions/runs/44639726149); ECS `:1237`/`:1215`/`:1216`/`:1164` image `cfeca21a…`. Live OFF/ON + API gates GREEN. Spot-pattern manufacture code-gated not live-fired; stale-tab **partial**. Harness mistake likely **one** paid OpenAI roll-up while still ON; corrected OFF blocked. Evidence `docs/qa/luv-optout-sandbox-acceptance/FINAL-ACCEPTANCE.md`; Desktop `~/Desktop/HTC-LUV-OPTOUT-acceptance/`. | Closed — vendor-operator Luv not venue-gated; independent import/extract AI preserved |
| **JOURNEY-FINAL** | Full new-venue Sandbox customer journey (provision → setup → book → portal → payments Test) | P1 | OPEN | Joint | Disposable-venue E2E harness PASS on current Sandbox tip; evidence package | MASTER JOURNEY-FINAL; ONB-FINAL closed | Prefer after NAV-PERF |
| **TS-001** | TypeScript baseline / typecheck debt | P1 | **GREEN/CLOSED** | Engineering | Venue/marketing/workspace `tsc --noEmit` exit 0 in CI without weakening `strict`; fail-closed PR gate | PR [#103](https://github.com/jlcormier612/wevenu-website/pull/103) merge `e2389504`. Venue **109→0**; marketing/workspace **0**. GitHub: `TypeScript check (tsc --noEmit)` SUCCESS then `next build` SUCCESS ([run 44474851778](https://github.com/jlcormier612/wevenu-website/actions/runs/44474851778)); hospitality checks SUCCESS. Evidence `docs/qa/ts-001/`; Desktop `~/Desktop/HTC-TS-001/`. | Closed |
| **TWILIO-A2P** | Legitimate venue identity + SMS A2P readiness for production messaging | P0 | OPEN | Joint | Approved A2P identity path; Sandbox/Prod config checklist; no unauthorized sends | A2P workstreams / prior Twilio PRs | Before live SMS |
| **RESEND-SCALE** | Email rate limits, retries, growth readiness | P1 | **GREEN/CLOSED** | Engineering | Sliding-window **9 total / 6 bulk / 3 critical**; service_role-only pacing RPC; invite logging + attempt-scoped receipts; Phase D acceptance GREEN | Final: run `pdmwo468og` on Sandbox `f143df94`; migration `20270203120000_resend_pacing_revoke_client_roles.sql` ([44625106512](https://github.com/jlcormier612/wevenu-website/actions/runs/44625106512)); Deploy ([44625430288](https://github.com/jlcormier612/wevenu-website/actions/runs/44625430288)); ECS `:1235`/`:1213`/`:1214`/`:1162`; Lambda unchanged `ZF2kMkD4…`. Evidence `docs/qa/resend-scale-phase-d-acceptance/FINAL-ACCEPTANCE.md`; Desktop `~/Desktop/HTC-RESEND-SCALE-PHASE-D/`. Product PRs [#105](https://github.com/jlcormier612/wevenu-website/pull/105)/[#107](https://github.com/jlcormier612/wevenu-website/pull/107)/[#108](https://github.com/jlcormier612/wevenu-website/pull/108). Phase C historical KEEP on `9de88f75` preserved (not rewritten as final pass). | Closed — monthly allowance = separate `RESEND-MONTHLY-MONITOR` |
| **PROD-INFRA** | Production app infrastructure and configuration | P0 | OPEN | Joint | Prod stack, secrets, env parity checklist complete; dry-run approved | AWS/GitHub deploy docs; marketing Production preflight CONDITIONAL | Before any Prod deploy |
| **STRIPE-LIVE** | Live SaaS checkout, webhooks, provisioning, subscription lifecycle | P0 | OPEN | Joint | Live-mode checkout + webhook + venue provision proven; Test evidence not sufficient alone | `docs/stripe-saas-subscription-provisioning.md`; WG Test pass ≠ Live | PROD-INFRA |
| **LEGAL-FINAL** | Entity info, Privacy, Terms, Vendor Services Agreement, Cookie Policy/preferences, AI + Stripe disclosures, retention/deletion | P0 | OPEN | Founder (+ Eng for wiring) | Counsel/founder-approved copy live on marketing + in-app where required | Legal register / marketing legal pages | Before live customers |
| **OPS-FINAL** | Monitoring, recovery, support, security/ops readiness | P0 | OPEN | Joint | Runbooks, alerts, backup/restore, support path documented and exercised | Ops/readiness docs | Before launch |
| **LAUNCH-FINAL** | End-to-end Production launch acceptance + marketing checkout cutover | — (umbrella gate) | OPEN | Joint | Founder-signed launch gate; marketing→live checkout; Production smoke PASS. Not a sixth independent P0 — rolls up the five P0s + required P1s | This register §6 | All P0s + NAV-PERF (+ other required P1s) |

### Non-blocking post-launch / deferred (P2 examples)

| ID | Description | Priority | Status | Owner | Notes |
|----|-------------|----------|--------|-------|-------|
| **LUV-PLAN-INTEL** | Richer post-booking planning intelligence (beyond safety gates) | P2 | DEFERRED | Engineering | Explicitly non-blocking after LUV-FINAL safety GREEN |
| **MKT-SCREENSHOTS** | Marketing screenshots of verified setup/migration/practice | P2 | OPEN | Joint | After JOURNEY-FINAL claims are frozen |
| **PERF-WAVE-LEGACY** | Historical C1 Lead optimize branches | P2 | DEFERRED | Engineering | Prior `docs/qa/launch-performance/*`; re-evaluate only under NAV-PERF |
| **TEST-STALE-TIMELINE-EMPTY** | Source contract looked for wrong empty-branch end marker (`itemCount={totalCount}` vs actual `itemCount={0}`) | P2 | **GREEN/CLOSED** | Engineering | Product empty state has Add First Entry + one TemplatePicker; Sandbox verified | `docs/qa/prelaunch-known-failures/`; Desktop `~/Desktop/HTC-PRELAUNCH-KNOWN-FAILURES/`; fix branch `fix/prelaunch-known-test-failures` | Not Wave 7A; not launch-blocking |
| **TEST-STALE-Q-TAB** | `booking-assignment` expected Questionnaires `TabsTrigger` on first TabsList; P2-A moved Q to Overview card + hash TabsContent | P2 | **GREEN/CLOSED** | Engineering | Questionnaires reachable via card; assignment/completion rules unchanged; Sandbox verified | Same evidence pack; aligned with `workspace-tab-nav-p2a.test.ts` | Not Wave 7A; not launch-blocking |
| **TEST-STALE-TAB-LUV** | `booked-workspace-tabs-luv` still asserted pre-P2-A 7×7 tab grid incl. questionnaires/inventory/event-order | P2 | **GREEN/CLOSED** | Engineering | Adjacent stale contract; updated to P2-A 5+6 rows; Luv remains on row 2 | Same pack | Discovered while triaging TEST-STALE-Q-TAB |
| **TEST-STALE-SETUP-COPY** | P2-A setup copy still required “Inventory & Event Order card”; product says “Celebration summary card” | P2 | **GREEN/CLOSED** | Engineering | Copy-only stale assertion; no product change | Same pack | Adjacent |
| **TEST-STALE-LEAD-LUV-ASSERT** | Lead Luv check required single-line `TabsTrigger value="luv"`; JSX is multiline | P2 | **GREEN/CLOSED** | Engineering | Lead Luv tab still present; assertion fixed | Same pack | Adjacent |
| **TEST-STALE-SMS-SANDBOX-FIXTURE** | `send-trust` sandbox-phone case lacked A2P send-ready fields; failed before sandbox gate with “Texting isn’t set up” | P2 | **GREEN/CLOSED** | Engineering | Product still fail-closed without `COMMUNICATION_SANDBOX_PHONE`; fixture aligned with `isVenueTwilioSendReady` (REGISTERED). No SMS product change. | RESEND-SCALE Phase B PR prep; identical product path on `origin/main` | Discovered during RESEND-SCALE |
| **RESEND-MONTHLY-MONITOR** | Track monthly Resend allowance vs growth; escalate if approaching plan caps | P2 | OPEN | Engineering / Ops | Usage canary + periodic allowance review; upgrade path documented only when needed | Phase D closure notes; ops-alert canary healthy; not a capacity upgrade | Separate from RESEND-SCALE (pacing/retries closed). No upgrade implied complete or required now |

---

## 4. Current active workstream

**NAV-PERF — Venue navigation performance (P1, required for launch)**  
Wave 7A booking identity-shell streaming + Cancel/Return parity is **serving on Sandbox** `75e88023` (ECS `:1232`). Founder disposition: **KEEP**. Booking warm TTFB improved vs Wave 6 booking baseline; identity/detail roughly flat; primary Cancel parity with identity. Stale-test GREEN/CLOSED preserved. **Do not start Wave 7B.** NAV-PERF remains **OPEN** (Focus/overall launch feel not closed).  
No Production changes.

---

## 5. Operating rules

1. One active workstream at a time.
2. Every discovered issue gets an ID and disposition (P0/P1/P2 + status).
3. Closing a workstream requires acceptance evidence.
4. Previously accepted GREEN stays closed unless new regression evidence.
5. New findings are classified — not automatically launch blockers.
6. No Production changes until relevant launch gates are approved.
7. Keep this register concise; link evidence rather than pasting full QA reports.
8. Distinguish Sandbox GREEN from Production readiness.

### 5a. Permanent prelaunch failure policy

Applies to every prelaunch investigation and CI/local failure:

1. **Record and triage** every observed failure, unexplained error, or suspected regression in this register (unique ID + disposition). Nothing may silently disappear.
2. **“Pre-existing” is not automatic acceptance.** Pre-existing failures must still be classified (product defect vs incorrect/outdated test vs fixture/environment) and either fixed or escalated for founder review.
3. **Do not weaken, skip, delete, or quarantine tests** merely to obtain a green CI/local result.
4. **Customer-impacting product defects** require a correct fix plus verification evidence before GREEN/CLOSED.
5. **Launch blockers** include security, data isolation, booking, contracts, payments, and data-integrity defects (typically P0; escalate immediately if discovered).
6. **Other defects** need documented severity (P0/P1/P2) and founder disposition when not fixed in-scope.
7. **Previously accepted GREEN** workstreams reopen only when new evidence demonstrates a problem.
8. Tests may be corrected only after verifying intended product behavior; fixtures must not fake away real defects.

---

## 6. Final Production launch gates

All must be GREEN (or founder-documented exception) before live customers/payments:

1. **PROD-INFRA** — Production stack + config  
2. **STRIPE-LIVE** — Live SaaS money path  
3. **LEGAL-FINAL** — Legal/disclosure surface  
4. **OPS-FINAL** — Monitoring/support/recovery  
5. **TWILIO-A2P** — if SMS is offered at launch (else documented deferral)  
6. **LAUNCH-FINAL** — E2E Production acceptance + marketing cutover  
7. **NAV-PERF** — founder-accepted performance bar for staff navigation (P1; exception requires written acceptance)  
8. **JOURNEY-FINAL** — Sandbox E2E journey still valid on release tip (P1)

---

## 7. Evidence gaps / classification questions (for founder)

1. **REPORT-SUB vs STRIPE-LIVE:** SaaS Test checkout is evidenced; Live remains OPEN — correctly split.  
2. **PORTALS:** Treated GREEN on Sandbox from ONB/PM/vendor hospitality evidence; a dedicated portal regression pack is not re-run on `4787fbab` — reopen only if new defects appear.  
3. **Consent (LUV-CONSENT):** **GREEN/CLOSED** on Sandbox `7cde5d97` (PR #109). Preserved.  
4. **LUV-OPTOUT:** **GREEN/CLOSED** on Sandbox `cfeca21a` (PR #111). Venue master switch; vendor-operator Luv intentionally not venue-gated; independent import/extract AI preserved.  
5. **NAV-PERF priority:** Listed P1 (feel / professionalism). Escalate to P0 only if founder judges current latency unacceptable for first customers.

---

## 8. Changelog

| Date | Change |
|------|--------|
| 2026-11-30 | **FP-INV-EO closeout IMPLEMENTED locally** on `fix/fp-inventory-eo-closeout` (hybrid space inherit; EO-independent furniture migration `20270407120000`; portal UX; EO/Inventory copy). Unit tests PASS. Sandbox A–E **NOT GREEN** — merge/migrate/deploy unauthorized. Production untouched. Closeout `~/Desktop/HTC-LAUNCH-FINAL/FP-INVENTORY-EO-CLOSEOUT/CLOSEOUT.md`. **STOP before Prod.** |
| 2026-11-30 | **FP-CX Production promotion GREEN/COMPLETE.** MCP apply `seating_required_working_layouts` (clock `20261130021239` + tip `20270406120000`); Deploy Production Venue Only [46339590998](https://github.com/jlcormier612/wevenu-website/actions/runs/46339590998) → ECS `:41` / `6badef93`; focused accept PASS; seating gate 2-of-3 view plans; Grace fingerprints match; ws/mkt/sched untouched; `COMMUNICATION_MODE=real` preserved. Closeout `~/Desktop/HTC-LAUNCH-FINAL/FLOOR-PLAN-PRODUCTION-PROMOTION/PRODUCTION-CLOSEOUT.md`. Commercial **NOT GREEN**. |
| 2026-11-30 | **FP-CX founder Sandbox APPROVED + Production preflight GREEN (STOP).** Approved SHA `6badef93` (Sandbox deploy [46335714629](https://github.com/jlcormier612/wevenu-website/actions/runs/46335714629); #227 41/41 + #228 21/21 + #229 23/23). Preflight: Prod venue serving `611ea680` / ECS `:40`; delta #225–#229 only; required migration `20270406120000` ABSENT (objects missing); MCP Prod access verified; Meadowbrook/Grace baseline captured; Venue Only deploy path proven. Evidence `~/Desktop/HTC-LAUNCH-FINAL/FLOOR-PLAN-PRODUCTION-PROMOTION/PRODUCTION-PREFLIGHT.md`. **No Prod migrate/deploy.** Commercial **NOT GREEN**. |
| 2026-11-30 | **FP-CX #229 → Sandbox acceptance GREEN (founder STOP).** Merge `6badef93`; Deploy [46335714629](https://github.com/jlcormier612/wevenu-website/actions/runs/46335714629); serving `6badef93`. Focused polish **23/23** (Garden usage 2 / Ballroom 3; seating chrome; zero-guest). Prior #227 **41/41** + #228 **21/21** retained. Desktop `~/Desktop/HTC-Floor-Plan-229-Screenshots/`. Production untouched. Commercial **NOT GREEN**. |
| 2026-11-30 | **FP-CX #228 → Sandbox acceptance GREEN (founder STOP).** Merge `ccc04b31`; migration `20270406120000` [46330164207](https://github.com/jlcormier612/wevenu-website/actions/runs/46330164207); Deploy [46330516773](https://github.com/jlcormier612/wevenu-website/actions/runs/46330516773); ECS venue `:1307` serving `ccc04b31`. Focused recon **21/21** (working-layout seating gate, switch preserve/recalc, EO “still to place”, picker Current/Alternative, specialty capacity intact). Prior #227 **41/41** retained. Desktop `~/Desktop/HTC-Floor-Plan-CX-Review-227/`. Production untouched. Commercial **NOT GREEN**. |
| 2026-11-18 | Register created. Seeded from MASTER tracker + LUV-FINAL acceptance on `4787fbab`. Active workstream = NAV-PERF discovery. |
| 2026-11-18 | NAV-PERF Wave 1 coded on `perf/nav-perf-wave1` (sidebar prefetch off, attention slim scan + 60s TTL). LUV-CONSENT remains P1. LAUNCH-FINAL clarified as umbrella gate (five P0s). Sandbox still serves `4787fbab` without Wave 1. |
| 2026-11-18 | NAV-PERF Wave 1 merged PR #92 → `a3825094`, Sandbox deployed, before/after remasure + spot-checks. NAV-PERF remains **OPEN** (Wave 2 = dashboard SSR). Other GREEN/CLOSED rows preserved. |
| 2026-11-18 | Founder accepted Wave 1. Wave 2 coded on `perf/nav-perf-wave2` (light header, lean briefing contracts, layout parallel). Register updated; **no commit/deploy yet**. |
| 2026-11-18 | NAV-PERF Wave 2 merged PR #94 → `7191fffa`, Sandbox deployed, remasure + functional PASS. NAV-PERF remains **OPEN**. Other GREEN/CLOSED rows preserved. |
| 2026-11-18 | NAV-PERF Wave 3 coded on `perf/nav-perf-wave3` (lean Focus invoices/schedules/lines/requests + readiness candidate events; no date cutoff). Fancy Focus parity 0 mismatches; query bundle −64% bytes. **No commit/deploy yet.** NAV-PERF remains **OPEN**. Other GREEN/CLOSED rows preserved. |
| 2026-11-18 | NAV-PERF Wave 3 merged PR #96 → `83569a10`, Sandbox deployed, remasure + nav + functional. Cold TTFB −31%; Focus medians not improved vs Wave 2. NAV-PERF remains **OPEN**. Other GREEN/CLOSED rows preserved. |
| 2026-11-19 | Prelaunch known-failure triage (Timeline empty TemplatePicker + questionnaires tab). Both fail identically on clean `origin/main` and Wave 7A — **incorrect/outdated source contracts**, not product defects; not Wave 7A regressions. Adjacent stale tab/Luv/setup-copy assertions corrected. Sandbox verify PASS (`sandbox-verify.json`). Added §5a prelaunch failure policy. Merged PR [#100](https://github.com/jlcormier612/wevenu-website/pull/100) → `f5131ba4`. |
| 2026-11-19 | **TEST-STALE-SMS-SANDBOX-FIXTURE** closed during RESEND-SCALE Phase B PR prep: stale Twilio JSON fixture missing phone A2P REGISTERED; product message unchanged. **RESEND-SCALE** remains **OPEN** (P1). |
| 2026-11-19 | **RESEND-SCALE Phase C Sandbox rollout:** migration `20270201120000` applied; Deploy Sandbox + ops-alert Lambda on `9de88f75`. DB pacing 6 bulk / 3 critical + sliding verified; critical Resend id `01a1f2db-…` to founder ops address; usage canary OK. **KEEP**; remain **OPEN** (live guest invite click-through + optional retry_ms clamp residual). Historical — not rewritten as final pass. |
| 2026-11-19 | NAV-PERF Wave 7A merged PR [#101](https://github.com/jlcormier612/wevenu-website/pull/101) → `75e88023`; Sandbox deploy [44465522630](https://github.com/jlcormier612/wevenu-website/actions/runs/44465522630) ECS `:1232`. Functional acceptance PASS; booking warm TTFB **867** vs baseline **1765**; Cancel with identity; OpenAI 0. Founder recommendation **KEEP**. No Wave 7B. NAV-PERF remains **OPEN**. |
| 2026-11-19 | **RESEND-SCALE Phase D → GREEN/CLOSED.** PR [#108](https://github.com/jlcormier612/wevenu-website/pull/108) → `f143df94`; migration `20270203120000` ([44625106512](https://github.com/jlcormier612/wevenu-website/actions/runs/44625106512)); Deploy Sandbox ([44625430288](https://github.com/jlcormier612/wevenu-website/actions/runs/44625430288)); ECS `:1235`/`:1213`/`:1214`/`:1162`; Lambda unchanged. Acceptance `pdmwo468og` GREEN (prior r1/r2 NOT GREEN preserved). Anon live deny + authz via privileges/migration assertion; service_role allowed; 9/6/3 pacing; Sent UI + provider receipt match; deferred/token/cross-tenant pass. Limitations: mid-request RPC via recovery helper/tests only; authenticated deny not live staff RPC; residual concurrent same-attempt + rare provider-accepted/no-receipt risk. Monthly allowance = `RESEND-MONTHLY-MONITOR` (P2). Evidence `docs/qa/resend-scale-phase-d-acceptance/`; Desktop `~/Desktop/HTC-RESEND-SCALE-PHASE-D/`. Docs PR [#106](https://github.com/jlcormier612/wevenu-website/pull/106). Production untouched. |
| 2026-11-19 | **LUV-CONSENT → GREEN/CLOSED.** PR [#109](https://github.com/jlcormier612/wevenu-website/pull/109) → `7cde5d97` (head `96c53986`); Deploy Sandbox [44632487026](https://github.com/jlcormier612/wevenu-website/actions/runs/44632487026); ECS venue `:1236` / mkt `:1214` / ws `:1215` / sched `:1163` serving `7cde5d97`. DB acceptance GREEN; browser GREEN (eligible CTA; opted_out blocks; revoke withdraws pending; no OpenAI). Read-error fail-closed simulated. SMS UI not claimed. LUV-FINAL / RESEND-SCALE preserved; NAV-PERF OPEN; LUV-OPTOUT not started. Evidence `docs/qa/luv-consent-sandbox-acceptance/`; Desktop `~/Desktop/HTC-LUV-CONSENT-SANDBOX/`. Production untouched. |
| 2026-11-19 | **LUV-OPTOUT → GREEN/CLOSED.** PR [#111](https://github.com/jlcormier612/wevenu-website/pull/111) → `cfeca21abc933618d57c8f3835fc7405a18f28be` (head `a36fa488…`); migration `20270204120000` ([44639439697](https://github.com/jlcormier612/wevenu-website/actions/runs/44639439697)); Deploy Sandbox ([44639726149](https://github.com/jlcormier612/wevenu-website/actions/runs/44639726149)); ECS `:1237`/`:1215`/`:1216`/`:1164` serving `cfeca21a`. Live Settings OFF/ON; staff/client/guest UI hide; draft/roll-up/observation/recommendation **403**; portal Ask **200 unavailable** by design (no signal/AI); 13 pending drafts + nested prefs preserved; re-enable restored; Meadowbrook isolation PASS. Spot-pattern manufacture code-gated not live-fired; stale-tab **partial**. Harness mistake likely **one** paid OpenAI roll-up while ON; corrected OFF blocked. Vendor-operator Luv not venue-gated; independent import/extract AI preserved. LUV-CONSENT / LUV-FINAL / RESEND-SCALE preserved; NAV-PERF OPEN. Evidence `docs/qa/luv-optout-sandbox-acceptance/`; Desktop `~/Desktop/HTC-LUV-OPTOUT-acceptance/`. Production untouched. |)
