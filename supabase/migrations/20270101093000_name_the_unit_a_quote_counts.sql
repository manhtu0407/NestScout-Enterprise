create or replace function nestscout_private.kael_priced_jobs()
returns table(case_id text, service_id text, min_units integer, max_units integer, min_unit_vnd bigint, max_unit_vnd bigint, unit_name text)
language sql immutable set search_path = ''
as $$
  values
    ('air_conditioning.indoor-water', 'aircon', 1, 10, 10000::bigint, 10000000::bigint, 'máy'),
    ('air_conditioning.deep-clean', 'aircon', 1, 10, 10000, 10000000, 'máy'),
    ('plumbing.tap-drip', 'water', 1, 10, 10000, 10000000, 'vòi'),
    ('plumbing.tap-replace', 'water', 1, 10, 10000, 10000000, 'vòi'),
    ('plumbing.sink-seal', 'water', 1, 10, 10000, 10000000, 'mét tới'),
    ('electrical.outlet-replace', 'electric', 1, 10, 10000, 10000000, 'cái'),
    ('electrical.switch-replace', 'electric', 1, 10, 10000, 10000000, 'cái'),
    ('cleaning.whole-home', 'house-cleaning', 20, 300, 2000, 200000, 'm²'),
    ('cleaning.after-renovation', 'house-cleaning', 20, 300, 2000, 200000, 'm²'),
    ('upholstery.sofa-dust', 'sofa', 1, 5, 10000, 10000000, 'bộ'),
    ('upholstery.sofa-leather', 'sofa', 1, 5, 10000, 10000000, 'bộ'),
    ('minor_repairs.tv-bracket', 'minor-repair', 1, 10, 10000, 10000000, 'cái'),
    ('minor_repairs.lock-replace', 'minor-repair', 1, 10, 10000, 10000000, 'cái');
$$;
