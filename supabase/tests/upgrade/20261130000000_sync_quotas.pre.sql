-- Upgrade test, part 1 (run by run-db-tests.sh BEFORE the quota migration).
-- Writes, through the old RPCs, what an account could hold before quotas:
-- rows far above the new per-record limit, a record total above the new
-- account ceiling, and retained backups above the new backup total.

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000b1', 'legacy@example.test'),
  ('00000000-0000-4000-8000-0000000000b2', 'small@example.test');

set role authenticated;

-- Legacy account L: profile + 60 rows of ~200 000 bytes (12 MB) + 10
-- backups of 4 MiB (40 MiB).
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}', false);
do $$
declare
  res jsonb;
begin
  perform public.sync_ensure_account();
  res := public.sync_push(1, 'old-phone', jsonb_build_array(jsonb_build_object(
    'collection', 'profile', 'record_id', 'profile-l', 'base_seq', null,
    'schema_version', 3, 'payload', jsonb_build_object('id', 'profile-l'))));
  assert res ->> 'kind' = 'OK', 'legacy profile stored';
  res := public.sync_push(1, 'old-phone', (
    select jsonb_agg(jsonb_build_object(
      'collection', 'events', 'record_id', 'big-' || i, 'base_seq', null,
      'schema_version', 3,
      'payload', jsonb_build_object(
        'id', 'big-' || i, 'serviceProfileId', 'profile-l',
        'deletedAt', null, 'revision', 1, 'pad', repeat('x', 199900))))
    from generate_series(1, 60) i));
  assert res ->> 'kind' = 'OK', 'legacy big rows stored';
  for i in 1..10 loop
    res := public.backup_create(1, repeat(chr(96 + i), 4194304), now(), 3, 2, null);
    assert res ->> 'kind' = 'OK', 'legacy backup stored';
  end loop;
end;
$$;

-- Small account M: far below every limit.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000000b2","role":"authenticated"}', false);
do $$
begin
  perform public.sync_ensure_account();
  perform public.sync_push(1, 'phone-m', jsonb_build_array(jsonb_build_object(
    'collection', 'profile', 'record_id', 'profile-m', 'base_seq', null,
    'schema_version', 3, 'payload', jsonb_build_object('id', 'profile-m'))));
end;
$$;
reset role;
