// @vitest-environment node
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { asRole, claimsFor, createTestDatabase, expectFailure, TENANT_A, TENANT_B } from './harness'

/**
 * Los totales de una cotización los calcula la base (F-10, migración
 * 20261210190000). Antes los sumaba el navegador con dos escrituras; ahora el
 * total de línea, su impuesto y la cabecera salen de Postgres en la misma
 * transacción que la línea.
 */

let db: PGlite
const STORES: Record<string, string> = {}

async function svc(query: string, params: unknown[] = []) {
  return (await db.query<Record<string, unknown>>(query, params)).rows
}

async function producto(tenant: typeof TENANT_A, sku: string): Promise<string> {
  const [p] = await svc(
    `insert into public.products
       (organization_id, company_id, store_id, sku, slug, name, price, currency, stock, status)
     values ($1, $2, $3, $4, lower($4), $4, '10.00', 'PEN', 100, 'draft') returning id`,
    [tenant.organizationId, tenant.companyId, STORES[tenant.organizationId], sku],
  )
  return p?.id as string
}

async function preparar(tenant: typeof TENANT_A, sufijo: string) {
  const [c] = await svc(
    `insert into public.customers (organization_id, company_id, kind, code, name)
     values ($1, $2, 'company', $3, $3) returning id`,
    [tenant.organizationId, tenant.companyId, `CLI-T${sufijo}`],
  )
  const [q] = await svc(
    `insert into public.quotes
       (organization_id, company_id, store_id, customer_id, quote_number, currency, valid_until)
     values ($1, $2, $3, $4, $5, 'PEN', current_date + 30) returning id`,
    [tenant.organizationId, tenant.companyId, STORES[tenant.organizationId], c?.id, `COT-T${sufijo}`],
  )
  return { quote: q?.id as string, product: await producto(tenant, `SKU-T${sufijo}`) }
}

const cabecera = async (quote: string) =>
  (
    await svc(`select subtotal::text, tax_total::text, grand_total::text from public.quotes where id = $1`, [
      quote,
    ])
  )[0]

const comoAdmin = <T>(tenant: typeof TENANT_A, run: () => Promise<T>) =>
  asRole(db, 'authenticated', claimsFor(tenant), run)

beforeAll(async () => {
  db = await createTestDatabase()
  for (const tenant of [TENANT_A, TENANT_B]) {
    await svc(`select public.bootstrap_tenant($1, $2, $3, $4, $5, $6, $7, 'Tienda', 'PEN')`, [
      tenant.organizationId,
      tenant.companyId,
      tenant.slug,
      tenant.slug,
      tenant.adminEmail,
      tenant.ownerId,
      tenant.storeSlug,
    ])
    const [s] = await svc(`select id from public.stores where organization_id = $1`, [tenant.organizationId])
    STORES[tenant.organizationId] = s?.id as string
    await svc(
      `select public.sync_platform_context($1, $2, true, $3, 'hub'::public.entitlement_source, null)`,
      [tenant.organizationId, tenant.companyId, ['ecommerce.trade.quotes']],
    )
  }
}, 240_000)

afterAll(async () => {
  await db?.close()
})

describe('quote_item_add: la base calcula la línea y la cabecera', () => {
  it('cantidad × precio a céntimos, y la cabecera es la suma', async () => {
    const { quote, product } = await preparar(TENANT_A, '1')
    await comoAdmin(TENANT_A, () =>
      svc(`select public.quote_item_add($1, $2, 3, 19.999, 0::smallint)`, [quote, product]),
    )
    const [linea] = await svc(
      `select unit_price::text, line_total::text from public.quote_items where quote_id = $1`,
      [quote],
    )
    expect(linea).toEqual({ unit_price: '20.00', line_total: '60.00' })
    expect(await cabecera(quote)).toEqual({ subtotal: '60.00', tax_total: '0.00', grand_total: '60.00' })
  })

  it('el tenant sale de la cotización, no del llamador: A no añade líneas a B', async () => {
    const { quote, product } = await preparar(TENANT_B, '2')
    const message = await expectFailure(() =>
      comoAdmin(TENANT_A, () =>
        svc(`select public.quote_item_add($1, $2, 1, 5, 0::smallint)`, [quote, product]),
      ),
    )
    expect(message).toMatch(/NO_ENCONTRADO/)
    expect(await cabecera(quote)).toEqual({ subtotal: '0.00', tax_total: '0.00', grand_total: '0.00' })
  })

  it('el anónimo no puede llamarla', async () => {
    const { quote, product } = await preparar(TENANT_A, '3')
    const message = await expectFailure(() =>
      asRole(db, 'anon', null, () =>
        svc(`select public.quote_item_add($1, $2, 1, 5, 0::smallint)`, [quote, product]),
      ),
    )
    expect(message).toMatch(/permission denied/i)
  })
})

