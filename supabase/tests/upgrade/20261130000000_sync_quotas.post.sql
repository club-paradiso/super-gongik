-- Upgrade test, part 2 (run AFTER the quota migration on the data written by
-- the .pre.sql file). Data above the new limits must stay stored and
-- readable, and the account must still be able to shrink, delete records,
-- delete backups, reset and be deleted.

create function pg_temp.expect_error(statement text, state text, label text)
returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    if sqlstate <> state then
      raise exception '%: expected SQLSTATE %, got % (%)', label, state, sqlstate, sqlerrm;
    end if;
    return;
  end;
  raise exception '%: expected SQLSTATE %, but it succeeded', label, state;
end;
$$;

create function pg_temp.big(id text, pad integer, deleted boolean) returns jsonb
language sql as $$
  select jsonb_build_object(
    'collection', 'events', 'record_id', id,
    'base_seq', (select seq from public.sync_records where record_id = id),
    'schema_version', 3,
    'payload', jsonb_build_object(
      'id', id, 'serviceProfileId', 'profile-l',
      'deletedAt', case when deleted then '2026-11-30T00:00:00.000Z' end,
      'revision', case when deleted then 2 else 1 end,
      'pad', repeat('x', pad)));
$$;

grant execute on all functions in schema pg_temp to authenticated;

-- The backfill recorded L's over-limit usage, and nothing for M.
do $$
begin
  assert (select legacy_record_bytes from public.sync_accounts
          where user_id = '00000000-0000-4000-8000-0000000000b1')
       = (select sum(payload_bytes) from public.sync_records
          where user_id = '00000000-0000-4000-8000-0000000000b1'),
    'legacy usage recorded for the over-limit account';
  assert (select legacy_record_bytes from public.sync_accounts
          where user_id = '00000000-0000-4000-8000-0000000000b1') > 8388608 + 2097152,
    'the legacy account is above the new hard ceiling';
  assert (select legacy_record_bytes from public.sync_accounts
          where user_id = '00000000-0000-4000-8000-0000000000b2') = 0,
    'nothing recorded for accounts within the limit';
  assert (select count(*) from public.sync_records) = 62, 'no row was removed';
  assert (select count(*) from public.cloud_backups) = 10, 'no backup was removed';
end;
$$;

set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', false);

do $$
declare
  res jsonb;
begin
  -- Everything is still readable.
  res := public.sync_pull(1, 0, 1000);
  assert res ->> 'kind' = 'OK' and jsonb_array_length(res -> 'rows') = 61, 'all rows pull';
  assert octet_length((res -> 'rows' -> 1 -> 'payload')::text) > 65536, 'big rows intact';
end;
$$;

select pg_temp.expect_error(
  $sql$ select public.sync_push(1, 'phone-l', jsonb_build_array(jsonb_build_object(
          'collection', 'events', 'record_id', 'new-1', 'base_seq', null, 'schema_version', 3,
          'payload', jsonb_build_object('id', 'new-1', 'serviceProfileId', 'profile-l')))) $sql$,
  'SGQ03', 'no new data while over the account limit');
select pg_temp.expect_error(
  $sql$ select public.sync_push(1, 'phone-l', jsonb_build_array(pg_temp.big('big-1', 199901, false))) $sql$,
  'SGQ02', 'a legacy row above the record limit cannot grow');

do $$
declare
  res jsonb;
  usage bigint;
begin
  -- Shrinking a legacy row (still above the record limit) is allowed.
  res := public.sync_push(1, 'phone-l', jsonb_build_array(pg_temp.big('big-1', 100000, false)));
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED', 'legacy row shrunk';

  -- Every legacy row can be deleted, in pushes within the request limit,
  -- although the account is above the new hard ceiling.
  res := public.sync_push(1, 'phone-l', (
    select jsonb_agg(pg_temp.big('big-' || i, 199900, true)) from generate_series(2, 31) i));
  assert res ->> 'kind' = 'OK' and res -> 'results' -> 29 ->> 'status' = 'APPLIED',
    'first 30 legacy rows deleted';
  res := public.sync_push(1, 'phone-l', (
    select jsonb_agg(pg_temp.big('big-' || i, 199900, true)) from generate_series(32, 60) i));
  assert res ->> 'kind' = 'OK' and res -> 'results' -> 28 ->> 'status' = 'APPLIED',
    'remaining legacy rows deleted';
  usage := (select sum(payload_bytes) from public.sync_records);
  assert usage <= (select legacy_record_bytes from public.sync_accounts) + 2097152,
    'tombstones stayed within the legacy ceiling';

  -- Backups: all still listed and downloadable.
  assert (select count(*) from public.cloud_backups where octet_length(content) = 4194304) = 10,
    'legacy backups readable';
  -- An upload that makes the total smaller is allowed (the oldest 4 MiB
  -- backup is rotated out for a 1 KiB one).
  res := public.backup_create(1, repeat('n', 1024), now(), 3, 2, null);
  assert res ->> 'kind' = 'OK', 'shrinking upload accepted while over the backup limit';
  assert (select count(*) from public.cloud_backups) = 10, 'retention still 10';
end;
$$;

-- An upload that would make the over-limit total larger is refused, and the
-- backup it would have rotated out is kept.
select pg_temp.expect_error(
  $sql$ select public.backup_create(1, repeat('g', 4194305), now(), 3, 2, null) $sql$,
  'SGQ06', 'growing upload refused while over the backup limit');

do $$
declare
  res jsonb;
begin
  assert (select count(*) from public.cloud_backups) = 10, 'nothing rotated out by the refusal';
  assert (select sum(byte_size) from public.cloud_backups) = 9 * 4194304 + 1024,
    'backup total unchanged by the refusal';
  perform public.backup_delete((select id from public.cloud_backups order by byte_size desc limit 1));
  assert (select count(*) from public.cloud_backups) = 9, 'deleting a backup works';

  -- Cloud reset works and ends the legacy allowance.
  res := public.sync_reset(1);
  assert res ->> 'kind' = 'OK', 'reset works for the legacy account';
  assert (select legacy_record_bytes from public.sync_accounts) = 0, 'allowance cleared';
  assert (select count(*) from public.sync_records) = 0
     and (select count(*) from public.cloud_backups) = 0, 'reset removed everything';
end;
$$;
reset role;

-- Account deletion cascades for both accounts.
delete from auth.users;
do $$
begin
  assert (select count(*) from public.sync_accounts) = 0, 'accounts cascaded';
  assert (select count(*) from public.sync_records) = 0, 'records cascaded';
  assert (select count(*) from public.cloud_backups) = 0, 'backups cascaded';
end;
$$;

\echo 'upgrade 20261130000000_sync_quotas: all assertions passed'
