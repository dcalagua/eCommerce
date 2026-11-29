// @vitest-environment node
/**
 * 2026-11-28 · P1-1 de la auditoría: el backoffice y la vitrina dicen LO MISMO.
 *
 * El backoffice enseñaba `products.stock` / `product_variants.stock`, que dejan
 * de moverse en cuanto la tienda lleva almacenes (en QAS: 181 en el panel, 753
 * en la vitrina). Ahora sus tres pantallas preguntan a `inventory_availability`,
 * que es `ebim.atp` para la tienda: la misma cuenta que usan `public_products`,
 * `availability_for_slug` y el checkout.
 *
 * El caso que más fácil se rompe: un KIT cuyo componente es una VARIANTE que la
 * receta pide en «Caja x 12», en una tienda con almacén. 30 unidades base de la
 * talla M son 2 cajas → 2 kits. El backoffice tiene que decir 2, y la vitrina
 * tiene que vender 2 y no 3.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { TENANT_A, TENANT_B, asRole, claimsFor, createTestDatabase, expectFailure } from './harness.ts'

type Row = Record<string, unknown>

let db: PGlite
let storeA = ''
let guantes = ''
let tallaM = ''
let tallaL = ''
let kit = ''
let lima = ''

const STORE_A_SLUG = 'parity-a'
const STORE_B_SLUG = 'parity-b'

async function svc(query: string, params: unknown[] = []): Promise<Row[]> {
  return asRole(db, 'service_role', null, async () => (await db.query<Row>(query, params)).rows)
}

async function id(query: string, params: unknown[] = []): Promise<string> {
  return String((await svc(query, params))[0]?.id)
}

async function setStock(product: string, variant: string | null, quantity: number) {
  await svc(`select public.sync_inventory_level($1, $2, $3, $4, null, 'fixture')`, [lima, product, variant, quantity])
}

/** La puerta del BACKOFFICE, como la llama el panel: miembro de la sociedad. */
async function backoffice(
  tenant: typeof TENANT_A,
  items: Array<{ product_id: string; variant_id: string | null }>,
  store = storeA,
): Promise<Row[]> {
  return asRole(db, 'authenticated', claimsFor(tenant), async () => {
    const r = await db.query<{ result: Row[] }>(`select public.inventory_availability($1, $2::jsonb) as result`, [
      store,
      JSON.stringify(items),
    ])
    return r.rows[0]?.result ?? []
  })
}

/** La puerta de la VITRINA, anónima y por cantidad. */
async function vitrina(
  items: Array<{ product_id: string; variant_id?: string; quantity: number }>,
  slug = STORE_A_SLUG,
): Promise<Row[]> {
  return asRole(db, 'anon', null, async () => {
    const r = await db.query<{ result: Row[] }>(`select public.availability_for_slug($1, $2::jsonb) as result`, [
      slug,
      JSON.stringify(items),
    ])
    return r.rows[0]?.result ?? []
  })
}

async function kitEnVitrina(): Promise<boolean> {
  const rows = await asRole(db, 'anon', null, async () =>
    (await db.query<Row>(`select in_stock from public.public_products where product_id = $1`, [kit])).rows,
  )
  return rows[0]?.in_stock === true
}

