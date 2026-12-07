-- =============================================================================
-- Marketing (2026-12-07): suscriptores con consentimiento, segmentos por
-- comportamiento, campanas por correo y pixeles de medicion.
--
-- ## Consentimiento
--
-- Nadie entra en la lista por haber comprado. Se entra dejando el correo Y
-- confirmandolo desde ese correo (doble confirmacion): escribir la direccion de
-- otra persona no la suscribe. Cada campana lleva su enlace de baja, y la baja
-- caduca en el acto lo que siga en cola para esa persona en esa tienda.
--
-- ## Sin segunda cola
--
-- El correo sale por `notification_emails` / `notifications-dispatch`, como todo.
-- Las campanas se ESCALONAN con `next_attempt_at` (20 por minuto): el worker
-- atiende por fecha, asi que un «recibimos tu pedido» pasa siempre por delante.
--
-- Todo nace apagado: sin `newsletter_enabled` no hay formulario, y sin ids de
-- medicion no se carga ningun script de terceros.
-- =============================================================================

alter table public.store_settings
  add column if not exists newsletter_enabled boolean not null default false,
  add column if not exists meta_pixel_id      text,
  add column if not exists ga_measurement_id  text;

alter table public.store_settings
  drop constraint if exists store_settings_meta_pixel,
  drop constraint if exists store_settings_ga_measurement,
  -- Formato cerrado: estos valores acaban en la URL de un script.
  add constraint store_settings_meta_pixel check (meta_pixel_id ~ '^[0-9]{5,20}$'),
  add constraint store_settings_ga_measurement check (ga_measurement_id ~ '^G-[A-Z0-9]{4,20}$');

-- ---------------------------------------------------------------------------
-- 1. Suscriptores
-- ---------------------------------------------------------------------------
create table if not exists public.marketing_contacts (
  id                 uuid        primary key default gen_random_uuid(),
  organization_id    uuid        not null,
  company_id         uuid        not null,
  store_id           uuid        not null,
  email              text        not null,
  status             text        not null default 'pending',
  source             text        not null,
  -- Que version del texto acepto y cuando: es la prueba del consentimiento.
  consent_version    text        not null,
  confirm_token_hash text,
  confirm_sent_at    timestamptz,
  confirmed_at       timestamptz,
  unsubscribed_at    timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint marketing_contacts_status check (status in ('pending', 'subscribed', 'unsubscribed')),
  constraint marketing_contacts_source check (source in ('newsletter', 'checkout')),
  constraint marketing_contacts_email check (
    email = lower(btrim(email)) and char_length(email) between 5 and 254
    and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and position('@ebim.pe' in email) = 0),
  constraint marketing_contacts_unique unique (store_id, email),
  constraint marketing_contacts_tenant_key unique (id, organization_id, company_id),
  constraint marketing_contacts_store_fk foreign key (store_id, organization_id, company_id)
    references public.stores (id, organization_id, company_id) on delete cascade
);
create index if not exists marketing_contacts_tenant_idx on public.marketing_contacts (organization_id, company_id);
create unique index if not exists marketing_contacts_token_idx
  on public.marketing_contacts (confirm_token_hash) where confirm_token_hash is not null;

-- ---------------------------------------------------------------------------
-- 2. Campanas y a quien se envio cada una
-- ---------------------------------------------------------------------------
create table if not exists public.marketing_campaigns (
  id              uuid        primary key default gen_random_uuid(),
  organization_id uuid        not null,
  company_id      uuid        not null,
  store_id        uuid        not null,
  subject         text        not null,
  title           text        not null,
  message         text        not null,
  action_label    text        not null,
  -- Siempre dentro de la tienda: `''`, `?ver=ofertas`, `/product/x`…
  action_path     text        not null default '',
  segment         text        not null default 'all',
  status          text        not null default 'draft',
  recipients      integer     not null default 0,
  sent_at         timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint marketing_campaigns_subject check (char_length(btrim(subject)) between 3 and 120 and subject !~ '[\r\n]'),
  constraint marketing_campaigns_title check (char_length(btrim(title)) between 3 and 120),
  constraint marketing_campaigns_message check (char_length(btrim(message)) between 10 and 3000),
  constraint marketing_campaigns_action check (char_length(btrim(action_label)) between 2 and 40),
  constraint marketing_campaigns_path check (
    char_length(action_path) <= 300 and action_path ~ '^$|^[/?][A-Za-z0-9/_?=&.%:,-]*$' and action_path !~ '^//'),
  constraint marketing_campaigns_segment check (
    segment in ('all', 'customers', 'never_bought', 'frequent', 'inactive_90', 'abandoned_cart')
    or segment ~ '^category:[0-9a-f-]{36}$'),
  constraint marketing_campaigns_status check (status in ('draft', 'sent', 'cancelled')),
  constraint marketing_campaigns_tenant_key unique (id, organization_id, company_id),
  constraint marketing_campaigns_store_fk foreign key (store_id, organization_id, company_id)
    references public.stores (id, organization_id, company_id) on delete cascade
);
create index if not exists marketing_campaigns_tenant_idx on public.marketing_campaigns (organization_id, company_id);
create index if not exists marketing_campaigns_store_idx on public.marketing_campaigns (store_id, created_at desc);

