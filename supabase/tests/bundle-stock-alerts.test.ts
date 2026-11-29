// @vitest-environment node
/**
 * 2026-11-29 · P1-2 de la auditoría: `bundle_stock_alerts` POR TIENDA, con la
 * misma disponibilidad que el backoffice y la vitrina (`ebim.atp`).
 *
 * La vista anterior sumaba la existencia de todos los almacenes, ignoraba el
 * factor de la unidad y el colchón, y en una tienda sin almacenes avisaba de
 * 0 kits donde había 50. Aquí cada caso se compara con `ebim.atp` del kit y con
 * lo que la vitrina deja comprar.
 *
 * Escenario:
 *   · Sociedad A, dos tiendas. «a1» la abastece LIMA; «a2» la abastece OTRO.
 *     El mismo kit (1 Caja x 12 de guantes talla M) publicado en las dos.
 *   · Sociedad B, una tienda SIN almacenes (modo catálogo), con su propio kit.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import type { JwtClaims } from './harness.ts'
import {
  TENANT_A,
  TENANT_B,
  asRole,
  claimsFor,
  createTestDatabase,
  expectFailure,
  takeOverSessionAs,
} from './harness.ts'

type Row = Record<string, unknown>

/** Lo que siembra el escenario y necesitan los tests. Ver `sembrar`. */
type Datos = {
  a1: string
  a2: string
  b1: string
  guantes: string
  tallaM: string
  kit: string
  tallaMB: string
  kitB: string
  lima: string
  otro: string
}

let db: PGlite
let a1 = ''
let a2 = ''
let b1 = ''
let guantes = ''
let tallaM = ''
let kit = ''
let tallaMB = ''
let kitB = ''
let lima = ''
let otro = ''

const A1 = 'alertas-a1'
const A2 = 'alertas-a2'
const B1 = 'alertas-b1'

/**
 * Rol de la prueba de herencia: miembro de `service_role` (hereda sus grants)
 * pero SIN su `bypassrls`.
 *
 * Lo crea `sembrar`, no un `beforeAll` anidado: `create role` necesita al dueño
 * de la base (`service_role` no tiene CREATEROLE) y los `beforeAll` anidados de
 * Vitest corren justo DESPUÉS del último test del bloque anterior, con la sesión
 * ya manoseada. Sembrándolo, además existe en cada banco desechable.
 */
const MIEMBRO_SERVICE = 'ebim_test_miembro_service'

/**
 * `base` por defecto es el banco compartido del archivo. Los tests que PRESTAN
 * la sesión usan el suyo propio y lo pasan explícito: ver `conBancoPropio`.
 */
async function svc(query: string, params: unknown[] = [], base: PGlite = db): Promise<Row[]> {
  return asRole(base, 'service_role', null, async () => (await base.query<Row>(query, params)).rows)
}

async function id(query: string, params: unknown[] = [], base: PGlite = db): Promise<string> {
  return String((await svc(query, params, base))[0]?.id)
}

/** Lo que el backoffice lee: la vista, como un miembro de `tenant`. */
async function alertas(tenant: typeof TENANT_A, store?: string): Promise<Row[]> {
  return asRole(db, 'authenticated', claimsFor(tenant), async () =>
    (
      await db.query<Row>(
        `select store_id, sku, kind, available_qty::float8 as kits, reorder_point::float8 as umbral,
                limiting_component, warehouse_id, variant_id
           from public.bundle_stock_alerts
          where ($1::uuid is null or store_id = $1)
          order by sku`,
        [store ?? null],
      )
    ).rows,
  )
}

/**
 * La MISMA pregunta pero a la función, sin pasar por la vista: es ejecutable por
 * `authenticated`, así que su autorización tiene que valerse sola.
 */
async function filas(
  tenant: typeof TENANT_A,
  store: string,
  overrides: Partial<JwtClaims> = {},
): Promise<Row[]> {
  return asRole(db, 'authenticated', claimsFor(tenant, overrides), async () =>
    (
      await db.query<Row>(
        `select store_id, sku, available_qty::float8 as kits, limiting_component
           from ebim.bundle_stock_alert_rows($1)
          order by sku`,
        [store],
      )
    ).rows,
  )
}

async function atp(store: string, product: string, variant: string | null = null): Promise<Row> {
  const [row] = await svc(`select ebim.atp($1, $2, $3) as r`, [store, product, variant])
  return row?.r as Row
}

async function vende(slug: string, product: string, quantity: number): Promise<boolean> {
  const rows = await asRole(db, 'anon', null, async () =>
    (
      await db.query<{ r: Row[] }>(`select public.availability_for_slug($1, $2::jsonb) as r`, [
        slug,
        JSON.stringify([{ product_id: product, quantity }]),
      ])
    ).rows,
  )
  return rows[0]?.r?.[0]?.in_stock === true
}

async function nivel(warehouse: string, quantity: number, safety = 0) {
  await svc(`select public.sync_inventory_level($1, $2, $3, $4, null, 'fixture')`, [warehouse, guantes, tallaM, quantity])
  await svc(
    `update public.inventory_levels set safety_stock = $3 where warehouse_id = $1 and variant_id = $2`,
    [warehouse, tallaM, safety],
  )
}

