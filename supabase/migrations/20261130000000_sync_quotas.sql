-- Per-account storage quotas for cloud sync and cloud backup (finding
-- SG-SEC-01). Limits, reasoning, deployment and rollback:
-- docs/DB_QUOTAS.md. Rollback script:
-- supabase/rollbacks/20261130000000_sync_quotas.down.sql.
--
-- Before this migration one account could store an unbounded number of
-- records (only each row was capped at 256 KiB) and up to 10 backups of
-- 10 MiB each, and a single push could carry 500 rows of 256 KiB.
--
-- Every limit is enforced here, inside the existing SECURITY INVOKER RPCs,
-- after the account row is locked FOR UPDATE (the lock every push, reset and
-- backup upload already takes). Concurrent writes of one account are
-- therefore serialized, and the usage they measure includes everything
-- committed before them. A violation raises a custom SQLSTATE `SGQnn`; the
-- statement (and so the PostgREST request) rolls back as a whole, so a
-- refused push or upload writes nothing.
--
-- Never limited: pulls, backup list/download/delete, cloud reset, account
-- deletion (FK cascade), and deleting records (tombstones; see below).
-- Rows already above a limit stay stored and readable; such an account can
-- always shrink, delete and reset.

-- ── Limits ─────────────────────────────────────────────────────────────────
-- One place for every number. Immutable: changing a limit is a migration.

create function sync_private.quota(p_name text) returns bigint
language sql immutable parallel safe
set search_path = ''
as $$
  select case p_name
    -- Rows (live and tombstones) per account.
    when 'records_per_account' then 10000
    -- JSON text size of one record payload.
    when 'record_bytes' then 65536
    -- Sum of payload sizes per account, for ordinary writes.
    when 'account_record_bytes' then 8388608
    -- Extra room only tombstone writes may use above the account limit.
    when 'tombstone_headroom_bytes' then 2097152
    -- How much one tombstone write may grow its row.
    when 'tombstone_growth_bytes' then 1024
    -- Sum of payload sizes in one push request.
    when 'push_bytes' then 8388608
    -- One backup file.
    when 'backup_bytes' then 10485760
    -- All retained backups of an account (at most 10 are kept).
    when 'backup_total_bytes' then 33554432
  end::bigint
$$;

-- ── Storage accounting ─────────────────────────────────────────────────────
-- Size of each payload as stored (same measure as the existing 256 KiB row
-- check). Generated, so no code path can record a wrong size.
alter table public.sync_records
  add column payload_bytes integer
    generated always as (octet_length(payload::text)) stored;

-- Record bytes an account already held when quotas were introduced, if that
-- was over the limit. It only widens the tombstone ceiling for such legacy
-- accounts so they can still delete records; it never grows and a cloud
-- reset clears it.
alter table public.sync_accounts
  add column legacy_record_bytes bigint not null default 0
    check (legacy_record_bytes >= 0);

do $$
begin
  -- The direct-write guard also protects this one-time backfill path.
  perform set_config('super_gongik.sync_rpc', 'on', true);
  update public.sync_accounts a
    set legacy_record_bytes = usage.bytes
    from (
      select user_id, sum(payload_bytes)::bigint as bytes
      from public.sync_records
      group by user_id
    ) usage
    where usage.user_id = a.user_id
      and usage.bytes > sync_private.quota('account_record_bytes');
  perform set_config('super_gongik.sync_rpc', '', true);
end;
$$;

-- A tombstone write: the new version is deleted (`deletedAt` set, or an
-- import rolled back) and nothing but write metadata changed. Deleting must
-- never be refused for lack of space, but it does make a row a few bytes
-- larger (deletedAt, revision, ancestry), so these writes get their own,
-- still bounded, allowance.
create function sync_private.is_tombstone_write(p_old jsonb, p_new jsonb)
returns boolean
language sql immutable parallel safe
set search_path = ''
as $$
  select (p_new ->> 'deletedAt' is not null
          or p_new ->> 'status' = 'ROLLED_BACK')
     and (p_old - array['deletedAt', 'revision', 'updatedAt', 'deviceId',
                        'supersedes', 'status', 'rolledBackAt'])
       = (p_new - array['deletedAt', 'revision', 'updatedAt', 'deviceId',
                        'supersedes', 'status', 'rolledBackAt'])
