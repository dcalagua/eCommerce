-- Datos de EJEMPLO de JCH Llantas para la demo (QAS). Solo toca la tienda `jch-llantas`.
-- Todo es ficticio: correos `.demo` (el despachador de correo los rechaza), telefonos `000` y pedidos
-- con la etiqueta `demo`. No se puede correr dos veces: se detiene si ya hay pedidos con esa etiqueta.
-- No activa metodos de envio ni el boletin, y los pedidos programados quedan EN PAUSA (el cron crearia pedidos).
begin;

create temp table j on commit drop as
  select s.id sid, s.organization_id org, s.company_id com, c.id chan
  from public.stores s join public.channels c on c.store_id = s.id and c.is_default
  where s.slug = 'jch-llantas';

do $$ begin
  if (select count(*) from j) <> 1 then raise exception 'No existe la tienda jch-llantas'; end if;
  if exists (select 1 from public.order_tags t join j on j.sid = t.store_id where t.tag = 'demo') then
    raise exception 'Los datos de demo ya estan cargados';
  end if;
end $$;

-- ===== Clientes =====
create temp table cli on commit drop as
select v.*, gen_random_uuid() id, gen_random_uuid() acc, gen_random_uuid() addr,
  '+51 000 000 ' || lpad(n::text, 3, '0') phone,
  case when n <= 8 then 'compras' else 'cliente' end || n || '@clientes-jch.demo' email
from (values
  (1,'company','Transportes Andinos Demo SAC','Rosa Medina','jch-flotas','Av. Nicolás Ayllón 2500','Ate'),
  (2,'company','Logística Costa Demo SAC','Luis Paredes','jch-flotas','Av. Argentina 1800','Cercado de Lima'),
  (3,'company','Taller El Pistón Demo EIRL','Jorge Salas','jch-talleres','Av. Iquitos 900','La Victoria'),
  (4,'company','Lubricentro Surco Demo SAC','Ana Quispe','jch-talleres','Av. Tomás Marsano 2100','Santiago de Surco'),
  (5,'company','Agrícola Valle Verde Demo SAC','Pedro Ruiz','jch-agro-industria','Av. La Molina 1200','La Molina'),
  (6,'company','Contratistas del Sur Demo SAC','Carla Núñez','jch-mineria-construccion','Av. Separadora Industrial 1500','Ate'),
  (7,'company','Distribuidora Rodamás Demo SAC','Mario Torres','jch-distribuidores','Av. Túpac Amaru 1700','Independencia'),
  (8,'company','Buses Interprovinciales Demo SA','Elena Ríos','jch-flotas','Av. 28 de Julio 1900','La Victoria'),
  (9,'person','Carlos Ramírez','Carlos Ramírez','jch-particulares','Av. Arequipa 3500','San Isidro'),
  (10,'person','María Fernández','María Fernández','jch-particulares','Av. Benavides 1500','Miraflores'),
  (11,'person','José Huamán','José Huamán','jch-particulares','Av. La Marina 2000','San Miguel'),
  (12,'person','Lucía Castro','Lucía Castro','jch-particulares','Av. Aviación 2800','San Borja'),
  (13,'person','Diego Vargas','Diego Vargas','jch-particulares','Av. Brasil 1400','Jesús María'),
  (14,'person','Patricia León','Patricia León','jch-particulares','Av. Universitaria 1300','San Miguel')
) v(n,kind,name,contact,seg,line,district);

insert into public.customers (id,organization_id,company_id,kind,code,name,legal_name,email,phone,segment_id,tier,visit_frequency,notes)
select c.id,j.org,j.com,c.kind::public.customer_kind,'DEMO-'||lpad(n::text,2,'0'),c.name,case when n<=8 then c.name end,c.email,c.phone,s.id,
  (case when n<=3 then 'a' when n<=8 then 'b' else 'c' end)::public.customer_tier,
  case when n<=8 then (array['weekly','biweekly','monthly'])[1+n%3]::public.visit_frequency end,'Cliente ficticio de demostración.'
from cli c cross join j left join public.customer_segments s on s.company_id=j.com and s.code=c.seg;

insert into public.customer_addresses (id,organization_id,company_id,customer_id,label,recipient,phone,line1,city,region,country,is_shipping,is_billing,is_default_shipping,is_default_billing)
select addr,org,com,id,'Principal',contact,phone,line||', '||district,'Lima','Lima','PE',true,true,true,true from cli cross join j;
insert into public.customer_contacts (organization_id,company_id,customer_id,name,email,phone,role_title,is_primary)
select org,com,id,contact,email,phone,'Compras',true from cli cross join j where n<=8;
insert into public.business_accounts (id,organization_id,company_id,customer_id,customer_kind,code,name,credit_limit,payment_terms_days,credit_watch_after_days,credit_block_after_days,notes)
select acc,org,com,id,'company','B2B-DEMO-'||n,name,(array[60000,40000,15000,12000,30000,50000,45000,55000])[n],(array[30,30,15,15,45,30,30,30])[n],15,60,'Cuenta ficticia de demostración.' from cli cross join j where n<=8;
insert into public.business_locations (organization_id,company_id,business_account_id,customer_id,code,name,address_id,is_default)
select org,com,acc,id,'PRINCIPAL','Sede principal',addr,true from cli cross join j where n<=8;

-- ===== Productos y almacenes =====
create temp table prod on commit drop as
select p.id,p.sku,p.name,sp.price::numeric(14,2) price,c.slug cat,
  row_number() over(order by p.sku)::int rn,
  row_number() over(partition by c.slug in ('automovil','4x4-suv','runflat') order by md5(p.sku))::int grp_rn,
  c.slug in ('automovil','4x4-suv','runflat') b2c
from j join public.store_products sp on sp.store_id=j.sid and sp.status='published' and sp.price between 100 and 1600
join public.products p on p.id=sp.product_id and p.kind='simple'
join public.categories c on c.id=sp.category_id;

create temp table wh on commit drop as
select * from (values ('LAV',gen_random_uuid()),('ATE',gen_random_uuid())) v(code,id);
insert into public.warehouses (id,organization_id,company_id,code,name,kind,priority,is_default,city,region,country,notes)
select id,org,com,code,case code when 'LAV' then 'Tienda La Victoria' else 'Almacén Ate' end,
 (case code when 'LAV' then 'store' else 'warehouse' end)::public.warehouse_kind,case code when 'LAV' then 10 else 20 end,code='LAV','Lima','Lima','PE','Existencias de demostración.'