/**
 * Paridad: la cifra de la alerta es la de `ebim.atp` del kit, la vitrina vende
 * exactamente esa cantidad (y no una más), y el componente que limita deja
 * armar exactamente esos kits.
 */
async function paridad(store: string, slug: string, product: string, kits: number) {
  const ref = await atp(store, product)
  expect(Number(ref.available)).toBe(kits)
  if (kits > 0) expect(await vende(slug, product, kits)).toBe(true)
  expect(await vende(slug, product, kits + 1)).toBe(false)
  const [limite] = await svc(
    `select min(floor(coalesce((ebim.atp($1, l.product_id, l.variant_id) ->> 'available')::numeric, 0) / l.quantity))::float8 as kits
       from ebim.expand_stock_lines($1, $2, null, 1) l`,
    [store, product],
  )
  expect(limite?.kits).toBe(kits)
}

/**
 * El escenario del archivo, en UNA sola fuente.
 *
 * La usan el banco compartido y cada banco desechable de los tests que prestan
 * la sesión (`conBancoPropio`). Si el escenario cambia, cambia para todos.
 */
async function sembrar(base: PGlite): Promise<Datos> {
  // Con la sesión recién abierta y el rol intacto. La premisa, explícita: si el
  // banco no abriera con quien puede crear roles, el fallo dice QUIÉN es y no
  // solo «permission denied».
  const [quien] = (
    await base.query<{ usuario: string; puede: boolean }>(
      `select current_user::text as usuario,
              coalesce((select r.rolsuper or r.rolcreaterole
                          from pg_roles r where r.rolname = current_user), false) as puede`,
    )
  ).rows
  if (!quien?.puede) {
    throw new Error(`La sesión del banco abre como «${quien?.usuario}», que no puede crear roles`)
  }
  await base.exec(`
    do $$
    begin
      if not exists (select 1 from pg_catalog.pg_roles where rolname = '${MIEMBRO_SERVICE}') then
        create role ${MIEMBRO_SERVICE} nologin inherit;
      end if;
    end $$;
    grant service_role to ${MIEMBRO_SERVICE};`)

  const svcB = (query: string, params: unknown[] = []) => svc(query, params, base)
  const idB = (query: string, params: unknown[] = []) => id(query, params, base)

  for (const [tenant, slug] of [
    [TENANT_A, A1],
    [TENANT_B, B1],
  ] as const) {
    await svcB(`select public.bootstrap_tenant($1, $2, $3, $4, $5, $6, $7, 'Tienda', 'PEN')`, [
      tenant.organizationId, tenant.companyId, tenant.slug, tenant.slug, tenant.adminEmail, tenant.ownerId, slug,
    ])
  }
  await svcB(
    `insert into public.stores (organization_id, company_id, slug, name, status, currency)
     values ($1, $2, $3, 'Tienda A2', 'active', 'PEN')`,
    [TENANT_A.organizationId, TENANT_A.companyId, A2],
  )
  await svcB(`update public.stores set status = 'active'`)
  const tiendaA1 = await idB(`select id from public.stores where slug = $1`, [A1])
  const tiendaA2 = await idB(`select id from public.stores where slug = $1`, [A2])
  const tiendaB1 = await idB(`select id from public.stores where slug = $1`, [B1])

  const insertProduct = `
    insert into public.products
      (organization_id, company_id, store_id, sku, slug, name, price, currency, stock, status, published_at, kind)
    values ($1, $2, $3, $4, $5, $6, '10.00', 'PEN', $7, 'published', now(), $8::public.product_kind)
    returning id`
  const insertVariant = `
    insert into public.product_variants
      (organization_id, company_id, store_id, product_id, sku, name, price, stock, is_active, is_default)
    values ($1, $2, $3, $4, 'GU-M', 'Talla M', null, $5, true, true) returning id`

  async function recetaCaja12(tenant: typeof TENANT_A, store: string, varStock: number) {
    const S = [tenant.organizationId, tenant.companyId, store]
    const comp = await idB(insertProduct, [...S, 'GU', 'guantes', 'Guantes nitrilo', 0, 'variant'])
    const k = await idB(insertProduct, [...S, 'KIT-GU', 'kit-guantes', 'Kit guantes', 0, 'bundle'])
    const m = await idB(insertVariant, [...S, comp, varStock])
    const und = await idB(
      `insert into public.units_of_measure (organization_id, company_id, code, name) values ($1, $2, 'UND', 'Unidad') returning id`,
      [tenant.organizationId, tenant.companyId],
    )
    const caja = await idB(
      `insert into public.units_of_measure (organization_id, company_id, code, name) values ($1, $2, 'CJ12', 'Caja x 12') returning id`,
      [tenant.organizationId, tenant.companyId],
    )
    await svcB(
      `insert into public.product_uoms (organization_id, company_id, store_id, product_id, uom_id, factor, is_base, is_sellable)
       values ($1, $2, $3, $4, $5, 1, true, true), ($1, $2, $3, $4, $6, 12, false, true)`,
      [...S, comp, und, caja],
    )
    await svcB(
      `insert into public.bundle_items
         (organization_id, company_id, store_id, bundle_product_id, component_product_id, component_kind,
          component_variant_id, quantity, uom_id)
       values ($1, $2, $3, $4, $5, 'variant', $6, 1, $7)`,
      [...S, k, comp, m, caja],
    )
    return { comp, k, m }
  }

  const a = await recetaCaja12(TENANT_A, tiendaA1, 999)
  const b = await recetaCaja12(TENANT_B, tiendaB1, 600)

  // El mismo kit (y su componente) publicados también en a2.
  for (const [product, slug] of [
    [a.k, 'kit-guantes'],
    [a.comp, 'guantes'],
  ] as const) {
    await svcB(
      `insert into public.store_products (organization_id, company_id, store_id, product_id, slug, status, price, currency, published_at)
       values ($1, $2, $3, $4, $5, 'published', 10, 'PEN', now() - interval '1 day')`,
      [TENANT_A.organizationId, TENANT_A.companyId, tiendaA2, product, slug],
    )
  }

  const insertWarehouse = `insert into public.warehouses (organization_id, company_id, code, name) values ($1, $2, $3, $4) returning id`
  const cdLima = await idB(insertWarehouse, [TENANT_A.organizationId, TENANT_A.companyId, 'LIMA', 'CD Lima'])
  const cdOtro = await idB(insertWarehouse, [TENANT_A.organizationId, TENANT_A.companyId, 'OTRO', 'CD Norte'])
  await svcB(
    `insert into public.store_warehouses (organization_id, company_id, store_id, warehouse_id)
     values ($1, $2, $3, $4), ($1, $2, $5, $6)`,
    [TENANT_A.organizationId, TENANT_A.companyId, tiendaA1, cdLima, tiendaA2, cdOtro],
  )

  return {
    a1: tiendaA1, a2: tiendaA2, b1: tiendaB1,
    guantes: a.comp, tallaM: a.m, kit: a.k,
    tallaMB: b.m, kitB: b.k,
    lima: cdLima, otro: cdOtro,
  }
}

