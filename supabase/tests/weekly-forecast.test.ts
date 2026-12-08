// @vitest-environment node
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  MODELO_REFERENCIA, backtest, decidir, diagnosticar, indexar, prever, type Dataset, type Fila,
} from '../../scripts/prevision/nucleo'
import { sqlMuestra } from '../../scripts/prevision/muestra'
import { asRole, claimsFor, createTestDatabase, expectFailure, TENANT_A, TENANT_B } from './harness'

/**
 * Piloto de previsión semanal de punta a punta sobre Postgres real: muestra
 * sintética → dataset → motor → escritura → lo que ve la pantalla.
 */

type Json = Record<string, unknown>
interface Item { product_id: string; sku: string; forecast: number | null; remaining: number | null; sellable: number | null; status: string; reason: string | null }
interface Revision { model_code: string | null; period_start: string | null; expired: boolean; items: Item[] }

let db: PGlite
let STORE = ''
let STORE_B = ''
let HOY = ''
let AJENO = ''
let ds: Dataset
let filas: Fila[]
const ORDERS = '0a000000-0000-4000-8000-00000000fa01'
const CATALOG = '0a000000-0000-4000-8000-00000000fa02'
const T1 = '2026-01-01T00:00:00Z'
const T2 = '2026-01-02T00:00:00Z'

const q = async <T = Json>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows

/** Como lo llama la CLI: con la clave de servicio. */
const servidor = <T>(sql: string, params: unknown[] = []) =>
  asRole(db, 'service_role', null, async () => (await q<{ r: T }>(sql, params))[0]!.r)

const leer = (store = STORE) => servidor<Dataset>(`select public.weekly_forecast_dataset($1) as r`, [store])

const escribir = (
  o: { store?: string; modelo?: string; desde?: string; at?: string; filas?: unknown; simular?: boolean } = {},
) =>
  servidor<Json>(`select public.weekly_forecast_write($1, $2, $3::date, $4, $5::jsonb, $6) as r`, [
    o.store ?? STORE, o.modelo ?? MODELO_REFERENCIA, o.desde ?? HOY, o.at ?? T1,
    JSON.stringify(o.filas ?? filas), o.simular ?? false,
  ])

const revisar = (claims = claimsFor(TENANT_A), store = STORE) =>
  asRole(db, 'authenticated', claims, async () =>
    (await q<{ r: Revision }>(`select public.planning_weekly_review($1) as r`, [store]))[0]!.r)

const guardadas = (filtro = 'true') =>
  q<{ product_id: string; organization_id: string; company_id: string; forecast_quantity: string; model_code: string }>(
    `select product_id, organization_id, company_id, forecast_quantity::text, model_code
       from public.demand_forecasts where ${filtro} order by product_id, model_code`)

const limpiar = () => q(`delete from public.demand_forecasts`)
const idDe = (sku: string) => ds.products.find((p) => p.sku === sku)!.id
const item = (r: Revision, sku: string) => r.items.find((i) => i.sku === sku)!

beforeAll(async () => {
  db = await createTestDatabase()
  for (const t of [TENANT_A, TENANT_B]) {
    await q(`select public.bootstrap_tenant($1, $2, $3, $4, $5, $6, $7, 'Tienda', 'PEN')`, [
      t.organizationId, t.companyId, t.slug, t.slug, t.adminEmail, t.ownerId, t.storeSlug])
    await q(
      `insert into public.tenant_entitlements (organization_id, company_id, entitlement_code, is_active, source)
       values ($1, $2, 'ecommerce.planning.demand', true, 'hub')
       on conflict (organization_id, company_id, entitlement_code) do update set is_active = true`,
      [t.organizationId, t.companyId])
  }
  const id = async (slug: string) => (await q<{ id: string }>(`select id from public.stores where slug = $1`, [slug]))[0]!.id
  STORE = await id(TENANT_A.storeSlug)
  STORE_B = await id(TENANT_B.storeSlug)
  await q(
    `insert into public.tenant_members (organization_id, company_id, user_id, email, role)
     values ($1, $2, $3, 'pedidos@tenant-a.com', 'orders'), ($1, $2, $4, 'catalogo@tenant-a.com', 'catalog')`,
    [TENANT_A.organizationId, TENANT_A.companyId, ORDERS, CATALOG])
  HOY = (await q<{ d: string }>(`select ((now() at time zone 'UTC')::date)::text as d`))[0]!.d
  AJENO = (await q<{ id: string }>(
    `insert into public.products (organization_id, company_id, store_id, sku, slug, name, price, currency, stock, status, published_at)
     values ($1, $2, $3, 'AJENO', 'ajeno', 'Ajeno', 10, 'PEN', 0, 'published', now()) returning id`,
    [TENANT_B.organizationId, TENANT_B.companyId, STORE_B]))[0]!.id
  await db.exec(sqlMuestra(
    { organizationId: TENANT_A.organizationId, companyId: TENANT_A.companyId, storeId: STORE }, HOY))
  ds = await leer()
  filas = prever(ds, MODELO_REFERENCIA)
}, 120_000)