from wh cross join j;

-- ===== Pedidos =====
create temp table ord on commit drop as
with b as (
  select i, gen_random_uuid() id, gen_random_uuid() fid, gen_random_uuid() pid,
    least(now()-interval '1 hour', now()-make_interval(secs=>120*86400*power(1-i/60.0,2))-make_interval(mins=>(i*37)%240)) at,
    case when i<=6 and i%2=0 then 13+(i/2)%2 when i%2=0 then 9+(i/2)%4 else 1+(i/2)%8 end cn,
    case when i in (9,22,38,54) then 'cancelled' when i<=46 then 'delivered' when i<=52 then 'in_transit'
         when i=53 then 'packed' when i=55 then 'ready' when i=56 then 'picking' when i=57 then 'allocated' else 'pending' end fstate,
    case when i between 41 and 53 or i=55 then 'local_delivery' when i%5=0 then 'pickup' when i%5=3 then 'ship' else 'local_delivery' end strat,
    (array['transferencia','yape','tarjeta-pos','plin'])[1+i%4] pay,
    case when i in (58,60) then 0.05 else 0 end disc
  from generate_series(1,60) i)
select b.*, 'EC-'||to_char(at at time zone 'America/Lima','YYYYMMDD')||'-'||lpad((s.order_seq+i)::text,5,'0') num,
  case when fstate='cancelled' then 'voided' when i in (49,52,59,60) then 'pending' when i=20 then 'partially_refunded' else 'paid' end pstat,
  least(at+interval '2 hours',now()) paid, least(at+interval '40 hours',now()-interval '10 minutes') done
from b cross join j join public.stores s on s.id=j.sid;
update ord set pay='tarjeta-pos' where i in (49,52);
update ord set done=now()-interval '2 hours' where i in (45,46);
-- La hoja de ayer (41-44) se entrego ayer.
update ord set done=greatest(at+interval '1 hour',now()-interval '1 day') where i between 41 and 44;

create temp table li on commit drop as
select o.i,o.id oid,gen_random_uuid() id,p.id pid,p.sku,p.name,p.price,q.qty,
  round(p.price*q.qty*o.disc,2) disc, round((p.price*q.qty-round(p.price*q.qty*o.disc,2))*0.18,2) tax
from ord o cross join lateral generate_series(1,1+o.i%3) l
cross join lateral (select case when o.cn<=8 then 4+2*((o.i+l)%3) else case when l=1 then 4 else 2 end end qty) q
cross join lateral (select count(*)::int c from prod where b2c=(o.cn>8)) k
join prod p on p.b2c=(o.cn>8) and p.grp_rn=1+((case when o.i%3=0 then o.i%6 else o.i*5 end)+l*7)%k.c;

create temp table tot on commit drop as
select i,sum(price*qty) sub,sum(disc) disc,sum(tax) tax from li group by i;
alter table tot add ship numeric default 0, add total numeric;
update tot set ship=case o.strat when 'local_delivery' then 20 when 'ship' then 35 else 0 end from ord o where o.i=tot.i;
update tot set total=sub+tax+ship-disc;

insert into public.orders (id,organization_id,company_id,store_id,channel_id,order_number,status,payment_status,fulfillment_status,customer_email,customer_name,customer_phone,currency,
  subtotal,tax_total,shipping_total,discount_total,grand_total,shipping_address,shipping_address_snapshot,billing_address,customer_snapshot,placed_at,created_at,paid_at,fulfilled_at,cancelled_at,business_account_id,purchase_order_number,source_channel)
select o.id,j.org,j.com,j.sid,j.chan,o.num,
 (case when fstate='cancelled' then 'cancelled' when fstate='delivered' then 'fulfilled' when pstat='pending' then 'pending' else 'paid' end)::public.order_status,
 pstat::public.payment_status,
 (case fstate when 'cancelled' then 'cancelled' when 'delivered' then 'fulfilled' when 'pending' then 'unfulfilled' else 'in_progress' end)::public.fulfillment_status,
 c.email,c.contact,c.phone,'PEN',t.sub,t.tax,t.ship,t.disc,t.total,a.x,a.x,a.x,
 jsonb_build_object('name',c.contact,'email',c.email,'phone',c.phone,'customer_id',c.id,'customer_name',c.name)||case when c.n<=8 then jsonb_build_object('account_id',c.acc,'account_name',c.name,'account_code','B2B-DEMO-'||c.n) else '{}' end,
 o.at,o.at,case when pstat in('paid','partially_refunded') then o.paid end,case when fstate='delivered' then o.done end,case when fstate='cancelled' then o.paid end,
 case when c.n<=8 then c.acc end,case when c.n<=8 then 'OC-DEMO-'||o.i end,(case when o.i%9=0 then 'backoffice' else 'storefront' end)::public.order_source_channel
from ord o join cli c on c.n=o.cn join tot t on t.i=o.i cross join j
cross join lateral (select jsonb_build_object('address',c.line,'district',c.district,'city',c.district,'region','Lima','country','PE','reference','Dirección de ejemplo')||case when o.strat='ship' then jsonb_build_object('agency','Agencia de ejemplo') else '{}' end x) a
order by o.i;

insert into public.order_items (id,organization_id,company_id,store_id,order_id,product_id,sku,name,unit_price,quantity,uom_factor,price_source,tax_rate,tax_amount,tax_inclusive,discount_amount,discount_snapshot,created_at)
select l.id,org,com,sid,l.oid,l.pid,l.sku,l.name,l.price,l.qty,1,'catalog',0.18,l.tax,false,l.disc,
 case when l.disc>0 then jsonb_build_array(jsonb_build_object('code','cupon-jch5','kind','percentage','label','Cupón JCH5','amount',l.disc::text,'coupon_code','JCH5','promotion_id',(select id from public.promotions where store_id=sid and code='cupon-jch5'))) else '[]' end,o.at
from li l join ord o on o.i=l.i cross join j;

insert into public.promotion_redemptions (organization_id,company_id,store_id,promotion_id,coupon_id,order_id,customer_email,customer_id,discount_amount,currency,redeemed_at)
select j.org,j.com,j.sid,k.promotion_id,k.id,o.id,c.email,c.id,t.disc,'PEN',o.at
from ord o join tot t on t.i=o.i join cli c on c.n=o.cn cross join j join public.coupons k on k.store_id=j.sid and k.code='JCH5' where t.disc>0;
update public.coupons set usage_count=usage_count+2 where store_id=(select sid from j) and code='JCH5';
update public.promotions set usage_count=usage_count+2 where store_id=(select sid from j) and code='cupon-jch5';

