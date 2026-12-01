# Cloud storage quotas (SG-SEC-01)

Status: implemented in `supabase/migrations/20261130000000_sync_quotas.sql`,
**not applied to the hosted Supabase project**. The owner applies it (§4).
Cloud sync itself stays RESTRICTED by default ([CLOUD_SYNC.md](./CLOUD_SYNC.md)
§0); the limits matter for its later activation and already apply to the
backup upload path.

## 1. Finding

Before this migration an authenticated account could store an unbounded
amount of data in the project's database:

- `sync_records`: no row limit per account; each payload capped only at
  256 KiB (`octet_length(payload::text) <= 262144`).
- one `sync_push` call: up to 500 items × 256 KiB = 128 MiB of payload.
- `cloud_backups`: 10 MiB per file and newest-10 retention, so 100 MiB per
  account.

One free account could therefore fill the project's database quota for
everyone. Client-side limits do not help: anyone with a session can call the
RPCs directly.

## 2. Every write path a client can reach

Clients hold only the anon key and their own session. Tables are not
writable directly: a trigger refuses any INSERT/UPDATE/DELETE without the
RPCs' transaction-local flag, and RLS confines every statement to
`auth.uid()`.

| path                                           | writes                           | quota                                                  |
| ---------------------------------------------- | -------------------------------- | ------------------------------------------------------ |
| `sync_ensure_account()`                        | one `sync_accounts` row per user | inherently 1 row per auth user                         |
| `sync_push(generation, device, items)`         | insert/update `sync_records`     | **SGQ01–SGQ04** (below)                                |
| `sync_reset(generation)`                       | deletes records and backups      | never limited                                          |
| `backup_create(…)`                             | insert + retention delete        | **SGQ05, SGQ06**; retention newest 10 (unchanged)      |
| `backup_delete(id)`                            | delete one backup                | never limited                                          |
| `sync_pull`, `SELECT cloud_backups`            | read only                        | never limited                                          |
| Auth user deletion (`delete-account` function) | FK cascade from `auth.users`     | never limited                                          |
| PostgREST `INSERT/PATCH/DELETE` on the tables  | —                                | refused by the direct-write trigger (42501), unchanged |

## 3. Limits

Measured on the repository fixtures (`contracts/fixtures/*.json`,
`packages/domain/tests/fixtures.ts`): records are JSON objects of **257–723
bytes** (events ~430 B, attendance months ~580 B, profile ~650 B). The
largest record type is a compensation snapshot, which embeds the monthly
evaluation: **0.8–9.7 KB** (median 4.6 KB) across the 20 evaluation cases in
`contracts/fixtures/compensation.json`.

A heavy 21-month service (≈640 days): ~300 events, ~100 compensation
snapshots, 21 attendance months, a few dozen imports and snapshots, a few
leave adjustments → **≈500 records, ≈1.5 MB**. Edits do not add rows;
deletions keep a tombstone (same size plus ~25 bytes). "Heavy" use is bounded
generously at ~2 000 records / ~2 MB.

| code  | limit                                    | value                        | why                                                                                                 |
| ----- | ---------------------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------- |
| SGQ01 | rows per account (live + tombstones)     | **10 000**                   | 5× the heavy estimate, ~15 rows per service day                                                     |
| SGQ02 | one record payload (JSON text)           | **64 KiB**                   | ≥6× the largest measured record (9.7 KB); the old 256 KiB column check stays as the hard backstop   |
| SGQ03 | sum of payloads per account              | **8 MiB**                    | ~5× the heavy estimate                                                                              |
| —     | extra room for tombstone writes only     | **+2 MiB** (hard ceiling)    | deleting must not be refused at the limit; at ~25–80 B per tombstone this covers deleting every row |
| SGQ04 | payload bytes in one `sync_push` request | **8 MiB**                    | no request can do more work than a full account; the app sends ≤4 MiB batches                       |
| —     | items in one `sync_push` request         | 500 (unchanged, 22023)       | malformed request, not a quota                                                                      |
| SGQ05 | one backup file                          | **10 MiB** (unchanged value) | a backup of a full account (8 MiB + envelope); now a distinguishable error instead of 23514         |
| SGQ06 | all retained backups of an account       | **32 MiB**                   | 10 backups of a heavy account (~1.5 MB each) use ~15 MB                                             |
| —     | backups kept                             | newest 10 (unchanged)        | retention                                                                                           |