afterAll(async () => { await db?.close() })

describe('dataset', () => {
  it('las cajas llegan en unidad base UNA vez: ni sin convertir ni dos veces', async () => {
    const [caja] = await q<{ product_id: string; ventas: number; base: number }>(
      `select i.product_id, sum(i.quantity)::float8 as ventas, sum(i.quantity * i.uom_factor)::float8 as base
         from public.order_items i join public.orders o on o.id = i.order_id
        where o.status <> 'cancelled'
          and i.product_id in (select product_id from public.order_items where uom_factor = 6)
        group by 1 order by 1 limit 1`)
    const suma = ds.sales
      .filter((v) => v[0] === caja!.product_id && v[2] === null)
      .reduce((s, v) => s + v[3], 0)
    expect(suma).toBe(caja!.base)
    expect(suma).not.toBe(caja!.ventas)
    expect(diagnosticar(ds).some((l) => l.lineasConvertidas > 0)).toBe(true)
  })

  it('el libro sintético cuadra y la otra sociedad no aparece', async () => {
    const p = indexar(ds)
    expect(p.filter((x) => x.libro).length).toBeGreaterThan(25)
    expect(JSON.stringify(ds)).not.toContain(AJENO)
    expect((await leer(STORE_B)).sales).toEqual([])
  })

  it('los pedidos de la muestra no avisan a nadie', async () => {
    expect(
      await q(`select 1 from public.domain_events e join public.orders o on o.id = e.aggregate_id where o.id::text like '5e%'`),
    ).toEqual([])
    expect(await q(`select 1 from public.notifications where kind like 'order%'`)).toEqual([])
    expect(await q(`show session_replication_role`)).toEqual([{ session_replication_role: 'origin' }])
  })

  it('no lleva datos personales', () => {
    expect(JSON.stringify(ds)).not.toMatch(/@|customer|email/i)
  })

  it('el diagnóstico deja fuera lo que el piloto no cubre', () => {
    const por = new Map(diagnosticar(ds).map((l) => [l.sku, l]))
    expect(por.get('SINT-KIT')!.motivo).toBe('no_simple')
    expect(por.get('SINT-COMP')!.motivo).toBe('componente_kit')
    expect(por.get('SINT-031')!.motivo).toBe('sin_historial')
    expect(por.get('SINT-033')!.motivo).toBe('baja_rotacion')
    expect(por.get('SINT-001')!.motivo).toBe('piloto')
  })

  it('el backtesting corre entero y con esta muestra no promueve nada', () => {
    const bt = backtest(ds)
    expect(bt.cortes.length).toBe(16)
    expect(bt.inventario.suficiente).toBe(true)
    expect(decidir(bt, 'sintetico').modelo).toBe(MODELO_REFERENCIA)
  })
})