-- El historial nace con la fecha de hoy: se lleva a la fecha real y se completan los pasos.
update public.order_events e set created_at=o.at,to_value='pending',payload=e.payload||'{"payment_status":"pending","fulfillment_status":"unfulfilled"}' from ord o where e.order_id=o.id and e.event_type='order.created';
update public.order_status_events e set created_at=o.at,to_status='pending' from ord o where e.order_id=o.id;
insert into public.order_events (organization_id,company_id,store_id,order_id,event_type,axis,from_value,to_value,source,created_at)
select org,com,sid,o.id,e.t,e.ax::public.order_event_axis,e.f,e.v,'backoffice',e.w from ord o cross join j cross join lateral (values
 ('order.payment_status_changed','payment_status','pending','paid',o.paid,pstat in('paid','partially_refunded')),
 ('order.payment_status_changed','payment_status','paid','partially_refunded',o.done+interval '1 day',pstat='partially_refunded'),
 ('order.status_changed','order_status','pending','cancelled',o.paid,fstate='cancelled'),
 ('order.status_changed','order_status','pending','paid',o.paid,pstat in('paid','partially_refunded')),
 ('order.fulfillment_status_changed','fulfillment_status','unfulfilled','fulfilled',o.done,fstate='delivered'),
 ('order.status_changed','order_status','paid','fulfilled',o.done,fstate='delivered')) e(t,ax,f,v,w,ok) where e.ok;
insert into public.order_status_events (organization_id,company_id,store_id,order_id,from_status,to_status,created_at)
select org,com,sid,o.id,e.f::public.order_status,e.v::public.order_status,e.w from ord o cross join j cross join lateral (values
 ('pending','cancelled',o.paid,fstate='cancelled'),('pending','paid',o.paid,pstat in('paid','partially_refunded')),('paid','fulfilled',o.done,fstate='delivered')) e(f,v,w,ok) where e.ok;
insert into public.order_tags (organization_id,company_id,store_id,order_id,tag) select org,com,sid,id,'demo' from ord cross join j;
insert into public.order_notes (organization_id,company_id,store_id,order_id,body)
select org,com,sid,o.id,v.b from (values (48,'El cliente pide que lo llamen 15 minutos antes.'),(49,'Cobrar con POS al entregar.'),(56,'Revisar la fecha de fabricación antes de despachar.'),(59,'Se envió el número de cuenta; falta el abono.')) v(i,b) join ord o on o.i=v.i cross join j;

-- ===== Pagos =====
insert into public.payment_intents (id,organization_id,company_id,store_id,order_id,payment_method_id,currency,amount,amount_authorized,amount_captured,amount_refunded,status,capture_mode,idempotency_key,authorized_at,captured_at,cancelled_at,created_at)
select o.pid,org,com,sid,o.id,m.id,'PEN',t.total,x.cap,x.cap,x.ref,(case when pstat='pending' then 'open' when pstat='voided' then 'cancelled' else 'captured' end)::public.payment_intent_status,'manual','demo-jch-pago-'||o.i,
 case when x.cap>0 then o.paid end,case when x.cap>0 then o.paid end,case when pstat='voided' then o.paid end,o.at
from ord o join tot t on t.i=o.i cross join j join public.payment_methods m on m.store_id=j.sid and m.code=o.pay
cross join lateral (select case when pstat in('paid','partially_refunded') then t.total else 0 end cap,case when o.i=20 then (select price from li where li.i=20 order by sku limit 1) else 0 end ref) x;
insert into public.payments (organization_id,company_id,store_id,payment_intent_id,order_id,amount,amount_refunded,currency,status,captured_at,created_at)
select i.organization_id,i.company_id,i.store_id,i.id,i.order_id,i.amount,i.amount_refunded,'PEN',(case when i.amount_refunded>0 then 'partially_refunded' else 'captured' end)::public.payment_record_status,i.captured_at,i.captured_at
from public.payment_intents i join ord o on o.pid=i.id where i.status='captured';
insert into public.payment_events (organization_id,company_id,store_id,payment_intent_id,payment_id,event_type,source,payload,created_at)
select p.organization_id,p.company_id,p.store_id,p.payment_intent_id,p.id,'payment.captured','operator',jsonb_build_object('to','captured','from','open','amount',p.amount::text),p.captured_at from public.payments p join ord o on o.pid=p.payment_intent_id;
insert into public.refunds (organization_id,company_id,store_id,payment_id,order_id,amount,currency,reason,status,idempotency_key,completed_at,created_at)
select p.organization_id,p.company_id,p.store_id,p.id,p.order_id,p.amount_refunded,'PEN','Devolución de una llanta','succeeded','demo-jch-dev-20',p.captured_at+interval '3 days',p.captured_at+interval '3 days' from public.payments p join ord o on o.pid=p.payment_intent_id where o.i=20;

-- ===== Inventario: recepcion inicial menos lo vendido =====
create temp table niv on commit drop as
select p.id pid,w.code,w.id wid,gen_random_uuid() id,p.rn,
 (case when p.rn%12=0 then 2 when w.code='LAV' then 6+(p.rn*7)%20 else 4+(p.rn*5)%30 end)::numeric qty,
 coalesce((select sum(l.qty) from li l join ord o on o.i=l.i where w.code='LAV' and l.pid=p.id and o.fstate<>'cancelled'),0)::numeric sold