$$;

-- ── RPCs ───────────────────────────────────────────────────────────────────
-- Same bodies as 20260924000000_cloud_sync.sql plus the quota checks marked
-- "Quota". Still SECURITY INVOKER with an empty search_path.

create or replace function public.sync_push(
  p_generation integer,
  p_device_id text,
  p_items jsonb
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  uid uuid := sync_private.current_user_id();
  acct public.sync_accounts;
  item jsonb;
  existing public.sync_records;
  bound_profile text;
  next_seq bigint;
  results jsonb := '[]'::jsonb;
  item_collection text;
  item_record text;
  item_base bigint;
  item_version integer;
  item_payload jsonb;
  -- Quota bookkeeping.
  request_bytes bigint;
  item_bytes bigint;
  old_bytes bigint;
  used_records bigint;
  used_bytes bigint;
  inserted bigint := 0;
  ordinary_growth bigint := 0;
  tombstone_growth bigint := 0;
  ceiling bigint;
begin
  perform set_config('super_gongik.sync_rpc', 'on', true);
  if jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) > 500
     or p_device_id is null
     or length(p_device_id) not between 1 and 200 then
    raise exception 'invalid push request' using errcode = '22023';
  end if;

  -- Quota: request size, before any lock or write.
  select coalesce(sum(octet_length((value -> 'payload')::text)), 0)
    into request_bytes
    from jsonb_array_elements(p_items);
  if request_bytes > sync_private.quota('push_bytes') then
    raise exception 'sync quota exceeded: push request too large'
      using errcode = 'SGQ04',
            detail = format('limit_bytes=%s', sync_private.quota('push_bytes'));
  end if;

  -- Serializes pushes, pulls and resets of one account: seq is assigned in
  -- commit order, which is what makes incremental pulls complete. The quota
  -- usage below is read under this lock, so concurrent pushes cannot both
  -- pass the same remaining space.
  select * into acct from public.sync_accounts where user_id = uid for update;
  if not found then
    raise exception 'sync account missing' using errcode = 'P0002';
  end if;
  if acct.generation <> p_generation then
    return jsonb_build_object(
      'kind', 'GENERATION_MISMATCH',
      'account', sync_private.account_json(acct)
    );
  end if;

  -- Pass 1: validate every item and the profile binding before any write.
  bound_profile := acct.profile_id;
  for item in
    select value from jsonb_array_elements(p_items) with ordinality
    order by (value ->> 'collection' = 'profile') desc, ordinality
  loop
    item_collection := item ->> 'collection';
    item_record := item ->> 'record_id';
    item_payload := item -> 'payload';
    if item_collection is null
       or item_record is null
       or jsonb_typeof(item_payload) is distinct from 'object'
       or item_payload ->> 'id' is distinct from item_record
       or (item ->> 'schema_version') is null then
      raise exception 'invalid push item' using errcode = '22023';
    end if;
    if item_collection = 'profile' then
      bound_profile := coalesce(bound_profile, item_record);
      if bound_profile <> item_record then
        return jsonb_build_object(
          'kind', 'PROFILE_MISMATCH',
          'account', sync_private.account_json(acct)
        );
      end if;
    elsif bound_profile is null
       or item_payload ->> 'serviceProfileId' is distinct from bound_profile then
      return jsonb_build_object(
        'kind', 'PROFILE_MISMATCH',
        'account', sync_private.account_json(acct)
      );
    end if;
  end loop;

  -- Quota: current usage, read under the account lock.
  select count(*), coalesce(sum(payload_bytes), 0)
    into used_records, used_bytes
    from public.sync_records
    where user_id = uid;

  -- Pass 2: conditional, idempotent writes.
  next_seq := acct.last_seq;
  for item in
    select value from jsonb_array_elements(p_items) with ordinality
    order by (value ->> 'collection' = 'profile') desc, ordinality
  loop
    item_collection := item ->> 'collection';
    item_record := item ->> 'record_id';
    item_base := (item ->> 'base_seq')::bigint;
    item_version := (item ->> 'schema_version')::integer;
    item_payload := item -> 'payload';

    select * into existing from public.sync_records
      where user_id = uid
        and collection = item_collection
        and record_id = item_record;

    if found
       and existing.payload = item_payload
       and existing.schema_version = item_version then
      -- Already there (e.g. a retry after a lost response): nothing to do.
      results := results || jsonb_build_object(
        'collection', item_collection, 'record_id', item_record,
        'status', 'UNCHANGED', 'seq', existing.seq
      );
    elsif (found and existing.seq = item_base)
       or (not found and item_base is null) then
      -- Quota: per-record size and this write's share of the account usage.
      item_bytes := octet_length(item_payload::text);
      old_bytes := case when found then existing.payload_bytes else 0 end;
      if found
         and item_bytes <= old_bytes + sync_private.quota('tombstone_growth_bytes')
         and sync_private.is_tombstone_write(existing.payload, item_payload) then
        tombstone_growth := tombstone_growth + (item_bytes - old_bytes);
      else
        -- A row already above the limit (stored before quotas) may still be
        -- rewritten as long as it does not grow.
        if item_bytes > sync_private.quota('record_bytes')
           and item_bytes > old_bytes then
          raise exception 'sync quota exceeded: record too large'
            using errcode = 'SGQ02',
                  detail = format('limit_bytes=%s', sync_private.quota('record_bytes'));
        end if;
        ordinary_growth := ordinary_growth + (item_bytes - old_bytes);
      end if;
      if not found then
        inserted := inserted + 1;
      end if;

      next_seq := next_seq + 1;
      insert into public.sync_records as r (
        user_id, collection, record_id, seq, schema_version, payload, device_id
      ) values (
        uid, item_collection, item_record, next_seq, item_version,
        item_payload, p_device_id
      )
      on conflict (user_id, collection, record_id) do update set
        seq = excluded.seq,
        schema_version = excluded.schema_version,
        payload = excluded.payload,
        device_id = excluded.device_id,
        server_updated_at = now();
      results := results || jsonb_build_object(
        'collection', item_collection, 'record_id', item_record,
        'status', 'APPLIED', 'seq', next_seq
      );
    else
      -- Changed since the client's base: never overwrite; the client pulls
      -- and merges again.
      results := results || jsonb_build_object(
        'collection', item_collection, 'record_id', item_record,
        'status', 'STALE', 'seq', case when found then existing.seq end
      );
    end if;
  end loop;

  -- Quota: account totals. Raising here rolls back every write above.
  if inserted > 0
     and used_records + inserted > sync_private.quota('records_per_account') then
    raise exception 'sync quota exceeded: too many records'
      using errcode = 'SGQ01',
            detail = format('limit_records=%s', sync_private.quota('records_per_account'));
  end if;
  -- Ordinary writes may not take the account past the limit (shrinking is
  -- always allowed, also for accounts already over it).
  if ordinary_growth > 0
     and used_bytes + ordinary_growth > sync_private.quota('account_record_bytes') then
    raise exception 'sync quota exceeded: account storage full'
      using errcode = 'SGQ03',
            detail = format('limit_bytes=%s', sync_private.quota('account_record_bytes'));
  end if;
  -- Nothing, tombstones included, may grow the account past the hard ceiling.
  ceiling := greatest(sync_private.quota('account_record_bytes'), acct.legacy_record_bytes)
             + sync_private.quota('tombstone_headroom_bytes');
  if ordinary_growth + tombstone_growth > 0
     and used_bytes + ordinary_growth + tombstone_growth > ceiling then
    raise exception 'sync quota exceeded: account storage full'
      using errcode = 'SGQ03',
            detail = format('limit_bytes=%s', ceiling);
  end if;

  update public.sync_accounts
    set last_seq = next_seq, profile_id = bound_profile
    where user_id = uid
    returning * into acct;

  return jsonb_build_object(
    'kind', 'OK',
    'account', sync_private.account_json(acct),
    'results', results
  );