describe('escritura', () => {
  it('simular no escribe y anuncia lo mismo que luego se escribe', async () => {
    await limpiar()
    const simulado = await escribir({ simular: true })
    expect(await guardadas()).toEqual([])
    const escrito = await escribir()
    expect({ ...simulado, dry_run: false }).toEqual(escrito)
    expect(escrito.inserted).toBe(filas.length)
    expect(await guardadas()).toHaveLength(filas.length)
  })

  it('reintentar no duplica; la segunda corrida corrige y retira', async () => {
    await limpiar()
    await escribir()
    expect(await escribir()).toMatchObject({ inserted: 0, updated: 0, unchanged: filas.length, removed: 0 })
    const cambio = filas.slice(1).map((f, i) => (i === 0 ? { ...f, quantity: f.quantity + 5 } : f))
    expect(await escribir({ at: T2, filas: cambio })).toMatchObject({ inserted: 0, updated: 1, removed: 1 })
    expect(await guardadas()).toHaveLength(filas.length - 1)
  })

  it('una corrida calculada antes no pisa a la más nueva', async () => {
    await limpiar()
    await escribir({ at: T2 })
    const vieja = filas.map((f) => ({ ...f, quantity: 999 }))
    expect(await escribir({ at: T1, filas: vieja })).toMatchObject({ skipped: true })
    expect((await guardadas()).some((f) => Number(f.forecast_quantity) === 999)).toBe(false)
  })

  it('no toca previsiones de otro modelo, otro periodo ni otra sociedad', async () => {
    await limpiar()
    const p = filas[0]!.product_id
    await q(
      `insert into public.demand_forecasts (organization_id, company_id, store_id, product_id, period_start, period_end, forecast_quantity, model_code)
       values ($1, $2, $3, $4, $5::date, $5::date + 6, 111, 'naive_v1'),
              ($1, $2, $3, $4, $5::date - 7, $5::date - 1, 222, $6)`,
      [TENANT_A.organizationId, TENANT_A.companyId, STORE, p, HOY, MODELO_REFERENCIA])
    await q(
      `insert into public.demand_forecasts (organization_id, company_id, store_id, product_id, period_start, period_end, forecast_quantity, model_code)
       values ($1, $2, $3, $4, $5::date, $5::date + 6, 333, $6)`,
      [TENANT_B.organizationId, TENANT_B.companyId, STORE_B, AJENO, HOY, MODELO_REFERENCIA])
    await escribir({ filas: filas.slice(1) })
    const quedan = (await guardadas()).map((f) => Number(f.forecast_quantity))
    for (const n of [111, 222, 333]) expect(quedan).toContain(n)
    const nuestras = await guardadas(`store_id = '${STORE}'`)
    expect(new Set(nuestras.map((f) => f.company_id))).toEqual(new Set([TENANT_A.companyId]))
  })

  it.each([
    ['producto de otra sociedad', () => [{ product_id: AJENO, quantity: 1 }], /FILAS_INVALIDAS/],
    ['producto repetido', () => [filas[0], filas[0]], /FILAS_INVALIDAS/],
    ['cantidad negativa', () => [{ ...filas[0], quantity: -1 }], /FILAS_INVALIDAS/],
    ['cantidad ausente', () => [{ product_id: filas[0]!.product_id }], /FILAS_INVALIDAS/],
    ['kit', () => [{ product_id: idDe('SINT-KIT'), quantity: 1 }], /FILAS_INVALIDAS/],
    ['corrida vacía', () => [], /SIN_FILAS/],
  ])('rechaza %s sin escribir nada', async (_caso, mala, patron) => {
    await limpiar()
    expect(await expectFailure(() => escribir({ filas: mala() }))).toMatch(patron)
    expect(await guardadas()).toEqual([])
  })

  it('rechaza un modelo ajeno al piloto y una sociedad sin el módulo', async () => {
    expect(await expectFailure(() => escribir({ modelo: 'naive_v1' }))).toMatch(/MODELO_INVALIDO/)
    await q(`update public.tenant_entitlements set is_active = false where organization_id = $1 and entitlement_code = 'ecommerce.planning.demand'`, [TENANT_B.organizationId])
    expect(await expectFailure(() => escribir({ store: STORE_B, filas: [{ product_id: AJENO, quantity: 1 }] }))).toMatch(/MODULO_NO_CONTRATADO/)
    await q(`update public.tenant_entitlements set is_active = true where organization_id = $1`, [TENANT_B.organizationId])
  })

  it('ni anónimos ni usuarios pueden leer el dataset o escribir', async () => {
    for (const rol of ['anon', 'authenticated'] as const) {
      for (const sql of [
        `select public.weekly_forecast_dataset('${STORE}')`,
        `select public.weekly_forecast_write('${STORE}', 'weekly_x', current_date, now(), '[]', true)`,
      ]) {
        const error = await expectFailure(() => asRole(db, rol, rol === 'anon' ? null : claimsFor(TENANT_A), () => q(sql)))
        expect(error).toMatch(/permission denied/i)
      }
    }
  })
})

