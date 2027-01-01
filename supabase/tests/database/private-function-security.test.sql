begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

select is_empty($$
  select rolname from pg_roles where rolname in ('anon', 'authenticated', 'authenticator', 'service_role')
    and has_schema_privilege(oid, 'nestscout_maintenance', 'usage')
$$, 'Client and API roles cannot reach the scheduler HTTP transport');

select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='nestscout_private' and p.prosecdef
    and not coalesce(p.proconfig @> array['search_path=""'], false)
$$, 'Private privileged functions have an empty search path');

select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='nestscout_private' and has_function_privilege('anon',p.oid,'execute')
$$, 'Anonymous users cannot execute private functions');

select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='nestscout_private' and has_function_privilege('authenticated',p.oid,'execute')
    and p.oid <> 'nestscout_private.admin_journeys_with_references(text,integer,uuid,date,date,text)'::regprocedure
    and p.proname not in ('accept_service_quote','reject_service_quote','current_worker_eligible','current_workspace_worker','request_session_live','admin_can_review_qualifications','worker_document_registered','my_worker_qualification','submit_worker_qualification','admin_worker_qualifications','admin_worker_qualification_detail','admin_decide_worker_qualification',
      'worker_offers','worker_jobs','accept_service_invitation','decline_service_invitation',
      'kael_evidence_quote_ready','worker_scope_proposals','worker_decide_quote_scope',
      'advance_service_job','job_arrival','submit_service_work','decide_service_submission','open_service_aftercare',
      'kael_read_context','propose_service_scope','decide_service_scope','report_service_job',
      'pause_service_job','request_service_resume','consent_service_resume','save_worker','saved_workers','account_phone','add_request_photo','job_worker_cards','review_job_worker','worker_job_cards','save_worker_profile','save_worker_coverage','set_worker_accepting','add_worker_certificate','remove_worker_certificate','my_worker_profile','worker_earnings',
      'kael_actor_capabilities','kael_context_tasks','kael_conversation_state','kael_conversation_snapshot','kael_list_conversations','kael_rename_conversation','kael_set_conversation_pinned','kael_set_conversation_archived','kael_delete_conversation','kael_pilot_status','knowledge_actor_valid',
      'clear_kael_history','kael_media_discard','kael_snapshot_with_media','order_photo_readable','kael_vision_canary_reserve','accept_terms','request_account_deletion','cancel_account_deletion','set_consent','export_my_data',
      'register_push_token','unregister_push_token','job_change_participant','request_job_change','decide_job_change','job_change_outcome',
      'add_worker_document','remove_worker_document','my_worker_payout_account','set_worker_payout_account','remove_worker_payout_account',
      'toggle_review_reaction','review_reactions',
      'admin_access','admin_overview','admin_workers','admin_support','admin_journeys','admin_journey_events',
      'admin_finance_summary','finance_checkout_read','finance_confirm_direct','finance_reconfirm_direct','finance_worker_account','finance_referral','finance_request_signature','finance_direct_commitment',
      'finance_participant_capability','finance_my_withdrawals','admin_finance_withdrawals','admin_finance_withdrawal_update','finance_worker_rewards','finance_sandbox_access',
      'admin_finance_sandbox_summary','admin_finance_sandbox_withdrawals','admin_finance_sandbox_withdrawal_update',
      'admin_finance_refund_reviews','admin_finance_refund_review','admin_finance_refund_allocate',
      'admin_finance_refund_cancel_allocation','admin_finance_cash_refund_basis','admin_finance_debt_collections','admin_finance_confirm_debt_collection',
      'propose_itemized_scope','attach_material_receipt','material_receipt_access',
      'admin_finance_collection_review','admin_finance_collection_reviews',
      'prepare_request_place','my_work_areas','save_work_areas','save_work_location','forget_my_locations',
      'service_job_terms','my_conduct','appeal_conduct_event','admin_decide_conduct_event','admin_quality_review','admin_quote_queue','admin_issue_quote',
      'issue_fixture_quote','invite_fixture_worker','fixture_dispatch_queue','fixture_dispatch_candidates','set_kael_autonomy',
      'set_request_preferred_visit','set_kael_feedback',
      'dispatch_summary','cancel_service_request','redispatch_service_request','retry_service_dispatch','set_request_service','release_service_job','request_service_reassignment','escalate_service_job',
      'operator_escalation_queue','operator_payable_settlements','review_service_escalation','resolve_service_escalation','operator_access','conflict_body','create_booking_hold','release_booking_hold','accept_or_hold_service_invitation','booking_v3_mode','worker_booking_holds','customer_booking_holds','release_booking_invitation_hold','prepare_service_deposit','service_deposit_terms','consent_to_service_deposit','approve_service_refund','operator_request_service_refund','operator_finance_exceptions','customer_booking_status','worker_booking_status','accept_or_hold_outcome','customer_settlement_status','worker_settlement_status','operator_resolve_service_case','my_service_cases','operator_open_service_cases','operator_clear_safety_stop','operator_terminate_safety_stop','operator_claim_service_case','operator_release_service_case','operator_escalate_service_case','operator_case_audit','operator_request_worker_payout','approve_worker_payout','operator_pending_worker_payouts','customer_job_signoffs','sign_job_completion')
