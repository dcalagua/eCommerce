-- =============================================================================
-- Piloto de previsión semanal de ventas (Planificación).
--
--   public.weekly_forecast_dataset(tienda, días)   lo que lee el motor
--   public.weekly_forecast_write(...)              la ÚNICA vía de escritura del piloto
--   public.planning_weekly_review(tienda)          lo que pinta la pantalla
--
-- La cifra la calcula `scripts/prevision` (TypeScript, fuera del frontend). Aquí
-- no hay ningún modelo: se leen hechos, se guarda el resultado y se compara con
-- la existencia. Ni tablas ni columnas nuevas: se reutiliza `demand_forecasts`.
--
-- ## Reglas del piloto
--
--  · UNIDADES BASE: `order_items.base_quantity` ya es `quantity * uom_factor`.
--    No se vuelve a convertir. `return_items.quantity` sí va en unidad de venta
--    y se multiplica por el factor de SU línea.
--  · VENTA = pedidos no cancelados, la misma regla de `ai_inventory_facts`. Una
--    devolución posterior no borra que se pidió: se informa, no se resta.
--  · DÍA en UTC, como `ai_planning_facts`: dos pantallas del mismo módulo no
--    pueden medir el error de la misma previsión con dos calendarios.
--  · Solo productos SIMPLES que no sean componente de un kit: el kit gasta la
--    existencia del componente sin dejar línea de venta suya.
--  · Almacén que abastece a más de una tienda ⇒ la existencia no es atribuible.
--  · `model_code` del piloto empieza por `weekly_`. Es lo que impide que esta
--    vía toque previsiones de otro modelo.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Almacenes que abastecen la tienda (mismo criterio que
-- `ebim.serving_warehouses`) y si los comparte con otra tienda de la sociedad.
-- Una tienda sin vínculos activos se abastece de TODOS: también los comparte.
-- ---------------------------------------------------------------------------
create or replace function ebim.weekly_forecast_warehouses(p_store_id uuid)
returns table (warehouse_id uuid, source public.inventory_source, stale_after interval, is_shared boolean)
language sql
stable
security invoker
set search_path = ''
as $fn$
  select w.id, w.source, w.stale_after,
         exists (
           select 1 from public.stores o
            where o.organization_id = w.organization_id
              and o.company_id = w.company_id
              and o.id <> p_store_id
              and (exists (select 1 from public.store_warehouses x
                            where x.store_id = o.id and x.warehouse_id = w.id and x.is_active)
                   or not exists (select 1 from public.store_warehouses x
                                   where x.store_id = o.id and x.is_active)))
    from public.warehouses w
    join public.stores s
      on s.id = p_store_id
     and s.organization_id = w.organization_id
     and s.company_id = w.company_id
   where w.is_active
     and (exists (select 1 from public.store_warehouses x
                   where x.store_id = p_store_id and x.warehouse_id = w.id and x.is_active)
          or not exists (select 1 from public.store_warehouses x
                          where x.store_id = p_store_id and x.is_active));
$fn$;