create table if not exists public.marketing_deliveries (
  id                     uuid        primary key default gen_random_uuid(),
  organization_id        uuid        not null,
  company_id             uuid        not null,
  campaign_id            uuid        not null,
  contact_id             uuid        not null,
  email_id               uuid        references public.notification_emails (id) on delete set null,
  unsubscribe_token_hash text        not null,
  created_at             timestamptz not null default now(),
  constraint marketing_deliveries_unique unique (campaign_id, contact_id),
  constraint marketing_deliveries_campaign_fk foreign key (campaign_id, organization_id, company_id)
    references public.marketing_campaigns (id, organization_id, company_id) on delete cascade,
  constraint marketing_deliveries_contact_fk foreign key (contact_id, organization_id, company_id)
    references public.marketing_contacts (id, organization_id, company_id) on delete cascade
);
create index if not exists marketing_deliveries_tenant_idx on public.marketing_deliveries (organization_id, company_id);
create index if not exists marketing_deliveries_contact_idx on public.marketing_deliveries (contact_id);
create index if not exists marketing_deliveries_email_idx on public.marketing_deliveries (email_id);
create unique index if not exists marketing_deliveries_token_idx on public.marketing_deliveries (unsubscribe_token_hash);

drop trigger if exists marketing_contacts_updated_at on public.marketing_contacts;
create trigger marketing_contacts_updated_at before update on public.marketing_contacts
  for each row execute function ebim.set_updated_at();
drop trigger if exists marketing_campaigns_updated_at on public.marketing_campaigns;
create trigger marketing_campaigns_updated_at before update on public.marketing_campaigns
  for each row execute function ebim.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. RLS: default deny. Son datos personales: solo owner y admin.
-- ---------------------------------------------------------------------------
alter table public.marketing_contacts   enable row level security;
alter table public.marketing_contacts   force  row level security;
alter table public.marketing_campaigns  enable row level security;
alter table public.marketing_campaigns  force  row level security;
alter table public.marketing_deliveries enable row level security;
alter table public.marketing_deliveries force  row level security;

revoke all on public.marketing_contacts, public.marketing_campaigns, public.marketing_deliveries
  from public, anon, authenticated;
grant all on public.marketing_contacts, public.marketing_campaigns, public.marketing_deliveries to service_role;

-- Sin el hash de los secretos. Y nadie del panel ESCRIBE suscriptores: si se
-- pudieran dar de alta a mano, la doble confirmacion seria un adorno.
grant select (id, organization_id, company_id, store_id, email, status, source, consent_version,
              confirmed_at, unsubscribed_at, created_at) on public.marketing_contacts to authenticated;
grant select (id, organization_id, company_id, campaign_id, contact_id, email_id, created_at)
  on public.marketing_deliveries to authenticated;
grant select, delete on public.marketing_campaigns to authenticated;
-- `status`, `recipients` y `sent_at` los escribe solo el envio.
grant insert (organization_id, company_id, store_id, subject, title, message, action_label, action_path, segment)
  on public.marketing_campaigns to authenticated;
grant update (subject, title, message, action_label, action_path, segment)
  on public.marketing_campaigns to authenticated;

drop policy if exists marketing_contacts_select_admin on public.marketing_contacts;
create policy marketing_contacts_select_admin on public.marketing_contacts
  for select to authenticated
  using (organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[]));