$$, 'Only reviewed private operations are callable by authenticated users');

select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='nestscout_private' and has_function_privilege('service_role',p.oid,'execute')
    and p.proname not in ('kael_start_run','kael_finish_run','kael_save_task','kael_record_tool',
      'kael_request_approval','kael_consume_approval','kael_complete_approval','kael_conclude_effect','kael_reject_approval','kael_pilot_charge',
      'kael_pilot_search','kael_prior_market_research','kael_native_model_attempt','kael_edge_start_leased_run','kael_issue_evidence_quote','kael_pricing_recovery',
      'kael_edge_start_account_run','kael_account_model_attempt','kael_account_search',
      'kael_durable_start_run','kael_durable_claim','kael_durable_heartbeat','kael_durable_release','kael_durable_claim_next','kael_durable_expire',
      'kael_durable_purge_queue','kael_durable_mark_purged','kael_durable_known','kael_durable_erasure_pending',
      'kael_media_reserve','kael_media_uploaded','kael_media_cleanup_queue','kael_media_cleanup_done','kael_media_for_run','kael_media_for_history',
      'kael_durable_start_media_run','kael_edge_start_media_run','kael_vision_authorize',
      'kael_memory_open','kael_memory_search','kael_technical_search','kael_photo_reserve','kael_edge_start_photos_run','kael_vision_authorize_photos','kael_vision_close_photos',
      'dispatch_devices','claim_push_deliveries','finish_push_delivery','process_account_deletions','purge_expired_data',
      'finance_checkout_basis','finance_open_direct','finance_withdrawal_basis','finance_request_withdrawal','finance_reward_basis','finance_credit_reward',
      'finance_checkout_preview','finance_v2_checkout_basis','finance_v2_open','finance_simulation_context','finance_record_collection',
      'finance_open_debt_repayment','finance_debt_repayment_context','finance_record_debt_repayment','finance_post_cash_refund',
      'record_payment_evidence','reconcile_deposit_intent','begin_service_refund','record_service_refund_outcome','sweep_expired_booking_holds','reconcile_job_settlement','begin_worker_payout','record_worker_payout_outcome')
$$, 'The trusted server role reaches only the reviewed Kael-internal operations in the private schema');

select ok(not has_schema_privilege('anon','nestscout_private','usage'), 'Anonymous users cannot use the private schema');
select ok(not has_table_privilege('authenticated','nestscout_private.service_order_references','select')
  and not has_function_privilege('authenticated','nestscout_private.reserve_order_reference(uuid)','execute'),
  'Order reference registry and allocator remain private');
select ok(not has_function_privilege('authenticated','nestscout_private.require_admin_read()','execute'),
  'The Admin staff and session guard is not a client operation');
select ok(not has_function_privilege('authenticated','nestscout_private.lock_current_worker()','execute')
  and not has_function_privilege('authenticated','nestscout_private.lock_workspace_worker()','execute')
  and not has_function_privilege('authenticated','nestscout_private.require_admin_qualification()','execute'),
  'Worker lock helpers and the qualification guard are not client operations');
select ok(not has_function_privilege('authenticated','nestscout_private.require_fixture_operator()','execute')
  and not has_function_privilege('authenticated','nestscout_private.lock_fixture_operator()','execute'),
  'Fixture operator checks are not client operations');
select ok(not has_function_privilege('authenticated','nestscout_private.require_escalation_operator()','execute')
  and not has_function_privilege('authenticated','nestscout_private.lock_escalation_operator()','execute')
  and not has_function_privilege('authenticated','nestscout_private.is_escalation_operator(uuid)','execute')
  and not has_function_privilege('authenticated','nestscout_private.escalation_review_stale(timestamptz, uuid)','execute'),
  'Escalation operator checks are not client operations');
