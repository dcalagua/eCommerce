-- =============================================================================
-- Dolares de referencia, cobro en soles (2026-12-07).
--
-- La tienda VENDE en soles: precio, carrito, pedido, cobro y comprobante ya usan
-- la moneda de la tienda y no cambian. El dolar solo se muestra, con el tipo de
-- cambio que escribe el comercio: dolares = soles / tipo de cambio.
--
-- No hace falta guardar el precio en dolares: con un tipo de cambio de 1 o mas,
-- dividir el precio en soles y redondear a centavos devuelve el dolar exacto del
-- que salio, asi que cambiar el tipo de cambio no acumula redondeos.
-- =============================================================================
create table if not exists public.store_reference_rates (
  store_id        uuid          primary key,
  organization_id uuid          not null,
  company_id      uuid          not null,
  currency        char(3)       not null default 'USD' references public.currencies (code) on delete restrict,
  -- Soles por un dolar.
  rate            numeric(8,4)  not null,
  created_at      timestamptz   not null default now(),
  updated_at      timestamptz   not null default now(),
  constraint store_reference_rates_rate check (rate >= 1 and rate <= 100),
  constraint store_reference_rates_store_fk foreign key (store_id, organization_id, company_id)
    references public.stores (id, organization_id, company_id) on delete cascade
);
create index if not exists store_reference_rates_tenant_idx on public.store_reference_rates (organization_id, company_id);

drop trigger if exists store_reference_rates_set_updated_at on public.store_reference_rates;
create trigger store_reference_rates_set_updated_at
  before update on public.store_reference_rates
  for each row execute function ebim.set_updated_at();

alter table public.store_reference_rates enable row level security;
alter table public.store_reference_rates force  row level security;
revoke all on public.store_reference_rates from public, anon, authenticated;
-- Se escribe solo con `set_reference_rate`: cambiarlo mueve los precios.
grant select on public.store_reference_rates to authenticated;
grant all on public.store_reference_rates to service_role;

drop policy if exists store_reference_rates_select_member on public.store_reference_rates;
create policy store_reference_rates_select_member on public.store_reference_rates
  for select to authenticated
  using (organization_id = (select ebim.org_id()) and company_id = any ((select ebim.member_companies())::uuid[]));

comment on table public.store_reference_rates is
  'Tipo de cambio con que una tienda en soles muestra el precio en dolares, solo como referencia.';

