# Ordinary customer HQ operator access

This note is the authorization design for the separate ordinary-customer follow-up. It does not change the White Glove operator foundation.

## Authorization path

1. The signed-in user must already pass the HQ layout gate through `getHqAdmin()`, which reads `current_hq_admin_role()`.
2. The server action calls `requireAdminUser()`, which requires both an HQ admin record and a signed-in user.
3. The action receives one explicit venue id from the HQ venue detail form.
4. The database start function requires `auth.uid()` and `is_hq_admin()`.
5. The target venue must exist and must have `venues.owner_user_id`.
6. The target must not have a `venue_enrollments` row with `onboarding_type = 'white_glove'`. Those venues stay on the existing White Glove entry.
7. A successful start writes one server-verified `hq_operator_venue_context` row for that user and venue, with purpose `customer_configure` and the same TTL clamp used by White Glove sessions: default 7200 seconds, bounded to 60 through 28800.
8. The session cookie remains a hint. Authorization is the server-side context row.
9. Active context recognition treats `customer_configure` as the same venue-scoped operator session model as `white_glove_configure`. It does not grant a wider venue set, a longer lifetime, or a weaker ownership rule.
10. Start, explicit return, expiration, and administrative replacement write the same append-only audit records, including the session purpose.
11. Return ends the session and sends the operator to `/admin/venues/{venueId}`. Later re-entry creates a new session.

## Record differences

| Record | White Glove | Ordinary customer |
| --- | --- | --- |
| Enrollment | A `white_glove` enrollment identifies the venue and remains required by the existing White Glove start function. | A `self_setup` enrollment, or no enrollment row. Some ordinary venues predate enrollment records. |
| Owner identity | `venues.owner_user_id` is set at provisioning, before owner membership exists. | `venues.owner_user_id` is the established customer owner. Membership normally already exists, and is not required for entry. |
| Entry point | White Glove onboarding workspace. | HQ venue detail, beside the separate read-only View As action. |
| Session purpose | `white_glove_configure` | `customer_configure` |
| Return destination | `/admin/onboarding/{venueId}` | `/admin/venues/{venueId}` |
| State left unchanged | Enrollment, activation, access-email, owner identity, membership, and the operator's ordinary active venue. | The same unchanged state. Ordinary entry does not write enrollment, subscription, activation, or access-email fields. |

## Boundaries

- Entry does not create a `venue_staff` row for the operator.
- Entry does not change `venues.owner_user_id` or staff identity fields.
- Entry does not write the operator's ordinary active venue.
- Entry does not call provisioning, activation, invitation, or access-email paths.
- White Glove venues are rejected by the ordinary start function.
- Non-admin users are rejected by the HQ gate and by `is_hq_admin()`.
- Ownership transfer remains forbidden while any operator session is active.