select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','nestscout_private') and p.proname ~* '(pay|paid|settle|refund|webhook)'
    and p.proname not in ('my_worker_payout_account','set_worker_payout_account','remove_worker_payout_account',
      'prepare_service_deposit','record_payment_evidence','approve_service_refund','operator_request_service_refund',
      'begin_service_refund','record_service_refund_outcome','request_booking_refund','guard_refund_change',
      'intent_committed_refund_minor','payment_evidence_result','operator_finance_exceptions','close_open_deposit_for_hold',
      'record_deposit_payment_evidence','record_balance_payment_evidence','settlement_collected_minor','open_job_settlement',
      'reconcile_job_settlement','customer_settlement_status','worker_settlement_status','operator_request_worker_payout','approve_worker_payout',
      'begin_worker_payout','record_worker_payout_outcome','operator_pending_worker_payouts','guard_payout_change','operator_payable_settlements',
      'worker_payout_standing','lock_settlement_for_case','lock_settlement_for_refund',
      'finance_refund_review_json','admin_finance_refund_reviews','admin_finance_refund_review','admin_finance_refund_allocate',
      'admin_finance_refund_cancel_allocation','finance_refund_allocation_reference_guard',
      'finance_debt_repayment_basis','finance_debt_repayment_json','finance_open_debt_repayment',
      'finance_debt_repayment_context','finance_record_debt_repayment','admin_finance_cash_refund_basis','finance_post_cash_refund')
$$, 'Only reviewed deposit, evidence and refund functions exist');
select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('record_payment_evidence','reconcile_deposit_intent','begin_service_refund','record_service_refund_outcome',
    'finance_open_debt_repayment','finance_debt_repayment_context','finance_record_debt_repayment','finance_post_cash_refund')
    and (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute'))
$$, 'Clients cannot assert payment evidence or refund outcomes');

select is_empty($$
  select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in ('public','nestscout_private') and c.relkind in ('r','v','m','p')
    and c.relname ~* '(pay|paid|settle|refund|webhook|ledger)'
    and c.relname not in ('worker_payout_accounts','worker_payout_accounts_qr','payment_evidence','service_refunds','refund_events','job_settlements','worker_payout_policy','worker_payouts','worker_payout_events',
      'finance_refund_reviews','finance_refund_evidence','finance_refund_adjustments','finance_refund_allocations',
      'finance_refund_allocation_cancellations',
      'finance_debt_repayment_intents','finance_debt_repayment_evidence','finance_debt_repayment_journal','finance_debt_repayment_allocations',
      'finance_debt_refund_allocations','finance_business_payee')
$$, 'Only reviewed server-only payment relations exist');
select is_empty($$
  select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='nestscout_private' and c.relname in ('payment_evidence','service_refunds','refund_events','deposit_consents','job_settlements','service_case_resolutions','worker_payout_policy','worker_payouts','worker_payout_events','operator_finance_policy','service_case_claims','service_case_events','service_job_adjustments',
      'finance_policy_versions','finance_worker_accounts','finance_orders','finance_direct_confirmations','finance_direct_review_confirmations','finance_order_journal',
      'finance_referral_codes','finance_referral_attributions','finance_referral_limits','finance_referral_reservations',
      'finance_inviter_entitlements','finance_debt_obligations','finance_debt_allocations','finance_collection_intents','finance_collection_evidence','finance_monthly_awards','finance_direct_commitments','finance_sandbox_admins',
      'finance_debt_repayment_intents','finance_debt_repayment_evidence','finance_debt_repayment_journal','finance_debt_repayment_allocations','finance_debt_recoveries',
      'finance_debt_refund_allocations','finance_business_payee',
      'finance_refund_reviews','finance_refund_evidence','finance_refund_adjustments',
      'finance_bank_bins','finance_withdrawal_requests','finance_withdrawal_events','finance_reward_tiers','finance_reward_points','finance_reward_awards')
    and (has_table_privilege('authenticated',c.oid,'select,insert,update,delete') or has_table_privilege('anon',c.oid,'select,insert,update,delete'))
$$, 'Clients cannot read or write payment evidence, consents or refunds directly');

select is_empty($$
  select a.attrelid::regclass::text || '.' || a.attname from pg_attribute a
  join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in ('public','nestscout_private') and c.relkind in ('r','v','m','p')
    and a.attnum > 0 and not a.attisdropped and a.attname ~* '(^|_)(paid|payment|settled)(_|$)'
$$, 'No work or job row carries a paid or settled flag');

select is_empty($$
  select a.attname from pg_attribute a
  where a.attrelid = 'public.worker_payout_accounts'::regclass and a.attnum > 0 and not a.attisdropped
    and a.attname ~* '(amount|balance|minor|currency|transfer|withdraw|paid|settle)'
$$, 'Worker payout account details carry no amount, balance or money movement');

select is_empty($$
  select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname in ('public','nestscout_private') and p.proname ~* '((^|_)(withdraw|transfer|disburse)(_|$)|payout_request)'
$$, 'No withdrawal, transfer or disbursement operation exists');

select * from finish();
rollback;