/**
 * Deja a1 y b1 con alerta: 11 uds en LIMA (menos de una caja → 0 kits) y el
 * componente de b1 a 0. Es el estado de partida de los tests de conexión, en
 * una sola fuente para que no se desparrame por cada banco desechable.
 */
async function bajarExistencias(base: PGlite, d: Datos): Promise<void> {
  await svc(`select public.sync_inventory_level($1, $2, $3, 11, null, 'fixture')`, [d.lima, d.guantes, d.tallaM], base)
  await svc(
    `update public.inventory_levels set safety_stock = 0 where warehouse_id = $1 and variant_id = $2`,
    [d.lima, d.tallaM],
    base,
  )
  await svc(`update public.product_variants set stock = 0 where id = $1`, [d.tallaMB], base)
}

/**
 * Un banco PROPIO, sembrado igual y desechado al salir.
 *
 * Hace falta porque en PGlite prestar la sesión con `set session authorization`
 * NO tiene vuelta: ni `reset session authorization` ni `SET LOCAL` + `rollback`
 * la devuelven (las dos cosas, medidas: la sesión se quedaba con el rol y
 * contaminaba el resto del archivo). Así que la conexión que se presta se tira.
 * Coste: cargar la instantánea ya migrada y sembrar, por test.
 */
async function conBancoPropio(usar: (base: PGlite, datos: Datos) => Promise<void>): Promise<void> {
  const base = await createTestDatabase()
  try {
    const datos = await sembrar(base)
    await bajarExistencias(base, datos)
    await usar(base, datos)
  } finally {
    await base.close()
  }
}

beforeAll(async () => {
  db = await createTestDatabase()
  ;({ a1, a2, b1, guantes, tallaM, kit, tallaMB, kitB, lima, otro } = await sembrar(db))
}, 240_000)

afterAll(async () => {
  await db?.close()
})

describe('kit con un componente variante en Caja x 12, por tienda', () => {
  it('30 uds en LIMA: a1 avisa 2 kits (no 30) y dice qué componente limita', async () => {
    await nivel(lima, 30)
    await nivel(otro, 72)
    const [alerta] = await alertas(TENANT_A, a1)
    expect(alerta).toMatchObject({ sku: 'KIT-GU', kind: 'bundle_low', kits: 2, umbral: 5, limiting_component: 'Talla M' })
    expect(alerta?.warehouse_id).toBeNull()
    expect(alerta?.variant_id).toBeNull()
    await paridad(a1, A1, kit, 2)
  })

  it('el mismo kit en dos tiendas: cada una con su cifra, y solo avisa la que está baja', async () => {
    await nivel(lima, 30) // a1 → 2 kits
    await nivel(otro, 72) // a2 → 6 kits
    expect(await alertas(TENANT_A, a2)).toEqual([])
    await paridad(a2, A2, kit, 6)

    await nivel(otro, 60) // a2 → 5 kits: el umbral es INCLUSIVO
    const [enA2] = await alertas(TENANT_A, a2)
    expect(enA2).toMatchObject({ kits: 5 })
    await paridad(a2, A2, kit, 5)
    const [enA1] = await alertas(TENANT_A, a1)
    expect(enA1).toMatchObject({ kits: 2 })
  })

  it('un almacén que NO abastece la tienda no cuenta', async () => {
    await nivel(lima, 11) // menos de una caja
    await nivel(otro, 600) // abastece a a2, no a a1
    const [alerta] = await alertas(TENANT_A, a1)
    expect(alerta).toMatchObject({ kits: 0, limiting_component: 'Talla M' })
    await paridad(a1, A1, kit, 0)
    expect(await alertas(TENANT_A, a2)).toEqual([])
  })

  it('el colchón se descuenta como en la vitrina', async () => {
    await nivel(lima, 60, 55) // 5 uds libres → 0 kits
    expect((await alertas(TENANT_A, a1))[0]).toMatchObject({ kits: 0 })
    await paridad(a1, A1, kit, 0)

    await nivel(lima, 60, 0) // 60 uds → 5 kits → avisa (≤ 5)
    expect((await alertas(TENANT_A, a1))[0]).toMatchObject({ kits: 5 })

    await nivel(lima, 72, 0) // 6 kits → no avisa
    expect(await alertas(TENANT_A, a1)).toEqual([])
  })
})

