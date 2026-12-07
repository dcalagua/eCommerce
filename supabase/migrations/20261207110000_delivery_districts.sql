-- =============================================================================
-- Entrega por distrito, dias habiles y agencia del cliente (2026-12-07)
--
-- Lo pidio JCH Llantas en la reunion del 2026-12-04, y sirve a cualquier tienda:
--
--   · `delivery_zones.districts`: la tarifa se define por DISTRITO. El codigo
--     postal casi nadie lo sabe en Peru y la region es demasiado gruesa.
--   · `delivery_methods.business_days`: el plazo cuenta de lunes a viernes. No
--     descuenta feriados.
--   · `delivery_methods.asks_agency`: envio a provincia por la agencia que elige
--     el comprador. Su nombre viaja en `shipping_address.agency`.
--
-- Una zona sin distritos se comporta EXACTAMENTE como antes. Como hay distritos
-- con el mismo nombre (Miraflores en Lima y en Arequipa), una zona puede llevar
-- tambien `regions`, y entonces tienen que encajar las dos.
-- =============================================================================

alter table public.delivery_zones
  add column if not exists districts text[] not null default '{}',
  drop constraint if exists delivery_zones_districts_shape,
  add constraint delivery_zones_districts_shape check (ebim.clean_text_array(districts, 500, 120));

alter table public.delivery_methods
  add column if not exists business_days boolean not null default false,
  add column if not exists asks_agency   boolean not null default false,
  drop constraint if exists delivery_methods_agency_shape,
  add constraint delivery_methods_agency_shape check (not asks_agency or strategy = 'ship');

comment on column public.delivery_zones.districts is
  'Distritos que cubre. Vacio = no distingue. Si ademas hay regions, tienen que encajar los dos.';
comment on column public.delivery_methods.business_days is
  'El plazo se cuenta en dias habiles (lunes a viernes, sin descontar feriados).';
comment on column public.delivery_methods.asks_agency is
  'El comprador dice con que agencia de transporte quiere recibirlo.';

create or replace function ebim.add_business_days(p_from date, p_days integer)
returns date
language sql
immutable
set search_path = ''
as $fn$
  -- El dia de partida cuenta como «hoy»: 0 dias habiles en sabado es el lunes.
  select d::date
  from generate_series(p_from + (case when p_days > 0 then 1 else 0 end), p_from + p_days * 2 + 10, interval '1 day') as d
  where extract(isodow from d) < 6
  order by d
  offset greatest(p_days - 1, 0)
  limit 1;
$fn$;

-- ---------------------------------------------------------------------------
-- La zona de una direccion, ahora con distrito. La de cuatro argumentos queda
-- como estaba para quien la llame sin el.
-- ---------------------------------------------------------------------------
create or replace function ebim.delivery_zone_for(
  p_store_id uuid,
  p_country  text,
  p_region   text,
  p_postal   text,
  p_district text
)
returns public.delivery_zones
language sql
stable
set search_path = ''
as $fn$
  select z.*
  from public.delivery_zones z
  cross join lateral (
    select coalesce(array_length(z.districts, 1), 0) > 0 as por_distrito,
           coalesce(array_length(z.regions, 1), 0) > 0 as por_region
  ) k
  where z.store_id = p_store_id
    and z.is_active
    and z.country = upper(btrim(coalesce(p_country, '')))
    and (
      not k.por_distrito
      or exists (
        select 1 from unnest(z.districts) as d(name)
        where ebim.search_normalize(d.name) = ebim.search_normalize(coalesce(p_district, ''))
          and ebim.search_normalize(coalesce(p_district, '')) <> ''))
    and (
      not k.por_region
      or exists (
        select 1 from unnest(z.regions) as r(name)
        where ebim.search_normalize(r.name) = ebim.search_normalize(coalesce(p_region, ''))
          and ebim.search_normalize(coalesce(p_region, '')) <> ''))
    and (
      coalesce(array_length(z.postal_prefixes, 1), 0) = 0
      or exists (
        select 1 from unnest(z.postal_prefixes) as p(prefix)
        where btrim(coalesce(p_postal, '')) <> ''
          and btrim(coalesce(p_postal, '')) like p.prefix || '%'))
  order by
    -- Lo que nombra el distrito es lo mas especifico que hay.
    k.por_distrito desc,
    (select coalesce(max(char_length(p.prefix)), 0)
       from unnest(z.postal_prefixes) as p(prefix)
      where btrim(coalesce(p_postal, '')) <> ''
        and btrim(coalesce(p_postal, '')) like p.prefix || '%') desc,
    k.por_region desc,
    z.priority,
    z.code
  limit 1;
