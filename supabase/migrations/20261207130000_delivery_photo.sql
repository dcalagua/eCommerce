-- =============================================================================
-- Foto de entrega y registro en un solo paso (2026-12-07).
--
-- `pod_evidence` existia desde 20260902160000 sin bucket ni pantalla. Aqui nace
-- el bucket PRIVADO y `public.record_delivery`, que escribe la firma, la foto y
-- el estado del despacho en UNA transaccion: una firma que entra sin su foto no
-- se puede arreglar despues, porque la prueba no se edita.
-- =============================================================================

insert into storage.buckets (id, name, public)
values ('pod-evidence', 'pod-evidence', false)
on conflict (id) do nothing;

-- Quien entrega sube la foto; mismo rol que firma la prueba de entrega.
create or replace function ebim.can_write_pod_object(p_name text)
returns boolean
language sql
stable
set search_path = ''
as $fn$
  select exists (
    select 1
    from public.stores s
    where s.id              = ebim.storage_store(p_name)
      and s.organization_id = ebim.storage_org(p_name)
      and ebim.has_role(s.organization_id, s.company_id,
                        array['owner','admin','orders','sales_rep']::public.app_role[])
      and ebim.has_capability(s.organization_id, s.company_id, 'fulfillment.routing')
  );
$fn$;

revoke execute on function ebim.can_write_pod_object(text) from public;
grant execute on function ebim.can_write_pod_object(text) to authenticated, service_role;

-- Leer y subir. Sin update ni delete: la foto de una entrega tampoco se cambia.
drop policy if exists ebim_objects_select_pod on storage.objects;
create policy ebim_objects_select_pod on storage.objects
  for select to authenticated
  using (bucket_id = 'pod-evidence' and ebim.can_write_pod_object(name));

drop policy if exists ebim_objects_insert_pod on storage.objects;
create policy ebim_objects_insert_pod on storage.objects
  for insert to authenticated
  with check (bucket_id = 'pod-evidence' and ebim.can_write_pod_object(name));

-- ---------------------------------------------------------------------------
-- SECURITY INVOKER: la RLS de `proof_of_delivery` y `pod_evidence` sigue
-- mandando. El tenant sale del despacho que el usuario puede VER, no del cuerpo.
-- ---------------------------------------------------------------------------
create or replace function public.record_delivery(
  p_fulfillment_id uuid,
  p_stop_id        uuid,
  p_outcome        text,
  p_received_by    text default null,
  p_document_id    text default null,
  p_reason         text default null,
  p_lat            numeric default null,
  p_lng            numeric default null,
  p_photo_path     text default null
)
returns uuid
language plpgsql
set search_path = ''
as $fn$
declare
  v_ful public.fulfillments%rowtype;
  v_id  uuid := gen_random_uuid();
  v_to  text;
begin
  select * into v_ful from public.fulfillments f where f.id = p_fulfillment_id;
  if not found then
    raise exception 'ENTREGA_NO_ENCONTRADA: no hay ninguna entrega con ese identificador'
      using errcode = '22023';
  end if;

  -- Dos telefonos firmando a la vez: la segunda firma espera y se rechaza.
  perform pg_advisory_xact_lock(hashtextextended('pod:' || p_fulfillment_id::text, 0));
  if exists (select 1 from public.proof_of_delivery p
             where p.fulfillment_id = p_fulfillment_id and p.outcome = 'delivered') then
    raise exception 'ENTREGA_YA_FIRMADA: esta entrega ya se registro' using errcode = '23505';
  end if;

  if p_stop_id is not null and not exists (
    select 1 from public.delivery_plan_stops s
    where s.id = p_stop_id and s.fulfillment_id = p_fulfillment_id
  ) then
    raise exception 'PARADA_NO_VALIDA: la parada no es de esta entrega' using errcode = '22023';
  end if;

  if p_photo_path is not null and (
    char_length(p_photo_path) > 400
    or position(v_ful.organization_id::text || '/' || v_ful.store_id::text || '/'
                || v_ful.id::text || '/' in p_photo_path) <> 1
  ) then
    raise exception 'EVIDENCIA_RUTA_INVALIDA: la foto no es de esta entrega' using errcode = '42501';
  end if;

  insert into public.proof_of_delivery (
    id, organization_id, company_id, fulfillment_id, stop_id, outcome,
    received_by, document_id, reason, geo_lat, geo_lng, recorded_by
  ) values (
    v_id, v_ful.organization_id, v_ful.company_id, v_ful.id, p_stop_id,
    p_outcome::public.pod_outcome,
    nullif(left(btrim(p_received_by), 160), ''), nullif(left(btrim(p_document_id), 40), ''),
    nullif(left(btrim(p_reason), 400), ''), p_lat, p_lng, ebim.user_id()
  );

  if p_photo_path is not null then
    insert into public.pod_evidence (organization_id, company_id, pod_id, storage_path, content_type)
    values (v_ful.organization_id, v_ful.company_id, v_id, p_photo_path, 'image/*');
  end if;

  -- El despacho avanza solo si el paso es legal y quien firma opera pedidos. Una
  -- firma valida no se pierde porque alguien no marco «listo» en el almacen.
  v_to := case p_outcome when 'delivered' then 'delivered'
                         when 'refused'   then 'failed'
                         when 'not_found' then 'failed' end;
  if v_to is not null
     and v_to = any (ebim.fulfillment_allowed_next(v_ful.state))
     and ebim.has_role(v_ful.organization_id, v_ful.company_id,
                       array['owner','admin','orders']::public.app_role[])
  then
    begin
      perform public.fulfillment_transition(v_ful.id, v_to, p_reason);
    exception when others then
      -- Regla de la tienda que lo frena (p. ej. PAGO_PENDIENTE en contraentrega):
      -- el estado se mueve luego desde Entregas, la prueba ya quedo.
      raise warning 'record_delivery: el despacho % no avanzo (%)', v_ful.id, sqlerrm;
    end;
  end if;

  return v_id;
end;
$fn$;

revoke execute on function
  public.record_delivery(uuid, uuid, text, text, text, text, numeric, numeric, text)
from public, anon;
grant execute on function
  public.record_delivery(uuid, uuid, text, text, text, text, numeric, numeric, text)
to authenticated;

comment on function public.record_delivery(uuid, uuid, text, text, text, text, numeric, numeric, text) is
  'Firma, foto y estado de la entrega en una transaccion. Invoker: manda la RLS.';
