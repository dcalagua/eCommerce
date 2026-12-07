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

const path = (ful: string) => `${TENANT_A.organizationId}/${stores[TENANT_A.organizationId]}/${ful}/foto.jpg`

const firmar = (claims: ReturnType<typeof OWNER_A>, ful: string, outcome = 'delivered', foto: string | null = null) =>
  asRole(db, 'authenticated', claims, async (tx) =>
    tx.query(
      `select public.record_delivery($1, null, $2, 'Ana', null, $3, -12.1, -77.0, $4)`,
      [ful, outcome, outcome === 'delivered' ? null : 'No contestan', foto],
    ),
  )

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
       values ($1, $2, 'ecommerce.fulfillment.routing', true, 'hub') on conflict do nothing`,
      [tenant.organizationId, tenant.companyId],
    )
  }
}, 240_000)

afterAll(async () => {
  await db.close()
})

describe('registrar una entrega', () => {
  it('guarda firma, ubicación y foto, y da el despacho por entregado', async () => {
    const ful = await despacho('POD-1')
    await firmar(OWNER_A(), ful, 'delivered', path(ful))
    const [pod] = await svc(
      `select p.geo_lat::text as lat, p.recorded_by, e.storage_path, f.state
         from public.proof_of_delivery p
         join public.pod_evidence e on e.pod_id = p.id
         join public.fulfillments f on f.id = p.fulfillment_id
        where p.fulfillment_id = $1`,
      [ful],
    )
    expect(pod).toMatchObject({ lat: '-12.100000', recorded_by: TENANT_A.ownerId, storage_path: path(ful), state: 'delivered' })
  })

  it('entregada una vez, no se vuelve a firmar', async () => {
    const ful = await despacho('POD-2')
    await firmar(OWNER_A(), ful)
    expect(await expectFailure(() => firmar(OWNER_A(), ful))).toMatch(/ENTREGA_YA_FIRMADA/)
  })

  it('un intento fallido se puede repetir', async () => {
    const ful = await despacho('POD-3')
    await firmar(OWNER_A(), ful, 'not_found')
    expect((await svc(`select state from public.fulfillments where id = $1`, [ful]))[0]?.state).toBe('failed')
    await firmar(OWNER_A(), ful)
    expect((await svc(`select state from public.fulfillments where id = $1`, [ful]))[0]?.state).toBe('delivered')
  })

  it('una foto de otra entrega se rechaza y no queda firma', async () => {
    const ful = await despacho('POD-4')
    const otra = await despacho('POD-5')
    expect(await expectFailure(() => firmar(OWNER_A(), ful, 'delivered', path(otra)))).toMatch(/EVIDENCIA_RUTA_INVALIDA/)
    expect(await svc(`select 1 from public.proof_of_delivery where fulfillment_id = $1`, [ful])).toHaveLength(0)
  })

  it('si el almacén no la marcó lista, la firma entra igual y el estado no salta', async () => {
    const ful = await despacho('POD-6', 'pending')
    await firmar(OWNER_A(), ful)
    expect((await svc(`select state from public.fulfillments where id = $1`, [ful]))[0]?.state).toBe('pending')
  })

  it('otro negocio ni la ve ni la firma, ni sube fotos en su carpeta', async () => {
    const ful = await despacho('POD-7')
    expect(await expectFailure(() => firmar(OWNER_B(), ful))).toMatch(/ENTREGA_NO_ENCONTRADA/)
    const subir = (claims: ReturnType<typeof OWNER_A>) =>
      asRole(db, 'authenticated', claims, async (tx) =>
        tx.query(`insert into storage.objects (bucket_id, name) values ('pod-evidence', $1)`, [path(ful)]),
      )
    expect(await expectFailure(() => subir(OWNER_B()))).toMatch(/row-level security/)
    await subir(OWNER_A())
  })
})