Worst case per account: 10 MiB of records + 32 MiB of backups.

All numbers live in one immutable function, `sync_private.quota(name)`.
Changing a limit is a new migration.

## 4. Enforcement design

- **Where:** inside the existing `SECURITY INVOKER` RPCs (`sync_push`,
  `backup_create`), still with `search_path = ''`. No new policy, grant to
  `anon`, `SECURITY DEFINER` function or table privilege.
- **Accounting:** `sync_records.payload_bytes` is a stored generated column
  (`octet_length(payload::text)`), so no code path can record a wrong size
  and usage is a cheap `count(*), sum(payload_bytes)` over the account.
- **Concurrency:** every push and backup upload first locks the account row
  `FOR UPDATE` (as before). Usage is read after the lock, under READ
  COMMITTED, so a second concurrent push waits and then sees the first one's
  committed rows. Two pushes cannot both use the same remaining space
  (tested with two real sessions via dblink).
- **Atomicity:** checks raise `SGQnn`; the RPC is one statement, so
  PostgREST rolls the whole request back. A refused push writes no row and
  uses no `seq`; a refused backup upload also undoes its retention delete, so
  no existing backup is lost.
- **Request size (SGQ04)** is checked before taking the lock or writing.
- **Tombstone writes:** a write is a tombstone write when the new payload
  is deleted (`deletedAt` set, or an import `status = ROLLED_BACK`), only
  write metadata changed (`deletedAt`, `revision`, `updatedAt`, `deviceId`,
  `supersedes`, `status`, `rolledBackAt`), and the row grows by at most
  1 KiB. Tombstone writes skip the record and account limits but count
  against the hard ceiling (limit + 2 MiB), so they cannot be used to grow
  an account without bound.
- **Shrinking is always allowed:** a write that does not make the account
  (or the row) larger is accepted even when the account is already above a
  limit.
- **Legacy data:** rows and backups already above a limit are kept and stay
  readable. The migration records each over-limit account's record bytes in
  `sync_accounts.legacy_record_bytes`; that account's tombstone ceiling is
  `max(8 MiB, legacy) + 2 MiB`, so it can still delete every record. The value
  never grows and `sync_reset` clears it. Backups above 32 MiB stay; an
  upload is accepted when it makes the retained total smaller.
- **Never limited:** pulls, backup list/download/delete, cloud reset,
  account deletion (FK cascade).

### Client behaviour

- `categorize()` (`packages/app-model/src/sync/supabase-transport.ts`, also used
  unchanged by the iOS core) maps any `SGQnn` code to the transport category
  `QUOTA_EXCEEDED`; `SyncTransportError.code` keeps the code (never the
  server message).
- Sync status: "클라우드 저장 한도 초과 · 이 기기에 저장됨" (web and iOS
  label) instead of "다시 시도 예정", and a web notice that local data is kept.
  The scheduler's bounded backoff still applies.
- Backup upload (web): SGQ05 → file larger than 10MB; SGQ06 → delete old
  backups first. Existing backups are untouched in both cases. (The iOS
  screen still shows its generic "클라우드에 백업하지 못했어요.")
- The engine splits pushes into requests of at most 200 items **and** 4 MiB
  of payload JSON (`pushBatches`), so the app never hits SGQ04 itself.

## 5. Deployment (owner, hosted project)

Nothing in this change touches the hosted project. To apply later:

1. **Measure first (read-only, SQL editor):**

   ```sql
   select user_id, count(*) as records,
          sum(octet_length(payload::text)) as record_bytes
   from public.sync_records group by user_id order by record_bytes desc limit 20;
   select user_id, count(*) as backups, sum(byte_size) as backup_bytes
   from public.cloud_backups group by user_id order by backup_bytes desc limit 20;
   ```

   Accounts above 8 MiB / 32 MiB keep their data (§4, legacy) but cannot
   grow. If many legitimate accounts are near the limits, raise them in the
   migration before applying.

