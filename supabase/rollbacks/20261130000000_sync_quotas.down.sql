-- ROLLBACK for supabase/migrations/20261130000000_sync_quotas.sql.
-- See docs/DB_QUOTAS.md (Rollback). Restores the function bodies of
-- 20260924000000_cloud_sync.sql exactly and drops what the quota migration
-- added. Deletes no row: records and backups stay as they are.
--
-- Not a migration: keep it out of supabase/migrations. Run it only as a
-- deliberate rollback:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/rollbacks/20261130000000_sync_quotas.down.sql

begin;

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
begin
  perform set_config('super_gongik.sync_rpc', 'on', true);
  if jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) > 500
     or p_device_id is null
     or length(p_device_id) not between 1 and 200 then
    raise exception 'invalid push request' using errcode = '22023';
  end if;

  -- Serializes pushes, pulls and resets of one account: seq is assigned in
  -- commit order, which is what makes incremental pulls complete.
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
    set generation = generation + 1, profile_id = null, reset_at = now()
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
begin
  perform set_config('super_gongik.sync_rpc', 'on', true);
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

drop function sync_private.is_tombstone_write(jsonb, jsonb);
drop function sync_private.quota(text);
alter table public.sync_accounts drop column legacy_record_bytes;
alter table public.sync_records drop column payload_bytes;

-- The replaced functions keep their grants; restated for clarity.
revoke all on function public.sync_push(integer, text, jsonb) from public, anon;
revoke all on function public.sync_reset(integer) from public, anon;
revoke all on function public.backup_create(integer, text, timestamptz, integer, integer, text) from public, anon;
grant execute on function public.sync_push(integer, text, jsonb) to authenticated;
grant execute on function public.sync_reset(integer) to authenticated;
grant execute on function public.backup_create(integer, text, timestamptz, integer, integer, text) to authenticated;

commit;