beforeAll(async () => {
  db = await createTestDatabase()

  for (const [tenant, storeSlug] of [
    [TENANT_A, STORE_A_SLUG],
    [TENANT_B, STORE_B_SLUG],
  ] as const) {
    await svc(`select public.bootstrap_tenant($1, $2, $3, $4, $5, $6, $7, 'Tienda', 'PEN')`, [
      tenant.organizationId, tenant.companyId, tenant.slug, tenant.slug,
      tenant.adminEmail, tenant.ownerId, storeSlug,
    ])
  }
  await svc(`update public.stores set status = 'active'`)
  storeA = await id(`select id from public.stores where slug = $1`, [STORE_A_SLUG])

  const insertProduct = `
    insert into public.products
      (organization_id, company_id, store_id, sku, slug, name, price, currency, stock, status,
       published_at, kind)
    values ($1, $2, $3, $4, $5, $6, $7, 'PEN', $8, 'published', now(), $9::public.product_kind)
    returning id`
  const A = [TENANT_A.organizationId, TENANT_A.companyId, storeA]

  // `stock` del catálogo puesto a propósito LEJOS de la verdad: si alguna
  // puerta lo leyera, el test lo vería.
  guantes = await id(insertProduct, [...A, 'GU', 'guantes', 'Guantes nitrilo', '10.00', 999, 'variant'])
  kit = await id(insertProduct, [...A, 'KIT-GU', 'kit-guantes', 'Kit guantes', '50.00', 0, 'bundle'])

  const insertVariant = `
    insert into public.product_variants
      (organization_id, company_id, store_id, product_id, sku, name, price, stock, is_active, is_default)
    values ($1, $2, $3, $4, $5, $6, null, 999, true, $7) returning id`
  tallaM = await id(insertVariant, [...A, guantes, 'GU-M', 'Talla M', true])
  tallaL = await id(insertVariant, [...A, guantes, 'GU-L', 'Talla L', false])

  const und = await id(
    `insert into public.units_of_measure (organization_id, company_id, code, name)
     values ($1, $2, 'UND', 'Unidad') returning id`,
    [TENANT_A.organizationId, TENANT_A.companyId],
  )
  const caja12 = await id(
    `insert into public.units_of_measure (organization_id, company_id, code, name)
     values ($1, $2, 'CJ12', 'Caja x 12') returning id`,
    [TENANT_A.organizationId, TENANT_A.companyId],
  )
  await svc(
    `insert into public.product_uoms
       (organization_id, company_id, store_id, product_id, uom_id, factor, is_base, is_sellable)
     values ($1, $2, $3, $4, $5, 1, true, true),
            ($1, $2, $3, $4, $6, 12, false, true)`,
    [...A, guantes, und, caja12],
  )
  // La receta: 1 Caja x 12 de la talla M por kit.
  await svc(
    `insert into public.bundle_items
       (organization_id, company_id, store_id, bundle_product_id,
        component_product_id, component_kind, component_variant_id, quantity, uom_id)
     values ($1, $2, $3, $4, $5, 'variant', $6, 1, $7)`,
    [...A, kit, guantes, tallaM, caja12],
  )

  // Tienda CON almacén: el almacén la abastece explícitamente.
  lima = await id(
    `insert into public.warehouses (organization_id, company_id, code, name)
     values ($1, $2, 'LIMA', 'CD Lima') returning id`,
    [TENANT_A.organizationId, TENANT_A.companyId],
  )
  await svc(
    `insert into public.store_warehouses (organization_id, company_id, store_id, warehouse_id)
     values ($1, $2, $3, $4)`,
    [...A, lima],
  )
}, 240_000)

afterAll(async () => {
  await db?.close()
})