describe('quote_item_reprice: contrapropuesta', () => {
  it('recalcula línea, impuesto con la tasa guardada y cabecera', async () => {
    const { quote, product } = await preparar(TENANT_A, '4')
    // Con tasa y sin importes: la base rellena línea e impuesto.
    await svc(
      `insert into public.quote_items
         (organization_id, company_id, quote_id, product_id, quantity, unit_price, tax_rate)
       values ($1, $2, $3, $4, 2, 10, 0.18)`,
      [TENANT_A.organizationId, TENANT_A.companyId, quote, product],
    )
    expect(await cabecera(quote)).toEqual({ subtotal: '20.00', tax_total: '3.60', grand_total: '23.60' })

    const [l] = await svc(`select id from public.quote_items where quote_id = $1`, [quote])
    await comoAdmin(TENANT_A, () => svc(`select public.quote_item_reprice($1, 8.5)`, [l?.id]))
    expect(await cabecera(quote)).toEqual({ subtotal: '17.00', tax_total: '3.06', grand_total: '20.06' })
  })

  it('una cotización aceptada no se reprecia', async () => {
    const { quote, product } = await preparar(TENANT_A, '5')
    await comoAdmin(TENANT_A, () =>
      svc(`select public.quote_item_add($1, $2, 1, 5, 0::smallint)`, [quote, product]),
    )
    await svc(`update public.quotes set status = 'sent' where id = $1`, [quote])
    await svc(`update public.quotes set status = 'accepted' where id = $1`, [quote])
    const [l] = await svc(`select id from public.quote_items where quote_id = $1`, [quote])
    const message = await expectFailure(() =>
      comoAdmin(TENANT_A, () => svc(`select public.quote_item_reprice($1, 1)`, [l?.id])),
    )
    expect(message).toMatch(/COTIZACION_CERRADA/)
    expect((await cabecera(quote))?.grand_total).toBe('5.00')
  })
})

describe('la cabecera siempre al día', () => {
  it('borrar una línea resta de la cabecera', async () => {
    const { quote, product } = await preparar(TENANT_A, '6')
    const otro = await producto(TENANT_A, 'SKU-T6B')
    await comoAdmin(TENANT_A, async () => {
      await svc(`select public.quote_item_add($1, $2, 1, 10, 0::smallint)`, [quote, product])
      await svc(`select public.quote_item_add($1, $2, 2, 2.5, 1::smallint)`, [quote, otro])
    })
    expect((await cabecera(quote))?.grand_total).toBe('15.00')
    await comoAdmin(TENANT_A, () =>
      svc(`delete from public.quote_items where quote_id = $1 and product_id = $2`, [quote, product]),
    )
    expect(await cabecera(quote)).toEqual({ subtotal: '5.00', tax_total: '0.00', grand_total: '5.00' })
  })

  it('quien trae sus totales (IA, precio con IGV incluido) los conserva', async () => {
    const { quote, product } = await preparar(TENANT_A, '7')
    await svc(
      `insert into public.quote_items
         (organization_id, company_id, quote_id, product_id, quantity, unit_price, tax_rate, tax_amount, line_total)
       values ($1, $2, $3, $4, 1, 11.80, 0.18, 1.80, 10.00)`,
      [TENANT_A.organizationId, TENANT_A.companyId, quote, product],
    )
    expect(await cabecera(quote)).toEqual({ subtotal: '10.00', tax_total: '1.80', grand_total: '11.80' })
  })
})
