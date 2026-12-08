-- =============================================================================
-- `planning_weekly_review` superaba el tiempo límite (57014) con un usuario real.
--
-- La política `demand_forecasts_write_admin` es FOR ALL: también al LEER evalúa
-- `ebim.has_capability` fila por fila (~9 ms cada una, medido en QAS). Sin
-- MATERIALIZED, el planificador releía la previsión entera por cada producto:
-- 34 productos = 10 s; leyéndola una vez, 0,3 s.
--
-- Además la última corrida se busca solo en los 28 días anteriores: sin cota, cada
-- corrida guardada haría más lenta la pantalla. Una más antigua es «sin previsión».
--
-- Mismo contrato, mismos permisos. La RLS de la tabla no se toca aquí.
-- =============================================================================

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
     and f.period_start between v_today - 28 and v_today
   order by f.generated_at desc, f.period_start desc, f.model_code
   limit 1;

  if v_model is null then
    return jsonb_build_object('today', v_today, 'model_code', null, 'period_start', null,
      'period_end', null, 'generated_at', null, 'expired', false, 'items', '[]'::jsonb);
  end if;

  select count(*), coalesce(bool_or(w.is_shared), false) into v_wh, v_shared
    from ebim.weekly_forecast_warehouses(p_store_id) w;

  with prevista as materialized (
    select f.product_id, f.forecast_quantity,
           f.forecast_quantity * greatest(v_end - v_today + 1, 0) / 7.0 as remaining
      from public.demand_forecasts f
     where f.store_id = p_store_id and f.organization_id = v_org and f.company_id = v_company
       and f.model_code = v_model and f.period_start = v_start and f.period_end = v_end
       and f.variant_id is null and f.territory_id is null
  ),
  ventas as materialized (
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
  stock as materialized (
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