from (select sp.product_id id,row_number() over(order by sp.product_id)::int rn from j join public.store_products sp on sp.store_id=j.sid) p cross join wh w;
insert into public.inventory_levels (id,organization_id,company_id,warehouse_id,store_id,product_id,allow_backorder,on_hand_qty,reorder_point)
select id,org,com,wid,sid,pid,false,qty,8 from niv cross join j;
insert into public.inventory_movements (organization_id,company_id,warehouse_id,store_id,product_id,level_id,kind,quantity,on_hand_after,reason,reference_kind,external_ref,source,occurred_at,created_at)
select org,com,wid,sid,pid,id,'receipt',qty+sold,qty+sold,'Carga inicial de demostración','import','demo-jch:'||id,'local',now()-interval '125 days',now()-interval '125 days' from niv cross join j;
insert into public.inventory_movements (organization_id,company_id,warehouse_id,store_id,product_id,level_id,kind,quantity,on_hand_after,reason,reference_kind,reference_id,source,occurred_at,created_at)
select org,com,n.wid,sid,n.pid,n.id,'issue',-l.qty,n.qty+n.sold-sum(l.qty) over(partition by n.id order by o.at,l.id),'Venta','order',o.id,'local',o.at,o.at
from li l join ord o on o.i=l.i and o.fstate<>'cancelled' join niv n on n.pid=l.pid and n.code='LAV' cross join j;
-- Ultimo paso: aqui la tienda empieza a vender contra almacen.
insert into public.store_warehouses (organization_id,company_id,store_id,warehouse_id,priority) select org,com,sid,id,case code when 'LAV' then 10 else 20 end from wh cross join j;

-- ===== Entregas =====
insert into public.fulfillments (id,organization_id,company_id,store_id,order_id,sequence,delivery_method_id,method_code,method_name,strategy,warehouse_id,pickup_point_id,promised_from,promised_to,currency,shipping_cost,address,contact_name,contact_phone,state,cancel_reason,allocated_at,shipped_at,delivered_at,cancelled_at,created_at)
select o.fid,j.org,j.com,j.sid,o.id,1,m.id,m.code,m.display_name,m.strategy,(select id from wh where code='LAV'),
 case when o.strat='pickup' then (select id from public.pickup_points where store_id=j.sid limit 1) end,x.d,x.d+2,'PEN',t.ship,r.shipping_address,c.contact,c.phone,o.fstate::public.fulfillment_state,
 case when fstate='cancelled' then 'Pedido cancelado' end,case when fstate not in('pending','cancelled') then o.paid end,
 case when fstate='delivered' then o.done-interval '20 minutes' when fstate='in_transit' then now()-interval '3 hours' end,case when fstate='delivered' then o.done end,case when fstate='cancelled' then o.paid end,o.at
from ord o join cli c on c.n=o.cn join tot t on t.i=o.i join public.orders r on r.id=o.id cross join j
join public.delivery_methods m on m.store_id=j.sid and m.code=case o.strat when 'pickup' then 'recojo' when 'ship' then 'agencia' else 'reparto-propio' end
cross join lateral (select (o.at at time zone 'America/Lima')::date+1 d) x;
create temp table fi on commit drop as select gen_random_uuid() id,l.id lid,o.fid,l.qty,o.i from li l join ord o on o.i=l.i;
insert into public.fulfillment_items (id,organization_id,company_id,store_id,fulfillment_id,order_item_id,quantity) select id,org,com,sid,fid,lid,qty from fi cross join j;

-- Envios por agencia, con seguimiento (guias ficticias).
create temp table shp on commit drop as select o.*,gen_random_uuid() shid from ord o where strat='ship' and fstate='delivered';
insert into public.shipments (id,organization_id,company_id,store_id,fulfillment_id,state,tracking_number,currency,cost,estimated_delivery,shipped_at,delivered_at,idempotency_key,created_at)
select shid,org,com,sid,fid,'delivered','DEMO-GUIA-'||lpad(i::text,4,'0'),'PEN',35,(done)::date,paid,done,'demo-jch-envio-'||i,paid from shp cross join j;
insert into public.shipment_items (organization_id,company_id,store_id,shipment_id,fulfillment_item_id,quantity) select org,com,sid,s.shid,f.id,f.qty from shp s join fi f on f.i=s.i cross join j;
insert into public.tracking_events (organization_id,company_id,store_id,shipment_id,external_event_id,status,occurred_at,description,location,source)
select org,com,sid,s.shid,'demo-'||e.k,e.st::public.tracking_status,s.paid+(s.done-s.paid)*e.f,e.d,e.l,'operator' from shp s cross join j cross join (values (1,'picked_up',0.0,'Entregado a la agencia','Lima'),(2,'in_transit',0.4,'En ruta','Lima'),(3,'delivered',1.0,'Entregado al cliente','Destino')) e(k,st,f,d,l);

-- Zonas y tarifas de ejemplo. Los metodos siguen como estaban (inactivos).
insert into public.delivery_zones (organization_id,company_id,store_id,code,name,country,regions,districts,priority)
select org,com,sid,z.* from j cross join (values
 ('lima-cerca','Lima cercana','PE',array['Lima'],array['La Victoria','San Luis','San Borja','Surquillo','Lince','Cercado de Lima','Jesús María'],10),
 ('lima-media','Lima media','PE',array['Lima'],array['Miraflores','San Isidro','Santiago de Surco','San Miguel','Ate','La Molina','Independencia'],20),
 ('provincia','Provincias','PE',array[]::text[],array[]::text[],90)) z on conflict (store_id,code) do nothing;
insert into public.delivery_rates (organization_id,company_id,store_id,delivery_method_id,zone_id,currency,base_amount)
select org,com,sid,m.id,z.id,'PEN',r.b from j cross join (values ('reparto-propio','lima-cerca',15),('reparto-propio','lima-media',20),('agencia','provincia',35)) r(m,z,b)
join public.delivery_methods m on m.store_id=j.sid and m.code=r.m join public.delivery_zones z on z.store_id=j.sid and z.code=r.z;

-- ===== Reparto y «Mi reparto» =====
create temp table veh on commit drop as select v.*,gen_random_uuid() id from (values ('CAM-01','DEMO-01','Camión 4 t',4000),('VAN-01','DEMO-02','Furgoneta',1200)) v(code,plate,d,kg);
insert into public.delivery_vehicles (id,organization_id,company_id,code,plate,description,capacity_kg) select id,org,com,code,plate,d,kg from veh cross join j;
create temp table pl on commit drop as select v.*,gen_random_uuid() id from (values
 ('HR-DEMO-01',-1,'closed','CAM-01','Raúl Soto (demo)',array[41,42,43,44]),
 ('HR-DEMO-02',0,'dispatched','CAM-01','Raúl Soto (demo)',array[45,46,47,48,49,50]),
 ('HR-DEMO-03',0,'dispatched','VAN-01','Miguel Ortiz (demo)',array[51,52]),
 ('HR-DEMO-04',1,'draft','VAN-01','Miguel Ortiz (demo)',array[53,55])) v(code,d,st,veh,drv,os);
