-- =============================================================================
-- Que medida lleva cada vehiculo (2026-12-07)
--
-- JCH Llantas: «busqueda por marca de auto y modelo, para usuarios que no conocen
-- nada de neumaticos». Es una tabla de la SOCIEDAD —vale para todas sus tiendas—
-- que carga el comercio; la vitrina la traduce a la medida (ancho, perfil, aro)
-- y usa el buscador por atributos que ya existe.
--
-- La medida la declara el comercio. Nada aqui la calcula ni la adivina: una
-- llanta equivocada es un problema de seguridad. `is_verified` dice si alguien
-- del negocio la comprobo, y la vitrina siempre pide confirmarla.
-- =============================================================================

create table if not exists public.vehicle_fitments (
  id              uuid        primary key default gen_random_uuid(),
  organization_id uuid        not null,
  company_id      uuid        not null,
  make            text        not null,
  model           text        not null,
  version         text        not null default '',
  year_from       smallint    not null,
  year_to         smallint    not null,
  width           text        not null,
  profile         text        not null default '',
  rim             text        not null,
  is_verified     boolean     not null default false,
  is_active       boolean     not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint vehicle_fitments_make_len    check (char_length(btrim(make)) between 1 and 60),
  constraint vehicle_fitments_model_len   check (char_length(btrim(model)) between 1 and 80),
  constraint vehicle_fitments_version_len check (char_length(version) <= 80),
  constraint vehicle_fitments_years       check (year_from between 1950 and 2100 and year_to between year_from and 2100),
  constraint vehicle_fitments_width_fmt   check (width ~ '^[0-9]{1,3}(\.[0-9]{1,2})?$'),
  constraint vehicle_fitments_profile_fmt check (profile ~ '^([0-9]{1,3}(\.[0-9]{1,2})?)?$'),
  constraint vehicle_fitments_rim_fmt     check (rim ~ '^[0-9]{1,2}(\.[0-9]{1,2})?C?$'),
  constraint vehicle_fitments_unique
    unique (organization_id, company_id, make, model, version, year_from, year_to, width, profile, rim)
);

-- El `unique` empieza por (organization_id, company_id, make, model): es tambien
-- el indice de las lecturas.

drop trigger if exists vehicle_fitments_set_updated_at on public.vehicle_fitments;
create trigger vehicle_fitments_set_updated_at
  before update on public.vehicle_fitments
  for each row execute function ebim.set_updated_at();

alter table public.vehicle_fitments enable row level security;
alter table public.vehicle_fitments force row level security;

drop policy if exists vehicle_fitments_select on public.vehicle_fitments;
create policy vehicle_fitments_select on public.vehicle_fitments
  for select to authenticated
  using (organization_id = (select ebim.org_id())
         and company_id = any ((select ebim.member_companies())::uuid[]));