revoke execute on function ebim.weekly_forecast_warehouses(uuid) from public, anon;
grant  execute on function ebim.weekly_forecast_warehouses(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1 · Dataset del motor. Sin datos personales: ni cliente, ni correo, ni pedido.
--
-- Cada venta viaja con el día en que se canceló su pedido. El backtesting la
-- necesita: un pedido cancelado el jueves todavía era una venta el lunes.
--
-- Es UNA consulta `sql` a propósito: `npm run prevision -- sql` imprime este
-- cuerpo para ejecutarlo en una fuente de solo lectura sin aplicar la migración
-- (por eso repite el criterio de almacenes en vez de llamar a la función).
-- ---------------------------------------------------------------------------
create or replace function public.weekly_forecast_dataset(p_store_id uuid, p_days integer default 730)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $dataset$
  with tienda as (
    select s.id, s.organization_id, s.company_id, s.slug,
           (now() at time zone 'UTC')::date as hoy,
           exists (select 1 from public.store_warehouses x where x.store_id = s.id and x.is_active) as declara
      from public.stores s
     where s.id = p_store_id
  ),
  almacenes as (
    select w.id, w.source, w.stale_after,
           exists (
             select 1 from public.stores o
              where o.organization_id = w.organization_id and o.company_id = w.company_id and o.id <> t.id
                and (exists (select 1 from public.store_warehouses x
                              where x.store_id = o.id and x.warehouse_id = w.id and x.is_active)
                     or not exists (select 1 from public.store_warehouses x
                                     where x.store_id = o.id and x.is_active))) as is_shared
      from public.warehouses w
      join tienda t on t.organization_id = w.organization_id and t.company_id = w.company_id
     where w.is_active
       and (not t.declara or exists (select 1 from public.store_warehouses x
                                      where x.store_id = t.id and x.warehouse_id = w.id and x.is_active))
  ),
  lineas as (
    select i.id, i.order_id, i.product_id, i.variant_id, i.base_quantity, i.uom_factor,
           (o.placed_at at time zone 'UTC')::date as dia,
           case when o.status = 'cancelled'
                then coalesce((o.cancelled_at at time zone 'UTC')::date, (o.placed_at at time zone 'UTC')::date)
           end as cancelada
      from public.order_items i
      join public.orders o on o.id = i.order_id
      join tienda t on t.id = o.store_id
     where i.product_id is not null
       and o.placed_at >= now() - make_interval(days => p_days)
  ),
  niveles as (
    select l.id, l.product_id, l.on_hand_qty
      from public.inventory_levels l
      join almacenes a on a.id = l.warehouse_id
     where l.variant_id is null
  ),
  productos as (
    -- El estado es de la PUBLICACIÓN en esta tienda (ADR 018); `products.status` es null.
    select p.id, p.sku, p.name, p.kind, coalesce(sp.status, 'archived') as status,
           exists (select 1 from public.bundle_items b where b.component_product_id = p.id) as es_componente
      from public.products p
      join tienda t on t.organization_id = p.organization_id and t.company_id = p.company_id
      left join public.store_products sp on sp.product_id = p.id and sp.store_id = t.id
     where exists (select 1 from lineas l where l.product_id = p.id)
        or sp.status = 'published'
  )
  select jsonb_build_object(
    'store', (select jsonb_build_object('id', t.id, 'slug', t.slug,
                'organization_id', t.organization_id, 'company_id', t.company_id) from tienda t),
    'today', (select t.hoy from tienda t),
    'generated_at', now(),
    'warehouses', (select coalesce(jsonb_agg(jsonb_build_object(
                     'id', a.id, 'source', a.source, 'shared', a.is_shared)), '[]'::jsonb) from almacenes a),
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
                   'id', p.id, 'sku', p.sku, 'name', p.name, 'kind', p.kind, 'status', p.status,
                   'component', p.es_componente) order by p.sku, p.id), '[]'::jsonb) from productos p),
    -- [producto, día, día de cancelación | null, unidades base, pedidos, líneas con presentación]
    'sales', (select coalesce(jsonb_agg(jsonb_build_array(
                v.product_id, v.dia, v.cancelada, v.unidades, v.pedidos, v.convertidas)
                order by v.dia, v.product_id), '[]'::jsonb)
                from (select l.product_id, l.dia, l.cancelada,
                             sum(l.base_quantity)::float8 as unidades,
                             count(distinct l.order_id) as pedidos,
                             count(*) filter (where l.uom_factor <> 1) as convertidas
                        from lineas l
                       where l.variant_id is null
                       group by 1, 2, 3) v),
    'returns', (select coalesce(jsonb_object_agg(d.product_id, d.unidades), '{}'::jsonb)
                  from (select l.product_id, sum(r.received_quantity * l.uom_factor)::float8 as unidades
                          from public.return_items r
                          join lineas l on l.id = r.order_item_id
                         where r.received_quantity > 0
                         group by 1) d),
    'levels', (select coalesce(jsonb_agg(jsonb_build_array(n.id, n.product_id, n.on_hand_qty::float8)
                 order by n.id), '[]'::jsonb) from niveles n),
    -- [nivel, instante, cantidad, saldo después]
    'movements', (select coalesce(jsonb_agg(jsonb_build_array(
                    m.level_id, m.occurred_at at time zone 'UTC', m.quantity::float8, m.on_hand_after::float8)
                    order by m.occurred_at, m.created_at, m.id), '[]'::jsonb)
                    from public.inventory_movements m
                    join niveles n on n.id = m.level_id),
    'forecasts', (select coalesce(jsonb_agg(jsonb_build_array(f.product_id, f.model_code, f.n)), '[]'::jsonb)
                    from (select d.product_id, d.model_code, count(*) as n
                            from public.demand_forecasts d
                            join tienda t on t.id = d.store_id
                           group by 1, 2) f)
  )
  from tienda