$fn$;

-- ---------------------------------------------------------------------------
-- Los distritos que la tienda atiende, para sugerirlos en el checkout. Solo
-- nombres: ni tarifas ni zonas.
-- ---------------------------------------------------------------------------
create or replace function public.delivery_districts_for_slug(p_store_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select coalesce(jsonb_agg(jsonb_build_object('district', x.district, 'region', x.region, 'country', x.country)
                            order by x.district, x.region), '[]'::jsonb)
  from (
    select distinct d.name as district,
           -- Con varias regiones no se adivina cual es.
           case when array_length(z.regions, 1) = 1 then z.regions[1] end as region,
           z.country
    from public.stores s
    join public.delivery_zones z on z.store_id = s.id and z.is_active
    cross join lateral unnest(z.districts) as d(name)
    where s.slug = lower(btrim(coalesce(p_store_slug, ''))) and s.status = 'active'
    limit 2000
  ) x;
$fn$;

revoke execute on function public.delivery_districts_for_slug(text) from public;
grant execute on function public.delivery_districts_for_slug(text) to anon, authenticated, service_role;
comment on function public.delivery_districts_for_slug(text) is
  'SECURITY DEFINER: anon no lee delivery_zones. Devuelve solo nombres de distritos de zonas activas de una tienda activa.';

-- Identica a 20261115140000 salvo el distrito, los dias habiles y `asks_agency`.
create or replace function ebim.delivery_options(
  p_store_id uuid,
  p_address  jsonb,
  p_lines    jsonb,
  p_subtotal numeric
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $fn$
declare
  v_store    public.stores%rowtype;
  v_zone     public.delivery_zones%rowtype;
  v_method   public.delivery_methods%rowtype;
  v_weight   jsonb;
  v_known    boolean;
  v_kg       numeric(14,3);
  v_items    integer;
  v_rate     jsonb;
  v_options  jsonb := '[]'::jsonb;
  v_points   jsonb;
  v_from     date;
  v_to       date;
  v_available boolean;
  v_reason   text;
  v_amount   text;
  v_free     boolean;
  -- El punto del comprador (GPS o pin del mapa), si lo compartió.
  v_lat      numeric := ebim.geo_coordinate(p_address ->> 'latitude', 90);
  v_lng      numeric := ebim.geo_coordinate(p_address ->> 'longitude', 180);
begin
  select * into v_store from public.stores s where s.id = p_store_id;
  if not found then
    raise exception 'TIENDA_NO_DISPONIBLE: no hay tienda con ese identificador'
      using errcode = '22023';
  end if;

  v_zone   := ebim.delivery_zone_for(
                p_store_id,
                p_address ->> 'country',
                p_address ->> 'region',
                p_address ->> 'postal_code',
                -- El checkout escribe el distrito en `city`; `district` lo manda el recojo.
                coalesce(nullif(btrim(p_address ->> 'district'), ''), p_address ->> 'city'));
  v_weight := ebim.basket_weight(p_store_id, p_lines);
  v_known  := coalesce((v_weight ->> 'known')::boolean, false);
  v_kg     := coalesce((v_weight ->> 'weight')::numeric, 0);

  select coalesce(sum(greatest(coalesce((l ->> 'quantity')::numeric, 0), 0)), 0)::integer
    into v_items
  from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) as l;

  for v_method in
    select m.*
    from public.delivery_methods m
    where m.store_id = p_store_id and m.is_active
    order by m.position, m.code
  loop
    v_available := true;
    v_reason    := null;
    v_amount    := '0.00';
    v_free      := false;
    v_points    := '[]'::jsonb;

    if v_method.business_days then
      v_from := ebim.add_business_days((now() at time zone 'utc')::date, v_method.lead_time_min_days);
      v_to   := ebim.add_business_days((now() at time zone 'utc')::date, v_method.lead_time_max_days);
    else
      v_from := (now() at time zone 'utc')::date + v_method.lead_time_min_days;
      v_to   := (now() at time zone 'utc')::date + v_method.lead_time_max_days;
    end if;

    if v_method.strategy = 'digital' then
      v_from := (now() at time zone 'utc')::date;
      v_to   := v_from;

    elsif v_method.strategy = 'pickup' then
      -- Todas las tiendas activas, ordenadas: con stock; luego por km si el
      -- comprador compartió su punto y la tienda tiene el suyo; si no, por
      -- distrito; al final, la posición que fijó la tienda.
      select coalesce(jsonb_agg(x.punto order by x.sin_stock, x.km nulls last, x.cercania, x.position, x.code), '[]'::jsonb)
        into v_points
      from (
        select
          jsonb_build_object(
            'pickup_point_id', pp.id,
            'code',            pp.code,
            'name',            pp.name,
            'address',         pp.address,
            'district',        nullif(btrim(coalesce(pp.address ->> 'district', '')), ''),
            'contact_phone',   pp.contact_phone,
            'opening_hours',   pp.opening_hours,
            'proximity',       prox.p,
            'stock',           st.s,
            'location',        case when pp.latitude is not null
                                 then jsonb_build_object('lat', pp.latitude, 'lng', pp.longitude) end,
            'distance_km',     km.d) as punto,
          km.d as km,
          (st.s ->> 'state') = 'unavailable' as sin_stock,
          case prox.p when 'district' then 0 when 'city' then 1 when 'region' then 2 else 3 end as cercania,
          pp.position,
          pp.code
        from public.pickup_points pp
        cross join lateral (select ebim.pickup_proximity(pp.address, coalesce(p_address, '{}'::jsonb)) as p) prox
        cross join lateral (select ebim.pickup_point_stock(p_store_id, pp.warehouse_id, p_lines) as s) st
        cross join lateral (select case when v_lat is not null and v_lng is not null and pp.latitude is not null
                                        then round(ebim.distance_km(v_lat, v_lng, pp.latitude, pp.longitude), 1) end as d) km
        where pp.store_id = p_store_id and pp.is_active
      ) x;

      if jsonb_array_length(v_points) = 0 then
        v_available := false;
        v_reason    := 'SIN_PUNTOS_DE_RECOJO';
      elsif not exists (
        select 1 from jsonb_array_elements(v_points) pt where pt -> 'stock' ->> 'state' <> 'unavailable'
      ) then
        v_available := false;
        v_reason    := 'SIN_STOCK_EN_TIENDAS';
      end if;

      v_rate := ebim.delivery_rate_for(
                  v_method.id, v_zone.id, v_store.currency,
                  coalesce(p_subtotal, 0), v_items, v_kg, v_known);
      -- Un recojo sin renglón de tarifa es GRATIS, no «no disponible».
      if v_rate is not null then
        v_amount := v_rate ->> 'amount';
        v_free   := coalesce((v_rate ->> 'free')::boolean, false);
      end if;

    else
      if v_zone.id is null then
        v_available := false;
        v_reason    := 'FUERA_DE_COBERTURA';
      else
        v_rate := ebim.delivery_rate_for(
                    v_method.id, v_zone.id, v_store.currency,
                    coalesce(p_subtotal, 0), v_items, v_kg, v_known);
        if v_rate is null then
          v_available := false;
          v_reason := case when not v_known then 'PESO_NO_DECLARADO' else 'SIN_TARIFA' end;
        else
          v_amount := v_rate ->> 'amount';
          v_free   := coalesce((v_rate ->> 'free')::boolean, false);
        end if;
      end if;
    end if;

    v_options := v_options || jsonb_build_array(jsonb_build_object(
      'delivery_method_id', v_method.id,
      'code',               v_method.code,
      'name',               v_method.display_name,
      'description',        v_method.description,
      'instructions',       v_method.instructions,
      'strategy',           v_method.strategy,
      'available',          v_available,
      'reason',             v_reason,
      'currency',           v_store.currency,
      'amount',             case when v_available then v_amount else null end,
      'free',               v_free,
      'zone_code',          v_zone.code,
      'promised_from',      v_from,
      'promised_to',        v_to,
      'requires_window',    v_method.requires_window,
      'asks_agency',        v_method.asks_agency,
      'pickup_points',      v_points,
      'windows',
        case
          when v_available and v_method.strategy <> 'digital'
            then ebim.delivery_windows_for(v_method.id, null, v_from)
          else '[]'::jsonb
        end));
  end loop;

  return jsonb_build_object(
    'currency',   v_store.currency,
    'zone',       case when v_zone.id is null then null
                       else jsonb_build_object('code', v_zone.code, 'name', v_zone.name) end,
    'weight',     v_weight,
    'item_count', v_items,
    'options',    v_options);
end;
$fn$;

-- Identica a 20261115120000 salvo AGENCIA_REQUERIDA.
create or replace function ebim.quote_delivery_choice(
  p_store_id    uuid,
  p_method_code text,
  p_address     jsonb,
  p_lines       jsonb,
  p_subtotal    numeric,
  p_point_id    uuid default null
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $fn$
declare
  v_all    jsonb;
  v_option jsonb;
  v_code   text := lower(btrim(coalesce(p_method_code, '')));
  v_point  public.pickup_points%rowtype;
  v_stock  jsonb;
begin
  if v_code = '' then
    raise exception 'ENTREGA_NO_INDICADA: falta el metodo de entrega'
      using errcode = '22023';
  end if;

  v_all := ebim.delivery_options(p_store_id, p_address, p_lines, p_subtotal);

  select o into v_option
  from jsonb_array_elements(v_all -> 'options') as o
  where o ->> 'code' = v_code
  limit 1;

  if v_option is null then
    raise exception 'ENTREGA_NO_DISPONIBLE: "%" no es un metodo de entrega activo de esta tienda', v_code
      using errcode = '22023';
  end if;

  if not coalesce((v_option ->> 'available')::boolean, false) then
    raise exception 'DIRECCION_NO_ENTREGABLE: %',
      coalesce(v_option ->> 'reason', 'FUERA_DE_COBERTURA')
      using errcode = '22023';
  end if;

  if (v_option ->> 'strategy') = 'pickup' then
    if p_point_id is null then
      raise exception 'PUNTO_DE_RECOJO_REQUERIDO: este metodo exige elegir donde recoger'
        using errcode = '22023';
    end if;
    select * into v_point
    from public.pickup_points pp
    where pp.id = p_point_id and pp.store_id = p_store_id and pp.is_active;
    if not found then
      raise exception 'PUNTO_DE_RECOJO_NO_VALIDO: ese punto no existe o no esta activo'
        using errcode = '22023';
    end if;
    v_stock := ebim.pickup_point_stock(p_store_id, v_point.warehouse_id, p_lines);
    if v_stock ->> 'state' = 'unavailable' then
      raise exception 'PUNTO_SIN_STOCK: la tienda % no tiene stock de todo el pedido', v_point.name
        using errcode = '22023';
    end if;
  elsif p_point_id is not null then
    raise exception 'PUNTO_DE_RECOJO_NO_APLICA: este metodo no es de recojo'
      using errcode = '22023';
  end if;

  if coalesce((v_option ->> 'asks_agency')::boolean, false)
     and char_length(btrim(coalesce(p_address ->> 'agency', ''))) < 2 then
    raise exception 'AGENCIA_REQUERIDA: este metodo exige decir con que agencia se envia'
      using errcode = '22023';
  end if;

  return v_option || jsonb_build_object(
    'zone',       v_all -> 'zone',
    'weight',     v_all -> 'weight',
    'item_count', v_all -> 'item_count');
end;
$fn$;

revoke execute on function
  ebim.add_business_days(date, integer),
  ebim.delivery_zone_for(uuid, text, text, text, text)
from public, anon, authenticated;
grant execute on function
  ebim.add_business_days(date, integer),
  ebim.delivery_zone_for(uuid, text, text, text, text)
to service_role;
