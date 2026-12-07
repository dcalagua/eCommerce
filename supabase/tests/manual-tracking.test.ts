// @vitest-environment node
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TENANT_A, TENANT_B, asRole, claimsFor, createTestDatabase, expectFailure } from './harness'

/** Firma + foto + estado de la entrega: o entra todo, o nada; y solo en lo propio. */
let db: PGlite
const stores: Record<string, string> = {}

async function svc(query: string, params: unknown[] = []) {
  return (await db.query<Record<string, unknown>>(query, params)).rows
}

const owner = (t: typeof TENANT_A) =>
  claimsFor(t, { sub: t.ownerId, email: t.adminEmail, companies: [{ id: t.companyId, role: 'owner' }] })
const OWNER_A = () => owner(TENANT_A)
const OWNER_B = () => owner(TENANT_B)

async function despacho(numero: string, state = 'in_transit'): Promise<string> {
  const store = stores[TENANT_A.organizationId]
  const canal = (await svc(`select id from public.channels where store_id = $1 and is_default`, [store]))[0]?.id
  const pedido = await svc(
    `insert into public.orders (organization_id, company_id, store_id, order_number, status, currency,
       subtotal, tax_total, grand_total, customer_email, channel_id)
     values ($1, $2, $3, $4, 'paid', 'PEN', 100, 18, 118, 'cliente@test.com', $5) returning id`,
    [TENANT_A.organizationId, TENANT_A.companyId, store, numero, canal],
  )
  const rows = await svc(
    `insert into public.fulfillments (organization_id, company_id, store_id, order_id, sequence, method_code,
       method_name, strategy, currency, shipping_cost, address, state)
     values ($1, $2, $3, $4, 1, 'delivery', 'Reparto', 'local_delivery', 'PEN', 0, '{}'::jsonb, $5) returning id`,
    [TENANT_A.organizationId, TENANT_A.companyId, store, pedido[0]?.id, state],
  )
  return rows[0]?.id as string
}

beforeAll(async () => {
  db = await createTestDatabase()
  for (const tenant of [TENANT_A, TENANT_B]) {
    await svc(`select public.bootstrap_tenant($1, $2, $3, $4, $5, $6, $7, 'Tienda', 'PEN')`, [
      tenant.organizationId, tenant.companyId, tenant.slug, tenant.slug,
      tenant.adminEmail, tenant.ownerId, tenant.storeSlug,
    ])
    const row = await svc(`select id from public.stores where organization_id = $1`, [tenant.organizationId])
    stores[tenant.organizationId] = row[0]?.id as string
    await svc(
      `insert into public.tenant_entitlements (organization_id, company_id, entitlement_code, is_active, source)
       values ($1, $2, 'ecommerce.fulfillment', true, 'hub') on conflict do nothing`,
      [tenant.organizationId, tenant.companyId],
    )
  }
}, 240_000)

afterAll(async () => {
  await db.close()
})

describe('guía escrita a mano', () => {
  it('se guarda y se corrige; con enlace inseguro o desde otro negocio, no', async () => {
    const ful = await despacho('GUIA-1')
    const [ship] = await svc(
      `insert into public.shipments (organization_id, company_id, store_id, fulfillment_id, idempotency_key)
       values ($1, $2, $3, $4, 'guia-prueba-0001') returning id`,
      [TENANT_A.organizationId, TENANT_A.companyId, stores[TENANT_A.organizationId], ful],
    )
    const guia = (claims: ReturnType<typeof OWNER_A>, numero: string, url: string | null = null) =>
      asRole(db, 'authenticated', claims, async (tx) =>
        tx.query(`select public.shipment_set_tracking($1, $2, $3)`, [ship?.id, numero, url]),
      )
    await guia(OWNER_A(), 'OLVA-1', 'https://courier.example/OLVA-1')
    await guia(OWNER_A(), 'OLVA-2', 'https://courier.example/OLVA-2')
    expect(await svc(`select tracking_number, tracking_url from public.shipments where id = $1`, [ship?.id])).toEqual([
      { tracking_number: 'OLVA-2', tracking_url: 'https://courier.example/OLVA-2' },
    ])
    expect(await expectFailure(() => guia(OWNER_A(), 'X', 'javascript:alert(1)'))).toMatch(/GUIA_INVALIDA/)
    expect(await expectFailure(() => guia(OWNER_A(), ' '))).toMatch(/GUIA_INVALIDA/)
    expect(await expectFailure(() => guia(OWNER_B(), 'ROBO'))).not.toBe('')
    expect((await svc(`select tracking_number from public.shipments where id = $1`, [ship?.id]))[0]?.tracking_number).toBe('OLVA-2')
  })
})