$dataset$;

revoke execute on function public.weekly_forecast_dataset(uuid, integer) from public, anon, authenticated;
grant  execute on function public.weekly_forecast_dataset(uuid, integer) to service_role;

comment on function public.weekly_forecast_dataset(uuid, integer) is
  'Historial agregado de una tienda para el motor de prevision semanal. Sin datos personales. Solo servidor.';

-- ---------------------------------------------------------------------------
-- 2 · Escritura. Simulación por defecto.
--
--  · El tenant sale de la TIENDA, nunca de las filas.
--  · Reintento: misma clave (tienda, producto, periodo, modelo) ⇒ se actualiza.
--  · Concurrencia: candado por tienda + modelo + periodo; una corrida calculada
--    ANTES que la guardada se descarta entera (`skipped`).
--  · Un producto que sale del piloto en la segunda corrida del día se retira:
--    si no, quedaría una cifra vieja mezclada con las nuevas.
-- ---------------------------------------------------------------------------
create or replace function public.weekly_forecast_write(
  p_store_id     uuid,
  p_model_code   text,
  p_period_start date,
  p_generated_at timestamptz,
  p_rows         jsonb,
  p_dry_run      boolean default true
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_org     uuid;
  v_company uuid;
  v_end     date := p_period_start + 6;
  v_n       integer;
  v_result  jsonb;
begin
  select s.organization_id, s.company_id into v_org, v_company
    from public.stores s where s.id = p_store_id;
  if v_org is null then
    raise exception 'TIENDA_NO_ENCONTRADA: %', p_store_id using errcode = '22023';
  end if;
  if p_model_code is null or p_model_code !~ '^weekly_[a-z0-9_]{1,40}$' then
    raise exception 'MODELO_INVALIDO: el piloto solo escribe modelos weekly_*' using errcode = '22023';
  end if;
  if p_period_start is null or p_generated_at is null or p_dry_run is null then
    raise exception 'DATOS_INVALIDOS: faltan el periodo, el instante de calculo o el modo' using errcode = '22023';
  end if;
  if not ebim.company_is_entitled(v_org, v_company, 'planning.demand') then
    raise exception 'MODULO_NO_CONTRATADO: planning.demand' using errcode = '42501';
  end if;
  -- Una corrida vacía es casi siempre un fallo de lectura: no puede borrar nada.
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'SIN_FILAS: la corrida no trae previsiones' using errcode = '22023';
  end if;

  v_n := jsonb_array_length(p_rows);
  if (select count(distinct r.product_id)
        from jsonb_to_recordset(p_rows) as r(product_id uuid, quantity numeric)
        join public.products p
          on p.id = r.product_id and p.organization_id = v_org and p.company_id = v_company
       where p.kind = 'simple'
         and r.quantity >= 0 and r.quantity < 1e11) <> v_n then
    raise exception 'FILAS_INVALIDAS: producto repetido, no simple, de otra sociedad o cantidad fuera de rango'
      using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'weekly_forecast:' || p_store_id || ':' || p_model_code || ':' || p_period_start, 0));

  if exists (
    select 1 from public.demand_forecasts f
     where f.store_id = p_store_id and f.model_code = p_model_code
       and f.period_start = p_period_start and f.period_end = v_end
       and f.variant_id is null and f.territory_id is null
       and f.generated_at > p_generated_at
  ) then
    return jsonb_build_object('skipped', true, 'dry_run', p_dry_run,
                              'inserted', 0, 'updated', 0, 'unchanged', 0, 'removed', 0);
  end if;

  with nuevas as (
    select r.product_id, round(r.quantity, 3) as quantity
      from jsonb_to_recordset(p_rows) as r(product_id uuid, quantity numeric)
  ),
  previas as (
    select f.product_id, f.forecast_quantity
      from public.demand_forecasts f
     where f.store_id = p_store_id and f.model_code = p_model_code
       and f.period_start = p_period_start and f.period_end = v_end
       and f.variant_id is null and f.territory_id is null
  )
  select jsonb_build_object(
           'skipped', false,
           'dry_run', p_dry_run,
           'inserted',  count(*) filter (where p.product_id is null),
           'updated',   count(*) filter (where n.quantity <> p.forecast_quantity),
           'unchanged', count(*) filter (where n.quantity = p.forecast_quantity),
           'removed',   count(*) filter (where n.product_id is null))
    into v_result
    from nuevas n
    full join previas p on p.product_id = n.product_id;

  if p_dry_run then
    return v_result;
  end if;

  delete from public.demand_forecasts f
   where f.store_id = p_store_id and f.model_code = p_model_code
     and f.period_start = p_period_start and f.period_end = v_end
     and f.variant_id is null and f.territory_id is null
     and not exists (select 1 from jsonb_to_recordset(p_rows) as r(product_id uuid)
                      where r.product_id = f.product_id);

  insert into public.demand_forecasts
    (organization_id, company_id, store_id, product_id, period_start, period_end,
     forecast_quantity, confidence, model_code, generated_at)
  select v_org, v_company, p_store_id, r.product_id, p_period_start, v_end,
         r.quantity, null, p_model_code, p_generated_at
    from jsonb_to_recordset(p_rows) as r(product_id uuid, quantity numeric)
  on conflict on constraint demand_forecasts_unique do update
    set forecast_quantity = excluded.forecast_quantity,
        generated_at      = excluded.generated_at;

  return v_result;
