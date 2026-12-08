-- =============================================================================
-- Buscador rapido con 15 000 productos (2026-12-07).
--
-- Los mismos resultados, sin cambiar firmas, permisos ni datos. Unica diferencia:
-- con DOS letras el autocompletado sugiere por comienzo de palabra.
--  · busca por el indice de texto en vez de recorrer el catalogo;
--  · ordena solo la pagina que se pinta y lee su ficha al final;
--  · el autocompletado ya no calcula precio ni stock, que no enseña.
-- CREATE OR REPLACE conserva los permisos.
-- =============================================================================

CREATE OR REPLACE FUNCTION ebim.search_catalog(p_store_id uuid, p_query text, p_filters jsonb, p_sort text, p_limit integer, p_offset integer, p_include_unpublished boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_filters   jsonb   := coalesce(p_filters, '{}'::jsonb);
  v_norm      text    := ebim.search_normalize(p_query);
  v_query     tsquery;
  v_limit     integer := least(greatest(coalesce(p_limit, 24), 1), 60);
  v_offset    integer := greatest(coalesce(p_offset, 0), 0);
  v_sort      text    := coalesce(nullif(btrim(coalesce(p_sort, '')), ''), 'relevance');
  v_category  text    := nullif(btrim(coalesce(v_filters ->> 'category', '')), '');
  -- P18 · La categoria pedida Y SU DESCENDENCIA. Se resuelve una vez, aqui:
  -- dentro del `where` obligaria a recorrer el arbol por fila.
  --
  -- Si el slug no existe, `array_agg` devuelve NULL y `= any (null)` no deja
  -- pasar ninguna fila — que es exactamente lo que hacia el filtro por slug
  -- cuando no encontraba nada.
  v_category_ids uuid[] := case
    when nullif(btrim(coalesce(v_filters ->> 'category', '')), '') is null then null
    else (
      select array_agg(s.category_id)
      from public.categories c
      cross join lateral ebim.category_subtree(c.id) s
      where c.store_id = p_store_id
        and lower(c.slug) = lower(btrim(v_filters ->> 'category'))
    )
  end;
  v_brands    text[];
  v_brand_ids uuid[];
  v_avail     text    := coalesce(nullif(btrim(coalesce(v_filters ->> 'availability', '')), ''), 'all');
  -- P18 · «Solo lo rebajado». Un booleano y no una lista: es un si/no, y el
  -- valor que no sea booleano se ignora en vez de reventar, como el resto de
  -- este bloque — es un filtro, no una orden de cobro.
  v_discount  boolean := coalesce((v_filters ->> 'discounted')::boolean, false);
  -- 2026-11-20 · «Ver los productos» de UNA campaña de productos concretos.
  v_promo_ids uuid[];
  v_price_min numeric;
  v_price_max numeric;
  v_attrs     jsonb   := case when jsonb_typeof(v_filters -> 'attributes') = 'object'
                              then v_filters -> 'attributes' else '{}'::jsonb end;
  v_terms     text[] := ebim.search_terms(p_query);
  v_org       uuid;
  v_company   uuid;
  v_attr_ids  uuid[];
  v_long      text;
  v_text_brands     uuid[] := '{}'::uuid[];
  v_text_categories uuid[] := '{}'::uuid[];
  v_result    jsonb;
begin
  select s.organization_id, s.company_id into v_org, v_company
  from public.stores s where s.id = p_store_id;

  if v_sort not in ('relevance', 'price-asc', 'price-desc', 'name', 'recent', 'discount') then
    v_sort := 'relevance';
  end if;

  if jsonb_typeof(v_filters -> 'brands') = 'array' then
    select array_agg(lower(btrim(b.value #>> '{}')))
      into v_brands
      from jsonb_array_elements(v_filters -> 'brands') as b(value)
     where jsonb_typeof(b.value) = 'string'
       and btrim(b.value #>> '{}') <> '';
  end if;

  -- Los importes del filtro llegan como TEXTO y se convierten aqui: un numero
  -- de JSON es un double, y un double no es un importe (regla del repositorio
  -- desde P02). Un valor que no sea un numero se ignora en vez de reventar: es
  -- un filtro, no una orden de cobro.
  begin
    v_price_min := nullif(btrim(coalesce(v_filters ->> 'price_min', '')), '')::numeric;
  exception when others then v_price_min := null;
  end;
  begin
    v_price_max := nullif(btrim(coalesce(v_filters ->> 'price_max', '')), '')::numeric;
  exception when others then v_price_max := null;
  end;

  -- 2026-11-20 · Los productos de UNA campaña (`promotion` = uuid). Solo de
  -- una campaña de ESTA tienda que se esté anunciando —activa, vigente y sin
  -- cupón, lo mismo que exige `store_promotions_for_slug`—: el borrador de otra
  -- no se puede listar adivinando su id. Un id que no vale no deja pasar
  -- ninguna fila (`= any('{}')`), igual que una categoría que no existe.
  if nullif(btrim(coalesce(v_filters ->> 'promotion', '')), '') is not null then
    begin
      select coalesce(array_agg(distinct s.product_id), '{}'::uuid[]) into v_promo_ids
        from public.promotions pr
        join public.promotion_scopes s on s.promotion_id = pr.id
       where pr.id = (v_filters ->> 'promotion')::uuid
         and pr.store_id = p_store_id
         and pr.status = 'active'
         and pr.valid_from <= now()
         and (pr.valid_to is null or pr.valid_to > now())
         and not pr.requires_coupon
         and s.scope_kind in ('product', 'variant')
         and not s.is_exclusion
         and s.product_id is not null;
    exception when others then
      v_promo_ids := '{}'::uuid[];
    end;
  end if;

  if v_norm <> '' then
    v_query := ebim.search_tsquery(p_store_id, p_query);
  end if;

  if v_brands is not null then
    select coalesce(array_agg(br.id), '{}'::uuid[]) into v_brand_ids
    from public.brands br where lower(br.code) = any (v_brands);
  end if;

  -- Atributos: AND entre atributos, OR entre los valores de cada uno. Se resuelve
  -- UNA vez por el indice de valores, no producto a producto.
  if v_attrs <> '{}'::jsonb then
    select coalesce(array_agg(x.product_id), '{}'::uuid[]) into v_attr_ids
    from (
      select pav.product_id
      from jsonb_each(v_attrs) as f(code, vals)
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(f.vals) = 'array' then f.vals else '[]'::jsonb end) as v(value)
      join public.attributes a
        on a.organization_id = v_org and a.company_id = v_company and lower(a.code) = lower(f.code)
      join public.attribute_values av
        on av.attribute_id = a.id and lower(av.code) = lower(v.value #>> '{}')
      join public.product_attribute_values pav
        on pav.attribute_id = a.id and pav.value_id = av.id
      where jsonb_typeof(v.value) = 'string'
      group by pav.product_id
      having count(distinct f.code) = (select count(*) from jsonb_object_keys(v_attrs))
    ) x;
  end if;

  -- Las marcas y categorias cuyo NOMBRE coincide: son decenas, y antes se
  -- normalizaba su nombre una vez por producto.
  if v_norm <> '' then
    select t.term into v_long
    from unnest(v_terms) as t(term) order by char_length(t.term) desc limit 1;
    -- El parecido minimo de siempre (0.4), para el operador que usa el indice.
    -- Local: vale para esta transaccion y nada mas.
    perform set_config('pg_trgm.word_similarity_threshold', '0.4', true);

    select coalesce(array_agg(br.id), '{}'::uuid[]) into v_text_brands
    from public.brands br
    where br.organization_id = v_org and br.company_id = v_company
      and ebim.search_normalize(br.name) like '%' || v_norm || '%';

    select coalesce(array_agg(c.id), '{}'::uuid[]) into v_text_categories
    from public.categories c
    where c.store_id = p_store_id and c.is_active
      and ebim.search_normalize(c.name) like '%' || v_norm || '%';
  end if;

  -- Solo las columnas con que se filtra, ordena y cuenta: la ficha de cada
  -- producto se lee al final, para las filas que se van a pintar.
  with facts as materialized (
    select * from ebim.store_public_facts(p_store_id)
  ),
  filtered as materialized (
    select sp.product_id, sp.category_id, sp.published_at,
           p.name, p.brand_id,
           f.price, f.compare_at_price, f.in_stock,
           -- Lo no publicado (solo backoffice) no tiene precio, marca ni categoria publicos.
           f.product_id is not null as pub
    from public.store_products sp
    join public.products p on p.id = sp.product_id
    left join facts f on f.product_id = sp.product_id
    where sp.store_id = p_store_id
      and (p_include_unpublished or f.product_id is not null)
      and (v_category is null or sp.category_id = any (v_category_ids))
      and (v_brand_ids is null or p.brand_id = any (v_brand_ids))
      and (v_promo_ids is null or sp.product_id = any (v_promo_ids))
      and (v_attr_ids is null or sp.product_id = any (v_attr_ids))
      and (v_avail <> 'in-stock' or coalesce(f.in_stock, false))
      -- Rebajado es «hay un antes y es MAYOR».
      and (not v_discount or (f.compare_at_price is not null and f.compare_at_price > f.price))
      and (v_price_min is null or coalesce(f.price, 0) >= v_price_min)
      and (v_price_max is null or coalesce(f.price, 0) <= v_price_max)
  ),
  -- --- Coincidencia por TEXTO, en dos pasadas -------------------------------
  fts as materialized (
    -- Por el indice GIN, no recorriendo el catalogo.
    select p.id as product_id, ts_rank_cd(p.search_vector, v_query) as text_score
    from public.products p
    where v_query is not null
      and p.search_vector @@ v_query
      and p.organization_id = v_org and p.company_id = v_company
  ),
  exact as materialized (
    select f.*, x.text_score
    from filtered f
    join fts x on x.product_id = f.product_id
    union all
    -- La marca y la categoria viven en otras tablas: entran con menos puntos.
    select f.*, 0.05::real
    from filtered f
    where v_norm <> '' and f.pub
      and (f.brand_id = any (v_text_brands) or f.category_id = any (v_text_categories))
      and not exists (select 1 from fts x where x.product_id = f.product_id)
  ),
  fuzzy_ids as materialized (
    -- PLAN B: solo si el texto no encontro nada y la palabra da para comparar.
    -- El indice de trigramas propone por el termino mas largo.
    select p.id as product_id, n.norm
    from public.products p
    cross join lateral (select ebim.search_normalize(p.name) as norm offset 0) n
    where v_norm <> ''
      and char_length(v_norm) >= 4
      and not exists (select 1 from exact)
      and p.organization_id = v_org and p.company_id = v_company
      and v_long operator(extensions.<%) ebim.search_normalize(p.name)
  ),
  fuzzy as (
    -- TODOS los terminos tienen que parecerse: si no, el Y seria un O silencioso.
    select f.*, extensions.word_similarity(v_norm, z.norm)::real as text_score
    from fuzzy_ids z
    join filtered f on f.product_id = z.product_id
    where not exists (
      select 1 from unnest(v_terms) as t(term)
      where extensions.word_similarity(t.term, z.norm) < 0.4
    )
  ),
  matched as (
    -- `origin` dice de que rama salio cada fila.
    select e.*, 'fts'::text as origin from exact e
    union all
    select z.*, 'fuzzy'::text from fuzzy z
    union all
    -- Sin termino de busqueda esto no es una busqueda, es un catalogo.
    select f.*, 0::real, 'browse'::text from filtered f where v_norm = ''
  ),
  counted as materialized (
    -- Lo disponible sube: un resultado agotado no se puede comprar.
    select m.*,
           (m.text_score * 4)::numeric + case when coalesce(m.in_stock, false) then 0.25 else 0 end as score
    from matched m
  ),
  top as materialized (
    -- `limit` y no un numero de orden para todos: solo se ordena lo que se pinta.
    select c.*
    from counted c
    order by
      case when v_sort = 'relevance'  then c.score end desc nulls last,
      case when v_sort = 'price-asc'  then c.price end asc  nulls last,
      case when v_sort = 'price-desc' then c.price end desc nulls last,
      case when v_sort = 'name'       then c.name  end asc  nulls last,
      case when v_sort = 'recent'     then c.published_at end desc nulls last,
      -- Mayor descuento primero: el porcentaje, no el importe.
      case when v_sort = 'discount' then
        case when c.compare_at_price > c.price and c.compare_at_price > 0
             then (c.compare_at_price - c.price) / c.compare_at_price end
      end desc nulls last,
      c.name,
      c.product_id
    limit v_limit offset v_offset
  ),
  ranked as materialized (
    select t.*, row_number() over (
      order by
        case when v_sort = 'relevance'  then t.score end desc nulls last,
        case when v_sort = 'price-asc'  then t.price end asc  nulls last,
        case when v_sort = 'price-desc' then t.price end desc nulls last,
        case when v_sort = 'name'       then t.name  end asc  nulls last,
        case when v_sort = 'recent'     then t.published_at end desc nulls last,
        case when v_sort = 'discount' then
          case when t.compare_at_price > t.price and t.compare_at_price > 0
               then (t.compare_at_price - t.price) / t.compare_at_price end
        end desc nulls last,
        t.name,
        t.product_id
    )::int as rank
    from top t
  ),
  stats as materialized (
    select count(*)::int as total,
           min(c.price)::text as price_min,
           max(c.price)::text as price_max,
           count(*) filter (where coalesce(c.in_stock, false))::int as in_stock
    from counted c
  )
  select jsonb_build_object(
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'product_id', r.product_id,
        'slug',       sp.slug,
        'name',       r.name,
        'sku',        p.sku,
        'description', left(coalesce(case when r.pub then p.description end, ''), 240),
        'kind',       case when r.pub then p.kind end,
        'brand_name', case when r.pub then br.name end,
        'category_slug', case when r.pub then c.slug end,
        'category_name', case when r.pub then c.name end,
        'price',      r.price::text,
        'compare_at_price', r.compare_at_price::text,
        'price_from', x.price_from::text,
        'currency',   case when r.pub then sp.currency end,
        'in_stock',   coalesce(r.in_stock, false),
        'image_path', x.primary_image_path,
        'image_alt',  x.primary_image_alt,
        'published',  (sp.published_at is not null and sp.status = 'published'),
        'score',      round(r.score, 4)::text
      ) order by r.rank)
      from ranked r
      join public.store_products sp on sp.store_id = p_store_id and sp.product_id = r.product_id
      join public.products p on p.id = r.product_id
      left join public.brands br on br.id = r.brand_id
      left join public.categories c
        on c.id = r.category_id and c.store_id = p_store_id and c.is_active
      -- El `limit` impide que el planificador aplane la vista y la resuelva entera.
      left join lateral (
        select v.primary_image_path, v.primary_image_alt, v.price_from
        from public.public_products v
        where v.store_id = p_store_id and v.product_id = r.product_id
        limit 1
      ) x on true
    ), '[]'::jsonb),
    'total', (select total from stats),
    'mode', case
      when v_norm = ''                                           then 'browse'
      when exists (select 1 from counted where origin = 'fts')   then 'fts'
      when exists (select 1 from counted where origin = 'fuzzy') then 'fuzzy'
      else 'empty'
    end,
    'limit',  v_limit,
    'offset', v_offset,
    'sort',   v_sort,
    'facets', jsonb_build_object(
      'categories', coalesce((
        select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'count', g.n) order by c.name)
        from (
          select k.category_id, count(*)::int as n
          from counted k where k.pub and k.category_id is not null
          group by k.category_id
        ) g
        join public.categories c
          on c.id = g.category_id and c.store_id = p_store_id and c.is_active
      ), '[]'::jsonb),
      'brands', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'code', br.code, 'name', case when g.pub then br.name end, 'count', g.n)
               order by case when g.pub then br.name end, br.code)
        from (
          select k.brand_id, k.pub, count(*)::int as n
          from counted k where k.brand_id is not null
          group by k.brand_id, k.pub
        ) g
        join public.brands br on br.id = g.brand_id
      ), '[]'::jsonb),
      'attributes', coalesce((
        select jsonb_agg(x order by x->>'code')
        from (
          select jsonb_build_object(
            'code', a.code,
            'name', a.name,
            'values', jsonb_agg(
              jsonb_build_object('code', av.code, 'label', av.label, 'count', cnt)
              order by av.position, av.label
            )
          ) as x
          from (
            select pav.attribute_id, pav.value_id, count(*)::int as cnt
            from counted c
            join public.product_attribute_values pav on pav.product_id = c.product_id
            where pav.value_id is not null
            group by pav.attribute_id, pav.value_id
          ) g
          join public.attributes a on a.id = g.attribute_id
          join public.attribute_values av on av.id = g.value_id
          where a.is_filterable and a.is_active
          group by a.code, a.name
        ) attrs
      ), '[]'::jsonb),
      'price', (select jsonb_build_object('min', s.price_min, 'max', s.price_max) from stats s),
      'availability', (select jsonb_build_object('in_stock', s.in_stock, 'total', s.total) from stats s)
    )
  )
  into v_result;

  -- El MODO ya viene dentro: explica por que salio lo que salio. Sin el, un
  -- resultado por trigramas parece una busqueda que funciono raro; con el, la
  -- vitrina puede decir "quiza quisiste decir" en vez de fingir que era lo que
  -- se pidio.
  return v_result || jsonb_build_object('query', p_query);
