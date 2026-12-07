// @vitest-environment node
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, claimsFor, createTestDatabase, expectFailure, TENANT_A, TENANT_B } from './harness'

/** El dólar se muestra; se cobra en soles con el tipo de cambio del comercio. */
let db: PGlite
let tienda: string
const PRODUCTO = 'f0c00000-0000-4000-8000-000000000001'
const LISTA = 'f0c00000-0000-4000-8000-000000000002'

beforeAll(async () => {
  db = await createTestDatabase()
  for (const [tenant, moneda] of [[TENANT_A, 'USD'], [TENANT_B, 'PEN']] as const) {
    await db.query(`select public.bootstrap_tenant($1, $2, $3, $3, $4, $5, $6, 'Tienda', $7)`, [
      tenant.organizationId, tenant.companyId, tenant.slug, tenant.adminEmail, tenant.ownerId, tenant.storeSlug, moneda,
    ])
  }
  await db.query(`update public.stores set status = 'active'`)
  tienda = (await db.query<{ id: string }>(`select id from public.stores where slug = $1`, [TENANT_A.storeSlug])).rows[0]!.id
  const t = [TENANT_A.organizationId, TENANT_A.companyId, tienda]
  await db.query(
    `insert into public.products (id, organization_id, company_id, store_id, sku, name, slug, price, compare_at_price, currency, status, published_at)
     values ($4, $1, $2, $3, 'LL-1', 'Llanta', 'llanta', 104, 119.99, 'USD', 'published', now())`,
    [...t, PRODUCTO],
  )
  await db.query(
    `insert into public.price_lists (id, organization_id, company_id, store_id, code, name, currency) values ($4, $1, $2, $3, 'b2b', 'B2B', 'USD')`,
    [...t, LISTA],
  )
  await db.query(
    `insert into public.price_list_items (organization_id, company_id, store_id, price_list_id, product_id, unit_price)
     values ($1, $2, $3, $4, $5, 93.6)`,
    [...t, LISTA, PRODUCTO],
  )
  await db.query(
    `insert into public.promotions (organization_id, company_id, store_id, code, name, kind, value_percent, min_subtotal)
     values ($1, $2, $3, 'p', 'P', 'percentage', 5, 100)`,
    t,
  )
  // Un carrito abierto antes del cambio, con el precio que vio el comprador.
  const abierto = await asRole(db, 'anon', null, async () =>
    (await db.query<{ c: { token: string } }>(`select public.cart_open($1) as c`, [TENANT_A.storeSlug])).rows[0]!.c,
  )
  expect(abierto).toBeTruthy()
  await db.query(
    `insert into public.cart_items (organization_id, company_id, store_id, cart_id, product_id, quantity, unit_price_snapshot, currency_snapshot, quoted_at)
     select organization_id, company_id, store_id, id, $2, 1, 104, 'USD', now() from public.carts where store_id = $1`,
    [tienda, PRODUCTO],
  )
}, 180_000)
afterAll(() => db?.close())

const dueno = (tenant: typeof TENANT_A, role = 'owner') =>
  claimsFor(tenant, { sub: tenant.ownerId, email: tenant.adminEmail, companies: [{ id: tenant.companyId, role }] })
const poner = (rate: number | null, quien = dueno(TENANT_A)) =>
  asRole(db, 'authenticated', quien, () => db.query('select public.set_reference_rate($1, $2)', [tienda, rate]))
const publico = async (slug = TENANT_A.storeSlug) =>
  asRole(db, 'anon', null, async () =>
    (await db.query<{ r: unknown }>('select public.store_reference_rate($1) as r', [slug])).rows[0]?.r ?? null,
  )
const importes = async () =>
  (
    await db.query<Record<string, string>>(
      `select s.currency, sp.currency as moneda, sp.price::text, sp.compare_at_price::text as antes, i.unit_price::text as b2b,
              l.currency as lista, p.min_subtotal::text as minimo
       from public.stores s join public.store_products sp on sp.store_id = s.id
       join public.price_lists l on l.store_id = s.id join public.price_list_items i on i.price_list_id = l.id
       join public.promotions p on p.store_id = s.id where s.id = $1`,
      [tienda],
    )
  ).rows[0]!

describe('el tipo de cambio de la tienda', () => {
  it('solo lo cambia quien administra ESA tienda', async () => {
    expect(await expectFailure(() => poner(3.5, dueno(TENANT_B)))).toMatch(/NO_AUTORIZADO/)
    expect(await expectFailure(() => asRole(db, 'anon', null, () => db.query('select public.set_reference_rate($1, 3)', [tienda])))).toMatch(/permission denied/)
    for (const malo of [0, 0.99, 101, -3]) expect(await expectFailure(() => poner(malo))).toMatch(/TIPO_CAMBIO_INVALIDO/)
    expect(await publico()).toBeNull()
  })

  it('pasa a soles una tienda en dólares, con todos sus importes', async () => {
    await poner(3.5)
    expect(await importes()).toEqual({
      currency: 'PEN', moneda: 'PEN', price: '364.00', antes: '419.97', b2b: '327.60', lista: 'PEN', minimo: '350.00',
    })
    expect(await publico()).toEqual({ currency: 'USD', rate: '3.5000' })
    expect((await db.query(`select c.currency, i.unit_price_snapshot::text as precio, i.currency_snapshot as moneda
      from public.carts c join public.cart_items i on i.cart_id = c.id`)).rows).toEqual([{ currency: 'PEN', precio: '364.00', moneda: 'PEN' }])
  })

  it('cambiarlo muchas veces no acumula redondeos, y no toca los mínimos', async () => {
    for (const rate of [3.4567, 3.9999, 3.331, 3.7, 3.5]) await poner(rate)
    expect(await importes()).toMatchObject({ price: '364.00', antes: '419.97', b2b: '327.60', minimo: '350.00' })
    // Guardar el mismo no es volver a multiplicar.
    await poner(3.5)
    expect(await importes()).toMatchObject({ price: '364.00' })
  })

  it('una sociedad no ve ni escribe el de otra', async () => {
    const ver = (quien: ReturnType<typeof dueno>) =>
      asRole(db, 'authenticated', quien, async () => (await db.query('select 1 from public.store_reference_rates')).rows.length)
    expect(await ver(dueno(TENANT_A))).toBe(1)
    expect(await ver(dueno(TENANT_B))).toBe(0)
    expect(
      await expectFailure(() => asRole(db, 'authenticated', dueno(TENANT_A), () => db.query('update public.store_reference_rates set rate = 9'))),
    ).toMatch(/permission denied/)
    expect(await expectFailure(() => asRole(db, 'anon', null, () => db.query('select 1 from public.store_reference_rates')))).toMatch(/permission denied/)
  })

  it('una tienda cerrada no lo publica, y quitarlo deja los soles como estaban', async () => {
    await db.query(`update public.stores set status = 'suspended' where id = $1`, [tienda]).catch(() =>
      db.query(`update public.stores set status = 'draft' where id = $1`, [tienda]),
    )
    expect(await publico()).toBeNull()
    await db.query(`update public.stores set status = 'active' where id = $1`, [tienda])
    await poner(null)
    expect(await publico()).toBeNull()
    expect(await importes()).toMatchObject({ currency: 'PEN', price: '364.00' })
  })
})