drop policy if exists vehicle_fitments_insert on public.vehicle_fitments;
create policy vehicle_fitments_insert on public.vehicle_fitments
  for insert to authenticated
  with check (organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin','catalog']::public.app_role[]))::uuid[]));

drop policy if exists vehicle_fitments_update on public.vehicle_fitments;
create policy vehicle_fitments_update on public.vehicle_fitments
  for update to authenticated
  using (organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin','catalog']::public.app_role[]))::uuid[]))
  with check (organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin','catalog']::public.app_role[]))::uuid[]));

drop policy if exists vehicle_fitments_delete on public.vehicle_fitments;
create policy vehicle_fitments_delete on public.vehicle_fitments
  for delete to authenticated
  using (organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin','catalog']::public.app_role[]))::uuid[]));

revoke all on public.vehicle_fitments from public, anon, authenticated;
grant select, insert, update, delete on public.vehicle_fitments to authenticated;
grant all on public.vehicle_fitments to service_role;

comment on table public.vehicle_fitments is
  'Medida de llanta por vehiculo, de la sociedad. anon no la lee: la vitrina pasa por vehicle_fitments_for_slug.';

-- ---------------------------------------------------------------------------
-- Carga en lote. SECURITY INVOKER: quien decide si puede escribir es la RLS. El
-- tenant sale del JWT, nunca de las filas. Todo o nada.
-- ---------------------------------------------------------------------------
create or replace function public.import_vehicle_fitments(p_rows jsonb)
returns jsonb
language plpgsql
volatile
set search_path = ''
as $fn$
declare
  v_org     uuid := ebim.org_id();
  v_company uuid := ebim.active_company();
  v_total   integer;
begin
  if v_org is null or v_company is null then
    raise exception 'NO_AUTENTICADO: hace falta una sociedad activa' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 5000 then
    raise exception 'CAMPO_INVALIDO: se esperan entre 1 y 5000 filas' using errcode = '22023';
  end if;

  insert into public.vehicle_fitments as f
    (organization_id, company_id, make, model, version, year_from, year_to, width, profile, rim, is_verified)
  select distinct on (btrim(r.make), btrim(r.model), btrim(coalesce(r.version, '')), r.year_from, r.year_to,
                      btrim(r.width), btrim(coalesce(r.profile, '')), upper(btrim(r.rim)))
         v_org, v_company, btrim(r.make), btrim(r.model), btrim(coalesce(r.version, '')),
         r.year_from, r.year_to, btrim(r.width), btrim(coalesce(r.profile, '')), upper(btrim(r.rim)),
         coalesce(r.is_verified, false)
  from jsonb_to_recordset(p_rows) as r(
    make text, model text, version text, year_from smallint, year_to smallint,
    width text, profile text, rim text, is_verified boolean)
  on conflict on constraint vehicle_fitments_unique
  do update set is_verified = excluded.is_verified, is_active = true;

  get diagnostics v_total = row_count;
  return jsonb_build_object('saved', v_total);
end;
$fn$;

revoke execute on function public.import_vehicle_fitments(jsonb) from public, anon;
grant execute on function public.import_vehicle_fitments(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- La puerta de la vitrina, en cascada: sin marca, las marcas; con marca, sus
-- modelos; con marca y modelo, sus años y medidas.
-- ---------------------------------------------------------------------------
create or replace function public.vehicle_fitments_for_slug(
  p_store_slug text,
  p_make       text default null,
  p_model      text default null
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  with f as (
    select vf.*
    from public.stores s
    join public.vehicle_fitments vf
      on vf.organization_id = s.organization_id and vf.company_id = s.company_id and vf.is_active
    where s.slug = lower(btrim(coalesce(p_store_slug, ''))) and s.status = 'active'
      and (p_make is null or vf.make = p_make)
      and (p_model is null or vf.model = p_model)
  )
  select case
    when p_make is null then jsonb_build_object('makes',
      coalesce((select jsonb_agg(distinct f.make) from f), '[]'::jsonb))
    when p_model is null then jsonb_build_object('models',
      coalesce((select jsonb_agg(distinct f.model) from f), '[]'::jsonb))
    else jsonb_build_object('fitments',
      coalesce((select jsonb_agg(jsonb_build_object(
        'version', f.version, 'year_from', f.year_from, 'year_to', f.year_to,
        'width', f.width, 'profile', f.profile, 'rim', f.rim, 'verified', f.is_verified)
        order by f.year_from desc, f.version, f.rim, f.width) from f), '[]'::jsonb))
  end;
$fn$;

revoke execute on function public.vehicle_fitments_for_slug(text, text, text) from public;
grant execute on function public.vehicle_fitments_for_slug(text, text, text) to anon, authenticated, service_role;
comment on function public.vehicle_fitments_for_slug(text, text, text) is
  'SECURITY DEFINER: anon no lee vehicle_fitments. El tenant sale del slug de una tienda activa; solo filas activas y sin ids.';

select platform_lifecycle.ensure_guards();