describe('la pantalla', () => {
  it('sin corrida no inventa nada', async () => {
    await limpiar()
    expect(await revisar()).toMatchObject({ model_code: null, items: [] })
  })

  it('pone a revisar lo que no llega y dice «insuficiente» con su motivo', async () => {
    await limpiar()
    // 007 tiene que quedarse corto y 001 sobrado, pase lo que pase en la muestra.
    const forzadas = filas.map((f) =>
      f.product_id === idDe('SINT-007') ? { ...f, quantity: 99999 }
      : f.product_id === idDe('SINT-032') ? { ...f, quantity: 5 } : f)
    await escribir({ filas: forzadas })
    await q(`update public.inventory_levels set safety_stock = 0 where product_id = $1`, [idDe('SINT-001')])
    const r = await revisar()
    expect(r).toMatchObject({ model_code: MODELO_REFERENCIA, period_start: HOY, expired: false })
    expect(item(r, 'SINT-007')).toMatchObject({ status: 'review', reason: null })
    expect(item(r, 'SINT-032')).toMatchObject({ status: 'insufficient', reason: 'no_stock', sellable: null })
    expect(item(r, 'SINT-031')).toMatchObject({ status: 'insufficient', reason: 'no_history', forecast: null })
    expect(item(r, 'SINT-COMP')).toMatchObject({ status: 'insufficient', reason: 'kit_component' })
    expect(item(r, 'SINT-KIT')).toBeUndefined()
    for (const i of r.items.filter((x) => x.reason === null)) {
      const corto = Number(i.sellable) <= 0 || Number(i.sellable) < Number(i.remaining)
      expect(`${i.sku} ${i.status}`).toBe(`${i.sku} ${corto ? 'review' : 'ok'}`)
    }
  })

  it('a mitad de semana compara solo con lo que queda; vencida, no afirma nada', async () => {
    const fecha = async (atras: number) =>
      (await q<{ d: string }>(`select ($1::date - $2::int)::text as d`, [HOY, atras]))[0]!.d
    await limpiar()
    const f = [{ product_id: idDe('SINT-001'), quantity: 70 }]
    await escribir({ filas: f, desde: await fecha(3) })
    expect(Number(item(await revisar(), 'SINT-001').remaining)).toBe(40)
    await limpiar()
    await escribir({ filas: f, desde: await fecha(7) })
    const r = await revisar()
    expect(r.expired).toBe(true)
    expect(item(r, 'SINT-001')).toMatchObject({ status: 'insufficient', reason: 'expired' })
  })

  it('con existencia del ERP caducada no da una cifra', async () => {
    await limpiar()
    await escribir()
    await q(`update public.warehouses set source = 'erp', stale_after = interval '1 hour' where code = 'SINT'`)
    await q(`update public.inventory_levels set synced_at = now() - interval '2 hours'`)
    expect(item(await revisar(), 'SINT-001')).toMatchObject({ status: 'insufficient', reason: 'stale_stock', sellable: null })
    await q(`update public.warehouses set source = 'local', stale_after = null where code = 'SINT'`)
  })

  it('con un almacén compartido entre tiendas tampoco', async () => {
    await limpiar()
    await escribir()
    // Otra tienda de la sociedad sin vínculos: se abastece de todos los almacenes.
    await q(`insert into public.stores (organization_id, company_id, slug, name, status, currency) values ($1, $2, 'tienda-a2', 'A2', 'active', 'PEN')`,
      [TENANT_A.organizationId, TENANT_A.companyId])
    expect(item(await revisar(), 'SINT-001')).toMatchObject({ status: 'insufficient', reason: 'shared_warehouse' })
    expect((await leer()).warehouses[0]!.shared).toBe(true)
    // Y la previsión de una tienda no aparece en la otra de la misma sociedad.
    const [otra] = await q<{ id: string }>(`select id from public.stores where slug = 'tienda-a2'`)
    expect(await revisar(claimsFor(TENANT_A), otra!.id)).toMatchObject({ model_code: null, items: [] })
    await q(`delete from public.stores where slug = 'tienda-a2'`)
  })

  it('aislamiento: B no ve la tienda de A; roles y módulo', async () => {
    await limpiar()
    await escribir()
    expect(await expectFailure(() => revisar(claimsFor(TENANT_B), STORE))).toMatch(/SIN_PERMISO/)
    expect((await revisar(claimsFor(TENANT_B), STORE_B)).items).toEqual([])
    expect((await revisar({ ...claimsFor(TENANT_A), sub: ORDERS })).items.length).toBeGreaterThan(0)
    expect(await expectFailure(() => revisar({ ...claimsFor(TENANT_A), sub: CATALOG }))).toMatch(/SIN_PERMISO/)
    const anon = await expectFailure(() =>
      asRole(db, 'anon', null, () => q(`select public.planning_weekly_review('${STORE}')`)))
    expect(anon).toMatch(/permission denied/i)
    await q(`update public.tenant_entitlements set is_active = false where organization_id = $1 and entitlement_code = 'ecommerce.planning.demand'`, [TENANT_A.organizationId])
    expect(await expectFailure(() => revisar())).toMatch(/MODULO_NO_CONTRATADO/)
    await q(`update public.tenant_entitlements set is_active = true where organization_id = $1`, [TENANT_A.organizationId])
  })
})