end;
$fn$;

revoke execute on function public.weekly_forecast_write(uuid, text, date, timestamptz, jsonb, boolean)
  from public, anon, authenticated;
grant  execute on function public.weekly_forecast_write(uuid, text, date, timestamptz, jsonb, boolean)
  to service_role;

comment on function public.weekly_forecast_write(uuid, text, date, timestamptz, jsonb, boolean) is
  'Unica via de escritura del piloto semanal. Simula por defecto; idempotente por tienda, producto, periodo y modelo weekly_*. Solo servidor.';

-- ---------------------------------------------------------------------------
-- 3 · Lo que ve Operaciones: previsión vigente frente a existencia.
--
-- Estados:
--   review        lo vendible no cubre lo que queda de la semana (o ya es cero)
--   insufficient  no se puede afirmar nada, con su motivo
--   ok            lo vendible cubre la semana
--
-- `cover_days` es la regla vigente de Inventario (disponible / ritmo de 30 d,
-- alerta por debajo de 14): va al lado para comparar, no decide el estado.
--
-- SECURITY INVOKER: RLS de quien llama. Roles = los que leen `demand_forecasts`;
-- a otro rol le llegaría «sin historial» en todo, que sería mentira.
-- ---------------------------------------------------------------------------
create or replace function public.planning_weekly_review(p_store_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $fn$
declare
  v_today   date := (now() at time zone 'UTC')::date;
  v_org     uuid := ebim.org_id();
  v_company uuid := ebim.active_company();
  v_model   text;
  v_start   date;
  v_end     date;
  v_at      timestamptz;
  v_wh      integer;
  v_shared  boolean;
  v_items   jsonb;
begin
  perform ebim.assert_ai_orders_store(p_store_id);
  if not ebim.has_role(v_org, v_company, array['owner','admin','orders']::public.app_role[]) then
    raise exception 'SIN_PERMISO: tu rol no ve la prevision' using errcode = '42501';
  end if;
  if not ebim.company_is_entitled(v_org, v_company, 'planning.demand') then
    raise exception 'MODULO_NO_CONTRATADO: planning.demand' using errcode = '42501';
  end if;

  -- La última corrida manda: es la fuente de previsión del piloto.
  select f.model_code, f.period_start, f.period_end, f.generated_at
    into v_model, v_start, v_end, v_at
    from public.demand_forecasts f
   where f.store_id = p_store_id and f.organization_id = v_org and f.company_id = v_company
     and f.model_code like 'weekly\_%'
     and f.variant_id is null and f.territory_id is null
     and f.period_end = f.period_start + 6
     and f.period_start <= v_today
   order by f.generated_at desc, f.period_start desc, f.model_code
   limit 1;

  if v_model is null then
    return jsonb_build_object('today', v_today, 'model_code', null, 'period_start', null,
      'period_end', null, 'generated_at', null, 'expired', false, 'items', '[]'::jsonb);
  end if;

  select count(*), coalesce(bool_or(w.is_shared), false) into v_wh, v_shared
    from ebim.weekly_forecast_warehouses(p_store_id) w;

  with prevista as (
    select f.product_id, f.forecast_quantity,
           f.forecast_quantity * greatest(v_end - v_today + 1, 0) / 7.0 as remaining
      from public.demand_forecasts f
     where f.store_id = p_store_id and f.organization_id = v_org and f.company_id = v_company
       and f.model_code = v_model and f.period_start = v_start and f.period_end = v_end
       and f.variant_id is null and f.territory_id is null
  ),
  ventas as (
    select i.product_id,
           coalesce(sum(i.base_quantity) filter (where o.placed_at >= now() - interval '30 days'), 0) as sold_30
      from public.orders o
      join public.order_items i on i.order_id = o.id
     where o.store_id = p_store_id and o.organization_id = v_org and o.company_id = v_company
       and o.status <> 'cancelled'
       and o.placed_at >= now() - interval '56 days'
       and i.product_id is not null and i.variant_id is null
     group by i.product_id
  ),
  stock as (
    select l.product_id,
           sum(l.available_qty) as available,
           sum(greatest(l.available_qty - l.safety_stock, 0)) as sellable,
           bool_or(w.source = 'erp' and w.stale_after is not null
                   and l.synced_at < now() - w.stale_after) as stale
      from public.inventory_levels l
      join ebim.weekly_forecast_warehouses(p_store_id) w on w.warehouse_id = l.warehouse_id
     where l.variant_id is null and l.organization_id = v_org and l.company_id = v_company
     group by l.product_id
  ),
  filas as (
    select p.id as product_id, p.sku, p.name,
           f.forecast_quantity, f.remaining,
           s.available, s.sellable,
           case when v.sold_30 > 0 then greatest(s.available, 0) / (v.sold_30 / 30.0) end as cover_days,
           case
             when exists (select 1 from public.bundle_items b where b.component_product_id = p.id)
               then 'kit_component'
             when f.product_id is null then 'no_history'
             when v_today > v_end      then 'expired'
             when v_wh = 0             then 'no_warehouse'
             when v_shared             then 'shared_warehouse'
             when s.product_id is null then 'no_stock'
             when s.stale              then 'stale_stock'
           end as reason
      from public.products p
      -- Publicado EN ESTA TIENDA (ADR 018): `products.status` ya no dice nada.
      join public.store_products sp
        on sp.product_id = p.id and sp.store_id = p_store_id and sp.status = 'published'
      left join prevista f on f.product_id = p.id
      left join ventas   v on v.product_id = p.id
      left join stock    s on s.product_id = p.id
     where p.organization_id = v_org and p.company_id = v_company
       and p.kind = 'simple'
       and (f.product_id is not null or v.product_id is not null)
  ),
  estados as (
    select x.*,
           case when x.reason is not null then 'insufficient'
                when x.sellable <= 0 or x.sellable < x.remaining then 'review'
                else 'ok' end as status
      from filas x
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'product_id', e.product_id, 'sku', e.sku, 'name', e.name,
           'forecast', round(e.forecast_quantity, 1),
           'remaining', round(e.remaining, 1),
           -- Con existencia no fiable no se enseña una cifra que parezca buena.
           'sellable',   case when e.reason in ('no_stock', 'stale_stock', 'shared_warehouse', 'no_warehouse')
                              then null else round(e.sellable, 1) end,
           'cover_days', case when e.reason in ('no_stock', 'stale_stock', 'shared_warehouse', 'no_warehouse')
                              then null else round(e.cover_days, 1) end,
           'status', e.status, 'reason', e.reason)
         order by case e.status when 'review' then 0 when 'insufficient' then 1 else 2 end,
                  coalesce(e.sellable, 0) - coalesce(e.remaining, 0), e.name, e.product_id), '[]'::jsonb)
    into v_items
    from estados e;

  return jsonb_build_object(
    'today', v_today, 'model_code', v_model, 'period_start', v_start, 'period_end', v_end,
    'generated_at', v_at, 'expired', v_today > v_end, 'items', v_items);
end;
$fn$;

revoke execute on function public.planning_weekly_review(uuid) from public, anon;
grant  execute on function public.planning_weekly_review(uuid) to authenticated, service_role;

comment on function public.planning_weekly_review(uuid) is
  'Prevision semanal vigente de la tienda frente a su existencia: review | insufficient | ok. Security invoker; owner, admin y orders; modulo planning.demand.';