describe('tienda sin almacenes (modo catálogo)', () => {
  it('600 uds en catálogo son 50 kits: no avisa (antes avisaba 0)', async () => {
    await svc(`update public.product_variants set stock = 600 where id = $1`, [tallaMB])
    expect(await alertas(TENANT_B, b1)).toEqual([])
    await paridad(b1, B1, kitB, 50)
  })

  it('60 uds son 5 kits: avisa con el factor de la caja', async () => {
    await svc(`update public.product_variants set stock = 60 where id = $1`, [tallaMB])
    expect((await alertas(TENANT_B, b1))[0]).toMatchObject({ sku: 'KIT-GU', kits: 5, limiting_component: 'Talla M' })
    await paridad(b1, B1, kitB, 5)
  })
})

describe('cuándo NO se emite bundle_low', () => {
  it('publicación futura: avisa solo desde la fecha efectiva', async () => {
    await nivel(otro, 0) // a2 → 0 kits
    await svc(
      `update public.store_products set published_at = now() + interval '1 day' where store_id = $1 and product_id = $2`,
      [a2, kit],
    )
    expect(await alertas(TENANT_A, a2)).toEqual([])
    await svc(
      `update public.store_products set published_at = now() - interval '1 minute' where store_id = $1 and product_id = $2`,
      [a2, kit],
    )
    expect((await alertas(TENANT_A, a2))[0]).toMatchObject({ kits: 0 })
  })

  it('ERP vencido: no hay bundle_low, y el componente conserva su aviso stale', async () => {
    await nivel(lima, 11)
    await svc(
      `update public.warehouses set source = 'erp', stale_after = interval '1 hour', stale_policy = 'unknown' where id = $1`,
      [lima],
    )
    await svc(`update public.inventory_levels set synced_at = now() - interval '5 hours' where warehouse_id = $1`, [lima])
    try {
      expect((await atp(a1, kit)).unknown).toBe(true)
      expect(await alertas(TENANT_A, a1)).toEqual([])
      const stale = await asRole(db, 'authenticated', claimsFor(TENANT_A), async () =>
        (
          await db.query<Row>(
            `select kind from public.inventory_alerts where warehouse_id = $1 and variant_id = $2 and kind = 'stale'`,
            [lima, tallaM],
          )
        ).rows,
      )
      expect(stale).toHaveLength(1)
    } finally {
      await svc(`update public.warehouses set source = 'local', stale_after = null where id = $1`, [lima])
      await svc(`update public.inventory_levels set synced_at = now() where warehouse_id = $1`, [lima])
    }
  })

  it('bajo pedido: se vende igual, no es «casi agotado»', async () => {
    await nivel(lima, 11)
    await svc(`update public.warehouses set allows_backorder = true where id = $1`, [lima])
    try {
      expect((await atp(a1, kit)).backorder).toBe(true)
      expect(await alertas(TENANT_A, a1)).toEqual([])
    } finally {
      await svc(`update public.warehouses set allows_backorder = false where id = $1`, [lima])
    }
    expect((await alertas(TENANT_A, a1))[0]).toMatchObject({ kits: 0 })
  })

  it('un kit mal configurado no oculta las alertas válidas de los otros', async () => {
    await nivel(lima, 11)
    const S = [TENANT_A.organizationId, TENANT_A.companyId, a1]
    const insert = `insert into public.products
      (organization_id, company_id, store_id, sku, slug, name, price, currency, stock, status, published_at, kind)
      values ($1, $2, $3, $4, $5, $6, '10.00', 'PEN', 0, 'published', now(), 'bundle') returning id`
    // Sin componentes.
    await id(insert, [...S, 'KIT-VACIO', 'kit-vacio', 'Kit vacío'])
    // Con una unidad que el componente no tiene configurada.
    const roto = await id(insert, [...S, 'KIT-ROTO', 'kit-roto', 'Kit roto'])
    const sinFactor = await id(
      `insert into public.units_of_measure (organization_id, company_id, code, name) values ($1, $2, 'PAQ', 'Paquete') returning id`,
      [TENANT_A.organizationId, TENANT_A.companyId],
    )
    await svc(
      `insert into public.bundle_items
         (organization_id, company_id, store_id, bundle_product_id, component_product_id, component_kind,
          component_variant_id, quantity, uom_id)
       values ($1, $2, $3, $4, $5, 'variant', $6, 1, $7)`,
      [...S, roto, guantes, tallaM, sinFactor],
    )
    const filas = await alertas(TENANT_A, a1)
    expect(filas.map((f) => f.sku)).toEqual(['KIT-GU'])
  })
})