insert into public.delivery_plans (id,organization_id,company_id,store_id,vehicle_id,code,plan_date,status,driver_name,dispatched_at,closed_at)
select pl.id,org,com,sid,v.id,pl.code,(now() at time zone 'America/Lima')::date+pl.d,pl.st::public.delivery_plan_status,drv,
 case when pl.st<>'draft' then now()-interval '4 hours'+make_interval(days=>pl.d) end,case when pl.st='closed' then now()-interval '20 hours' end from pl join veh v on v.code=pl.veh cross join j;
create temp table st on commit drop as select gen_random_uuid() id,pl.id plan,o.fid,o.i,u.k,pl.d,o.done from pl cross join lateral unnest(pl.os) with ordinality u(i,k) join ord o on o.i=u.i;
insert into public.delivery_plan_stops (id,organization_id,company_id,plan_id,fulfillment_id,sequence,eta) select id,org,com,plan,fid,k,now()+make_interval(days=>d,mins=>(30*k)::int) from st cross join j;
insert into public.proof_of_delivery (organization_id,company_id,fulfillment_id,stop_id,outcome,received_by,reason,created_at)
select org,com,fid,id,(case when i=47 then 'not_found' else 'delivered' end)::public.pod_outcome,case when i<>47 then 'Recepción (demo)' end,case when i=47 then 'No había nadie en la dirección' end,
 case when i=47 then now()-interval '1 hour' else done end from st cross join j where i<=47;

-- ===== Devoluciones =====
create temp table ret on commit drop as select v.*,gen_random_uuid() id,(select l.id from li l where l.i=v.i order by l.sku limit 1) lid,(select l.price from li l where l.i=v.i order by l.sku limit 1) price
from (values (1,20,'completed','defectuoso','Llegó con un corte en el flanco.'),(2,31,'rejected','arrepentimiento','Ya no la necesito.'),(3,40,'received','equivocado','Pedí otra medida.'),(4,43,'approved','no-corresponde','No es el modelo que esperaba.'),(5,44,'requested','defectuoso','Pierde aire desde el primer día.')) v(k,i,s,r,note);
insert into public.return_requests (id,organization_id,company_id,store_id,order_id,rma_number,state,resolution,source,reason_code,reason_label,customer_note,customer_email,currency,refund_amount,decided_at,decision_note,received_at,inspected_at,completed_at,created_at)
select ret.id,org,com,sid,o.id,'RMA-'||to_char(x.w,'YYYYMMDD')||'-'||lpad((s.return_seq+k)::text,5,'0'),ret.s::public.return_state,'refund','storefront',r.code,r.label,note,c.email,'PEN',case when ret.s='completed' then price else 0 end,
 case when ret.s<>'requested' then x.w end,case when ret.s='rejected' then 'Fuera del plazo de devolución.' end,case when ret.s in('received','completed') then x.w end,case when ret.s='completed' then x.w end,case when ret.s='completed' then x.w end,x.w
from ret join ord o on o.i=ret.i join cli c on c.n=o.cn cross join j join public.stores s on s.id=j.sid join public.return_reasons r on r.store_id=j.sid and r.code=ret.r cross join lateral (select least(o.done+interval '1 day',now()-interval '30 minutes') w) x;
insert into public.return_items (organization_id,company_id,store_id,return_request_id,order_item_id,quantity,received_quantity,reason_code,condition,refund_amount)
select org,com,sid,id,lid,1,case when s in('received','completed') then 1 else 0 end,r,(case when s='completed' then 'damaged' else 'pending' end)::public.return_item_condition,case when s='completed' then price else 0 end from ret cross join j;
insert into public.return_events (organization_id,company_id,store_id,return_request_id,event_type,to_state,note,created_at) select j.org,j.com,j.sid,ret.id,'return.requested','requested',note,q.created_at from ret join public.return_requests q on q.id=ret.id cross join j;
update public.stores set order_seq=order_seq+60,return_seq=return_seq+5 where id=(select sid from j);

-- ===== Marketing: solo direcciones .demo =====
create temp table con on commit drop as
select gen_random_uuid() id,e.email,case when k%9=0 then 'unsubscribed' when k%7=0 then 'pending' else 'subscribed' end s,k from (
 select email,n k from cli union all select 'suscriptor'||g||'@clientes-jch.demo',14+g from generate_series(1,16) g) e;
insert into public.marketing_contacts (id,organization_id,company_id,store_id,email,status,source,consent_version,confirmed_at,unsubscribed_at,created_at)
select id,org,com,sid,email,s,case when k%3=0 then 'checkout' else 'newsletter' end,'demo',case when s<>'pending' then now()-make_interval(days=>40+k) end,case when s='unsubscribed' then now()-interval '5 days' end,now()-make_interval(days=>41+k) from con cross join j;
create temp table cam on commit drop as select v.*,gen_random_uuid() id from (values
 (1,'sent','all','Cambia tu juego completo','Lleva 4 llantas de auto o más y ahorra 8 %.','?ver=ofertas',20),
 (2,'sent','customers','Gracias por tu compra','Revisa la presión de tus llantas una vez al mes. Te contamos cómo hacerlo.','',8),
 (3,'cancelled','frequent','Beneficio para clientes frecuentes','Atención preferente en nuestra tienda de La Victoria.','',null),
 (4,'draft','all','Días 4x4 y SUV','10 % de descuento en llantas 4x4 y SUV hasta el 20 de diciembre.','?ver=ofertas',null),
 (5,'draft','inactive_90','Te extrañamos','Hace tiempo que no nos visitas. Usa el cupón JCH5 en tu próxima compra.','',null),
 (6,'draft','never_bought','Tu primera compra','Estrena llantas con el cupón JCH5: 5 % adicional.','?ver=todo',null)) v(k,s,seg,ti,msg,path,d);
