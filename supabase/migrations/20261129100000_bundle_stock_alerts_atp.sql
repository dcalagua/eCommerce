-- =============================================================================
-- 2026-11-29 · P1-2 de la auditoría: las alertas de kits usan la disponibilidad
-- de la TIENDA (`ebim.atp`), la misma que el backoffice y la vitrina.
--
-- La vista de 20261118120000 calculaba los kits por KIT y no por tienda:
-- sumaba `available_qty` de todas las filas de inventario del componente y
-- dividía por `bi.quantity`. Resultado (reproducido en PGlite):
--   · Caja x 12: 30 uds → la vista contaba 30 kits; la tienda arma 2 → sin alerta.
--   · Almacén que NO abastece la tienda: sumaba su existencia → sin alerta.
--   · Colchón: no lo descontaba → sin alerta.
--   · Tienda sin almacenes: no hay filas de inventario → 0 kits → alerta FALSA.
--
-- Contrato intacto: mismo nombre, mismas 14 columnas y tipos, `security_invoker`,
-- mismos grants y el mismo umbral inclusivo (≤ 5). El frontend no cambia.
--
-- Por qué una función de filas y no `ebim.atp` dentro de la vista:
--   · `authenticated` NO puede ejecutar `ebim.atp`, `ebim.expand_stock_lines` ni
--     `ebim.serving_warehouses`, y la vista corre con sus permisos. Darle ese
--     permiso ampliaría su superficie: no se hace.
--   · `expand_stock_lines` LANZA ante un kit mal configurado; dentro de una vista,
--     un kit roto tumbaría las alertas de todo el tenant.
--
-- Costo: la vista recorre `public.stores` (con la RLS de quien consulta) y llama
-- a la función por tienda con LATERAL. Así `where store_id = X` —lo que pide la
-- pantalla— se empuja a `stores` y solo se calcula ESA tienda. Con la función
-- calculando todas las tiendas, una tienda de 20 × 50 kits tardaba 4,6 s en
-- PGlite; ver la medición en docs/STATE.md.
--
-- Quién ve qué (igual que la vista anterior, comprobado en PGlite antes y después):
--   · `authenticated`: solo sociedades donde `ebim.can_access` (la misma
--     comprobación que las policies de las tablas de abajo).
--   · `service_role` y cualquier rol que salte la RLS (`postgres`): todas las
--     sociedades, exactamente lo que veían antes en una vista `security_invoker`.
--   · `anon`: nada (sin SELECT sobre la vista ni EXECUTE sobre la función).
--
-- Cómo se reconoce al servidor DENTRO de un SECURITY DEFINER (lo delicado):
--   · `current_user` NO sirve: aquí es el dueño de la función, que lo ve todo.
--   · `current_setting('role')` SOLO vale si alguien hizo `SET ROLE` —lo que
--     hace PostgREST en cada petición—. En una CONEXIÓN directa como
--     `service_role` o `postgres` (psql, el editor SQL, el pooler, pg_cron, un
--     cliente de Postgres dentro de una Edge Function) nadie hace `SET ROLE` y
--     el GUC devuelve `none`: el servidor se habría quedado SIN FILAS y en
--     silencio. El rol efectivo es entonces `session_user`.
--   · La prueba final no es el nombre del rol sino el privilegio: «servidor» es
--     quien habría saltado la RLS, que es la razón por la que la vista anterior
--     le mostraba todo. Y eso es EXACTAMENTE el atributo PROPIO del rol
--     (`rolbypassrls`/`rolsuper`), lo mismo que mira `has_bypassrls_privilege`
--     de Postgres.
--   · Los ATRIBUTOS de rol NO SE HEREDAN: un rol miembro de `service_role`
--     hereda sus grants (tablas, funciones, esquemas) pero no su `bypassrls`,
--     así que la vista anterior le aplicaba RLS. Por eso aquí NO se mira la
--     membresía (`pg_has_role`): concederle «servidor» por ser miembro le daría
--     TODAS las sociedades donde antes solo veía las de sus policies. La
--     membresía no amplía nada y el atributo no se puede falsear: `SET ROLE` a
--     un rol del que no eres miembro falla, y `anon`/`authenticated` no tienen
--     ninguno de los dos atributos.
-- =============================================================================

create or replace function ebim.bundle_stock_alert_rows(p_store_id uuid)
returns table (
  organization_id    uuid,
  company_id         uuid,
  store_id           uuid,
  warehouse_id       uuid,
  warehouse_code     text,
  product_id         uuid,
  variant_id         uuid,
  sku                text,
  name               text,
  kind               text,
  available_qty      numeric,
  reorder_point      numeric,
  synced_at          timestamptz,
  limiting_component text
)
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  -- Rol EFECTIVO del llamador: el de `SET ROLE` si lo hubo (PostgREST), y si no
  -- —conexión directa— el de la sesión. Ver la cabecera.
  v_role     text;
  -- Servidor = el que habría saltado la RLS en la vista anterior.
  v_server   boolean;
  v_kit      record;
  v_atp      jsonb;
  v_kits     numeric;
  v_limit    text;
