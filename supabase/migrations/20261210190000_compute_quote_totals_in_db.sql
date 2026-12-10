-- ===========================================================================
-- Los totales de una cotización los calcula la base (EBIM-STD-FE-001 · F-10).
--
-- Hasta hoy el backoffice calculaba en el navegador el total de cada línea, su
-- impuesto y los totales de la cabecera, y los guardaba con dos escrituras
-- (PostgREST no da transacción). Una cifra que el cliente recibe no puede
-- depender de la aritmética de punto flotante de un navegador ni de que la
-- segunda escritura llegue.
--
-- Qué cambia, sin cambiar ningún resultado de los caminos que ya calculaban en
-- el servidor (request_quote, quote_create_from_draft, la IA):
--
-- 1. Al INSERTAR una línea sin `line_total`, la base lo calcula
--    (cantidad × precio, redondeo a céntimos); con `tax_rate` y sin
--    `tax_amount`, también el impuesto. Si el que inserta ya trae los valores
--    —el RPC de IA guarda el neto cuando el precio incluye IGV— se respetan.
-- 2. La cabecera (`subtotal`, `tax_total`, `grand_total`) se recalcula en la
--    MISMA transacción tras cada alta, cambio o baja de línea: suma de
--    `line_total` y de `tax_amount` tal como quedaron guardados. Es la misma
--    regla que ya usaban el navegador y los RPC de solicitud, así que los
--    números no cambian; deja de poder quedar desfasada.
-- 3. Añadir una línea y cambiarle el precio (contrapropuesta) pasan a RPC,
--    `quote_item_add` y `quote_item_reprice`: línea e impuesto (con la tasa
--    guardada) se calculan aquí, y el tenant sale de la cotización.
-- ===========================================================================

-- 1 · Total de línea cuando no viene ---------------------------------------
create or replace function ebim.quote_items_fill_line()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if new.line_total is null then
    new.line_total := round(new.quantity * round(new.unit_price, 2), 2);
  end if;
  if new.tax_amount is null and new.tax_rate is not null then
    new.tax_amount := round(new.line_total * new.tax_rate, 2);
  end if;
  return new;
end;
$fn$;

drop trigger if exists quote_items_fill_line on public.quote_items;
create trigger quote_items_fill_line
  before insert on public.quote_items
  for each row execute function ebim.quote_items_fill_line();

-- 2 · Cabecera = suma de líneas --------------------------------------------
-- SECURITY DEFINER a propósito y acotado: solo escribe los tres totales de la
-- cotización a la que pertenece la línea que YA pasó la RLS de `quote_items`.
-- Sin definer, un rol que puede escribir líneas pero no la cabecera (el RPC de
-- solicitud del comprador) fallaría al guardar. Una función que devuelve
-- `trigger` no se puede llamar por RPC; igual se le quita EXECUTE a todos.
create or replace function ebim.quote_items_sync_header()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_quote uuid := coalesce(new.quote_id, old.quote_id);
begin
  update public.quotes q
     set subtotal    = t.subtotal,
         tax_total   = t.tax_total,
         grand_total = t.subtotal + t.tax_total
    from (
      select coalesce(sum(i.line_total), 0) as subtotal,
             coalesce(sum(i.tax_amount), 0) as tax_total
        from public.quote_items i
       where i.quote_id = v_quote
    ) t
   where q.id = v_quote
     and (q.subtotal, q.tax_total, q.grand_total)
         is distinct from (t.subtotal, t.tax_total, t.subtotal + t.tax_total);
  -- Si la línea cambió de cotización (no lo hace ninguna pantalla), la de
  -- origen también se pone al día.
  if tg_op = 'UPDATE' and old.quote_id is distinct from new.quote_id then
    update public.quotes q
       set subtotal    = t.subtotal,
           tax_total   = t.tax_total,
           grand_total = t.subtotal + t.tax_total
      from (
        select coalesce(sum(i.line_total), 0) as subtotal,
               coalesce(sum(i.tax_amount), 0) as tax_total
          from public.quote_items i
         where i.quote_id = old.quote_id
      ) t
     where q.id = old.quote_id;
  end if;
  return null;
end;
$fn$;

revoke execute on function ebim.quote_items_sync_header() from public, anon, authenticated;

