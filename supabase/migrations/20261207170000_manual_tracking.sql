-- =============================================================================
-- La guia del courier escrita a mano (2026-12-07).
--
-- Con un courier sin integracion no habia donde anotar el numero de guia: solo lo
-- escribian el adaptador y la API. El comprador ya lo ve en su pedido.
-- Un envio con operador INTEGRADO no se toca: ahi la guia es la que dio el.
-- =============================================================================
create or replace function public.shipment_set_tracking(
  p_shipment_id uuid, p_tracking_number text, p_tracking_url text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_ship  public.shipments%rowtype;
  v_order public.orders%rowtype;
  v_number text := nullif(btrim(coalesce(p_tracking_number, '')), '');
  v_url    text := nullif(btrim(coalesce(p_tracking_url, '')), '');
begin
  select * into v_ship from public.shipments s where s.id = p_shipment_id for update;
  if not found then
    raise exception 'ENVIO_NO_ENCONTRADO: no hay ningun envio con ese identificador' using errcode = '22023';
  end if;
  select o.* into v_order
  from public.fulfillments f join public.orders o on o.id = f.order_id
  where f.id = v_ship.fulfillment_id;
  perform ebim.assert_order_operator(v_order);

  if v_ship.provider_code is not null then
    raise exception 'ENVIO_INTEGRADO: la guia de este envio la pone su operador' using errcode = '22023';
  end if;
  if v_number is null or (v_url is not null and v_url !~* '^https://[^[:space:]]+$') then
    raise exception 'GUIA_INVALIDA: revisa la guia y su enlace' using errcode = '22023';
  end if;
  update public.shipments s set tracking_number = v_number, tracking_url = v_url where s.id = v_ship.id;
end;
$fn$;

revoke execute on function public.shipment_set_tracking(uuid, text, text) from public, anon, authenticated;
grant execute on function public.shipment_set_tracking(uuid, text, text) to authenticated;