insert into public.marketing_campaigns (id,organization_id,company_id,store_id,subject,title,message,action_label,action_path,segment,status,recipients,sent_at,created_at)
select cam.id,org,com,sid,'[Demo] '||ti,ti,msg,'Ver en la tienda',path,seg,s,case when s='sent' then (select count(*) from con where con.s='subscribed' and (cam.seg='all' or con.k<=14)) else 0 end,case when s='sent' then now()-make_interval(days=>d) end,now()-make_interval(days=>coalesce(d,k)) from cam cross join j;
-- Nacen como ENVIADOS: el despachador solo toma los pendientes, asi que no sale ningun correo.
create temp table em on commit drop as select gen_random_uuid() id,gen_random_uuid() did,cam.id cam,con.id con,con.email,cam.d from cam join con on con.s='subscribed' and (cam.seg='all' or con.k<=14) where cam.s='sent';
insert into public.notification_emails (id,organization_id,company_id,store_id,kind,to_address,dedupe_key,status,attempts,sent_at,expires_at,created_at,provider_reference)
select id,org,com,sid,'marketing.campaign',email,'demo-jch:'||cam||':'||con,'sent',1,now()-make_interval(days=>d),now()-make_interval(days=>d-1),now()-make_interval(days=>d),'demo' from em cross join j;
insert into public.marketing_deliveries (id,organization_id,company_id,campaign_id,contact_id,email_id,unsubscribe_token_hash,created_at)
select did,org,com,cam,con,id,encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'),now()-make_interval(days=>d) from em cross join j;

-- ===== Fuerza de ventas =====
create temp table ter on commit drop as select v.*,gen_random_uuid() id from (values (1,'LIMA','Lima Metropolitana'),(2,'LIMA-ESTE','Lima Este'),(3,'LIMA-SUR','Lima Centro y Sur')) v(k,code,name);
insert into public.sales_territories (id,organization_id,company_id,code,name) select id,org,com,code,name from ter cross join j where k=1;
insert into public.sales_territories (id,organization_id,company_id,code,name,parent_id) select id,org,com,code,name,(select id from ter where k=1) from ter cross join j where k>1;
create temp table rep on commit drop as select v.*,gen_random_uuid() id from (values (1,'Sofía Campos (demo)'),(2,'Andrés Molina (demo)'),(3,'Valeria Rojas (demo)')) v(k,name);
insert into public.sales_reps (id,organization_id,company_id,employee_code,full_name,email,status,hired_at) select id,org,com,'VEN-0'||k,name,'vendedor'||k||'@clientes-jch.demo','active','2025-03-01' from rep cross join j where k=1;
insert into public.sales_reps (id,organization_id,company_id,employee_code,full_name,email,status,hired_at,manager_id) select id,org,com,'VEN-0'||k,name,'vendedor'||k||'@clientes-jch.demo','active','2025-09-01',(select id from rep where k=1) from rep cross join j where k>1;
insert into public.sales_rep_territories (organization_id,company_id,sales_rep_id,territory_id) select org,com,r.id,t.id from rep r join ter t on t.k=r.k cross join j;
insert into public.sales_rep_customers (organization_id,company_id,sales_rep_id,customer_id,is_primary) select org,com,r.id,c.id,true from cli c join rep r on r.k=1+c.n%3 cross join j where c.n<=8;
insert into public.sales_goals (organization_id,company_id,sales_rep_id,metric,currency,period_start,period_end,target_value)
select org,com,r.id,m.m::public.goal_metric,m.c,x.a,(x.a+interval '1 month -1 day')::date,m.t*(1+r.k*0.1) from rep r cross join j cross join (values ('amount','PEN',30000),('orders',null,8)) m(m,c,t) cross join lateral (values (date_trunc('month',now())::date),((date_trunc('month',now())-interval '1 month')::date)) x(a);
create temp table rut on commit drop as select gen_random_uuid() id,k,r.id rid from rep r;
insert into public.sales_routes (id,organization_id,company_id,sales_rep_id,territory_id,code,name,weekday,frequency_weeks) select u.id,org,com,u.rid,t.id,'RUTA-0'||u.k,'Ruta '||t.name,u.k,1 from rut u join ter t on t.k=u.k cross join j;
insert into public.sales_route_stops (organization_id,company_id,route_id,customer_id,sequence) select org,com,u.id,c.id,row_number() over(partition by u.id order by c.n) from cli c join rut u on u.k=1+c.n%3 cross join j where c.n<=8;
create temp table vis on commit drop as select gen_random_uuid() id,c.id cid,u.rid,u.id rut,c.n,w from cli c join rut u on u.k=1+c.n%3 cross join generate_series(-2,1) w where c.n<=8;
insert into public.sales_visits (id,organization_id,company_id,sales_rep_id,customer_id,route_id,planned_at,checked_in_at,checked_out_at,outcome,notes)
select id,org,com,rid,cid,rut,x.p,case when y.o in('completed','no_order') then x.p+interval '5 minutes' end,case when y.o in('completed','no_order') then x.p+interval '40 minutes' end,y.o::public.visit_outcome,case y.o when 'completed' then 'Revisó precios y pidió reposición.' when 'no_order' then 'Todavía tiene existencias.' end
from vis cross join j cross join lateral (select date_trunc('day',now())+make_interval(days=>w*7+n%5+1,hours=>15) p) x cross join lateral (select case when x.p>now()-interval '1 hour' then 'planned' when (n+w)%3=0 then 'no_order' when (n+w)%5=0 then 'rescheduled' else 'completed' end o) y;
insert into public.sales_visit_tasks (organization_id,company_id,visit_id,label,is_done,position) select org,com,id,t.l,w<0,t.p from vis cross join j cross join (values ('Revisar existencias',1),('Ofrecer la promoción de flotas',2)) t(l,p);
create temp table rul on commit drop as select gen_random_uuid() id;
insert into public.commission_rules (id,organization_id,company_id,code,name,rate,min_attainment) select id,org,com,'COM-BASE','Comisión base (demo)',0.02,0.8 from rul cross join j;
insert into public.commission_statements (organization_id,company_id,sales_rep_id,rule_id,period_start,period_end,currency,base_amount,rate,amount,status,approved_at,paid_at)
select org,com,r.id,rul.id,x.a,(x.a+interval '1 month -1 day')::date,'PEN',20000+r.k*4000,0.02,(20000+r.k*4000)*0.02,(array['paid','approved','draft'])[r.k]::public.commission_status,case when r.k<3 then now()-interval '3 days' end,case when r.k=1 then now()-interval '1 day' end
from rep r cross join j cross join rul cross join lateral (select (date_trunc('month',now())-interval '1 month')::date a) x;

