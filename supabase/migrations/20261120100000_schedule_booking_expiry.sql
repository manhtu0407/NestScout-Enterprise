create extension if not exists pg_cron with schema pg_catalog;
grant execute on function nestscout_private.sweep_expired_booking_holds(integer) to service_role;
select nestscout_private.schedule_booking_hold_sweeper();
