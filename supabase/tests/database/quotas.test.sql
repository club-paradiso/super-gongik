-- Quota tests for supabase/migrations/*_sync_quotas.sql (SG-SEC-01).
-- Run with supabase/tests/run-db-tests.sh, which passes the test database
-- URL as :test_url (used by dblink for the two-session test). Every
-- assertion raises on failure; psql stops at the first error.
--
-- Limits under test (docs/DB_QUOTAS.md):
--   SGQ01 records per account        10 000
--   SGQ02 record payload bytes        65 536
--   SGQ03 account payload bytes    8 388 608 (+2 MiB tombstone headroom)
--   SGQ04 push request payload     8 388 608
--   SGQ05 backup file bytes       10 485 760
--   SGQ06 retained backup bytes   33 554 432

\set user_d '''00000000-0000-4000-8000-0000000000d1'''
\set user_e '''00000000-0000-4000-8000-0000000000e1'''
\set user_f '''00000000-0000-4000-8000-0000000000f1'''
\set user_g '''00000000-0000-4000-8000-0000000000a7'''

insert into auth.users (id, email) values
  (:user_d, 'd@example.test'),
  (:user_e, 'e@example.test'),
  (:user_f, 'f@example.test'),
  (:user_g, 'g@example.test');

select set_config('test.url', :'test_url', false);

-- ── Helpers ────────────────────────────────────────────────────────────────

-- Run `statement`; require it to fail with `state` (SQLSTATE).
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

create function pg_temp.act_as(uid text) returns void language sql as $$
  select set_config(
    'request.jwt.claims',
    json_build_object('sub', uid, 'role', 'authenticated')::text,
    false
  );
$$;

-- An event-like payload whose JSON text is exactly `size` bytes.
create function pg_temp.payload(id text, profile text, size integer)
returns jsonb language plpgsql as $$
declare
  base jsonb := jsonb_build_object(
    'id', id, 'serviceProfileId', profile, 'deletedAt', null,
    'revision', 1, 'pad', '');
  pad integer := size - octet_length(base::text);
begin
  if pad < 0 then
    raise exception 'payload of % bytes is too small for its fields', size;
  end if;
  return jsonb_set(base, '{pad}', to_jsonb(repeat('x', pad)));
end;
$$;

-- The tombstone the app writes when deleting `payload`.
create function pg_temp.tombstone(payload jsonb) returns jsonb
language sql as $$
  select payload || jsonb_build_object(
    'deletedAt', '2026-11-30T00:00:00.000Z',
    'revision', (payload ->> 'revision')::int + 1);
$$;

create function pg_temp.item(collection text, payload jsonb, base_seq bigint)
returns jsonb language sql as $$
  select jsonb_build_object(
    'collection', collection, 'record_id', payload ->> 'id',
    'base_seq', base_seq, 'schema_version', 3, 'payload', payload);
$$;

create function pg_temp.seq_of(record_id text) returns bigint
language sql as $$
  select seq from public.sync_records where record_id = $1;
$$;

-- Test setup only, as the admin: store rows without the push quota checks
-- (like data written before quotas existed), so the tests can start near a
-- limit without thousands of RPC calls.
create function pg_temp.admin_fill(
  uid uuid, profile text, prefix text, n integer, size integer
) returns void language plpgsql as $$
declare
  start bigint;
begin
  perform set_config('super_gongik.sync_rpc', 'on', true);
  select last_seq into start from public.sync_accounts where user_id = uid;
  insert into public.sync_records (
    user_id, collection, record_id, seq, schema_version, payload, device_id
  )
  select uid, 'events', prefix || i, start + i, 3,
         pg_temp.payload(prefix || i, profile, size), 'admin'
  from generate_series(1, n) i;
  update public.sync_accounts set last_seq = start + n where user_id = uid;
  perform set_config('super_gongik.sync_rpc', '', true);
end;
$$;

create function pg_temp.usage(uid uuid) returns table (n bigint, bytes bigint)
language sql as $$
  select count(*), coalesce(sum(octet_length(payload::text)), 0)
  from public.sync_records where user_id = uid;
$$;

grant execute on all functions in schema pg_temp to anon, authenticated;

-- ── 1. Record size (SGQ02) and all-or-nothing pushes ───────────────────────
select pg_temp.act_as(:user_f);
set role authenticated;

do $$
declare
  res jsonb;
  seq_before bigint;
begin
  perform public.sync_ensure_account();
  res := public.sync_push(1, 'phone-f', jsonb_build_array(
    pg_temp.item('profile', jsonb_build_object('id', 'profile-f'), null)));
  assert res ->> 'kind' = 'OK', 'profile stored';

  res := public.sync_push(1, 'phone-f', jsonb_build_array(
    pg_temp.item('events', pg_temp.payload('at-limit', 'profile-f', 65536), null)));
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED', 'a record of exactly 64 KiB is accepted';
  assert (select octet_length(payload::text) from public.sync_records where record_id = 'at-limit') = 65536,
    'the helper builds payloads of the exact size';

  seq_before := (select last_seq from public.sync_accounts);
  begin
    -- A valid small record first, then one byte too many: the whole push
    -- must be refused, including the record before it.
    perform public.sync_push(1, 'phone-f', jsonb_build_array(
      pg_temp.item('events', pg_temp.payload('small-ok', 'profile-f', 200), null),
      pg_temp.item('events', pg_temp.payload('too-big', 'profile-f', 65537), null)));
    raise exception 'oversized record was accepted';
  exception when sqlstate 'SGQ02' then
    null;
  end;
  assert not exists (select from public.sync_records
                     where record_id in ('small-ok', 'too-big')),
    'refused push wrote nothing';
  assert (select last_seq from public.sync_accounts) = seq_before, 'refused push used no seq';

  -- Growing an existing record past the limit is refused too.
  begin
    perform public.sync_push(1, 'phone-f', jsonb_build_array(pg_temp.item(
      'events', pg_temp.payload('at-limit', 'profile-f', 65537), pg_temp.seq_of('at-limit'))));
    raise exception 'growing a record past the limit was accepted';
  exception when sqlstate 'SGQ02' then
    null;
  end;
  assert (select octet_length(payload::text) from public.sync_records where record_id = 'at-limit') = 65536,
    'record unchanged after refusal';

  -- Deleting a record at the limit is never refused, although the tombstone
  -- is a few bytes larger than the live record.
  res := public.sync_push(1, 'phone-f', jsonb_build_array(pg_temp.item(
    'events', pg_temp.tombstone(pg_temp.payload('at-limit', 'profile-f', 65536)),
    pg_temp.seq_of('at-limit'))));
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED', 'tombstone of a 64 KiB record accepted';
  assert (select octet_length(payload::text) from public.sync_records where record_id = 'at-limit') > 65536,
    'the tombstone really is larger than the limit';

  -- A "tombstone" that changes content is an ordinary write: no exemption.
  res := public.sync_push(1, 'phone-f', jsonb_build_array(pg_temp.item(
    'events', pg_temp.payload('edit-me', 'profile-f', 65536), null)));
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED', 'second record stored';
  begin
    perform public.sync_push(1, 'phone-f', jsonb_build_array(pg_temp.item(
      'events',
      pg_temp.tombstone(pg_temp.payload('edit-me', 'profile-f', 65536))
        || '{"note":"smuggled"}',
      pg_temp.seq_of('edit-me'))));
    raise exception 'content change disguised as a tombstone was accepted';
  exception when sqlstate 'SGQ02' then
    null;
  end;
end;
$$;

-- ── 2. Push request size (SGQ04) ───────────────────────────────────────────
select pg_temp.expect_error(
  $sql$ select public.sync_push(1, 'phone-f', (
          select jsonb_agg(pg_temp.item('events', pg_temp.payload('bulk-' || i, 'profile-f', 65000), null))
          from generate_series(1, 130) i)) $sql$,
  'SGQ04', '130 x 65 000 bytes in one push');
do $$
begin
  assert not exists (select from public.sync_records where record_id like 'bulk-%'),
    'oversized push wrote nothing';
end;
$$;
-- The existing shape limits are unchanged.
select pg_temp.expect_error(
  $sql$ select public.sync_push(1, 'phone-f', (select jsonb_agg(pg_temp.item('events', pg_temp.payload('n-' || i, 'profile-f', 100), null)) from generate_series(1, 501) i)) $sql$,
  '22023', 'at most 500 items per push');
reset role;

-- ── 3. Record count (SGQ01), including two concurrent sessions ─────────────
select pg_temp.act_as(:user_d);
set role authenticated;
do $$
begin
  perform public.sync_ensure_account();
  perform public.sync_push(1, 'phone-d', jsonb_build_array(
    pg_temp.item('profile', jsonb_build_object('id', 'profile-d'), null)));
end;
$$;
reset role;
-- 1 profile + 9 998 events = one below the limit.
select pg_temp.admin_fill(:user_d, 'profile-d', 'd-', 9998, 150);

select pg_temp.act_as(:user_d);
set role authenticated;
do $$
declare
  seq_before bigint := (select last_seq from public.sync_accounts);
begin
  assert (select n from pg_temp.usage('00000000-0000-4000-8000-0000000000d1')) = 9999, 'D at 9 999';
  begin
    perform public.sync_push(1, 'phone-d', jsonb_build_array(
      pg_temp.item('events', pg_temp.payload('d-new-1', 'profile-d', 150), null),
      pg_temp.item('events', pg_temp.payload('d-new-2', 'profile-d', 150), null)));
    raise exception 'push past the record limit was accepted';
  exception when sqlstate 'SGQ01' then
    null;
  end;
  assert (select n from pg_temp.usage('00000000-0000-4000-8000-0000000000d1')) = 9999,
    'refused push added no rows';
  assert (select last_seq from public.sync_accounts) = seq_before, 'and used no seq';
end;
$$;
reset role;

-- Two sessions race for the last free row. Session 1 pushes inside an open
-- transaction (holding the account lock); session 2 must wait for it, then
-- see the committed row and be refused.
-- dblink lives in its own schema for the test and is dropped afterwards, so
-- the catalog checks below see only the app's functions.
create schema test_dblink;
create extension if not exists dblink with schema test_dblink;
set search_path = public, test_dblink, extensions;
do $$
declare
  claims text := format(
    'set role authenticated; select set_config(%L, %L, false)',
    'request.jwt.claims',
    json_build_object('sub', '00000000-0000-4000-8000-0000000000d1', 'role', 'authenticated')::text);
  res jsonb;
  waited integer := 0;
  second_state text := null;
begin
  perform dblink_connect('race1', current_setting('test.url'));
  perform dblink_connect('race2', current_setting('test.url'));
  perform * from dblink('race1', claims) as t(x text);
  perform * from dblink('race2', claims) as t(x text);

  perform dblink_exec('race1', 'begin');
  select r::jsonb into res from dblink('race1', format(
    'select public.sync_push(1, %L, %L::jsonb)::text', 'phone-d1',
    jsonb_build_array(pg_temp.item('events', pg_temp.payload('race-1', 'profile-d', 150), null))
  )) as t(r text);
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED', 'session 1 applied (uncommitted)';

  perform dblink_send_query('race2', format(
    'select public.sync_push(1, %L, %L::jsonb)::text', 'phone-d2',
    jsonb_build_array(pg_temp.item('events', pg_temp.payload('race-2', 'profile-d', 150), null))));
  -- Session 2 must be blocked on the account row lock.
  loop
    exit when exists (
      select from pg_stat_activity
      where wait_event_type = 'Lock' and query like '%phone-d2%'
        and pid <> pg_backend_pid());
    waited := waited + 1;
    if waited > 100 then
      raise exception 'session 2 never waited for the account lock';
    end if;
    perform pg_sleep(0.05);
  end loop;

  perform dblink_exec('race1', 'commit');
  begin
    perform * from dblink_get_result('race2') as t(r text);
  exception when others then
    second_state := sqlstate;
  end;
  perform * from dblink_get_result('race2') as t(r text); -- drain
  perform dblink_disconnect('race1');
  perform dblink_disconnect('race2');

  assert second_state = 'SGQ01',
    format('the waiting push is refused after the first commits (got %s)', second_state);
  assert (select n from pg_temp.usage('00000000-0000-4000-8000-0000000000d1')) = 10000,
    'exactly at the limit, never above';
  assert exists (select from public.sync_records where record_id = 'race-1'), 'winner stored';
  assert not exists (select from public.sync_records where record_id = 'race-2'), 'loser wrote nothing';
end;
$$;
reset search_path;
do $$
begin
  if exists (select from pg_extension e join pg_namespace n on n.oid = e.extnamespace
             where e.extname = 'dblink' and n.nspname = 'test_dblink') then
    drop extension dblink;
  end if;
  drop schema test_dblink;
end;
$$;

-- At the limit: no new rows, but edits, deletes, retries and pulls work.
select pg_temp.act_as(:user_d);
set role authenticated;
select pg_temp.expect_error(
  $sql$ select public.sync_push(1, 'phone-d', jsonb_build_array(
          pg_temp.item('events', pg_temp.payload('d-new-3', 'profile-d', 150), null))) $sql$,
  'SGQ01', 'no new record at the limit');
do $$
declare
  res jsonb;
begin
  res := public.sync_push(1, 'phone-d', jsonb_build_array(pg_temp.item(
    'events', pg_temp.payload('d-1', 'profile-d', 180), pg_temp.seq_of('d-1'))));
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED', 'edit at the record limit';
  res := public.sync_push(1, 'phone-d', jsonb_build_array(pg_temp.item(
    'events', pg_temp.tombstone(pg_temp.payload('d-2', 'profile-d', 150)), pg_temp.seq_of('d-2'))));
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED', 'delete at the record limit';
  res := public.sync_push(1, 'phone-d', jsonb_build_array(pg_temp.item(
    'events', pg_temp.tombstone(pg_temp.payload('d-2', 'profile-d', 150)), null)));
  assert res -> 'results' -> 0 ->> 'status' = 'UNCHANGED', 'retry at the record limit';
  res := public.sync_pull(1, 0, 1000);
  assert res ->> 'kind' = 'OK' and jsonb_array_length(res -> 'rows') = 1000, 'pull at the limit';
end;
$$;
reset role;

-- Usage is per account: F is unaffected by D being full, and neither sees
-- the other's rows.
select pg_temp.act_as(:user_f);
set role authenticated;
do $$
declare
  res jsonb;
begin
  res := public.sync_push(1, 'phone-f', jsonb_build_array(pg_temp.item(
    'events', pg_temp.payload('f-after-d-full', 'profile-f', 300), null)));
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED', 'other accounts keep working';
  assert not exists (select from public.sync_records where record_id like 'd-%'),
    'F sees none of D''s rows';
  assert (select count(*) from public.sync_accounts) = 1, 'F sees only its account';
end;
$$;
reset role;

-- ── 4. Account bytes (SGQ03), tombstone headroom, hard ceiling ─────────────
select pg_temp.act_as(:user_e);
set role authenticated;
do $$
begin
  perform public.sync_ensure_account();
  perform public.sync_push(1, 'phone-e', jsonb_build_array(
    pg_temp.item('profile', jsonb_build_object('id', 'profile-e'), null)));
end;
$$;
reset role;
select pg_temp.admin_fill(:user_e, 'profile-e', 'e-', 127, 65536);

select pg_temp.act_as(:user_e);
set role authenticated;
do $$
declare
  uid constant uuid := '00000000-0000-4000-8000-0000000000e1';
  cap constant bigint := 8388608;
  res jsonb;
  free bigint := cap - (select bytes from pg_temp.usage(uid));
  before bigint;
begin
  -- Fill exactly to the limit with an ordinary push.
  res := public.sync_push(1, 'phone-e', jsonb_build_array(pg_temp.item(
    'events', pg_temp.payload('e-last', 'profile-e', free::int), null)));
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED', 'filling exactly to the limit is allowed';
  assert (select bytes from pg_temp.usage(uid)) = cap, 'E at exactly 8 MiB';

  begin
    perform public.sync_push(1, 'phone-e', jsonb_build_array(pg_temp.item(
      'events', pg_temp.payload('e-over', 'profile-e', 100), null)));
    raise exception 'push past the account limit was accepted';
  exception when sqlstate 'SGQ03' then
    null;
  end;
  assert (select bytes from pg_temp.usage(uid)) = cap, 'refused push changed nothing';

  -- Deleting still works when full; the tombstones use the headroom.
  res := public.sync_push(1, 'phone-e', jsonb_build_array(
    pg_temp.item('events', pg_temp.tombstone(pg_temp.payload('e-1', 'profile-e', 65536)), pg_temp.seq_of('e-1')),
    pg_temp.item('events', pg_temp.tombstone(pg_temp.payload('e-2', 'profile-e', 65536)), pg_temp.seq_of('e-2'))));
  assert res -> 'results' -> 1 ->> 'status' = 'APPLIED', 'deletes accepted at the limit';
  assert (select bytes from pg_temp.usage(uid)) > cap, 'now above the ordinary limit';

  -- Above the limit, ordinary growth is refused but shrinking is allowed,
  -- also when one push mixes deletes with edits.
  begin
    perform public.sync_push(1, 'phone-e', jsonb_build_array(pg_temp.item(
      'profile', jsonb_build_object('id', 'profile-e', 'note', 'grow'), pg_temp.seq_of('profile-e'))));
    raise exception 'growth above the account limit was accepted';
  exception when sqlstate 'SGQ03' then
    null;
  end;
  before := (select bytes from pg_temp.usage(uid));
  res := public.sync_push(1, 'phone-e', jsonb_build_array(
    pg_temp.item('events', pg_temp.payload('e-3', 'profile-e', 1000), pg_temp.seq_of('e-3')),
    pg_temp.item('events', pg_temp.tombstone(pg_temp.payload('e-4', 'profile-e', 65536)), pg_temp.seq_of('e-4'))));
  assert res -> 'results' -> 0 ->> 'status' = 'APPLIED'
     and res -> 'results' -> 1 ->> 'status' = 'APPLIED', 'shrink + delete accepted above the limit';
  assert (select bytes from pg_temp.usage(uid)) < before, 'usage went down';
end;
$$;
reset role;

-- Bring E to 10 bytes under the hard ceiling (limit + 2 MiB headroom), as
-- if it had deleted a great many records. A further tombstone that grows
-- the account is refused; reset still works.
do $$
declare
  uid constant uuid := '00000000-0000-4000-8000-0000000000e1';
  ceiling constant bigint := 8388608 + 2097152;
  missing bigint := ceiling - 10 - (select bytes from pg_temp.usage(uid));
  i integer := 0;
begin
  while missing > 201000 loop
    i := i + 1;
    perform pg_temp.admin_fill(uid, 'profile-e', 'pad-' || i || '-', 1, 200000);
    missing := missing - 200000;
  end loop;
  perform pg_temp.admin_fill(uid, 'profile-e', 'pad-last-', 1, missing::int);
  assert (select bytes from pg_temp.usage(uid)) = ceiling - 10, 'E 10 bytes under the ceiling';
end;
$$;
select pg_temp.act_as(:user_e);
set role authenticated;
select pg_temp.expect_error(
  $sql$ select public.sync_push(1, 'phone-e', jsonb_build_array(pg_temp.item(
          'events', pg_temp.tombstone(pg_temp.payload('e-5', 'profile-e', 65536)), pg_temp.seq_of('e-5')))) $sql$,
  'SGQ03', 'tombstones cannot grow the account past the hard ceiling');
do $$
declare
  res jsonb;
begin
  res := public.sync_pull(1, 0, 1000);
  assert res ->> 'kind' = 'OK', 'pull works above the limit';
  res := public.sync_reset(1);
  assert res ->> 'kind' = 'OK', 'cloud reset works above the limit';
  assert (select count(*) from public.sync_records) = 0, 'reset removed everything';
  res := public.sync_push(2, 'phone-e', jsonb_build_array(
    pg_temp.item('profile', jsonb_build_object('id', 'profile-e'), null)));
  assert res ->> 'kind' = 'OK', 'the emptied account syncs again';
end;
$$;
reset role;

-- ── 5. Backups: file size (SGQ05), retained total (SGQ06) ──────────────────
select pg_temp.act_as(:user_g);
set role authenticated;
select public.sync_ensure_account();
select pg_temp.expect_error(
  $sql$ select public.backup_create(1, repeat('x', 10485761), now(), 3, 2, null) $sql$,
  'SGQ05', 'backup one byte over 10 MiB');
do $$
declare
  res jsonb;
begin
  assert (select count(*) from public.cloud_backups) = 0, 'oversized backup not stored';
  for i in 1..3 loop
    res := public.backup_create(1, repeat('x', 10485760), now(), 3, 2, null);
    assert res ->> 'kind' = 'OK', 'a 10 MiB backup is accepted';
  end loop;
  res := public.backup_create(1, repeat('y', 2097152), now(), 3, 2, null);
  assert res ->> 'kind' = 'OK', 'filling to exactly 32 MiB is accepted';
  assert (select sum(byte_size) from public.cloud_backups) = 33554432, 'G at 32 MiB';
end;
$$;
select pg_temp.expect_error(
  $sql$ select public.backup_create(1, 'z', now(), 3, 2, null) $sql$,
  'SGQ06', 'retained backups may not exceed 32 MiB');
do $$
declare
  res jsonb;
begin
  assert (select count(*) from public.cloud_backups) = 4, 'refused upload stored nothing';
  assert (select sum(byte_size) from public.cloud_backups) = 33554432, 'and deleted nothing';
  -- Listing and downloading are not limited.
  assert (select count(*) from public.cloud_backups where octet_length(content) = 10485760) = 3,
    'every backup still downloads';
  -- Deleting one makes room again.
  perform public.backup_delete((select id from public.cloud_backups order by byte_size desc limit 1));
  res := public.backup_create(1, 'z', now(), 3, 2, null);
  assert res ->> 'kind' = 'OK', 'upload works after deleting a backup';
end;
$$;
reset role;

-- ── 6. Account deletion of a full account cascades ─────────────────────────
delete from auth.users where id = :user_d;
delete from auth.users where id = :user_g;
do $$
begin
  assert not exists (select from public.sync_accounts where user_id in (
    '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a7')),
    'full accounts deleted';
  assert not exists (select from public.sync_records
                     where user_id = '00000000-0000-4000-8000-0000000000d1'),
    '10 000 records cascaded';
  assert not exists (select from public.cloud_backups
                     where user_id = '00000000-0000-4000-8000-0000000000a7'),
    'full backup storage cascaded';
end;
$$;

-- ── 7. Catalog ─────────────────────────────────────────────────────────────
do $$
begin
  assert sync_private.quota('records_per_account') = 10000, 'record limit';
  assert sync_private.quota('record_bytes') = 65536, 'record size limit';
  assert sync_private.quota('account_record_bytes') = 8388608, 'account bytes limit';
  assert sync_private.quota('tombstone_headroom_bytes') = 2097152, 'tombstone headroom';
  assert sync_private.quota('push_bytes') = 8388608, 'push size limit';
  assert sync_private.quota('backup_bytes') = 10485760, 'backup size limit';
  assert sync_private.quota('backup_total_bytes') = 33554432, 'backup total limit';
  assert (select attgenerated from pg_attribute
          where attrelid = 'public.sync_records'::regclass
            and attname = 'payload_bytes') = 's',
    'payload_bytes is a stored generated column';
  assert (select bool_and(payload_bytes = octet_length(payload::text))
          from public.sync_records),
    'payload_bytes matches the JSON text size of every row';
  assert (select bool_and(relrowsecurity and relforcerowsecurity) from pg_class
          where oid in ('public.sync_accounts'::regclass,
                        'public.sync_records'::regclass,
                        'public.cloud_backups'::regclass)),
    'RLS still enabled and forced';
  assert (select count(*) from pg_policies
          where schemaname = 'public'
            and tablename in ('sync_accounts', 'sync_records', 'cloud_backups')) = 10,
    'no policy added or removed';
  assert not exists (
    select from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'sync_private') and p.prosecdef
  ), 'still no SECURITY DEFINER functions';
  assert not exists (
    select from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'sync_private')
      and p.proname in ('quota', 'is_tombstone_write', 'sync_push',
                        'sync_reset', 'backup_create')
      and (has_function_privilege('anon', p.oid, 'execute')
           or not has_function_privilege('authenticated', p.oid, 'execute')
           or not ('search_path=""' = any (p.proconfig)))
  ), 'new and replaced functions: authenticated only, empty search_path';
  assert not exists (
    select from information_schema.role_table_grants
    where grantee = 'anon'
      and table_name in ('sync_accounts', 'sync_records', 'cloud_backups')
  ), 'anon still has no table privileges';
end;
$$;

\echo 'quotas.test.sql: all assertions passed'
