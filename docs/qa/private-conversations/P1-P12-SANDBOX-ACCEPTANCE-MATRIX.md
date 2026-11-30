# Private / selected-participant conversations — Sandbox acceptance matrix (P1–P12)

**Status:** Ready for subsequent Sandbox execution after founder merge + migrate + deploy authorization  
**Tip migration:** `20270409120000_conversation_audience_participants.sql`  
**Fixtures:** Disposable / Fancy only — **not** Meadowbrook / Grace / Benjamin  
**Outbound:** Controlled recipients only; no genuine customer mail  
**Retained:** Comms tip sender/eligibility, attachment thumbnails, quoted inbound, Luv guardrail — do not re-run those closed suites

## Scenarios (approved design)

| # | Workflow | Expect | Gap coverage |
|---|---|---|---|
| P1 | Message couple (default) | Shared thread; both couple portal users see it; parent portal user does **not** | |
| P2 | Private venue↔groom | Only groom portal + venue; bride portal does not see | |
| P3 | Parents financial thread | Parents + venue; couple does not see unless added | |
| P4 | Coordinator logistics | Coordinator + venue (+ optional couple); no parents thread bleed | Staff ACL |
| P5 | Client-initiated private | Creates selected thread with only that client | |
| P6 | Add Mom + Start fresh | Mom sees **no** prior messages | **SQL start_fresh hardening** |
| P7 | Add Mom + Share history | Mom sees prior messages in that thread only | |
| P8 | Email reply | Stays on same conversation via Reply-To; To = active participants only | No silent expansion |
| P9 | Attachment on private | Not listed / not accessible for unauthorized portal | |
| P10 | New portal invite | No automatic private history | |
| P11 | Luv Ask as parent | Cannot recite private couple thread | `conversation-privacy` filter |
| P12 | Search / unread | Counts scoped to authorized threads | |

## Targeted additions (technical gaps)

| ID | Check | Expect |
|---|---|---|
| G1 | Event / Booking Messages tab | Multi-conversation panel via `relationshipId` (parity with Lead) |
| G2 | Direct portal RPC / API | Unauthorized conversation id → forbidden; no message bodies |
| G3 | start_fresh late joiner | Portal `get_portal_conversation` omits `sent_at < participant.created_at` |

## Execution prerequisites (not this PR stage)

1. Founder merge authorization  
2. Apply Sandbox Migration `20270409120000` only  
3. Deploy Sandbox exact tip SHA  
4. Run this matrix on disposable fixtures  
5. STOP for Production grant  

Evidence destination (when run): `docs/qa/private-conversations/sandbox-accept/` + Desktop mirror.