describe('kit con componente variante en Caja x 12, tienda con almacén', () => {
  it('backoffice y vitrina dan la misma disponibilidad: 30 unidades → 2 kits', async () => {
    await setStock(guantes, tallaM, 30)
    await setStock(guantes, tallaL, 5)

    const [kitBo, mBo, lBo] = await backoffice(TENANT_A, [
      { product_id: kit, variant_id: null },
      { product_id: guantes, variant_id: tallaM },
      { product_id: guantes, variant_id: tallaL },
    ])
    expect(kitBo).toMatchObject({ product_id: kit, unknown: false, source: 'warehouse' })
    expect(Number(kitBo?.available)).toBe(2)
    expect(Number(mBo?.available)).toBe(30)
    expect(Number(lBo?.available)).toBe(5)

    // La vitrina vende 2 kits y no 3: exactamente la cifra del backoffice.
    const [dos, tres] = await vitrina([
      { product_id: kit, quantity: 2 },
      { product_id: kit, quantity: 3 },
    ])
    expect(dos?.in_stock).toBe(true)
    expect(tres?.in_stock).toBe(false)
    expect(await kitEnVitrina()).toBe(true)

    // Y por variante, lo mismo: M admite 30 y no 31.
    const [m30, m31] = await vitrina([
      { product_id: guantes, variant_id: tallaM, quantity: 30 },
      { product_id: guantes, variant_id: tallaM, quantity: 31 },
    ])
    expect(m30?.in_stock).toBe(true)
    expect(m31?.in_stock).toBe(false)
  })

  it('en el límite (11 unidades, menos de una caja) los dos dicen cero', async () => {
    await setStock(guantes, tallaM, 11)

    const [kitBo] = await backoffice(TENANT_A, [{ product_id: kit, variant_id: null }])
    expect(Number(kitBo?.available)).toBe(0)

    const [uno] = await vitrina([{ product_id: kit, quantity: 1 }])
    expect(uno?.in_stock).toBe(false)
    expect(await kitEnVitrina()).toBe(false)
  })

  it('el colchón cuenta igual en los dos lados', async () => {
    await setStock(guantes, tallaM, 30)
    await svc(
      `update public.inventory_levels set safety_stock = 7
        where warehouse_id = $1 and product_id = $2 and variant_id = $3`,
      [lima, guantes, tallaM],
    )
    // 30 − 7 = 23 → una caja de 12 → 1 kit.
    const [kitBo, mBo] = await backoffice(TENANT_A, [
      { product_id: kit, variant_id: null },
      { product_id: guantes, variant_id: tallaM },
    ])
    expect(Number(mBo?.available)).toBe(23)
    expect(Number(kitBo?.available)).toBe(1)

    const [uno, dos] = await vitrina([
      { product_id: kit, quantity: 1 },
      { product_id: kit, quantity: 2 },
    ])
    expect(uno?.in_stock).toBe(true)
    expect(dos?.in_stock).toBe(false)

    await svc(`update public.inventory_levels set safety_stock = 0 where warehouse_id = $1`, [lima])
  })

  it('las columnas del catálogo NO son la verdad con almacenes (por eso no se leen)', async () => {
    await setStock(guantes, tallaM, 30)
    const [row] = await svc(
      `select (select stock from public.products where id = $1) as kit_stock,
              (select stock from public.product_variants where id = $2) as m_stock`,
      [kit, tallaM],
    )
    expect(row).toMatchObject({ kit_stock: 0, m_stock: 999 })
    const [kitBo, mBo] = await backoffice(TENANT_A, [
      { product_id: kit, variant_id: null },
      { product_id: guantes, variant_id: tallaM },
    ])
    expect(Number(kitBo?.available)).not.toBe(0)
    expect(Number(mBo?.available)).not.toBe(999)
  })
})