end;
$function$
;

create or replace function public.catalog_suggest_for_slug(
  p_store_slug text,
  p_query      text,
  p_limit      integer default 8
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_store public.stores%rowtype;
  v_slug  text := lower(btrim(coalesce(p_store_slug, '')));
  v_norm  text := ebim.search_normalize(p_query);
  v_limit integer := least(greatest(coalesce(p_limit, 8), 1), 10);
  -- Con dos letras, a comienzo de palabra: dentro de ella casi todo coincide
  -- y el indice de trigramas no puede ayudar.
  v_inside text := case when char_length(v_norm) < 3 then '% ' else '%' end || v_norm || '%';
begin
  -- Dos caracteres como minimo, y la regla vive AQUI y no en el navegador: con
  -- uno solo, "sugerir" es devolver el catalogo entero por cada tecla, y esa es
  -- una denegacion de servicio que el cliente no deberia poder provocar.
  if char_length(v_norm) < 2 then
    return '[]'::jsonb;
  end if;

  select * into v_store
  from public.stores s
  where lower(s.slug) = v_slug and s.status = 'active';

  if not found then
    return '[]'::jsonb;
  end if;

  -- Cuatro origenes con rango explicito: primero lo que EMPIEZA por lo tecleado
  -- (que es lo que el comprador esta escribiendo), luego lo que lo contiene,
  -- luego categorias y marcas. El rango es una columna y no un `order by` sobre
  -- el jsonb: ordenar por el texto de un objeto es ordenar por como se
  -- serializo, que no es una regla que nadie pueda explicar.
  return coalesce((
    select jsonb_agg(s.item order by s.rank, s.label)
    from (
      select * from (
        (
          select 1 as rank, pp.name as label,
                 jsonb_build_object('kind', 'product', 'label', pp.name, 'slug', sp.slug) as item
          from public.store_products sp
          join public.products pp on pp.id = sp.product_id
          where sp.store_id = v_store.id
            and sp.status = 'published' and sp.published_at <= now()
            and pp.organization_id = v_store.organization_id and pp.company_id = v_store.company_id
            and ebim.search_normalize(pp.name) like v_norm || '%'
          order by pp.name
          limit v_limit
        )
        union all
        (
          select 2, pp.name,
                 jsonb_build_object('kind', 'product', 'label', pp.name, 'slug', sp.slug)
          from public.store_products sp
          join public.products pp on pp.id = sp.product_id
          where sp.store_id = v_store.id
            and sp.status = 'published' and sp.published_at <= now()
            and pp.organization_id = v_store.organization_id and pp.company_id = v_store.company_id
            and ebim.search_normalize(pp.name) like v_inside
            and ebim.search_normalize(pp.name) not like v_norm || '%'
          order by pp.name
          limit v_limit
        )
        union all
        (
          select 3, pc.name,
                 jsonb_build_object('kind', 'category', 'label', pc.name, 'slug', pc.slug)
          from public.public_categories pc
          where pc.store_id = v_store.id
            and ebim.search_normalize(pc.name) like '%' || v_norm || '%'
          order by pc.name
          limit 4
        )
        union all
        (
          select 4, b.name,
                 jsonb_build_object('kind', 'brand', 'label', b.name, 'slug', b.code)
          from public.brands b
          where b.organization_id = v_store.organization_id
            and b.company_id = v_store.company_id
            and b.is_active
            and ebim.search_normalize(b.name) like '%' || v_norm || '%'
            and exists (
              select 1 from public.store_products sp
              join public.products pp on pp.id = sp.product_id
              where pp.brand_id = b.id and sp.store_id = v_store.id
                and sp.status = 'published' and sp.published_at <= now()
            )
          order by b.name
          limit 4
        )
      ) u
      order by u.rank, u.label
      limit v_limit
    ) s
  ), '[]'::jsonb);
end;
$fn$;
