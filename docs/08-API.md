# API contracts

Proposed versioned HTTP interface for mutations and external clients. Server components may call same authorized application services directly. Validate inputs at boundary, generate or maintain typed contracts, return DTOs not raw database rows. R0/R1 implement only routes required by tickets. Every workspace route verifies active membership and permission server-side; IDs in body are untrusted. Tenant derived from validated path and actor.

## Conventions

- Base `/api/v1`; authenticated cookie session with origin/CSRF protection for unsafe methods. Guest/shared capability token endpoints separate. HTTPS production. JSON UTF-8; multipart or presigned file upload flows. No secret tokens echoed in general API or logs.
- Success: `{"data": { ... }, "meta": {"revision": 7}}`; lists `data` array + `meta.nextCursor`. Immutable cursor using sort key + id; default limit 25, max 100. Use UTC ISO 8601 timestamps, `YYYY-MM-DD` date-only.
- Error: `{"error":{"code":"CAPACITY_EXCEEDED","message":"This table is full.","fieldErrors":{},"requestId":"..."}}`. 400 malformed, 401 no auth, 403 insufficient in visible workspace, 404 unknown/foreign object, 409 conflict/version/idempotency, 422 validation/invariant, 429 rate limit, 503 provider unavailable. No stack traces or sensitive data.
- `Idempotency-Key` for creates, imports, response submissions, booking/payment, export generation and job requests. Actor scope + operation + key + request hash; same returns existing result, differing hash 409. Expire per retention policy; critical external refs additionally unique. `expectedVersion` for update/delete (or standard If-Match, choose once); conflict returns current safe version. Use optimistic UI only reversible.

## Route inventory

Prefix `W = /api/v1/weddings/{weddingId}`. CRUD = GET list/detail, POST create, PATCH update, DELETE archive where supported. No arbitrary mass assignment. All command routes POST and validate transition.

