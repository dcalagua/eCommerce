-- Reparto por distrito de JCH Llantas, para la DEMO. Se puede repetir.
-- Las tarifas son de EJEMPLO, en la moneda de la tienda: JCH tiene que dar las suyas.
-- Requiere 20261207110000_delivery_districts.sql. No se ha ejecutado en ningún ambiente.
begin;

create temp table jch on commit drop as
  select id as store_id, organization_id, company_id, currency from public.stores where slug = 'jch-llantas';
do $$ begin
  if (select count(*) from jch) <> 1 then raise exception 'No existe la tienda jch-llantas'; end if;
end $$;

insert into public.delivery_zones (organization_id, company_id, store_id, code, name, country, regions, districts, priority)
select j.organization_id, j.company_id, j.store_id, z.code, z.name, 'PE', z.regions, z.districts, z.priority
from jch j cross join (values
  ('lima-cerca', 'Lima cercana', array['Lima'],
   array['La Victoria','San Luis','San Borja','Surquillo','Lince','Cercado de Lima','Breña','Jesús María'], 10),
  ('lima-media', 'Lima media', array['Lima'],
   array['Miraflores','San Isidro','Santiago de Surco','Barranco','Magdalena del Mar','Pueblo Libre','San Miguel',
         'Ate','Santa Anita','El Agustino','La Molina','Rímac','Los Olivos','San Martín de Porres','Independencia'], 20),
  ('provincia', 'Provincias', array[]::text[], array[]::text[], 90)
) as z (code, name, regions, districts, priority)
on conflict (store_id, code) do nothing;

insert into public.delivery_methods (organization_id, company_id, store_id, code, strategy, display_name,
  description, lead_time_min_days, lead_time_max_days, business_days, asks_agency, is_active, position)
select j.organization_id, j.company_id, j.store_id, m.code, m.strategy::public.delivery_strategy, m.name,
  m.description, m.lo, m.hi, true, m.agency, true, m.pos
from jch j cross join (values
  ('reparto-lima', 'local_delivery', 'Reparto JCH en Lima', 'Con nuestro transporte', 1, 2, false, 10),
  ('agencia', 'ship', 'Envío a provincia por agencia', 'Tú eliges la agencia', 2, 5, true, 20)
) as m (code, strategy, name, description, lo, hi, agency, pos)
on conflict (store_id, code) do nothing;

insert into public.delivery_rates (organization_id, company_id, store_id, delivery_method_id, zone_id, currency, base_amount, per_weight_amount)
select j.organization_id, j.company_id, j.store_id, m.id, z.id, j.currency, r.base, r.per_kg
from jch j cross join (values
  ('reparto-lima', 'lima-cerca', 3.00, 0.05),
  ('reparto-lima', 'lima-media', 5.00, 0.08),
  ('agencia', 'provincia', 4.00, 0.10)
) as r (method, zone, base, per_kg)
join public.delivery_methods m on m.store_id = j.store_id and m.code = r.method
join public.delivery_zones z on z.store_id = j.store_id and z.code = r.zone
where not exists (select 1 from public.delivery_rates x where x.delivery_method_id = m.id and x.zone_id = z.id);

commit;
