# Marketing launch alignment — visual review tip

**Branch:** `fix/marketing-launch-alignment`  
**PR:** [#232](https://github.com/jlcormier612/wevenu-website/pull/232)  
**Tip SHA:** `06df97df`  
**Base:** `origin/main` @ `0cda8ae2`  
**Separate from:** INV-COMPLEMENT-01 / PR #231  

## Gate verification — private conversation marketing copy

| Check | Result |
|---|---|
| Tracker | `PRIVATE-CONVERSATION-MARKETING-COPY-TRACKED.md` — **Tracked only; do not publish** |
| MASTER | Private conversation product tip **STOP before merge/migrate/deploy**; marketing copy **unpublished until Prod acceptance** |
| Product Production acceptance | **NOT GREEN** |

**Conclusion:** Copy is implemented on this tip for visual review only. **Do not merge or deploy** Features/Platform private-conversation claims until private/selected-participant conversations pass Production acceptance.

Setup Hub screenshot replacement is presentation-only and ships in the same tip for joint visual review; the tip as a whole remains **STOP before merge/deployment** while the copy gate is open.

## Changes

1. **Getting Started** — replaced `getting-started-setup-hub-overview.png` with Sandbox capture of **The Willow Grove** Setup Hub showing approved milestone order:
   - 01 Make HTC yours
   - 02 Protect your calendar
   - 03 Bring your business over
   - 04 Take a look, then go live  
   Presentation frame, proportions, responsive behavior, and surrounding copy preserved. Alt text updated to match order.

2. **All Features** — Conversations inventory (after “Client portal messaging”):
   - Private, one-to-one conversations
   - Group conversations with selected participants

3. **The Platform (`/product`)** — communications vignette in the connected section (between client and vendor showcases) with tracked headline + supporting copy. Existing photography/typography/spacing patterns preserved.

## SEO

Sandbox noindex / Production indexing helpers unchanged. Focused SEO suite **11/11 pass**.

## STOP

No merge. No Sandbox marketing deploy. No Production deploy. No private-conversation product merge.

## Crop correction (founder visual review)

- Setup Hub asset reframed to **YOUR SETUP JOURNEY → complete milestone 04** only (no nav / Setup header / Welcome banner).
- Fixture: **Sweet Daisy Barn & Farm** (genuine Sandbox; no Needs attention). Willow Grove untouched.
- Marketing container / proportions unchanged.
- Next.js black “N” indicator in local previews is **`next dev` only** — not present in production marketing builds/deployments.
- Private-conversation copy gate unchanged — **STOP before merge/deploy**.

