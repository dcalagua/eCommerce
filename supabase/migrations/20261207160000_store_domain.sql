-- =============================================================================
-- Dominio propio (2026-12-07): la raiz de `www.mitienda.com` abre esa tienda.
--
-- Solo un dominio VERIFICADO. `stores.domain` lo escribe el comercio, y sin esta
-- condicion cualquiera podria reclamar el dominio de la plataforma —o el de otro
-- comercio— y quedarse con su portada. `custom_domain_status` lo pone el servidor.
-- =============================================================================
create or replace function public.store_slug_for_domain(p_host text)
returns text
language sql
stable
security definer
set search_path = ''
as $fn$
  select s.slug
  from public.stores s
  join public.store_settings ss on ss.store_id = s.id
  where s.status = 'active'
    and ss.custom_domain_status = 'verified'
    and lower(s.domain) in (lower(p_host), regexp_replace(lower(p_host), '^www[.]', ''))
  -- El dominio exacto manda sobre el mismo sin `www`.
  order by lower(s.domain) = lower(p_host) desc
  limit 1
$fn$;

revoke execute on function public.store_slug_for_domain(text) from public, anon, authenticated;
grant execute on function public.store_slug_for_domain(text) to anon, authenticated;

-- El comercio no podia ACTUALIZAR el estado, pero si INSERTAR los ajustes de una
-- tienda nueva con el dominio ya «verificado». Invoker a proposito: `current_user`
-- es `authenticated` en la escritura directa y el dueno en los comandos del servidor.
create or replace function ebim.guard_domain_verification()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if current_user in ('anon', 'authenticated')
     and (new.custom_domain_status <> 'none' or new.custom_domain_verified_at is not null
          or new.custom_domain_token is not null) then
    raise exception 'DOMINIO_SOLO_SERVIDOR: la verificacion del dominio la hace el servidor' using errcode = '42501';
  end if;
  return new;
end;
$fn$;
revoke all on function ebim.guard_domain_verification() from public, anon, authenticated;

drop trigger if exists store_settings_guard_domain on public.store_settings;
create trigger store_settings_guard_domain
  before insert on public.store_settings
  for each row execute function ebim.guard_domain_verification();
