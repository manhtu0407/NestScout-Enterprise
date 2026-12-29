create function nestscout_private.request_warranty(p_service text, p_description text)
returns interval
language sql immutable set search_path = ''
as $$
  select nestscout_private.service_warranty(case
    when coalesce(p_service, 'other') in ('minor-repair', 'other', 'water')
      and lower(normalize(coalesce(p_description, ''), nfc)) ~ '\m(chống thấm|chong tham)\M' then 'paint'
    when coalesce(p_service, 'other') in ('minor-repair', 'other')
      and lower(normalize(coalesce(p_description, ''), nfc))
        ~ '(?<!(sau khi|trước khi|không|không cần|khỏi|mới|vừa|đã|sau khi da|sau khi đã|truoc khi|khong|khong can|khoi|moi|vua|da) )\m(sơn|son) (lại|lai|mới|moi|tường|tuong|phòng|phong|nhà|nha|trần|tran|cửa|cua|cổng|cong|lan can|hàng rào|hang rao)\M' then 'paint'
    else p_service end);
$$;
revoke all on function nestscout_private.request_warranty(text, text) from public;

create or replace function nestscout_private.start_service_warranty()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.warranty_until := clock_timestamp() + (
    select nestscout_private.request_warranty(r.service_id, r.description) from public.service_requests r where r.id = new.request_id);
  return new;
end;
$$;

update public.service_jobs j
  set warranty_until = j.warranty_until + (nestscout_private.request_warranty(r.service_id, r.description) - nestscout_private.service_warranty(r.service_id))
  from public.service_requests r
  where r.id = j.request_id and j.stage = 'completed' and j.warranty_until is not null
    and nestscout_private.request_warranty(r.service_id, r.description) > nestscout_private.service_warranty(r.service_id);