end;
$$;

create or replace function public.sync_reset(p_expected_generation integer) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  uid uuid := sync_private.current_user_id();
  acct public.sync_accounts;
begin
  perform set_config('super_gongik.sync_rpc', 'on', true);
  select * into acct from public.sync_accounts where user_id = uid for update;
  if not found then
    raise exception 'sync account missing' using errcode = 'P0002';
  end if;
  if acct.generation <> p_expected_generation then
    return jsonb_build_object(
      'kind', 'GENERATION_MISMATCH',
      'account', sync_private.account_json(acct)
    );
  end if;
  delete from public.sync_records where user_id = uid;
  delete from public.cloud_backups where user_id = uid;
  update public.sync_accounts
    set generation = generation + 1, profile_id = null, reset_at = now(),
        -- Quota: the legacy allowance ends with the data it was for.
        legacy_record_bytes = 0
    where user_id = uid
    returning * into acct;
  return jsonb_build_object(
    'kind', 'OK',
    'account', sync_private.account_json(acct)
  );
end;
$$;

create or replace function public.backup_create(
  p_generation integer,
  p_content text,
  p_exported_at timestamptz,
  p_schema_version integer,
  p_format_version integer,
  p_digest text
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  uid uuid := sync_private.current_user_id();
  acct public.sync_accounts;
  created public.cloud_backups;
  -- Quota bookkeeping.
  total_before bigint;
  total_after bigint;
begin
  perform set_config('super_gongik.sync_rpc', 'on', true);
  -- Quota: one file, before any lock or write. (The column check stays as
  -- the backstop; this gives the client a distinguishable error.)
  if octet_length(p_content) > sync_private.quota('backup_bytes') then
    raise exception 'sync quota exceeded: backup too large'
      using errcode = 'SGQ05',
            detail = format('limit_bytes=%s', sync_private.quota('backup_bytes'));
  end if;
  select * into acct from public.sync_accounts where user_id = uid for update;
  if not found then
    raise exception 'sync account missing' using errcode = 'P0002';
  end if;
  if acct.generation <> p_generation then
    return jsonb_build_object(
      'kind', 'GENERATION_MISMATCH',
      'account', sync_private.account_json(acct)
    );
  end if;
  select coalesce(sum(byte_size), 0) into total_before
    from public.cloud_backups where user_id = uid;
  insert into public.cloud_backups (
    user_id, generation, exported_at, schema_version, format_version,
    byte_size, digest, content
  ) values (
    uid, acct.generation, p_exported_at, p_schema_version, p_format_version,
    octet_length(p_content), p_digest, p_content
  )
  returning * into created;
  -- Retention: the newest 10 backups per account.
  delete from public.cloud_backups
    where user_id = uid
      and id not in (
        select id from public.cloud_backups
        where user_id = uid
        order by created_at desc, id desc
        limit 10
      );
  -- Quota: total size of what is kept. Refusing rolls back the insert and
  -- the retention delete, so no existing backup is lost. An account already
  -- over the limit may still upload when that makes the total smaller.
  select coalesce(sum(byte_size), 0) into total_after
    from public.cloud_backups where user_id = uid;
  if total_after > sync_private.quota('backup_total_bytes')
     and total_after > total_before then
    raise exception 'sync quota exceeded: backup storage full'
      using errcode = 'SGQ06',
            detail = format('limit_bytes=%s', sync_private.quota('backup_total_bytes'));
  end if;
  return jsonb_build_object(
    'kind', 'OK',
    'backup', jsonb_build_object(
      'id', created.id,
      'created_at', created.created_at,
      'exported_at', created.exported_at,
      'generation', created.generation,
      'schema_version', created.schema_version,
      'format_version', created.format_version,
      'byte_size', created.byte_size,
      'digest', created.digest
    )
  );
end;
$$;

-- ── Privileges ─────────────────────────────────────────────────────────────
-- New helpers: callable by the RPCs' caller (authenticated) only. The
-- replaced RPCs keep their grants; restated so this file is self-contained.

revoke all on function sync_private.quota(text) from public, anon;
revoke all on function sync_private.is_tombstone_write(jsonb, jsonb) from public, anon;
grant execute on function sync_private.quota(text) to authenticated;
grant execute on function sync_private.is_tombstone_write(jsonb, jsonb) to authenticated;

revoke all on function public.sync_push(integer, text, jsonb) from public, anon;
revoke all on function public.sync_reset(integer) from public, anon;
revoke all on function public.backup_create(integer, text, timestamptz, integer, integer, text) from public, anon;
grant execute on function public.sync_push(integer, text, jsonb) to authenticated;
grant execute on function public.sync_reset(integer) to authenticated;
grant execute on function public.backup_create(integer, text, timestamptz, integer, integer, text) to authenticated;