begin
  -- `session_user` es palabra reservada, no una función: no se cualifica (y por
  -- eso el `search_path = ''` no le afecta).
  v_role := coalesce(
              nullif(pg_catalog.current_setting('role', true), 'none'),
              session_user::text);
  -- Atributo PROPIO del rol, nunca heredado: ser miembro de `service_role` no
  -- da `bypassrls` y la vista anterior le aplicaba RLS. Ver la cabecera.
  v_server := exists (
                select 1
                from pg_catalog.pg_roles r
                where r.rolname = v_role::name
                  and (r.rolsuper or r.rolbypassrls));

  for v_kit in
    select b.organization_id, b.company_id, sp.store_id, b.id, b.sku, b.name
    from public.store_products sp
    join public.stores   s on s.id = sp.store_id and s.status = 'active'
    -- UNA tienda por llamada: la vista la pasa desde `public.stores`.
    join public.products b on b.id = sp.product_id and b.kind = 'bundle'
    -- Desde la fecha EFECTIVA de publicación, igual que la vitrina.
    where sp.store_id = p_store_id
      and sp.status = 'published'
      and sp.published_at is not null
      and sp.published_at <= now()
      -- Autorización explícita: la función es SECURITY DEFINER.
      and (v_server or ebim.can_access(b.organization_id, b.company_id))
      -- Las guardas de `ebim.store_bundle_is_available`: un kit que `ebim.atp`
      -- no puede evaluar no entra (y no tumba a los demás).
      and exists (select 1 from public.bundle_items bi where bi.bundle_product_id = b.id)
      and not exists (
        select 1
        from public.bundle_items bi
        left join public.product_uoms pu
          on pu.product_id = bi.component_product_id and pu.uom_id = bi.uom_id
        where bi.bundle_product_id = b.id
          and bi.uom_id is not null
          and pu.factor is null)
  loop
    begin
      -- La cantidad es la del kit COMPLETO en esa tienda: la referencia.
      v_atp := ebim.atp(v_kit.store_id, v_kit.id, null);

      -- ERP vencido: el componente ya tiene su aviso `stale` en
      -- `inventory_alerts`. Bajo pedido: se vende igual. Ninguno es «casi agotado».
      if coalesce((v_atp ->> 'unknown')::boolean, false)
         or coalesce((v_atp ->> 'backorder')::boolean, false) then
        continue;
      end if;

      v_kits := coalesce((v_atp ->> 'available')::numeric, 0);
      if v_kits > 5 then
        continue;
      end if;

      -- El componente que limita: el que deja armar menos con la MISMA cuenta
      -- que usa `ebim.atp` para el kit (receta × factor de su unidad).
      select coalesce(pv.name, p.name) into v_limit
      from ebim.expand_stock_lines(v_kit.store_id, v_kit.id, null, 1) l
      join public.products p on p.id = l.product_id
      left join public.product_variants pv on pv.id = l.variant_id
      where l.quantity > 0
      order by floor(coalesce((ebim.atp(v_kit.store_id, l.product_id, l.variant_id) ->> 'available')::numeric, 0)
                     / l.quantity),
               coalesce(pv.name, p.name)
      limit 1;

      organization_id    := v_kit.organization_id;
      company_id         := v_kit.company_id;
      store_id           := v_kit.store_id;
      warehouse_id       := null;
      warehouse_code     := null;
      product_id         := v_kit.id;
      variant_id         := null;
      sku                := v_kit.sku;
      name               := v_kit.name;
      kind               := 'bundle_low';
      available_qty      := v_kits;
      reorder_point      := 5;
      synced_at          := null;
      limiting_component := v_limit;
      return next;
    exception when sqlstate '22023' then
      -- Un kit que aun así no se puede evaluar (receta cambiada a mitad de la
      -- consulta, datos inconsistentes) no oculta las alertas de los demás.
      continue;
    end;
  end loop;
end;
$fn$;

revoke all on function ebim.bundle_stock_alert_rows(uuid) from public, anon;
grant execute on function ebim.bundle_stock_alert_rows(uuid) to authenticated, service_role;

comment on function ebim.bundle_stock_alert_rows(uuid) is
  'Filas de bundle_stock_alerts: kits publicados con ATP de la tienda ≤ 5 (ebim.atp). Autoriza por ebim.can_access sobre el rol efectivo del llamador (SET ROLE de PostgREST o session_user en conexión directa); ve todas las sociedades solo quien habría saltado la RLS por atributo propio (rolbypassrls/rolsuper: service_role, postgres), nunca por membresía.';

-- La vista conserva nombre, columnas, tipos, security_invoker y grants.
-- `store_id` sale de `stores.id` para que el filtro por tienda se empuje.
create or replace view public.bundle_stock_alerts
with (security_invoker = on) as
select r.organization_id, r.company_id, s.id as store_id,
       r.warehouse_id, r.warehouse_code,
       r.product_id, r.variant_id,
       r.sku, r.name,
       r.kind,
       r.available_qty, r.reorder_point,
       r.synced_at,
       r.limiting_component
  from public.stores s
  cross join lateral ebim.bundle_stock_alert_rows(s.id) r;

revoke all on public.bundle_stock_alerts from public, anon;
grant select on public.bundle_stock_alerts to authenticated, service_role;

comment on view public.bundle_stock_alerts is
  'Kits casi agotados POR TIENDA (ATP de ebim.atp ≤ 5) con el componente que limita. Mismo contrato que 20261118120000.';
