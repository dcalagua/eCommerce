// @vitest-environment node
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { TENANT_A, asRole, claimsFor, createTestDatabase, expectFailure } from './harness'

let db: PGlite
const slug = async (host: string) =>
  (await asRole(db, 'anon', null, async () => (await db.query<{ s: string | null }>(`select public.store_slug_for_domain($1) as s`, [host])).rows))[0]?.s

beforeAll(async () => {
  db = await createTestDatabase()
  await db.query(`select public.bootstrap_tenant($1, $2, $3, $3, $4, $5, $6, 'Tienda', 'PEN')`, [
    TENANT_A.organizationId, TENANT_A.companyId, TENANT_A.slug, TENANT_A.adminEmail, TENANT_A.ownerId, TENANT_A.storeSlug,
  ])
  await db.query(`update public.stores set status = 'active', domain = 'llantas.pe' where slug = $1`, [TENANT_A.storeSlug])
}, 180_000)
afterAll(async () => {
  await db?.close()
})

it('un dominio sin verificar no abre nada, y el comercio no puede verificárselo', async () => {
  expect(await slug('llantas.pe')).toBeNull()
  const owner = claimsFor(TENANT_A, {
    sub: TENANT_A.ownerId, email: TENANT_A.adminEmail, companies: [{ id: TENANT_A.companyId, role: 'owner' }],
  })
  expect(
    await expectFailure(() =>
      asRole(db, 'authenticated', owner, async () =>
        db.query(`update public.store_settings set custom_domain_status = 'verified', custom_domain_verified_at = now()`),
      ),
    ),
  ).toMatch(/permission denied/)
})

it('verificado, abre con y sin www; suspendida la tienda, no', async () => {
  await db.query(`update public.store_settings set custom_domain_status = 'verified', custom_domain_verified_at = now()`)
  expect(await slug('llantas.pe')).toBe(TENANT_A.storeSlug)
  expect(await slug('WWW.llantas.pe')).toBe(TENANT_A.storeSlug)
  expect(await slug('otra.pe')).toBeNull()
  await db.query(`update public.stores set status = 'draft'`)
  expect(await slug('llantas.pe')).toBeNull()
})