-- ---------------------------------------------------------------------------
-- Lo que lee la vitrina: el tipo de cambio de una tienda ABIERTA.
-- ---------------------------------------------------------------------------
create or replace function public.store_reference_rate(p_store_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select jsonb_build_object('currency', r.currency, 'rate', r.rate::text)
  from public.store_reference_rates r
  join public.stores s on s.id = r.store_id
  where s.slug = p_store_slug and s.status = 'active' and s.currency <> r.currency
$fn$;
revoke execute on function public.store_reference_rate(text) from public, anon, authenticated;
grant execute on function public.store_reference_rate(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Poner, cambiar o quitar (null) el tipo de cambio.
--
--  · Tienda en DOLARES: se pasa a soles. Todos sus importes se multiplican.
--  · Tienda en soles que ya lo tenia: los precios se recalculan desde su dolar.
--    Los minimos de promociones y el envio se quedan: ya son de soles.
--  · Tienda en soles que no lo tenia: solo empieza a mostrar el dolar.
-- ---------------------------------------------------------------------------
create or replace function public.set_reference_rate(p_store_id uuid, p_rate numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_store public.stores%rowtype;
  v_old   numeric;
  v_rate  numeric := round(p_rate, 4);
  v_switch boolean;
begin
  select * into v_store from public.stores s where s.id = p_store_id for update;
  if not found
     or not ebim.has_role(v_store.organization_id, v_store.company_id, array['owner','admin']::public.app_role[]) then
    raise exception 'NO_AUTORIZADO: no puedes cambiar el tipo de cambio de esta tienda' using errcode = '42501';
  end if;

  if v_rate is null then
    delete from public.store_reference_rates r where r.store_id = v_store.id;
    return;
  end if;
  if v_rate < 1 or v_rate > 100 then
    raise exception 'TIPO_CAMBIO_INVALIDO: va de 1 a 100 soles por dolar' using errcode = '22023';
  end if;
  if v_store.currency not in ('PEN', 'USD') then
    raise exception 'MONEDA_NO_ADMITIDA: la tienda tiene que vender en soles o en dolares' using errcode = '22023';
  end if;

  v_switch := v_store.currency = 'USD';
  if v_switch then
    -- Con pedidos, cotizaciones o tarjetas de regalo en dolares, cambiar la moneda
    -- dejaria saldos que ya nadie puede cuadrar.
    if exists (select 1 from public.orders o where o.store_id = v_store.id)
       or exists (select 1 from public.quotes q where q.store_id = v_store.id)
       or exists (select 1 from public.gift_cards g where g.store_id = v_store.id) then
      raise exception 'TIENDA_CON_MOVIMIENTOS: ya tiene pedidos, cotizaciones o tarjetas de regalo en dolares'
        using errcode = '22023';
    end if;
    update public.stores s set currency = 'PEN' where s.id = v_store.id;
  else
    select r.rate into v_old from public.store_reference_rates r where r.store_id = v_store.id;
  end if;

  if v_switch or (v_old is not null and v_old <> v_rate) then
    update public.store_products x
       set price = round(round(x.price / coalesce(v_old, 1), 2) * v_rate, 2),
           compare_at_price = round(round(x.compare_at_price / coalesce(v_old, 1), 2) * v_rate, 2),
           currency = 'PEN'
     where x.store_id = v_store.id and x.currency = v_store.currency;
    update public.store_price_overrides x
       set price = round(round(x.price / coalesce(v_old, 1), 2) * v_rate, 2),
           compare_at_price = round(round(x.compare_at_price / coalesce(v_old, 1), 2) * v_rate, 2)
     where x.store_id = v_store.id;
    update public.price_list_items x
       set unit_price = round(round(x.unit_price / coalesce(v_old, 1), 2) * v_rate, 2),
           compare_at_price = round(round(x.compare_at_price / coalesce(v_old, 1), 2) * v_rate, 2)
      from public.price_lists l
     where l.id = x.price_list_id and l.store_id = v_store.id and l.currency = v_store.currency;
  end if;

  if v_switch then
    update public.price_lists l set currency = 'PEN' where l.store_id = v_store.id and l.currency = 'USD';
    update public.promotions p
       set value_amount = round(p.value_amount * v_rate, 2),
           max_discount_amount = round(p.max_discount_amount * v_rate, 2),
           min_subtotal = round(p.min_subtotal * v_rate, 2)
     where p.store_id = v_store.id
       and (p.value_amount is not null or p.max_discount_amount is not null or p.min_subtotal is not null);
    update public.promotion_tiers t
       set discount_amount = round(t.discount_amount * v_rate, 2)
      from public.promotions p
     where p.id = t.promotion_id and p.store_id = v_store.id and t.discount_amount is not null;
    update public.delivery_rates d
       set base_amount = round(d.base_amount * v_rate, 2),
           per_item_amount = round(d.per_item_amount * v_rate, 2),
           per_weight_amount = round(d.per_weight_amount * v_rate, 2),
           free_over_subtotal = round(d.free_over_subtotal * v_rate, 2),
           min_subtotal = round(d.min_subtotal * v_rate, 2),
           max_subtotal = round(d.max_subtotal * v_rate, 2),
           currency = 'PEN'
     where d.store_id = v_store.id and d.currency = 'USD';
    update public.carts c set currency = 'PEN' where c.store_id = v_store.id and c.status = 'active';
    update public.cart_items i
       set unit_price_snapshot = round(i.unit_price_snapshot * v_rate, 2), currency_snapshot = 'PEN'
      from public.carts c
     where c.id = i.cart_id and c.store_id = v_store.id and c.status = 'active' and i.currency_snapshot = 'USD';
    insert into public.tenant_currencies (organization_id, company_id, currency)
    values (v_store.organization_id, v_store.company_id, 'PEN')
    on conflict do nothing;
  end if;

  insert into public.store_reference_rates (store_id, organization_id, company_id, rate)
  values (v_store.id, v_store.organization_id, v_store.company_id, v_rate)
  on conflict (store_id) do update set rate = excluded.rate;
end;
$fn$;
revoke execute on function public.set_reference_rate(uuid, numeric) from public, anon, authenticated;
grant execute on function public.set_reference_rate(uuid, numeric) to authenticated;