-- ===== Cotizaciones =====
create temp table cot on commit drop as select v.*,gen_random_uuid() id from (values (1,'draft'),(2,'sent'),(3,'sent'),(4,'accepted'),(5,'rejected'),(6,'expired')) v(k,s);
create temp table cli_cot on commit drop as select c.id cot,p.id pid,p.price,10 qty,round(p.price*10*0.18,2) tax,l from cot c cross join generate_series(1,2) l join prod p on not p.b2c and p.grp_rn=c.k*2+l;
insert into public.quotes (id,organization_id,company_id,store_id,customer_id,business_account_id,sales_rep_id,quote_number,currency,issued_at,valid_until,subtotal,tax_total,grand_total,notes)
select c.id,org,com,sid,k.id,k.acc,r.id,'COT-DEMO-00'||c.k,'PEN',current_date-case when c.s='expired' then 40 else 3*c.k end,current_date+case when c.s='expired' then -10 else 15 end,x.s,x.t,x.s+x.t,'Cotización de demostración.'
from cot c join cli k on k.n=c.k join rep r on r.k=1+k.n%3 cross join j cross join lateral (select sum(price*qty) s,sum(tax) t from cli_cot where cot=c.id) x;
insert into public.quote_items (organization_id,company_id,quote_id,product_id,quantity,unit_price,tax_rate,tax_amount,line_total,position) select org,com,cot,pid,qty,price,0.18,tax,price*qty,l from cli_cot cross join j;
update public.quotes q set status='sent' from cot c where c.id=q.id and c.s<>'draft';
update public.quotes q set status=c.s::public.quote_status,accepted_at=case when c.s='accepted' then now()-interval '1 day' end from cot c where c.id=q.id and c.s in('accepted','rejected','expired');

-- ===== Cobranza =====
create temp table ar on commit drop as select v.*,gen_random_uuid() id from (values (1,1,12500,20,-10),(2,2,8400,45,15),(3,3,3200,20,5),(4,4,2100,35,20),(5,6,18600,110,80),(6,7,9700,15,-15)) v(k,n,amt,iss,late);
insert into public.ar_documents (id,organization_id,company_id,customer_id,business_account_id,kind,document_number,currency,issued_at,due_at,amount,balance)
select ar.id,org,com,c.id,c.acc,'invoice','DEMO-COB-00'||k,'PEN',current_date-iss,current_date-late,amt,amt from ar join cli c on c.n=ar.n cross join j;
create temp table rec on commit drop as select v.*,gen_random_uuid() id from (values (1,2,4000,true),(2,3,1200,true),(3,7,2500,false)) v(k,n,amt,ap);
insert into public.ar_receipts (id,organization_id,company_id,customer_id,receipt_number,currency,received_at,amount,method,reference) select r.id,org,com,c.id,'DEMO-REC-00'||k,'PEN',current_date-2,amt,'transferencia','Abono de demostración' from rec r join cli c on c.n=r.n cross join j;
insert into public.ar_applications (organization_id,company_id,receipt_id,document_id,amount) select org,com,r.id,a.id,r.amt from rec r join ar a on a.n=r.n cross join j where r.ap;

-- ===== Surtidos, plantillas, planificacion =====
create temp table sur on commit drop as select gen_random_uuid() id;
insert into public.assortments (id,organization_id,company_id,store_id,code,name,is_allow_list) select id,org,com,sid,'FLOTAS-DEMO','Surtido para flotas (demo)',true from sur cross join j;
insert into public.assortment_items (organization_id,company_id,assortment_id,product_id) select org,com,sur.id,p.id from prod p cross join sur cross join j where not p.b2c;
insert into public.assortment_assignments (organization_id,company_id,store_id,assortment_id,scope,customer_id) select org,com,sid,sur.id,'customer',c.id from sur cross join j join cli c on c.n=8;
create temp table tpl on commit drop as select gen_random_uuid() id,n,id cid,acc from cli where n in (1,2);
insert into public.order_templates (id,organization_id,company_id,store_id,customer_id,business_account_id,code,name) select id,org,com,sid,cid,acc,'PLANT-DEMO-'||n,'Reposición mensual' from tpl cross join j;
insert into public.order_template_items (organization_id,company_id,template_id,product_id,quantity,position) select org,com,t.id,p.id,6,p.grp_rn from tpl t cross join j join prod p on not p.b2c and p.grp_rn in (t.n,t.n+3);
insert into public.order_schedules (organization_id,company_id,store_id,template_id,status,interval_days,next_run_on) select org,com,sid,id,'paused',30,current_date+30 from tpl cross join j;
insert into public.demand_forecasts (organization_id,company_id,store_id,product_id,period_start,period_end,forecast_quantity,confidence,model_code)
select org,com,sid,p.id,x.a,(x.a+interval '1 month -1 day')::date,8+(p.rn*3+m*4)%30,0.65+(p.rn%25)/100.0,'demo' from prod p cross join j cross join generate_series(0,2) m cross join lateral (select (date_trunc('month',now())+make_interval(months=>m))::date a) x where p.rn<=20;
create temp table sug on commit drop as select gen_random_uuid() id,c.id cid,c.n,r.id rid from cli c join rep r on r.k=1+c.n%3 where c.n<=3;
insert into public.order_suggestions (id,organization_id,company_id,store_id,customer_id,sales_rep_id,status,model_code) select id,org,com,sid,cid,rid,(array['draft','sent','draft'])[n]::public.suggestion_status,'demo' from sug cross join j;
insert into public.order_suggestion_items (organization_id,company_id,suggestion_id,product_id,suggested_quantity,reason,position) select org,com,s.id,p.id,4+2*l,'Compra habitual de esta cuenta (dato de ejemplo)',l from sug s cross join j cross join generate_series(1,3) l join prod p on not p.b2c and p.grp_rn=s.n*3+l;

-- ===== Reclamaciones, resenas por moderar, sinonimos, gift cards, vehiculos =====
insert into public.complaints (organization_id,company_id,store_id,year,number,code,kind,consumer_name,doc_type,doc_number,consumer_email,consumer_phone,item_kind,item_description,amount,order_reference,detail,request,status,response,responded_at,created_at)
select org,com,sid,x.y,x.b+v.k,(case v.kind when 'reclamo' then 'R' else 'R' end)||'-'||x.y||'-'||lpad((x.b+v.k)::text,6,'0'),v.kind,c.contact,'dni','0000000'||v.k,c.email,c.phone,v.ik,v.it,null,o.num,v.det,v.req,v.s,v.res,case when v.res is not null then now()-interval '4 days' end,now()-make_interval(days=>12-3*v.k)
from (values (1,'reclamo',10,30,'producto','Llanta con desgaste irregular','Dato de demostración: la llanta se desgastó de forma irregular.','Cambio de la llanta','answered','Dato de demostración: se revisó la llanta y se ofreció el cambio.'),
 (2,'queja',11,36,'servicio','Atención en tienda','Dato de demostración: esperé más de una hora para que me atendieran.','Mejorar los tiempos de atención','in_progress',null),
 (3,'reclamo',12,44,'producto','Llanta que pierde aire','Dato de demostración: la llanta pierde aire desde el primer día.','Devolución del dinero','received',null)) v(k,kind,n,oi,ik,it,det,req,s,res)
