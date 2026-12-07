-- Portada personalizada: `home_layout` version 3 admite `custom` (encendida) y
-- `blocks` (lo que armó el comercio). Las versiones 1 y 2 siguen valiendo y no
-- se toca ninguna fila: ninguna tienda cambia de portada por aplicar esto.
--
-- Listas cerradas, como el resto del contrato del tema: sin HTML ni CSS libre.

-- Un destino: dentro de la tienda (`?ver=todo`) o lo que admite `isSafeHref`.
create or replace function ebim.home_block_href_is_valid(p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $fn$
  select coalesce(
    length(p_value) between 1 and 300
    and p_value !~ '[[:space:][:cntrl:]\\]'
    and (p_value ~ '^\?[A-Za-z0-9_=&%.,:+#-]+$' or p_value ~ '^(https://|/($|[^/])|mailto:|tel:)'),
    false);
$fn$;

create or replace function ebim.home_block_is_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $fn$
  select coalesce((
    select jsonb_typeof(p_value) = 'object'
      and not exists (
        select 1 from jsonb_object_keys(p_value) as k(clave)
        where k.clave not in ('id', 'type', 'enabled', 'settings')
      )
      and jsonb_typeof(p_value -> 'id') = 'string'
      and (p_value ->> 'id') ~ '^[A-Za-z0-9-]{1,40}$'
      and jsonb_typeof(p_value -> 'type') = 'string'
      and (p_value ->> 'type') in (
        'banner', 'campaigns', 'categories', 'products', 'brands',
        'text', 'image', 'video', 'benefits', 'sizes'
      )
      and jsonb_typeof(p_value -> 'enabled') = 'boolean'
      and jsonb_typeof(p_value -> 'settings') = 'object'
      and not exists (
        select 1
        from jsonb_each(p_value -> 'settings') as a(clave, valor)
        where not coalesce(
          case
            when a.clave in ('title', 'text', 'button') then
              jsonb_typeof(a.valor) = 'string'
              and length(a.valor #>> '{}') <=
                case a.clave when 'title' then 120 when 'button' then 40 else 1000 end
              and (a.valor #>> '{}') !~ '<[a-zA-Z/!]'
            when a.clave = 'href' then
              jsonb_typeof(a.valor) = 'string' and ebim.home_block_href_is_valid(a.valor #>> '{}')
            when a.clave = 'image' then
              jsonb_typeof(a.valor) = 'string'
              and (a.valor #>> '{}') ~* '^[0-9a-f-]{36}/[0-9a-f-]{36}/[a-z]+/[a-z0-9_-]+\.(jpg|jpeg|png|webp|avif)$'
            when a.clave = 'video' then
              jsonb_typeof(a.valor) = 'string'
              and (a.valor #>> '{}') ~* '^[0-9a-f-]{36}/[0-9a-f-]{36}/content/video-[0-9a-f-]{36}\.(mp4|webm)$'
            when a.clave = 'images' then
              case when jsonb_typeof(a.valor) <> 'array' then false else
                jsonb_array_length(a.valor) <= 6
                and not exists (
                  select 1 from jsonb_array_elements(a.valor) as i(foto)
                  where not coalesce(
                    jsonb_typeof(i.foto) = 'object'
                    and not exists (
                      select 1 from jsonb_each(i.foto) as f(clave, valor)
                      where f.clave not in ('image', 'href', 'alt') or jsonb_typeof(f.valor) <> 'string'
                    )
                    and (i.foto ->> 'image') ~* '^[0-9a-f-]{36}/[0-9a-f-]{36}/[a-z]+/[a-z0-9_-]+\.(jpg|jpeg|png|webp|avif)$'
                    and (not (i.foto ? 'href') or ebim.home_block_href_is_valid(i.foto ->> 'href'))
                    and length(coalesce(i.foto ->> 'alt', '')) <= 120
                    and coalesce(i.foto ->> 'alt', '') !~ '<[a-zA-Z/!]',
                    false)
                )
              end
            when a.clave = 'category' then
              jsonb_typeof(a.valor) = 'string' and (a.valor #>> '{}') ~* '^[a-z0-9][a-z0-9_-]{0,119}$'
            when a.clave = 'align' then a.valor in ('"left"', '"center"', '"right"')
            when a.clave = 'size' then a.valor in ('"s"', '"m"', '"l"')
            when a.clave = 'space' then a.valor in ('"none"', '"s"', '"m"', '"l"')
            when a.clave = 'source' then a.valor in ('"recent"', '"offers"', '"best"', '"category"')
            when a.clave = 'layout' then
              a.valor in ('"grid"', '"rail"', '"circles"', '"tiles"', '"mosaic"', '"icons"', '"pills"')
            when a.clave = 'columns' then
              jsonb_typeof(a.valor) = 'number' and (a.valor #>> '{}') ~ '^[1-6]$'
            when a.clave = 'limit' then
              jsonb_typeof(a.valor) = 'number' and (a.valor #>> '{}') ~ '^([1-9]|1[0-9]|2[0-4])$'
            when a.clave = 'background' then
              jsonb_typeof(a.valor) = 'string'
              and (a.valor #>> '{}') ~* '^(none|soft|accent|dark|#[0-9a-f]{6})$'
            when a.clave = 'ink' then
              jsonb_typeof(a.valor) = 'string' and (a.valor #>> '{}') ~* '^#[0-9a-f]{6}$'
            when a.clave = 'wide' then jsonb_typeof(a.valor) = 'boolean'
            else false
          end, false)
      )
  ), false);
$fn$;

create or replace function ebim.home_layout_is_valid(p_value jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $fn$
  select coalesce((
    select p_value is not null
     and jsonb_typeof(p_value) = 'object'
     and not exists (
       select 1 from jsonb_object_keys(p_value) as k(clave)
       where k.clave not in ('version', 'sections', 'custom', 'blocks')
     )
     and jsonb_typeof(p_value -> 'version') = 'number'
     and (p_value ->> 'version') in ('1', '2', '3')
     -- La portada personalizada es de la version 3.
     and ((p_value ->> 'version') = '3' or not (p_value ?| array['custom', 'blocks']))
     and jsonb_typeof(p_value -> 'sections') = 'array'
     and not exists (
       select 1 from jsonb_array_elements(p_value -> 'sections') as s(seccion)
       where not ebim.home_section_is_valid(s.seccion)
     )
     and (
       select count(distinct s.seccion ->> 'id')
       from jsonb_array_elements(p_value -> 'sections') as s(seccion)
     ) = jsonb_array_length(p_value -> 'sections')
     and (not (p_value ? 'custom') or jsonb_typeof(p_value -> 'custom') = 'boolean')
     and case
       when not (p_value ? 'blocks') then true
       when jsonb_typeof(p_value -> 'blocks') <> 'array' then false
       else
         jsonb_array_length(p_value -> 'blocks') <= 30
         and not exists (
           select 1 from jsonb_array_elements(p_value -> 'blocks') as b(bloque)
           where not ebim.home_block_is_valid(b.bloque)
         )
         and (
           select count(distinct b.bloque ->> 'id')
           from jsonb_array_elements(p_value -> 'blocks') as b(bloque)
         ) = jsonb_array_length(p_value -> 'blocks')
     end
  ), false);
$fn$;

revoke execute on function
  ebim.home_block_href_is_valid(text), ebim.home_block_is_valid(jsonb), ebim.home_layout_is_valid(jsonb)
from public;
grant execute on function
  ebim.home_block_href_is_valid(text), ebim.home_block_is_valid(jsonb), ebim.home_layout_is_valid(jsonb)
to anon, authenticated, service_role;

comment on function ebim.home_block_is_valid(jsonb) is
  'Un bloque de la portada personalizada: tipo y ajustes de listas cerradas. Sin HTML ni CSS.';
comment on function ebim.home_layout_is_valid(jsonb) is
  'Orden de la Home: versiones 1, 2 y 3 (portada personalizada por bloques).';
