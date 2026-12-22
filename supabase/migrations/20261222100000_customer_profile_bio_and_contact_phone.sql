alter table public.customer_profiles
  add column bio text not null default '' check (bio = btrim(bio) and char_length(bio) <= 300),
  add column contact_phone text not null default '' check (contact_phone ~ '^([+]?[0-9]{9,15})?$');

grant insert (bio, contact_phone) on public.customer_profiles to authenticated;
grant update (bio, contact_phone) on public.customer_profiles to authenticated;

drop function public.save_customer_profile(text, text, text);

create function public.save_customer_profile(p_display_name text, p_email text, p_address text, p_bio text default null, p_contact_phone text default null)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_name text := btrim(coalesce(p_display_name, ''));
  v_email text := btrim(coalesce(p_email, ''));
  v_address text := btrim(coalesce(p_address, ''));
  v_bio text := btrim(p_bio);
  v_phone text := btrim(p_contact_phone);
begin
  if v_owner is null or coalesce(auth.jwt() ->> 'is_anonymous', 'false') <> 'false' then
    raise exception using errcode = '42501', message = 'authentication required';
  end if;
  if char_length(v_name) > 80 or char_length(v_address) > 300 or char_length(v_email) > 254
    or coalesce(char_length(v_bio), 0) > 300 or coalesce(v_phone !~ '^([+]?[0-9]{9,15})?$', false)
    or (v_email <> '' and v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') then
    raise exception using errcode = '22023', message = 'invalid profile';
  end if;
  insert into public.customer_profiles as profile (display_name, email, address, bio, contact_phone)
  values (v_name, v_email, v_address, coalesce(v_bio, ''), coalesce(v_phone, ''))
  on conflict (user_id) do update set display_name = excluded.display_name, email = excluded.email, address = excluded.address,
    bio = coalesce(v_bio, profile.bio), contact_phone = coalesce(v_phone, profile.contact_phone);
  return v_owner;
end;
$$;

revoke all on function public.save_customer_profile(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.save_customer_profile(text, text, text, text, text) to authenticated;