drop trigger if exists quote_items_sync_header on public.quote_items;
create trigger quote_items_sync_header
  after insert or update of quantity, unit_price, line_total, tax_amount, quote_id or delete
  on public.quote_items
  for each row execute function ebim.quote_items_sync_header();

-- 3 · Contrapropuesta: nuevo precio de una línea ---------------------------
-- SECURITY INVOKER: la RLS de `quote_items` decide quién puede, y el guard de
-- siempre (`quote_items_guard`) rechaza una cotización cerrada.
create or replace function public.quote_item_reprice(p_item_id uuid, p_unit_price numeric)
returns void
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_price numeric := round(p_unit_price, 2);
begin
  if p_item_id is null or p_unit_price is null or p_unit_price < 0 then
    raise exception 'DATOS_INVALIDOS: precio no valido' using errcode = '22023';
  end if;

  update public.quote_items i
     set unit_price = v_price,
         line_total = round(i.quantity * v_price, 2),
         tax_amount = case
                        when i.tax_rate is null then i.tax_amount
                        else round(round(i.quantity * v_price, 2) * i.tax_rate, 2)
                      end
   where i.id = p_item_id;

  if not found then
    raise exception 'NO_ENCONTRADO: esa linea no existe' using errcode = 'P0002';
  end if;
end;
$fn$;

revoke execute on function public.quote_item_reprice(uuid, numeric) from public, anon;
grant  execute on function public.quote_item_reprice(uuid, numeric) to authenticated, service_role;

comment on function public.quote_item_reprice(uuid, numeric) is
  'Contrapropuesta: cambia el precio de una línea y recalcula su total e impuesto (tasa guardada). La cabecera la actualiza el trigger quote_items_sync_header. Security invoker (RLS de quote_items).';

-- 3b · Alta de línea desde el backoffice ------------------------------------
-- La organización y la compañía salen de la COTIZACIÓN (que el llamador solo ve
-- si la RLS se lo permite), no del navegador. El total lo pone el trigger 1.
create or replace function public.quote_item_add(
  p_quote_id   uuid,
  p_product_id uuid,
  p_quantity   numeric,
  p_unit_price numeric,
  p_position   smallint default 0
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_quote public.quotes%rowtype;
  v_id    uuid;
begin
  if p_quote_id is null or p_product_id is null or p_quantity is null or p_quantity <= 0
     or p_unit_price is null or p_unit_price < 0 then
    raise exception 'DATOS_INVALIDOS: linea no valida' using errcode = '22023';
  end if;

  select * into v_quote from public.quotes q where q.id = p_quote_id;
  if not found then
    raise exception 'NO_ENCONTRADO: esa cotizacion no existe' using errcode = 'P0002';
  end if;

  insert into public.quote_items (
    organization_id, company_id, quote_id, product_id, quantity, unit_price, position)
  values (
    v_quote.organization_id, v_quote.company_id, v_quote.id, p_product_id,
    p_quantity, round(p_unit_price, 2), coalesce(p_position, 0))
  returning id into v_id;

  return v_id;
end;
$fn$;

revoke execute on function public.quote_item_add(uuid, uuid, numeric, numeric, smallint) from public, anon;
grant  execute on function public.quote_item_add(uuid, uuid, numeric, numeric, smallint) to authenticated, service_role;

comment on function public.quote_item_add(uuid, uuid, numeric, numeric, smallint) is
  'Añade una línea a una cotización; tenant tomado de la cotización, totales calculados en la base. Security invoker (RLS de quotes y quote_items).';

-- Las cotizaciones ABIERTAS (draft, sent) quedan con la cabecera = suma de sus
-- líneas; solo se tocan las desfasadas (un recálculo del navegador que no
-- llegó). Las cerradas no se reescriben: el cliente ya vio ese documento.
update public.quotes q
   set subtotal    = t.subtotal,
       tax_total   = t.tax_total,
       grand_total = t.subtotal + t.tax_total
  from (
    select i.quote_id,
           coalesce(sum(i.line_total), 0) as subtotal,
           coalesce(sum(i.tax_amount), 0) as tax_total
      from public.quote_items i
     group by i.quote_id
  ) t
 where q.id = t.quote_id
   and q.status in ('draft', 'sent')
   and (q.subtotal, q.tax_total, q.grand_total)
       is distinct from (t.subtotal, t.tax_total, t.subtotal + t.tax_total);