2. **Apply** from a reviewed checkout, either with the Supabase CLI
   (`supabase link --project-ref <ref>`, then `supabase db push`, which also
   records it in `supabase_migrations.schema_migrations`) or as one
   transaction with psql:
   `psql "$DB_URL" -1 -v ON_ERROR_STOP=1 -f supabase/migrations/20261130000000_sync_quotas.sql`.
   Adding the generated column rewrites `sync_records` under an
   `ACCESS EXCLUSIVE` lock (seconds for a few MB; sync is RESTRICTED, so
   traffic is minimal).

3. **Verify:**

   ```sql
   select sync_private.quota('records_per_account');            -- 10000
   select count(*) from public.sync_records
     where payload_bytes is distinct from octet_length(payload::text); -- 0
   select count(*) from public.sync_accounts where legacy_record_bytes > 0;
   select proname, prosecdef, proconfig from pg_proc
     where proname in ('sync_push', 'backup_create', 'sync_reset', 'quota',
                       'is_tombstone_write');                   -- prosecdef f, search_path=""
   select has_function_privilege('anon', 'sync_private.quota(text)', 'execute'); -- f
   ```

   Then, with a test account in a preview deployment: sync once, upload and
   delete a cloud backup, and run "클라우드 데이터 삭제".

## 6. Rollback

`supabase/rollbacks/20261130000000_sync_quotas.down.sql` (not a migration)
restores the three function bodies of `20260924000000_cloud_sync.sql`
verbatim, drops `sync_private.quota`, `sync_private.is_tombstone_write`,
`sync_accounts.legacy_record_bytes` and `sync_records.payload_bytes`, in one
transaction. It deletes no record or backup.

```sh
psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollbacks/20261130000000_sync_quotas.down.sql
```

If the migration was applied with `supabase db push`, also remove its row
from `supabase_migrations.schema_migrations`
(`delete from supabase_migrations.schema_migrations where version = '20261130000000';`)
so a later push does not consider it applied. Clients need no rollback: an
old server never returns `SGQnn`, and the 4 MiB push batches work with it.

Verified locally: schema after "all migrations + rollback" is identical
(`pg_dump --schema-only`) to the schema before the quota migration, and
`cloud_sync.test.sql` passes on it.

## 7. Tests

- `supabase/tests/database/quotas.test.sql` — every limit at and one byte
  over its boundary, all-or-nothing pushes (zero rows, no `seq` used),
  deletes/edits/retries/pulls at the limit, tombstone headroom and hard
  ceiling, disguised "tombstones" refused, a two-session race for the last
  free row (dblink, the second session observed waiting on the lock),
  per-account isolation, reset and account deletion of full accounts, and
  catalog checks (RLS forced, 10 policies, no `SECURITY DEFINER`, no `anon`
  execute, empty `search_path`).
- `supabase/tests/upgrade/20261130000000_sync_quotas.{pre,post}.sql` — data
  written through the old RPCs (12 MB of 200 KB rows, 40 MiB of backups)
  survives the migration, stays readable, can shrink, be deleted row by row,
  rotate backups and be reset; growth is refused.
- `apps/web/tests/supabase-transport.integration.test.ts` — SGQ02 and SGQ05
  through real PostgREST, for supabase-js and the iOS PostgREST client.
- `packages/domain/tests/sync-quota.test.ts` — byte-bounded push batches,
  engine status on a quota refusal.

## 8. Limitations

- Not verified against the hosted project (no production access by design).
- Request bodies are parsed by PostgREST before the database sees them; the
  gateway's own body-size limit is outside this repository.
- A tombstone of a legacy row within ~1 KiB of the old 256 KiB column limit
  can still fail that column check (23514), as before this change.
- Pulls are not byte-bounded per page (up to 1 000 rows); with the 64 KiB
  record limit a page is at most ~64 MiB, only for the account's own data.
- `sync_ensure_account` creates one small row per auth user; the number of
  auth users is governed by Supabase Auth (sign-up and rate limits), not here.