describe('permisos: los mismos que con la vista anterior', () => {
  it('cada miembro ve solo su sociedad; service_role ve todas', async () => {
    await nivel(lima, 11) // a1 avisa
    await svc(`update public.product_variants set stock = 0 where id = $1`, [tallaMB]) // b1 avisa

    const deA = await alertas(TENANT_A)
    expect(new Set(deA.map((f) => f.store_id))).not.toContain(b1)
    expect(deA.some((f) => f.store_id === a1)).toBe(true)

    const deB = await alertas(TENANT_B)
    expect(deB.map((f) => f.store_id)).toEqual([b1])

    // service_role: todas las sociedades, como con bypassrls en la vista anterior.
    const todas = await svc(`select distinct store_id from public.bundle_stock_alerts`)
    const tiendas = new Set(todas.map((f) => f.store_id))
    expect(tiendas.has(a1)).toBe(true)
    expect(tiendas.has(b1)).toBe(true)
  })

  it('un token que declara la sociedad A sin membresía no ve nada', async () => {
    const filas = await asRole(
      db,
      'authenticated',
      claimsFor(TENANT_A, { sub: '0a000000-0000-4000-8000-0000000000ee', email: 'intruso@otro.test' }),
      async () => (await db.query<Row>(`select sku from public.bundle_stock_alerts`)).rows,
    )
    expect(filas).toEqual([])
  })

  it('anon no lee la vista ni ejecuta la función', async () => {
    expect(
      await expectFailure(() =>
        asRole(db, 'anon', null, async () => (await db.query(`select 1 from public.bundle_stock_alerts`)).rows),
      ),
    ).toMatch(/permission denied/)
    expect(
      await expectFailure(() =>
        asRole(db, 'anon', null, async () => (await db.query(`select 1 from ebim.bundle_stock_alert_rows(null)`)).rows),
      ),
    ).toMatch(/permission denied/)
  })

  it('no se amplía la superficie de authenticated: sigue sin ejecutar ebim.atp ni expand_stock_lines', async () => {
    const [row] = await svc(`
      select has_function_privilege('authenticated', 'ebim.atp(uuid,uuid,uuid)', 'execute') as atp,
             has_function_privilege('authenticated', 'ebim.expand_stock_lines(uuid,uuid,uuid,numeric)', 'execute') as expand,
             has_function_privilege('anon', 'ebim.bundle_stock_alert_rows(uuid)', 'execute') as anon_rows,
             has_table_privilege('anon', 'public.bundle_stock_alerts', 'select') as anon_view`)
    expect(row).toEqual({ atp: false, expand: false, anon_rows: false, anon_view: false })
  })

  it('el contrato de la vista: 14 columnas con sus tipos y security_invoker', async () => {
    const cols = await svc(`
      select attname as c, format_type(atttypid, atttypmod) as t from pg_attribute
       where attrelid = 'public.bundle_stock_alerts'::regclass and attnum > 0 and not attisdropped order by attnum`)
    expect(cols.map((r) => `${r.c}:${r.t}`)).toEqual([
      'organization_id:uuid', 'company_id:uuid', 'store_id:uuid', 'warehouse_id:uuid', 'warehouse_code:text',
      'product_id:uuid', 'variant_id:uuid', 'sku:text', 'name:text', 'kind:text', 'available_qty:numeric',
      'reorder_point:numeric', 'synced_at:timestamp with time zone', 'limiting_component:text',
    ])
    const [opts] = await svc(`select reloptions from pg_class where oid = 'public.bundle_stock_alerts'::regclass`)
    expect(opts?.reloptions).toEqual(['security_invoker=on'])
  })

  it('el contrato de la función: SECURITY DEFINER, stable y search_path vacío', async () => {
    const [fn] = await svc(`
      select p.prosecdef as definer, p.provolatile::text as volatilidad, p.proconfig as config
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'ebim' and p.proname = 'bundle_stock_alert_rows'`)
    expect(fn?.definer).toBe(true)
    expect(fn?.volatilidad).toBe('s')
    // `search_path` fijado a vacío (el entrecomillado lo decide Postgres).
    const config = (fn?.config as string[] | null) ?? []
    expect(config.map((c) => c.replace(/"/g, ''))).toEqual(['search_path='])
  })
})

/**
 * La función es ejecutable por `authenticated` (la vista `security_invoker` lo
 * exige), así que cualquiera puede llamarla con el id de tienda que quiera. Lo
 * que se comprueba aquí es la función SOLA, sin la vista delante.
 */
describe('la función, llamada directamente', () => {
  it('a un miembro le devuelve exactamente lo que ve en la vista', async () => {
    await nivel(lima, 11)
    const deLaVista = await alertas(TENANT_A, a1)
    const deLaFuncion = await filas(TENANT_A, a1)
    expect(deLaFuncion.map((f) => f.sku)).toEqual(['KIT-GU'])
    expect(deLaFuncion).toEqual(
      deLaVista.map((f) => ({
        store_id: f.store_id,
        sku: f.sku,
        kits: f.kits,
        limiting_component: f.limiting_component,
      })),
    )
  })

  it('un miembro de A que pide la tienda de B no recibe nada', async () => {
    await svc(`update public.product_variants set stock = 0 where id = $1`, [tallaMB])
    // La alerta de esa tienda existe: la ve B.
    expect((await alertas(TENANT_B, b1))[0]).toMatchObject({ sku: 'KIT-GU', kits: 0 })
    // Y A no la ve ni llamando a la función con ese id de tienda.
    expect(await filas(TENANT_A, b1)).toEqual([])
  })

  it('un token que declara la sociedad A sin membresía tampoco pasa por la función', async () => {
    await nivel(lima, 11)
    expect(await filas(TENANT_A, a1)).toHaveLength(1)
    expect(
      await filas(TENANT_A, a1, {
        sub: '0a000000-0000-4000-8000-0000000000ee',
        email: 'intruso@otro.test',
      }),
    ).toEqual([])
  })
})

/**
 * 2026-11-29 · Dos sociedades de la MISMA organización.
 *
 * A y B son organizaciones distintas, así que los casos de arriba no aíslan la
 * comprobación de `company_id`: aquí la organización coincide y solo cambia la
 * sociedad. El dueño de A declara las dos en el JWT pero solo es miembro de la
 * suya; `can_access` exige la membresía del par exacto, no basta el claim.
 *
 * Banco propio: añade una sociedad, una tienda y un miembro, y el resto del
 * archivo cuenta con el escenario de `sembrar` tal cual.
 */
const SOCIEDAD_A2 = '0a000000-0000-4000-8000-0000000000c9'
const MIEMBRO_A2 = '0a000000-0000-4000-8000-0000000000d9'

/** El dueño de A con las DOS sociedades en el JWT, miembro solo de la suya. */
const duenoConAmbas = () =>
  claimsFor(TENANT_A, {
    companies: [
      { id: TENANT_A.companyId, role: 'admin' },
      { id: SOCIEDAD_A2, role: 'admin' },
    ],
  })

/** Quien SÍ es miembro de la segunda sociedad (y solo de ella). */
const miembroA2 = (companies: string[] = [SOCIEDAD_A2]) =>
  claimsFor(TENANT_A, {
    sub: MIEMBRO_A2,
    email: 'a2@tenant-a.com',
    companies: companies.map((company) => ({ id: company, role: 'admin' })),
    active_company: SOCIEDAD_A2,
  })

async function conSegundaSociedad(
  usar: (base: PGlite, datos: Datos, tiendaA2: string) => Promise<void>,
): Promise<void> {
  await conBancoPropio(async (base, d) => {
    const S = [TENANT_A.organizationId, SOCIEDAD_A2]
    await svc(
      `insert into public.stores (organization_id, company_id, slug, name, status, currency)
       values ($1, $2, 'alertas-sociedad-a2', 'Tienda sociedad A2', 'active', 'PEN')`,
      S,
      base,
    )
    const tienda = await id(`select id from public.stores where slug = 'alertas-sociedad-a2'`, [], base)
    // Modo catálogo y componente sin stock: el kit queda en 0 → alerta.
    const producto = `
      insert into public.products
        (organization_id, company_id, store_id, sku, slug, name, price, currency, stock, status, published_at, kind)
      values ($1, $2, $3, $4, $5, $6, '10.00', 'PEN', 0, 'published', now() - interval '1 day', $7::public.product_kind)
      returning id`
    const comp = await id(producto, [...S, tienda, 'A2-COMP', 'a2-comp', 'Componente A2', 'simple'], base)
    const kitA2 = await id(producto, [...S, tienda, 'KIT-A2', 'kit-a2', 'Kit A2', 'bundle'], base)
    await svc(
      `insert into public.bundle_items
         (organization_id, company_id, store_id, bundle_product_id, component_product_id, component_kind, quantity)
       values ($1, $2, $3, $4, $5, 'simple', 1)`,
      [...S, tienda, kitA2, comp],
      base,
    )
    await svc(
      `insert into public.tenant_members (organization_id, company_id, user_id, email, role, status)
       values ($1, $2, $3, 'a2@tenant-a.com', 'admin', 'active')`,
      [...S, MIEMBRO_A2],
      base,
    )
    // Premisa: hay alerta en las dos sociedades, así que un `[]` es filtro y no vacío.
    const tiendas = new Set(
      (await svc(`select store_id from public.bundle_stock_alerts`, [], base)).map((f) => f.store_id),
    )
    expect(tiendas.has(d.a1)).toBe(true)
    expect(tiendas.has(tienda)).toBe(true)
    await usar(base, d, tienda)
  })
}

describe('dos sociedades de la misma organización', () => {
  it(
    'la vista: el JWT con ambas sociedades solo enseña la de la membresía; el miembro de la otra ve la suya',
    async () => {
      await conSegundaSociedad(async (base, d, tiendaA2) => {
        const delDueno = await asRole(base, 'authenticated', duenoConAmbas(), async () =>
          (await base.query<Row>(`select store_id, company_id from public.bundle_stock_alerts`)).rows,
        )
        expect(delDueno.some((f) => f.store_id === d.a1)).toBe(true)
        expect(delDueno.every((f) => f.company_id === TENANT_A.companyId)).toBe(true)
        expect(delDueno.some((f) => f.store_id === tiendaA2)).toBe(false)

        // Control positivo: la alerta existe y su miembro la ve.
        const delMiembro = await asRole(base, 'authenticated', miembroA2(), async () =>
          (await base.query<Row>(`select store_id, sku from public.bundle_stock_alerts`)).rows,
        )
        expect(delMiembro).toEqual([{ store_id: tiendaA2, sku: 'KIT-A2' }])
      })
    },
    240_000,
  )

  it(
    'la función llamada directamente: tampoco cruza de sociedad, en ninguno de los dos sentidos',
    async () => {
      await conSegundaSociedad(async (base, d, tiendaA2) => {
        const directa = (claims: JwtClaims, store: string) =>
          asRole(base, 'authenticated', claims, async () =>
            (await base.query<Row>(`select sku from ebim.bundle_stock_alert_rows($1)`, [store])).rows,
          )
        expect(await directa(duenoConAmbas(), tiendaA2)).toEqual([])
        // Control positivo: con su membresía sí la recibe.
        expect((await directa(miembroA2(), tiendaA2)).map((f) => f.sku)).toEqual(['KIT-A2'])
        // Y el miembro de A2 con las dos en el JWT no recibe la de la sociedad A.
        expect(await directa(miembroA2([TENANT_A.companyId, SOCIEDAD_A2]), d.a1)).toEqual([])
        expect(await directa(duenoConAmbas(), d.a1)).not.toEqual([])
      })
    },
    240_000,
  )
})

/**
 * Lo que una función SECURITY DEFINER ve del llamador NO es lo mismo según cómo
 * llegó. `asRole` imita PostgREST (`SET ROLE` por petición, GUC `role` con el
 * nombre del rol). Una CONEXIÓN directa —el editor SQL, psql, el pooler,
 * pg_cron, un cliente de Postgres dentro de una Edge Function— no hace
 * `SET ROLE`: el GUC vale `none` y el rol real es `session_user`. Con la
 * detección anterior (`current_setting('role') = 'service_role'`) el servidor
 * se quedaba sin filas y sin error.
 *
 * Cada test que presta la sesión (`takeOverSessionAs`) carga su PROPIA instancia
 * y la tira: en PGlite ese préstamo no tiene vuelta. Ver `conBancoPropio`.
 */
describe('permisos con el rol de una conexión real, sin SET ROLE', () => {
  it(
    'premisa: el GUC role es «none» y el rol real es session_user',
    async () => {
      await conBancoPropio(async (base) => {
        const [dentro] = await takeOverSessionAs(base, 'service_role', null, async () =>
          (
            await base.query<Row>(
              `select current_setting('role', true) as role,
                      session_user::text as usuario,
                      current_user::text  as efectivo`,
            )
          ).rows,
        )
        expect(dentro).toEqual({ role: 'none', usuario: 'service_role', efectivo: 'service_role' })
      })
    },
    240_000,
  )

  it(
    'service_role conectado sigue viendo todas las sociedades, en la vista y en la función',
    async () => {
      await conBancoPropio(async (base, d) => {
        await takeOverSessionAs(base, 'service_role', null, async () => {
          const tiendas = (
            await base.query<Row>(`select distinct store_id from public.bundle_stock_alerts`)
          ).rows
          const ids = new Set(tiendas.map((f) => f.store_id))
          expect(ids.has(d.a1)).toBe(true)
          expect(ids.has(d.b1)).toBe(true)

          // Y la función directamente, para una tienda de la otra sociedad.
          const directo = (
            await base.query<Row>(`select sku from ebim.bundle_stock_alert_rows($1)`, [d.b1])
          ).rows
          expect(directo.map((f) => f.sku)).toEqual(['KIT-GU'])
        })
      })
    },
    240_000,
  )

  // Este NO presta la sesión: corre tal cual abre el banco. Por eso se queda en
  // el banco compartido.
  it('la sesión del dueño de la base (editor SQL, migraciones) también ve todas', async () => {
    await nivel(lima, 11)
    await svc(`update public.product_variants set stock = 0 where id = $1`, [tallaMB])

    // Sin `SET ROLE` ni claims: tal cual corre una migración o el editor SQL.
    const [premisa] = (
      await db.query<Row>(`select current_setting('role', true) as role,
                                  coalesce(current_setting('request.jwt.claims', true), '') as claims`)
    ).rows
    expect(premisa).toEqual({ role: 'none', claims: '' })

    const tiendas = (await db.query<Row>(`select distinct store_id from public.bundle_stock_alerts`)).rows
    const ids = new Set(tiendas.map((f) => f.store_id))
    expect(ids.has(a1)).toBe(true)
    expect(ids.has(b1)).toBe(true)
  })

  it(
    'authenticated conectado NO se confunde con el servidor',
    async () => {
      await conBancoPropio(async (base, d) => {
        await takeOverSessionAs(base, 'authenticated', claimsFor(TENANT_A), async () => {
          const suyas = (
            await base.query<Row>(`select store_id, sku from public.bundle_stock_alerts`)
          ).rows
          expect(suyas.some((f) => f.store_id === d.a1)).toBe(true)
          expect(suyas.every((f) => f.store_id !== d.b1)).toBe(true)

          // Ni la función le abre la puerta a la tienda de otra sociedad.
          const deOtra = (
            await base.query<Row>(`select sku from ebim.bundle_stock_alert_rows($1)`, [d.b1])
          ).rows
          expect(deOtra).toEqual([])
        })
      })
    },
    240_000,
  )

  it(
    'anon conectado: ni la vista ni la función',
    async () => {
      await conBancoPropio(async (base) => {
        await takeOverSessionAs(base, 'anon', null, async () => {
          expect(
            await expectFailure(() => base.query(`select 1 from public.bundle_stock_alerts`)),
          ).toMatch(/permission denied/)
          expect(
            await expectFailure(() =>
              base.query(`select 1 from ebim.bundle_stock_alert_rows(null)`),
            ),
          ).toMatch(/permission denied/)
        })
      })
    },
    240_000,
  )
})

/**
 * Los ATRIBUTOS de rol no se heredan.
 *
 * Un rol miembro de `service_role` hereda sus GRANTS —puede leer la vista y
 * ejecutar la función— pero NO su `bypassrls`: a ese rol la vista anterior le
 * aplicaba RLS y, sin claims, no veía ninguna sociedad. Si «servidor» se
 * decidiera por la membresía (`pg_has_role`), este rol pasaría de no ver nada a
 * ver TODAS las sociedades. Por eso la función mira el atributo PROPIO
 * (`rolbypassrls`/`rolsuper`), que es lo que mira Postgres para saltar la RLS.
 *
 * El rol lo siembra `sembrar`, así que existe tanto en el banco compartido como
 * en cada banco desechable: ver MIEMBRO_SERVICE.
 */
describe('un rol miembro de service_role sin bypassrls', () => {
  it('hereda los grants de service_role pero no su bypassrls', async () => {
    const [row] = await svc(
      `select pg_has_role($1::name, 'service_role'::name, 'usage')                     as hereda,
              (select r.rolbypassrls from pg_roles r where r.rolname = $1::name)       as bypassrls,
              (select r.rolsuper     from pg_roles r where r.rolname = $1::name)       as super,
              has_table_privilege($1::name, 'public.bundle_stock_alerts', 'select')    as lee_vista,
              has_function_privilege($1::name, 'ebim.bundle_stock_alert_rows(uuid)', 'execute') as ejecuta`,
      [MIEMBRO_SERVICE],
    )
    expect(row).toEqual({ hereda: true, bypassrls: false, super: false, lee_vista: true, ejecuta: true })
  })

  // Llegando como PostgREST (`SET ROLE`), que es reversible: banco compartido.
  it('con SET ROLE no ve ninguna sociedad: ni en la vista ni llamando a la función', async () => {
    await nivel(lima, 11)
    await svc(`update public.product_variants set stock = 0 where id = $1`, [tallaMB])
    // Hay alertas que ver: las ven sus dueños.
    expect(await alertas(TENANT_A, a1)).toHaveLength(1)
    expect(await alertas(TENANT_B, b1)).toHaveLength(1)

    await asRole(db, MIEMBRO_SERVICE, null, async () => {
      expect((await db.query<Row>(`select store_id from public.bundle_stock_alerts`)).rows).toEqual([])
      for (const store of [a1, b1]) {
        expect(
          (await db.query<Row>(`select sku from ebim.bundle_stock_alert_rows($1)`, [store])).rows,
        ).toEqual([])
      }
    })
  })

  // Y llegando por CONEXIÓN, que presta la sesión: banco propio y desechable.
  it(
    'conectado tampoco ve ninguna sociedad: ni en la vista ni llamando a la función',
    async () => {
      await conBancoPropio(async (base, d) => {
        // Hay alertas que ver: las ven sus dueños.
        const suyas = await asRole(base, 'authenticated', claimsFor(TENANT_A), async () =>
          (
            await base.query<Row>(`select sku from public.bundle_stock_alerts where store_id = $1`, [
              d.a1,
            ])
          ).rows,
        )
        expect(suyas).toHaveLength(1)

        await takeOverSessionAs(base, MIEMBRO_SERVICE, null, async () => {
          expect(
            (await base.query<Row>(`select store_id from public.bundle_stock_alerts`)).rows,
          ).toEqual([])
          for (const store of [d.a1, d.b1]) {
            expect(
              (await base.query<Row>(`select sku from ebim.bundle_stock_alert_rows($1)`, [store]))
                .rows,
            ).toEqual([])
          }
        })
      })
    },
    240_000,
  )
})