drop policy if exists marketing_deliveries_select_admin on public.marketing_deliveries;
create policy marketing_deliveries_select_admin on public.marketing_deliveries
  for select to authenticated
  using (organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[]));

drop policy if exists marketing_campaigns_select_admin on public.marketing_campaigns;
create policy marketing_campaigns_select_admin on public.marketing_campaigns
  for select to authenticated
  using (organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[]));

drop policy if exists marketing_campaigns_insert_admin on public.marketing_campaigns;
create policy marketing_campaigns_insert_admin on public.marketing_campaigns
  for insert to authenticated
  with check (organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[]));

-- Lo enviado es historia: solo se toca y se borra un borrador.
drop policy if exists marketing_campaigns_update_admin on public.marketing_campaigns;
create policy marketing_campaigns_update_admin on public.marketing_campaigns
  for update to authenticated
  using (status = 'draft' and organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[]))
  with check (status = 'draft' and organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[]));

drop policy if exists marketing_campaigns_delete_admin on public.marketing_campaigns;
create policy marketing_campaigns_delete_admin on public.marketing_campaigns
  for delete to authenticated
  using (status = 'draft' and organization_id = (select ebim.org_id())
    and company_id = any ((select ebim.has_role_companies(array['owner','admin']::public.app_role[]))::uuid[]));

