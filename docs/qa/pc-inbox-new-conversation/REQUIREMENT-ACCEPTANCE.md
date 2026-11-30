# Private Conversations — Inbox initiation requirement → acceptance

**Status:** Local acceptance PASS (9/9). **Not GREEN for Production** until founder reviews this PR and Production Inbox workflow is verified.

## Root cause

Main Inbox (`conversation-inbox.tsx`) rendered bare `ConversationThread` for couple rows. `RelationshipConversationsPanel` (New conversation + participant selection) existed only on Lead/Client Conversation tabs. Acceptance exercised relationship APIs / Inbox list performance — **not** conversation initiation from the natural Inbox entry point.

## Partner selection gap

`ensurePartnerContactOption` used `relationship: "Partner"` which violates `client_contacts_relationship_check` (allowed: `partner`). Partner never became selectable until corrected to lowercase `partner`.

## Requirement → evidence map

| Requirement | Surface | Evidence |
|---|---|---|
| New conversation in main Inbox | Nav → Inbox → Maya row | shots/02–05; check `inbox-new-conversation-action` |
| Private with second client (Jordan) | Inbox participant picker | shots/04–05; `participant-jordan-selectable`, `sending-to-preview` |
| Clear audience before send | Compose To line | shot/07 `Portal · Jordan · jordan.pc-inbox…` |
| Send private message | Supported UI | shot/07; `message-sent-visible` |
| Shared history intact | Couple (shared) | shot/08; `shared-excludes-private-body` |
| Lead Conversation tab | Lead → Conversation | shot/12; `lead-tab-new-conversation` |
| Mobile New conversation | 390×844 Inbox | shot/09; `mobile-new-conversation` |
| Privacy controls preserved | Unit/review suites | 30/30 privacy + entry tests |

## Local harness

```bash
npx tsx docs/qa/pc-inbox-new-conversation/accept-local.mts
```

Disposable venue only: `[DISPOSABLE] JF Maple Grove Hall` / Maya & Jordan. Meadowbrook untouched.
