// @vitest-environment node
/** El cálculo por conjunto del buscador da EXACTAMENTE lo que la vitrina ya mostraba. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { TENANT_A, createTestDatabase } from './harness'

type Row = Record<string, unknown>
let db: PGlite
let store = ''
const ORG = [TENANT_A.organizationId, TENANT_A.companyId]
const svc = async (q: string, p: unknown[] = []) => (await db.query<Row>(q, p)).rows
const id = async (q: string, p: unknown[]) => (await svc(q, p))[0]!.id as string

async function producto(sku: string, stock: number, kind = 'simple'): Promise<string> {
  const pid = await id(
    `insert into public.products (organization_id, company_id, sku, name, stock, kind)
     values ($1, $2, $3, 'Llanta ' || $3::text, $4, $5) returning id`,
    [...ORG, sku, stock, kind],
  )
  await svc(
    `insert into public.store_products (organization_id, company_id, store_id, product_id, slug, price,
       compare_at_price, currency, status, published_at)
     values ($1, $2, $3, $4, lower($5), 100, 120, 'PEN', 'published', now() - interval '1 day')`,
    [...ORG, store, pid, sku],
  )
  return pid
}

const diferencias = () =>
  svc(
    `select coalesce(v.product_id, f.product_id) as id, v.price, f.price as f_price, v.in_stock, f.in_stock as f_stock
       from (select * from public.public_products where store_id = $1) v
       full join ebim.store_public_facts($1) f using (product_id)
      where v.price is distinct from f.price
         or v.compare_at_price is distinct from f.compare_at_price
         or v.in_stock is distinct from f.in_stock`,
    [store],
  )

let simple = ''
let variante = ''

beforeAll(async () => {
  db = await createTestDatabase()
  await svc(`select public.bootstrap_tenant($1, $2, $3, $3, $4, $5, $6, 'Tienda', 'PEN')`, [
    ...ORG, TENANT_A.slug, TENANT_A.adminEmail, TENANT_A.ownerId, TENANT_A.storeSlug,
  ])
  await svc(`update public.stores set status = 'active'`)
  store = (await svc(`select id from public.stores`))[0]!.id as string
  await svc(
    `insert into public.tenant_entitlements (organization_id, company_id, entitlement_code, is_active, source)
     select $1, $2, entitlement_code, true, 'hub' from public.app_capabilities
      where code in ('pricing.lists', 'inventory.multiwarehouse') on conflict do nothing`,
    ORG,
  )
  simple = await producto('SIMPLE', 5)
  await producto('AGOTADA', 0)
  const conVariantes = await producto('VARIANTES', 0, 'variant')
  variante = await id(
    `insert into public.product_variants (organization_id, company_id, store_id, product_id, sku, name, stock, is_active, is_default)
     values ($1, $2, $3, $4, 'VAR-1', 'Única', 3, true, true) returning id`,
    [...ORG, store, conVariantes],
  )
  await producto('KIT', 0, 'bundle')
}, 180_000)
afterAll(async () => {
  await db?.close()
})

describe('ebim.store_public_facts', () => {
  it('coincide con la vitrina sin almacenes', async () => {
    expect(await svc(`select count(*)::int as n from ebim.store_public_facts($1)`, [store])).toEqual([{ n: 4 }])
    expect(await diferencias()).toEqual([])
  })

  it('coincide con listas de precios vigentes, futuras y por cantidad', async () => {
    const lista = async (code: string, prioridad: number, desde: string) => {
      const l = await id(
        `insert into public.price_lists (organization_id, company_id, store_id, code, name, currency, priority, valid_from)
         values ($1, $2, $3, $4, $4, 'PEN', $5, now() + $6::interval) returning id`,
        [...ORG, store, code, prioridad, desde],
      )
      await svc(
        `insert into public.price_list_assignments (organization_id, company_id, store_id, price_list_id, scope)
         values ($1, $2, $3, $4, 'store')`,
        [...ORG, store, l],
      )
      return l
    }
    const precio = (l: string, min: number, unit: number) =>
      svc(
        `insert into public.price_list_items (organization_id, company_id, store_id, price_list_id, product_id, min_quantity, unit_price)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [...ORG, store, l, simple, min, unit],
      )
    const vigente = await lista('vigente', 1, '-1 day')
    await precio(vigente, 1, 80)
    await precio(vigente, 10, 60)
    await precio(await lista('mejor', 5, '-1 day'), 1, 75)
    await precio(await lista('futura', 9, '1 day'), 1, 10)
    expect(await diferencias()).toEqual([])
    const [fila] = await svc(`select price::text from ebim.store_public_facts($1) where product_id = $2`, [store, simple])
    expect(fila).toEqual({ price: '75.00' })
  })

  it('coincide con almacenes, stock de seguridad y variantes', async () => {
    const wh = await id(
      `insert into public.warehouses (organization_id, company_id, code, name) values ($1, $2, 'LIMA', 'Lima') returning id`,
      ORG,
    )
    await svc(
      `insert into public.store_warehouses (organization_id, company_id, store_id, warehouse_id) values ($1, $2, $3, $4)`,
      [...ORG, store, wh],
    )
    expect(await diferencias()).toEqual([])
    const nivel = (p: string, v: string | null, cantidad: number, reserva: number) =>
      svc(
        `insert into public.inventory_levels (organization_id, company_id, warehouse_id, store_id, product_id, variant_id, on_hand_qty, safety_stock)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [...ORG, wh, store, p, v, cantidad, reserva],
      )
    await nivel(simple, null, 5, 5)
    const [{ product_id: padre }] = (await svc(`select product_id from public.product_variants where id = $1`, [variante])) as [Row]
    await nivel(padre as string, variante, 2, 0)
    expect(await diferencias()).toEqual([])
    await svc(`update public.inventory_levels set safety_stock = 4 where product_id = $1`, [simple])
    expect(await diferencias()).toEqual([])
  })

  it('una tienda cerrada no ofrece nada en stock', async () => {
    await svc(`update public.stores set status = 'draft'`).catch(() => svc(`update public.stores set status = 'suspended'`))
    expect(await diferencias()).toEqual([])
  })
})