-- ---------------------------------------------------------------------------
-- 4. Lo que la vitrina necesita saber
-- ---------------------------------------------------------------------------
create or replace function public.store_marketing_for_slug(p_store_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select jsonb_build_object(
    'newsletter', ss.newsletter_enabled,
    'meta_pixel_id', ss.meta_pixel_id,
    'ga_measurement_id', ss.ga_measurement_id)
  from public.stores s
  join public.store_settings ss on ss.store_id = s.id
  where lower(s.slug) = lower(btrim(coalesce(p_store_slug, ''))) and s.status = 'active'
$fn$;

-- ---------------------------------------------------------------------------
-- 5. Suscribirse. Responde SIEMPRE lo mismo: no dice quien ya estaba.
-- ---------------------------------------------------------------------------
create or replace function public.newsletter_subscribe(
  p_store_slug      text,
  p_email           text,
  p_consent_version text,
  p_source          text default 'newsletter'
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_store   public.stores%rowtype;
  v_email   text := lower(btrim(coalesce(p_email, '')));
  v_contact public.marketing_contacts%rowtype;
  v_token   text;
begin
  select s.* into v_store
  from public.stores s
  join public.store_settings ss on ss.store_id = s.id and ss.newsletter_enabled
  where lower(s.slug) = lower(btrim(coalesce(p_store_slug, ''))) and s.status = 'active';
  if not found or ebim.tenant_is_suspended(v_store.organization_id) then
    raise exception 'SUSCRIPCION_NO_DISPONIBLE: esta tienda no recibe suscripciones' using errcode = '22023';
  end if;

  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) not between 5 and 254
     or position('@ebim.pe' in v_email) > 0
     or coalesce(btrim(p_consent_version), '') = '' or char_length(p_consent_version) > 40
     or p_source not in ('newsletter', 'checkout')
  then
    raise exception 'CORREO_NO_VALIDO: revisa el correo' using errcode = '22023';
  end if;

  if ebim.public_rate_exceeded(v_store.id, 'newsletter.subscribe', 120) then
    raise exception 'DEMASIADAS_SOLICITUDES: intentalo mas tarde' using errcode = '54000';
  end if;
  perform ebim.public_rate_record(v_store.id, 'newsletter.subscribe', 1, 120);

  insert into public.marketing_contacts (organization_id, company_id, store_id, email, source, consent_version)
  values (v_store.organization_id, v_store.company_id, v_store.id, v_email, p_source, btrim(p_consent_version))
  on conflict (store_id, email) do nothing;

  select * into v_contact from public.marketing_contacts c
  where c.store_id = v_store.id and c.email = v_email for update;

  -- Ya suscrito, o con un correo de confirmacion recien enviado: no se manda otro.
  -- Sin este freno, el formulario serviria para bombardear el buzon de alguien.
  if v_contact.status = 'subscribed'
     or (v_contact.confirm_sent_at is not null and v_contact.confirm_sent_at > now() - interval '12 hours') then
    return true;
  end if;

  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  update public.marketing_contacts c
     set confirm_token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
         confirm_sent_at = now(),
         consent_version = btrim(p_consent_version),
         source = p_source
   where c.id = v_contact.id;

  perform ebim.queue_notification_email(
    v_store.organization_id, v_store.company_id, v_store.id, 'marketing.confirm', v_email,
    ebim.notification_store_params(v_store.id) || jsonb_build_object('confirm_token', v_token),
    'marketing.confirm:' || v_contact.id::text || ':' || floor(extract(epoch from now()))::bigint::text);
  return true;
end;
$fn$;

create or replace function public.newsletter_confirm(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  update public.marketing_contacts c
     set status = 'subscribed', confirmed_at = now(), unsubscribed_at = null, confirm_token_hash = null
   where c.confirm_token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
     and c.confirm_sent_at > now() - interval '7 days';
  return found;
end;
$fn$;

create or replace function public.newsletter_unsubscribe(p_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_contact uuid;
begin
  if coalesce(p_token, '') !~ '^[0-9a-f]{64}$' then
    return false;
  end if;
  select d.contact_id into v_contact
  from public.marketing_deliveries d
  where d.unsubscribe_token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
  if v_contact is null then
    return false;
  end if;

  update public.marketing_contacts c
     set status = 'unsubscribed', unsubscribed_at = now(), confirm_token_hash = null
   where c.id = v_contact and c.status <> 'unsubscribed';

  -- Surte efecto YA: lo que siga en cola para esta persona no sale.
  update public.notification_emails e
     set status = 'expired', last_error = 'SUPRIMIDO', updated_at = now()
    from public.marketing_deliveries d
   where d.contact_id = v_contact and e.id = d.email_id and e.status = 'pending';
  return true;
end;
$fn$;

-- El secreto no se queda en la cola (legible por owner/admin) mas de lo necesario.
create or replace function ebim.marketing_scrub_token()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if new.kind like 'marketing.%' and new.status in ('sent', 'failed', 'expired') then
    new.params := new.params - 'unsubscribe_token' - 'confirm_token';
  end if;
  return new;
end;
$fn$;
drop trigger if exists notification_emails_marketing_scrub on public.notification_emails;
create trigger notification_emails_marketing_scrub
  before update of status on public.notification_emails
  for each row execute function ebim.marketing_scrub_token();

-- ---------------------------------------------------------------------------
-- 6. Segmentos por comportamiento. Solo SUSCRITOS, siempre.
-- ---------------------------------------------------------------------------
create or replace function ebim.marketing_segment(p_store_id uuid, p_segment text)
returns table (contact_id uuid, email text)
language sql
stable
security definer
set search_path = ''
as $fn$
  with bought as (
    select lower(btrim(o.customer_email)) as email, count(*) as orders, max(o.created_at) as last_at
    from public.orders o
    where o.store_id = p_store_id and o.status <> 'cancelled' and o.customer_email is not null
    group by 1
  )
  select c.id, c.email
  from public.marketing_contacts c
  left join bought b on b.email = c.email
  where c.store_id = p_store_id
    and c.status = 'subscribed'
    and case
      when p_segment = 'all'          then true
      when p_segment = 'customers'    then b.email is not null
      when p_segment = 'never_bought' then b.email is null
      when p_segment = 'frequent'     then b.orders >= 3
      when p_segment = 'inactive_90'  then b.last_at < now() - interval '90 days'
      when p_segment = 'abandoned_cart' then exists (
        select 1 from public.carts k
        join auth.users u on u.id = k.user_id and lower(u.email) = c.email
        where k.store_id = p_store_id and k.status in ('active', 'abandoned')
          and k.last_activity_at between now() - interval '30 days' and now() - interval '4 hours'
          and exists (select 1 from public.cart_items i where i.cart_id = k.id))
      when p_segment ~ '^category:' then exists (
        select 1 from public.orders o
        join public.order_items oi on oi.order_id = o.id
        join public.store_products sp on sp.store_id = p_store_id and sp.product_id = oi.product_id
        where o.store_id = p_store_id and o.status <> 'cancelled'
          and lower(btrim(o.customer_email)) = c.email
          and sp.category_id in (
            select t.category_id
            from public.categories cat
            cross join lateral ebim.category_subtree(cat.id) t
            where cat.store_id = p_store_id and cat.id = ebim.safe_uuid(split_part(p_segment, ':', 2))))
      else false
    end
$fn$;

create or replace function ebim.assert_marketing_admin(p_store_id uuid)
returns public.stores
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_store public.stores%rowtype;
begin
  select * into v_store from public.stores s where s.id = p_store_id;
  if not found or ebim.is_suite_super_admin()
     or not ebim.has_role(v_store.organization_id, v_store.company_id, array['owner','admin']::public.app_role[])
  then
    raise exception 'SIN_PERMISO: hace falta administrar esta tienda' using errcode = '42501';
  end if;
  return v_store;
end;
$fn$;

/** Cuantos, por segmento y por estado; y como le fue a cada campana. */
create or replace function public.marketing_overview(p_store_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
begin
  perform ebim.assert_marketing_admin(p_store_id);
  return jsonb_build_object(
    'settings', (
      select jsonb_build_object('newsletter_enabled', ss.newsletter_enabled,
                                'meta_pixel_id', ss.meta_pixel_id, 'ga_measurement_id', ss.ga_measurement_id)
      from public.store_settings ss where ss.store_id = p_store_id),
    'contacts', (
      select jsonb_build_object(
        'subscribed',   count(*) filter (where c.status = 'subscribed'),
        'pending',      count(*) filter (where c.status = 'pending'),
        'unsubscribed', count(*) filter (where c.status = 'unsubscribed'))
      from public.marketing_contacts c where c.store_id = p_store_id),
    'segments', (
      select jsonb_object_agg(s.code, (select count(*) from ebim.marketing_segment(p_store_id, s.code)))
      from (select unnest(array['all','customers','never_bought','frequent','inactive_90','abandoned_cart']) as code
            union all
            select 'category:' || cat.id from public.categories cat
            where cat.store_id = p_store_id and cat.parent_id is null and cat.is_active) s),
    'categories', coalesce((
      select jsonb_object_agg('category:' || cat.id, cat.name) from public.categories cat
      where cat.store_id = p_store_id and cat.parent_id is null and cat.is_active), '{}'::jsonb),
    'campaigns', coalesce((
      select jsonb_agg(to_jsonb(c) - 'organization_id' - 'company_id' || jsonb_build_object(
        'delivered', (select count(*) from public.marketing_deliveries d join public.notification_emails e on e.id = d.email_id
                      where d.campaign_id = c.id and e.status = 'sent'),
        'queued',    (select count(*) from public.marketing_deliveries d join public.notification_emails e on e.id = d.email_id
                      where d.campaign_id = c.id and e.status in ('pending', 'sending')))
        order by c.created_at desc)
      from (select * from public.marketing_campaigns m where m.store_id = p_store_id
            order by m.created_at desc limit 100) c), '[]'::jsonb));
end;
$fn$;

create or replace function public.marketing_configure(
  p_store_id uuid, p_newsletter boolean, p_meta_pixel_id text, p_ga_measurement_id text
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  perform ebim.assert_marketing_admin(p_store_id);
  update public.store_settings ss
     set newsletter_enabled = coalesce(p_newsletter, false),
         meta_pixel_id = nullif(btrim(coalesce(p_meta_pixel_id, '')), ''),
         ga_measurement_id = nullif(upper(btrim(coalesce(p_ga_measurement_id, ''))), '')
   where ss.store_id = p_store_id;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 7. Enviar y detener
-- ---------------------------------------------------------------------------
create or replace function public.marketing_campaign_send(p_campaign_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_campaign public.marketing_campaigns%rowtype;
  v_params   jsonb;
  v_locale   text;
  v_row      record;
  v_token    text;
  v_email    uuid;
  v_count    integer := 0;
begin
  select * into v_campaign from public.marketing_campaigns c where c.id = p_campaign_id for update;
  if not found then
    raise exception 'CAMPANA_NO_ENCONTRADA: esa campana no existe' using errcode = '22023';
  end if;
  perform ebim.assert_marketing_admin(v_campaign.store_id);
  if ebim.tenant_is_suspended(v_campaign.organization_id) then
    raise exception 'TENANT_SUSPENDIDO: la cuenta esta suspendida' using errcode = '42501';
  end if;
  -- Con la fila bloqueada: un doble clic no envia dos veces.
  if v_campaign.status <> 'draft' then
    raise exception 'CAMPANA_YA_ENVIADA: esta campana ya se envio' using errcode = '22023';
  end if;

  select case when ss.default_locale = 'en' then 'en' else 'es' end into v_locale
  from public.store_settings ss where ss.store_id = v_campaign.store_id;
  v_params := ebim.notification_store_params(v_campaign.store_id) || jsonb_build_object(
    'subject', v_campaign.subject, 'title', v_campaign.title, 'message', v_campaign.message,
    'action_label', v_campaign.action_label, 'action_path', v_campaign.action_path);

  for v_row in
    select s.contact_id, s.email from ebim.marketing_segment(v_campaign.store_id, v_campaign.segment) s
    order by s.contact_id limit 20000
  loop
    v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into public.notification_emails (
      organization_id, company_id, store_id, kind, locale, to_address, params, dedupe_key, next_attempt_at, expires_at
    ) values (
      v_campaign.organization_id, v_campaign.company_id, v_campaign.store_id, 'marketing.campaign',
      coalesce(v_locale, 'es'), v_row.email, v_params || jsonb_build_object('unsubscribe_token', v_token),
      'marketing.campaign:' || v_campaign.id::text || ':' || v_row.contact_id::text,
      now() + make_interval(mins => v_count / 20),
      now() + make_interval(mins => v_count / 20) + interval '2 days'
    ) returning id into v_email;
    insert into public.marketing_deliveries (
      organization_id, company_id, campaign_id, contact_id, email_id, unsubscribe_token_hash
    ) values (
      v_campaign.organization_id, v_campaign.company_id, v_campaign.id, v_row.contact_id, v_email,
      encode(sha256(convert_to(v_token, 'UTF8')), 'hex')
    );
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'SEGMENTO_VACIO: no hay nadie suscrito en ese segmento' using errcode = '22023';
  end if;
  update public.marketing_campaigns c
     set status = 'sent', sent_at = now(), recipients = v_count where c.id = v_campaign.id;
  return v_count;
end;
$fn$;

/** Detiene lo que aun no salio. Devuelve cuantos correos se quedaron sin enviar. */
create or replace function public.marketing_campaign_cancel(p_campaign_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_campaign public.marketing_campaigns%rowtype;
  v_count    integer;
begin
  select * into v_campaign from public.marketing_campaigns c where c.id = p_campaign_id for update;
  if not found then
    raise exception 'CAMPANA_NO_ENCONTRADA: esa campana no existe' using errcode = '22023';
  end if;
  perform ebim.assert_marketing_admin(v_campaign.store_id);
  update public.notification_emails e
     set status = 'expired', last_error = 'SUPRIMIDO', updated_at = now()
    from public.marketing_deliveries d
   where d.campaign_id = v_campaign.id and e.id = d.email_id and e.status = 'pending';
  get diagnostics v_count = row_count;
  update public.marketing_campaigns c set status = 'cancelled'
   where c.id = v_campaign.id and c.status = 'sent' and v_count > 0;
  return v_count;
end;
$fn$;

-- ---------------------------------------------------------------------------
-- 8. Permisos
-- ---------------------------------------------------------------------------
revoke execute on function
  ebim.marketing_segment(uuid, text), ebim.assert_marketing_admin(uuid), ebim.marketing_scrub_token()
from public, anon, authenticated;

revoke execute on function
  public.store_marketing_for_slug(text), public.newsletter_subscribe(text, text, text, text),
  public.newsletter_confirm(text), public.newsletter_unsubscribe(text),
  public.marketing_overview(uuid), public.marketing_configure(uuid, boolean, text, text),
  public.marketing_campaign_send(uuid), public.marketing_campaign_cancel(uuid)
from public, anon, authenticated;

grant execute on function
  public.store_marketing_for_slug(text), public.newsletter_subscribe(text, text, text, text),
  public.newsletter_confirm(text), public.newsletter_unsubscribe(text)
to anon, authenticated;

grant execute on function
  public.marketing_overview(uuid), public.marketing_configure(uuid, boolean, text, text),
  public.marketing_campaign_send(uuid), public.marketing_campaign_cancel(uuid)
to authenticated;

select platform_lifecycle.ensure_guards();