describe('permisos de demand_forecasts', () => {
  const como = (userId: string | null, sql: string) =>
    asRole(db, 'authenticated',
      userId ? { ...claimsFor(TENANT_A), sub: userId } : claimsFor(TENANT_A),
      async () => (await db.query(sql)).rows.length)
  const alta = () =>
    `insert into public.demand_forecasts (organization_id, company_id, store_id, product_id, period_start, period_end, forecast_quantity, model_code)
     values ('${TENANT_A.organizationId}', '${TENANT_A.companyId}', '${STORE}', '${filas[0]!.product_id}', '2020-01-01', '2020-01-07', 5, 'manual_${Math.random()}') returning 1`
  const LEER = `select 1 from public.demand_forecasts`
  const CAMBIAR = `update public.demand_forecasts set forecast_quantity = forecast_quantity returning 1`
  const BORRAR = `delete from public.demand_forecasts returning 1`
  const modulo = (activo: boolean) =>
    q(`update public.tenant_entitlements set is_active = $1
        where organization_id = $2 and entitlement_code = 'ecommerce.planning.demand'`, [activo, TENANT_A.organizationId])

  it('ninguna política de escritura se evalúa al leer', async () => {
    expect(await q(`select policyname from pg_policies where tablename = 'demand_forecasts' and cmd in ('ALL', 'SELECT')`))
      .toEqual([{ policyname: 'demand_forecasts_select_member' }])
  })

  it('pedidos lee y no escribe; catálogo, ni lee', async () => {
    await limpiar()
    await escribir()
    expect(await como(ORDERS, LEER)).toBe(filas.length)
    expect(await como(ORDERS, CAMBIAR)).toBe(0)
    expect(await como(ORDERS, BORRAR)).toBe(0)
    expect(await expectFailure(() => como(ORDERS, alta()))).toMatch(/row-level security/)
    expect(await como(CATALOG, LEER)).toBe(0)
  })

  it('el dueño escribe con el módulo; sin él, solo lee', async () => {
    await limpiar()
    await escribir()
    expect(await como(null, alta())).toBe(1)
    const n = filas.length + 1
    await modulo(false)
    try {
      expect(await como(null, LEER)).toBe(n)
      expect(await como(null, CAMBIAR)).toBe(0)
      expect(await como(null, BORRAR)).toBe(0)
      expect(await expectFailure(() => como(null, alta()))).toMatch(/row-level security/)
    } finally {
      await modulo(true)
    }
    expect(await como(null, CAMBIAR)).toBe(n)
  })

  it('otra sociedad ni ve ni toca', async () => {
    await limpiar()
    await escribir()
    for (const sql of [LEER, CAMBIAR, BORRAR]) {
      expect(await asRole(db, 'authenticated', claimsFor(TENANT_B), async () => (await db.query(sql)).rows.length)).toBe(0)
    }
    expect(await expectFailure(() =>
      asRole(db, 'authenticated', claimsFor(TENANT_B), () => db.query(alta())))).toMatch(/row-level security|tenant|permiso/i)
  })
})
