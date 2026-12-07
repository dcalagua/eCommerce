// @vitest-environment node
/** Medida por vehículo: aislamiento entre tenants, roles y lo que ve la vitrina. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { TENANT_A, TENANT_B, asRole, claimsFor, createTestDatabase, expectFailure, type JwtClaims } from './harness.ts'

type Row = Record<string, unknown>
const LECTOR = '0e310000-0000-4000-8000-0000000f0001'
let db: PGlite

const svc = (q: string, p: unknown[] = []) => asRole(db, 'service_role', null, async () => (await db.query<Row>(q, p)).rows)
const as = (c: JwtClaims, q: string, p: unknown[] = []) =>
  asRole(db, 'authenticated', c, async () => (await db.query<Row>(q, p)).rows)
const anon = (q: string, p: unknown[] = []) => asRole(db, 'anon', null, async () => (await db.query<Row>(q, p)).rows)

const owner = (t: typeof TENANT_A) =>
  claimsFor(t, { sub: t.ownerId, email: t.adminEmail, companies: [{ id: t.companyId, role: 'owner' }] })
const lector = () =>
  claimsFor(TENANT_A, { sub: LECTOR, email: 'lector@a.com', companies: [{ id: TENANT_A.companyId, role: 'viewer' }] })

const YARIS = { make: 'Toyota', model: 'Yaris', year_from: 2018, year_to: 2024, width: '185', profile: '60', rim: '15' }
const cargar = (c: JwtClaims, filas: unknown[]) =>
  as(c, `select public.import_vehicle_fitments($1::jsonb) as r`, [JSON.stringify(filas)])
const vitrina = async (slug: string, make: string | null = null, model: string | null = null) =>
  (await anon(`select public.vehicle_fitments_for_slug($1, $2, $3) as r`, [slug, make, model]))[0]?.r as Row

beforeAll(async () => {
  db = await createTestDatabase()
  for (const t of [TENANT_A, TENANT_B]) {
    await svc(`select public.bootstrap_tenant($1, $2, $3, $3, $4, $5, $6, 'Tienda', 'PEN')`, [
      t.organizationId, t.companyId, t.slug, t.adminEmail, t.ownerId, t.storeSlug,
    ])
    await svc(`update public.stores set status = 'active' where slug = $1`, [t.storeSlug])
  }
  await svc(
    `insert into public.tenant_members (organization_id, company_id, user_id, email, role, status)
     values ($1, $2, $3, 'lector@a.com', 'viewer', 'active')`,
    [TENANT_A.organizationId, TENANT_A.companyId, LECTOR],
  )
  await cargar(owner(TENANT_A), [YARIS, YARIS, { ...YARIS, model: 'Hilux', width: '265', profile: '65', rim: '17' }])
}, 180_000)
afterAll(async () => {
  await db?.close()
})

describe('vehicle_fitments', () => {
  it('la vitrina baja en cascada: marca, modelo y medida', async () => {
    expect(await vitrina(TENANT_A.storeSlug)).toEqual({ makes: ['Toyota'] })
    expect(await vitrina(TENANT_A.storeSlug, 'Toyota')).toEqual({ models: ['Hilux', 'Yaris'] })
    expect((await vitrina(TENANT_A.storeSlug, 'Toyota', 'Yaris')).fitments).toEqual([
      { version: '', year_from: 2018, year_to: 2024, width: '185', profile: '60', rim: '15', verified: false },
    ])
  })

  it('un tenant no ve ni escribe lo de otro', async () => {
    expect(await vitrina(TENANT_B.storeSlug)).toEqual({ makes: [] })
    expect(await as(owner(TENANT_B), `select id from public.vehicle_fitments`)).toEqual([])
    expect(await as(owner(TENANT_B), `delete from public.vehicle_fitments returning id`)).toEqual([])
    expect(
      await expectFailure(() =>
        as(
          owner(TENANT_B),
          `insert into public.vehicle_fitments (organization_id, company_id, make, model, year_from, year_to, width, rim)
           values ($1, $2, 'X', 'Y', 2020, 2021, '185', '15')`,
          [TENANT_A.organizationId, TENANT_A.companyId],
        ),
      ),
    ).toMatch(/row-level security/)
  })

  it('anon no lee la tabla ni importa; un lector no escribe', async () => {
    expect(await expectFailure(() => anon(`select * from public.vehicle_fitments`))).toMatch(/permission denied/)
    expect(await expectFailure(() => anon(`select public.import_vehicle_fitments('[]')`))).toMatch(/permission denied/)
    expect(await expectFailure(() => cargar(lector(), [YARIS]))).toMatch(/row-level security/)
  })

  it('una fila mala tumba el lote entero, y las repetidas no duplican', async () => {
    const mala = { ...YARIS, model: 'Nuevo', rim: 'quince' }
    expect(await expectFailure(() => cargar(owner(TENANT_A), [{ ...YARIS, model: 'Nuevo' }, mala]))).toMatch(/rim_fmt/)
    await cargar(owner(TENANT_A), [{ ...YARIS, is_verified: true }])
    const filas = await as(owner(TENANT_A), `select model, is_verified from public.vehicle_fitments order by model`)
    expect(filas).toEqual([
      { model: 'Hilux', is_verified: false },
      { model: 'Yaris', is_verified: true },
    ])
  })
})