| Route | Method / purpose | Permission |
|---|---|---|
| `/api/v1/weddings` | GET memberships, POST create | authenticated |
| `W` | GET, PATCH settings | scoped read / owner edit |
| `W/members`, `W/invites` | list, invite, revoke/change role | manage members; owner protected |
| `W/events` | CRUD | planning write |
| `W/dashboard` | GET derived rollups | scoped projection |
| `W/candidates`, `W/vendors`, `W/proposals` | CRUD, filters | vendor read/write |
| `W/discovery/search` | GET personal or configured catalog | discovery read |
| `W/search?q=` (route handler `app/[w]/search/route.ts`, RF-06D, ADR-067) | GET names and titles of venues, vendors, bookings and tasks, and with `guests.manage` events, guests and households; `{ kind, id, title, href }` only; the member's own database session (RLS applies); 2 to 80 characters; 120 a minute per member (429 with `Retry-After`); `private, no-store` | member; guests, households and events need `guests.manage` |
| `W/comparisons` | CRUD | compare read/write |
| `W/comparisons/{id}/evaluate` | POST normalize + score, no mutation | compare read |
| `W/comparisons/{id}/decide` | POST decision snapshot | compare write |
| `W/vendors/{id}/book` | POST reviewed commitment creation | vendor + budget write |
| `W/discover/import` preview / commit (server actions), `import_candidates` RPC | POST staged import of venues and vendors; request-hashed idempotency; the RPC returns the new ids in row order (ADR-053) | vendor write |
| `W/discover/import` `findImportedPhoto` (server action) | POST one new record's photo search: the server reads the record's saved website, then its listing, through the link-lookup fetch checks (the browser sends only the record id); fills an empty photo only, at the version read; own per-member rate limit, answers `wait` with a delay (ADR-053 amendment) | vendor write |
| `W/budget/summary` | GET forecast/known subtotal/incomplete | budget read |
| `W/budget/categories`, `W/budget/items` | CRUD | budget read/write |
| `W/commitments`, `W/installments`, `W/payments`, `W/contributions` | list/create/update via explicit commands; refund/amend | budget read/write |
| `W/guests`, `W/households`, `W/meal-options` | CRUD | guest read/write; sensitive fields scoped |
| `W/guests/import/preview`, `/commit` | POST staged import. `commit_guest_import` rows may carry `priority` (`must`, `want`, `maybe` or null, else the batch is refused with 22023) and `notes` (private: 42501 without `guest_private`); ADR-021 amendment | guest write |
| `W/guests` bulk (server actions `bulkUpdateGuests`, `previewBulkRemoval`, `addHousehold`; ADR-071) | `bulk_update_guests(p_items [{id, version, status?, meal?}] 1–500, p_action household\|age\|priority\|side\|wedding_party\|tag_add\|tag_remove\|remove\|reply\|meal, p_value (side: a side id of the wedding or none, else 22023; wedding_party: `true`/`false`), p_event, p_reason)`: one transaction; returns `{changed, unchanged, skipped:[{id, reason}]}`; 55000 when a guest or a seen answer changed (nothing written); reply and meal need an event of the wedding and a 1–200 character reason. `create_household_with_guests(name, address, notes, 1–20 guest rows, idempotency key)`: 23505 on a name in use. The removal preview is read only | `guests.manage` (owner, partner, guests grant) |
| `W/settings/event` sides (server actions `saveGuestSide`, `previewSideRemoval`, `removeGuestSide`; ADR-077, GC-8) | `add_guest_side(p_wedding, p_name)` → id (22023 empty or over 80 characters, 23505 name in use, 54000 a seventh side); `rename_guest_side(p_wedding, p_side, p_name, p_version)` (55000 stale); `remove_guest_side(p_wedding, p_side, p_version, p_expected_guests)` → guests cleared, 55000 when the side or its count of guests on the list changed, clears it from archived guests too. A guest's side and wedding party travel in the guest JSON of `create_guest`, `update_guest` (an absent key keeps the stored value), `commit_guest_import` and `create_household_with_guests` as `side_id` (a uuid of the wedding, else 22023) and `wedding_party` (boolean). Audit: `guest_side.created`, `.renamed`, `.removed {guests}`; guest updates list `side` and `wedding_party` among the fields | sides: `settings.edit` (owner, partner), checked again in the database; guest fields: `guests.manage` |
| `W/invitations` | create/list/revoke, POST reminder draft/send | guest write + send permission |
| `W/guests/invitations` emails (server actions `prepareGuestMessages`, `discardGuestMessage`, `sendGuestMessage`, `revokeReminderLink`; UX-16, GC-5) | `begin_guest_message_send(p_wedding, p_message, p_expected_version, p_link_hash)`: owner only; a reminder must bring a fresh token's SHA-256 hash and a confirmation must not (22023); revokes the email's earlier link, makes the new one and returns `{id, version, to, subject, body, link: null \| {id, opens: invitation\|party}}`; the server puts the raw link on the body's placeholder line only in the text handed to the mail adapter, keyed by the link id. `finish_guest_message_send` revokes the link unless the outcome is `succeeded`. `revoke_reminder_link(p_wedding, p_message)`: guest managers; 55000 when the email has no working link. `rsvp_view`, `rsvp_submit`, `rsvp_party_view`, `rsvp_party_submit` accept a working reminder link's hash as well as the original's | guest write; approval `external.send` (owner) |
| `W/guests/invitations/bulk` (RF-03D, EVT-4; **Prepare invitations** since INV-2, ADR-078) | a page: choose events and dates, check and tick, prepare. Since INV-2 the page calls `prepare_invitations(p_wedding, p_event_ids, p_keys, p_plus_one_quota, p_expires_at, p_idempotency_key, p_deadline)` instead of `create_bulk_links`: the same planner, ticks, 40001 re-check, idempotency and 200-row limit, but no token hashes and no links returned; it returns per row `o_kind`, `o_key`, `o_household_id`, `o_label`, `o_guests`, `o_event_ids`, `o_replayed`, and audits `invitation.bulk_prepared` by counts. The planner adds the row status and skip reason `prepared`. `event_demand` adds `not_sent_open` and `not_sent_closed` (the part of `waiting_open` and `waiting_closed` whose invitation is not sent). `create_bulk_links` stays in the database, unused by the app. The text below describes the first version. It starts from the event guest lists (ADR-075): each household or guest gets links for exactly the events they are on. Preview (`preview_bulk_links`, read only; returns each row's key, status, people to invite, the events it gets links for (`o_events`), each person's own events (`o_people`), the events it leaves out with the reason (`o_skipped`: `has_link`, `household_link`, `expired`, `revoked_before`) and whether it holds a plus-one a guest named) and create (`create_bulk_links` with the ticked keys `p_keys`: 1 to 200, each re-planned and re-checked as `new` under the lock, else 40001 and nothing written; a token pool smaller than the plan needs is 40001 too; idempotent, hashes only). It returns, per row, the people with their events (`o_guests`) and the events covered (`o_event_ids`); the links and the mail-merge CSV are returned once and never stored. `app_private.event_link_plan` is the one planner and is not callable by API roles | owner and partner |
| `W/guests/invitations/share` (INV-4, ADR-078; server action `shareInvitationsByHand`) | `share_invitations_by_hand(p_wedding, p_items jsonb, p_idempotency_key)` returns `{replayed, invitations, allEventLinks}`. `p_items` is 1 to 200 objects `{kind: 'event'|'party', id, version, hash}`: an invitation with no party, or a party (an all-events invitation; an invitation in a party is refused alone, 22023). Malformed items, duplicates or a repeated digest: 22023. Under the guests lock every item must still be in this wedding (else 42501), unrevoked, without a link, not issued, at the given version and not ended, else 40001 and nothing is written. Each gets its digest (stamping issued_at by trigger; a party's stamps all its invitations) and is marked `shared_manually` with `delivery_marked_at`. Idempotency covers kind, id and version, not the digests (a retry makes new tokens): a replay returns `replayed: true` and makes nothing; the same key for other items is 23505. Audited once as `invitation.shared_by_hand` with counts only. The server action makes the tokens, sends only their SHA-256 digests, and returns the links and the CSV once | people who manage guests (as New link) |
| `W/guests/invitations/send` (INV-3, ADR-078; server action `sendInvitations`) | `begin_invitation_sends(p_wedding, p_items jsonb, p_idempotency_key)` returns `{replayed, items}`. `p_items`: 1 to 200 units `{kind: 'event'|'party', id, version, messages}` with 1 to 12 messages `{guest, invitation, email, subject, body, state, hash}` (`invitation` is the unit's invitation that guest is on; the body has exactly one line `[Your reply link]`; `state` the reply fingerprint; `hash` a fresh token digest). Malformed, duplicate units, guests or digests, a party member sent as its own unit, or a message on another unit's invitation: 22023. Owner or partner only (42501; another wedding's id 42501). Under the guests lock each unit is begun whole or skipped with `reason`: `changed` (version, revoked, ended, a token of its own, a member, reply fingerprint or guest changed, or a recipient already sent), `email` (an address differs from the reviewed one), `sending` (one in flight under 10 minutes). Begun: issued_at stamped (party and its invitations) with no token, one `guest_messages` row per address (kind `invitation`, status `sending`, a failed or cancelled row reused with attempts + 1 and its old link stopped as `resent`), one `reminder_links` row per message with the digest. Returns per message `{id, version, guest, to, link, opens}`. Idempotency covers units, versions, recipients and text, not digests; a replay returns `replayed: true` and begins nothing; the key for another list is 23505. Audited once as `invitation.send_approved` with counts. `finish_guest_message_send` (owner or partner for invitation emails; owner only for the other kinds) records the outcome; for an invitation email that didn't go out, when none of its unit's emails is sent or sending, the unit's issued_at is cleared (only where it has no token and isn't marked shared). The action re-reads the plan, sends only units whose review fingerprint (`kind, id, version, recipients, subject, body`) is unchanged, makes the tokens, puts each link only into the text handed to the mail adapter (key: the link id) and never returns it | review: people who manage guests; send: owner and partner |
| `W/invitations/{id}/responses` | POST owner response override | guest write |
| `/api/v1/rsvp/redeem`, `/api/v1/rsvp/respond` | POST token redemption and scoped response | capability only; rate limited |
| `W/layouts`, `W/layouts/{id}/tables` | CRUD | seating read/write |
| `W/layouts/{id}/assign`, `/unassign`, `/finalize` | POST transactional operations | seating write |
| `W/tasks`, `W/timeline` | CRUD | plan read/write |
| `W/date-change/preview`, `/apply` | POST preview / reviewed changes | plan/settings write |
| `W/documents/upload-intent`, `/complete`, `/{id}/download` | POST presign/complete; GET signed download | scoped document access |
| `W/boards` | CRUD + items | design read/write |
| `W/website` | GET draft, PATCH draft | site edit |
| `W/website/publish`, `/unpublish` | POST explicit publication | publish permission |
| `W/packages/preview`, `W/packages` | POST redacted projection / create snapshot | package create + section read |
| `W/packages/{id}` | GET status; GET `/download`; POST `/share`, `/revoke` if enabled | artifact/recipient scope |
| `W/audit` | GET redacted history | authorized admin |

R2: `W/assistant/messages`, `W/ai-proposals/{id}/approve`, `/reject`, extraction jobs and integration connections. R3: vendor grants, transport, live day-of and layout elements. Do not ship placeholders that return success for unimplemented functionality.

## Representative payloads

```json
{"vendorId":"uuid","proposalId":"uuid","currency":"USD","amountMinor":1000000,"allocations":[{"budgetItemId":"uuid","amountMinor":1000000}],"installments":[{"amountMinor":250000,"dueDate":"2027-01-15"},{"amountMinor":750000,"dueDate":"2027-05-08"}],"expectedVersion":3,"confirmation":true}
```
Booking command returns vendor, commitment ID, revision and task references; recheck authorization, selected proposal belongs to vendor, allocations sum, current versions and event. No external action.

```json
{"responses":[{"memberId":"uuid","status":"accepted","mealOptionId":"uuid"}],"plusOne":{"name":"Taylor Example"},"expectedVersion":2}
```
RSVP request after redeeming token into short-lived scoped session; plusOne optional, quota validation, eligible member checks; no editable event/wedding/household IDs. CSRF/origin protection on session. Return own invitation projection only. Raw token never retained in analytics or referrer paths.

```json
{"guestId":"uuid","tableId":"uuid","tentative":false,"expectedVersion":4}
```
Assign command locks layout/table; response includes count and layout version. Full table yields `CAPACITY_EXCEEDED`; wrong event yields validation error; concurrent layout version yields `VERSION_CONFLICT`.

```json
{"type":"caterer","recipientRole":"vendor","sections":["event_overview","meal_summary","seating_chart","service_timeline"],"sourceRevision":18,"format":"pdf"}
```
Package preview returns exact allowed fields, warnings, revision and digest; create takes approved digest/expected revision and revalidates. Async 202 `status: queued` only if job processing configured; otherwise generate synchronously under size/time limit or return actionable error. Snapshot must be immutable. File URLs scoped and short-lived.

## Validation and delivery

Use server schemas for limits (names ~120 chars, notes bounded, page size and CSV rows configurable, upload cap per MIME). Reject extra fields for commands. Normalize whitespace; don't coerce blank number to zero. Webhook verify provider signatures and replay protection; event dedupe; no client trust. Rate limits per actor/workspace and public token/IP with privacy-aware logging. Test positive, foreign tenant, missing permission, malformed payload, concurrency, replay and provider failure per route.
