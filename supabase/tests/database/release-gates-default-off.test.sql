begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select is((select count(*)::int from nestscout_private.booking_v3_settings), 1, 'the booking gate has exactly one row');
select is((select enabled from nestscout_private.booking_v3_settings), false, 'the booking and deposit gate is off by default');

select is((select count(*)::int from nestscout_private.booking_merchant_policy), 1, 'the merchant policy has exactly one row');
select is((select enabled from nestscout_private.booking_merchant_policy), false, 'merchant payment configuration is off by default');
select is((select deposit_rate_bps from nestscout_private.booking_merchant_policy), null, 'no deposit rate is configured');
select is((select refund_terms from nestscout_private.booking_merchant_policy), null, 'no refund terms are configured');

select is((select count(*)::int from nestscout_private.operator_finance_policy), 1, 'the finance policy has exactly one row');
select is((select enabled from nestscout_private.operator_finance_policy), false, 'finance authority is off by default');
select is((select approved_reference from nestscout_private.operator_finance_policy), null, 'no finance approval reference is recorded');

select is((select count(*)::int from nestscout_private.worker_payout_policy), 1, 'the payout policy has exactly one row');
select is((select enabled from nestscout_private.worker_payout_policy), false, 'payout authority is off by default');
select is((select fee_bps from nestscout_private.worker_payout_policy), null, 'no platform fee is configured');
select is((select hold_hours from nestscout_private.worker_payout_policy), null, 'no payout hold period is configured');

select is((select count(*)::int from public.service_deposit_intents), 0, 'no deposit intent exists without an explicit test setup');
select is((select count(*)::int from nestscout_private.service_refunds), 0, 'no refund exists without an explicit test setup');
select is((select count(*)::int from nestscout_private.worker_payouts), 0, 'no payout exists without an explicit test setup');

select * from finish();
rollback;
