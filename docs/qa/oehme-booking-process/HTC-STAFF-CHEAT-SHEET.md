# Oehme Oasis — HTC staff cheat sheet (Booking Process)

Replaces GHL Opportunity / Payments menu steps with Hello to Cheers paths.  
Automations stay **paused** until Ronelle (or founder) activates them.

## Safety

- Imported GHL leads: **do not** bulk-enroll in automations.
- Test sends: founder only (`jlcormier612@gmail.com`) until Ronelle authorizes client sends.
- Retainer due language in templates: **10 days** after signed rental agreement.

## Pipeline (Leads → Pipeline)

| Step | HTC |
|---|---|
| New website inquiry | Lands in **Inquiry Submitted** (or New Inquiry on Standard) |
| Wants a tour, **no calendar slot yet** | Move to **Tour Requested** — use **OO — Tour Requested nurture** (manual enroll; stops when they move stage or schedule a tour) |
| Tour booked on calendar | **Tour Confirmed** (HTC tour form usually creates the appointment) |
| After the visit | Mark tour **completed** → **Post-tour drip** can enroll; move card to **Toured** |
| They say yes / want to book | **Requested Date** (intent) |
| Request-a-date form submitted | **Requested Date Submitted (For Approval)** — review answers, then agreement |
| Send rental agreement | Contracts → use template → send → **Send Rental Agreement** / signed path |
| Retainer paid | Record payment → **Booking Retainer PAID** / book into **Clients** |
| Not a fit | **Lost/…** or **CANCELLED** with reason — lead is not deleted |

Year columns (2026/2027/2028): use **Clients** + event date filters — not lead stages.

## Messages

- Library / Message Templates — names start with **`OO —`**
- Manual snippets (stubs until copy arrives): Send Tour Response / Pricing / Confirmation / Booking email
- Online Planner share notes + phone-call ask = manual templates

## Automations (how to activate)

1. Open **Automations**
2. Find each **`OO — …`** automation (status **Paused**)
3. Open it → review steps → set **Active**
4. From then on, **new** matching triggers can auto-enroll
5. **Do not** enroll the historical import pile

| Automation | When it starts (intended) | Notes |
|---|---|---|
| OO — Tour Requested nurture | Manual enroll while in Tour Requested | Not tied to “tour already scheduled” |
| OO — Post-tour drip | Tour marked **completed** | Ends after last email; move to Lost manually if needed |
| OO — Requested Date thrill + form | Enters Requested Date / decision family | Both emails immediate (no 30‑min delay yet) |
| OO — Booked +2 week reminders | Prefer manual enroll when booked; or payment_received | Review before relying on payment trigger |

### Pause again

Automations → open → **Paused**. Pending scheduled steps for that automation will not send while paused.

## Exit-on-stage-change (follow-up before go-live)

Lost / Booked / reply stop drips for every automation. **OO — Tour Requested nurture** also opts into **exit when pipeline stage changes** (or when a tour is scheduled), so the procure-tour drip stops when they move forward.

## Contracts & payments (HTC)

- Contracts → template → send / countersign  
- Payments → retainer invoice / record payment (booking retainer does **not** reduce package balance)  
- Package schedule: ~9 months / ~6 months (+ tax/final as you use today)

## Portal

Use the HTC client portal / invite flows — not `portal.oehmeoasis.com` GHL instructions.

## Where this lives

| Environment | What’s applied |
|---|---|
| **Production — Oehme Oasis** | `OO —` templates, **Requested Date** stage on Booking Pipeline, OO automations **all paused**, HTC starter templates archived, old starter automations paused. **No client enrollments.** |
| **Sandbox — Jen’s Fancy Venue** | Same pack for founder dry-run only (not Ronelle’s live account) |

## How Ronelle activates (Production)

1. Sign in to her Oehme venue on Hello to Cheers  
2. Open **Automations**  
3. Open each **`OO — …`** row (status **Paused**)  
4. Review messages → set **Active** when she wants that drip live  
5. **Do not** bulk-enroll imported GHL leads  

Until she flips **Active**, nothing auto-sends to couples.

### Recommended activate order
1. **OO — Post-tour drip** (after marking a tour completed)  
2. **OO — Tour Requested nurture** (manual enroll while in Tour Requested; auto-stops on stage move / tour scheduled)  
3. **OO — Requested Date thrill + form** (manual enroll on Requested Date)  
4. **OO — Booked +2 week reminders** (manual enroll when booked)

## Sandbox dry-run (founder only)

- Venue: **Jen’s Fancy Venue** (Sandbox) — not Oehme Prod  
- Fake lead: `jlcormier612+oo-dryrun@gmail.com`  
- Two Requested Date emails were **scheduled** for that dry-run enrollment; automation left **paused** (won’t send while paused)  
- To receive a test in inbox: briefly **Active** that one automation on Fancy → let processor send → **Pause** again  
- Never enroll Ronelle’s real couples from Sandbox