describe('el mismo kit en una tienda SIN almacenes (modo catálogo)', () => {
  // Sociedad B: ningún almacén. `ebim.atp` lee `product_variants.stock`, y el
  // kit aplica igual el factor de la Caja x 12. Antes el panel del backoffice
  // ignoraba ese factor y decía 30 kits donde se venden 2.
  let storeB = ''
  let guantesB = ''
  let tallaMB = ''
  let kitB = ''

  beforeAll(async () => {
    storeB = await id(`select id from public.stores where slug = $1`, [STORE_B_SLUG])
    const B = [TENANT_B.organizationId, TENANT_B.companyId, storeB]
    const insertProduct = `
      insert into public.products
        (organization_id, company_id, store_id, sku, slug, name, price, currency, stock, status,
         published_at, kind)
      values ($1, $2, $3, $4, $5, $6, $7, 'PEN', $8, 'published', now(), $9::public.product_kind)
      returning id`
    guantesB = await id(insertProduct, [...B, 'GU', 'guantes', 'Guantes nitrilo', '10.00', 0, 'variant'])
    kitB = await id(insertProduct, [...B, 'KIT-GU', 'kit-guantes', 'Kit guantes', '50.00', 0, 'bundle'])
    tallaMB = await id(
      `insert into public.product_variants
         (organization_id, company_id, store_id, product_id, sku, name, price, stock, is_active, is_default)
       values ($1, $2, $3, $4, 'GU-M', 'Talla M', null, 30, true, true) returning id`,
      [...B, guantesB],
    )
    const und = await id(
      `insert into public.units_of_measure (organization_id, company_id, code, name)
       values ($1, $2, 'UND', 'Unidad') returning id`,
      [TENANT_B.organizationId, TENANT_B.companyId],
    )
    const caja12 = await id(
      `insert into public.units_of_measure (organization_id, company_id, code, name)
       values ($1, $2, 'CJ12', 'Caja x 12') returning id`,
      [TENANT_B.organizationId, TENANT_B.companyId],
    )
    await svc(
      `insert into public.product_uoms
         (organization_id, company_id, store_id, product_id, uom_id, factor, is_base, is_sellable)
       values ($1, $2, $3, $4, $5, 1, true, true),
              ($1, $2, $3, $4, $6, 12, false, true)`,
      [...B, guantesB, und, caja12],
    )
    await svc(
      `insert into public.bundle_items
         (organization_id, company_id, store_id, bundle_product_id,
          component_product_id, component_kind, component_variant_id, quantity, uom_id)
       values ($1, $2, $3, $4, $5, 'variant', $6, 1, $7)`,
      [...B, kitB, guantesB, tallaMB, caja12],
    )
  })

  it('sin almacenes: 30 unidades del catálogo → 2 kits, en el backoffice y en la vitrina', async () => {
    const [kitBo, mBo] = await backoffice(
      TENANT_B,
      [
        { product_id: kitB, variant_id: null },
        { product_id: guantesB, variant_id: tallaMB },
      ],
      storeB,
    )
    // La variante: exactamente su columna del catálogo, como antes.
    expect(mBo).toMatchObject({ source: 'catalog', unknown: false })
    expect(Number(mBo?.available)).toBe(30)
    // El kit: con el factor de la caja.
    expect(Number(kitBo?.available)).toBe(2)

    const [dos, tres] = await vitrina(
      [
        { product_id: kitB, quantity: 2 },
        { product_id: kitB, quantity: 3 },
      ],
      STORE_B_SLUG,
    )
    expect(dos?.in_stock).toBe(true)
    expect(tres?.in_stock).toBe(false)
  })

  it('sin almacenes la cifra sigue a la columna del catálogo: 11 unidades → 0 kits', async () => {
    await svc(`update public.product_variants set stock = 11 where id = $1`, [tallaMB])
    const [kitBo] = await backoffice(TENANT_B, [{ product_id: kitB, variant_id: null }], storeB)
    expect(Number(kitBo?.available)).toBe(0)
    const [uno] = await vitrina([{ product_id: kitB, quantity: 1 }], STORE_B_SLUG)
    expect(uno?.in_stock).toBe(false)
  })
})

describe('permisos y aislamiento de la puerta del backoffice', () => {
  it('un miembro de OTRA sociedad no lee la disponibilidad de esta tienda', async () => {
    const message = await expectFailure(() => backoffice(TENANT_B, [{ product_id: kit, variant_id: null }]))
    expect(message).toMatch(/SIN_PERMISO/)
  })

  it('un token que declara la sociedad A sin membresía tampoco', async () => {
    const message = await expectFailure(() =>
      asRole(
        db,
        'authenticated',
        claimsFor(TENANT_A, { sub: '0a000000-0000-4000-8000-0000000000ee', email: 'intruso@otro.test' }),
        async () =>
          (await db.query(`select public.inventory_availability($1, '[{"product_id":"${kit}"}]'::jsonb)`, [storeA]))
            .rows,
      ),
    )
    expect(message).toMatch(/SIN_PERMISO/)
  })

  it('anon no ejecuta la puerta del backoffice (la cifra no sale a la vitrina)', async () => {
    const message = await expectFailure(() =>
      asRole(db, 'anon', null, async () =>
        (await db.query(`select public.inventory_availability($1, '[]'::jsonb)`, [storeA])).rows,
      ),
    )
    expect(message).toMatch(/permission denied/)
  })

  it('la vitrina nunca devuelve la cifra, solo hay / no hay', async () => {
    const [line] = await vitrina([{ product_id: kit, quantity: 1 }])
    expect(Object.keys(line ?? {})).not.toContain('available')
  })
})