join cli c on c.n=v.n join ord o on o.i=v.oi cross join j cross join lateral (select extract(year from now())::int y,coalesce((select max(number) from public.complaints where store_id=j.sid),0) b) x;

insert into public.product_reviews (organization_id,company_id,store_id,product_id,user_id,display_name,rating,title,body)
select org,com,sid,p.id,u.id,'Cliente de prueba',v.r,v.t,'Reseña de ejemplo: '||v.b from (values (1,5,'Muy buenas','agarran bien en mojado y llegaron a tiempo.'),(2,4,'Buena compra','son silenciosas, aunque tardaron un día más.'),(3,2,'Regular','hacen algo de ruido en carretera.')) v(k,r,t,b) join prod p on p.b2c and p.grp_rn=v.k cross join j join auth.users u on u.email='prueba.b2c@jchllantas.demo';

insert into public.search_synonyms (organization_id,company_id,store_id,term,expansions) select org,com,sid,v.* from j cross join (values ('neumático',array['llanta']),('camioneta',array['4x4','suv']),('ómnibus',array['bus'])) v;

create temp table gc on commit drop as select v.*,gen_random_uuid() id from (values (1,200,200),(2,300,120),(3,100,0)) v(k,ini,bal);
insert into public.gift_cards (id,organization_id,company_id,store_id,currency,initial_amount,balance,status,issued_to_email,expires_at,notes) select id,org,com,sid,'PEN',ini,bal,(case when bal=0 then 'depleted' else 'active' end)::public.gift_card_status,'cliente'||(8+k)||'@clientes-jch.demo',now()+interval '1 year','Tarjeta de demostración.' from gc cross join j;
insert into public.gift_card_transactions (organization_id,company_id,store_id,gift_card_id,kind,amount,balance_after,reference,created_at) select org,com,sid,id,'issue',ini,ini,'Emisión de demostración',now()-interval '10 days' from gc cross join j;
insert into public.gift_card_transactions (organization_id,company_id,store_id,gift_card_id,kind,amount,balance_after,reference,created_at) select org,com,sid,id,'redeem',bal-ini,bal,'Uso de demostración',now()-interval '2 days' from gc cross join j where bal<ini;

-- Las mismas filas de vehiculos-demo.xlsx; sin comprobar (is_verified = false).
insert into public.vehicle_fitments (organization_id,company_id,make,model,version,year_from,year_to,width,profile,rim,is_verified)
select org,com,v.*,false from j cross join (values
('Toyota','Yaris','',2014,2020,'185','60','15'),('Toyota','Corolla','',2014,2019,'205','55','16'),('Toyota','Hilux','4x4',2016,2024,'265','65','17'),('Toyota','RAV4','',2013,2018,'225','65','17'),
('Hyundai','Accent','',2012,2017,'185','65','15'),('Hyundai','Tucson','',2016,2020,'225','60','17'),('Kia','Rio','',2012,2017,'185','65','15'),('Kia','Sportage','',2016,2021,'225','60','17'),
('Kia','Picanto','',2012,2017,'165','60','14'),('Nissan','Sentra','',2013,2019,'205','55','16'),('Nissan','Versa','',2012,2019,'185','65','15'),('Chevrolet','Sail','',2012,2018,'175','65','14'),
('Suzuki','Swift','',2012,2017,'185','55','16'),('Volkswagen','Gol','',2013,2018,'175','70','14'),('Honda','CR-V','',2012,2016,'225','65','17'),('Ford','Ranger','',2013,2019,'265','65','17')) v;

-- ===== Analitica: visitas de los ultimos 60 dias =====
insert into public.analytics_events (organization_id,company_id,store_id,channel_id,event_type,source,occurred_at,session_hash,product_id,search_term,result_count,quantity,event_key)
select org,com,sid,chan,e.t::public.analytics_event_type,'storefront',g.w,g.h,case when e.t in('product_view','add_to_cart') then p.id end,case when e.t='search' then (array['205/55 r16','dunlop','265/65 r17','pirelli','llanta camion','runflat','aro 15','cadenas para nieve'])[1+g.s%8] end,case when e.t='search' then case when g.s%8=7 then 0 else 3+g.s%12 end end,case when e.t='add_to_cart' then 2 end,'demo-jch:'||g.s||':'||e.t
from j cross join lateral (select s,now()-make_interval(secs=>60*86400*power(s/400.0,1.3)) w,encode(sha256(convert_to('demo-jch-'||s,'UTF8')),'hex') h from generate_series(1,400) s) g
cross join (values ('product_view',1),('search',3),('add_to_cart',4),('checkout_started',8)) e(t,cada)
join prod p on p.rn=1+(g.s*g.s)%(select count(*)::int from prod) where g.s%e.cada=0;
insert into public.analytics_events (organization_id,company_id,store_id,channel_id,event_type,source,occurred_at,session_hash,order_id,currency,value,event_key)
select org,com,sid,chan,'checkout_completed','storefront',o.at,encode(sha256(convert_to('demo-jch-o'||o.i,'UTF8')),'hex'),o.id,'PEN',t.total,'demo-jch:done:'||o.i from ord o join tot t on t.i=o.i cross join j where o.i%9<>0;

-- ===== Cierre: los hechos historicos no avisan a nadie =====
set constraints all immediate;
update public.domain_events d set status='processed',processed_at=now() from j where d.company_id=j.com and d.created_at=now() and d.status='pending';
delete from public.notification_emails e using j where e.company_id=j.com and e.created_at=now();
delete from public.notifications n using j where n.company_id=j.com and n.created_at=now()
  and n.source_event_id not in (select d.id from public.domain_events d join ord o on o.id=d.aggregate_id and o.i>=56 where d.company_id=j.com);

commit;
