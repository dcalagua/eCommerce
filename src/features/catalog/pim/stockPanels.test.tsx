import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@/test/render'
import { COMPANY_A, ORG, STORE_A, createFakeSupabase, makeSession, type FakeSupabase } from '@/test/supabaseMock'

const holder = vi.hoisted(() => ({ client: null as unknown }))

vi.mock('@/shared/lib/supabase', () => ({
  tryGetSupabaseClient: () => holder.client,
  getSupabaseClient: () => holder.client,
  tryGetStorefrontClient: () => holder.client,
  tryGetStorefrontRpcClient: () => holder.client,
  getStorefrontClient: () => holder.client,
}))

const { BundlePanel } = await import('./BundlePanel')
const { VariantsPanel } = await import('./VariantsPanel')

/**
 * 2026-11-28 · P1-1 de la auditoría: el backoffice enseñaba `products.stock` /
 * `product_variants.stock`, que con almacenes no se mueven (en QAS, 181 donde la
 * vitrina vendía 753). Ahora la cifra sale de `inventory_availability`
 * (`ebim.atp`) para la tienda del panel. Que esa función calcule lo mismo que
 * la vitrina lo prueba Postgres de verdad en
 * `supabase/tests/backoffice-stock-parity.test.ts`; aquí, que las pantallas la
 * pidan bien y la enseñen en vez de la columna vieja.
 */

const KIT = '11111111-1111-4111-8111-111111111111'
const GUANTES = '22222222-2222-4222-8222-222222222222'
const GUANTES_M = '33333333-3333-4333-8333-333333333333'
const GUANTES_L = '33333333-3333-4333-8333-333333333334'
const CAJA12 = '44444444-4444-4444-8444-444444444444'
const ITEM = '55555555-5555-4555-8555-555555555555'
const ALMACEN = '66666666-6666-4666-8666-666666666666'
const OUTLET = '55555555-5555-4555-8555-5555555555bb'

interface Figure {
  available: string | null
  unknown?: boolean
  source?: 'catalog' | 'warehouse' | 'erp'
}

/** `inventory_availability` simulada: la cifra que la base daría por referencia. */
function availability(figures: Record<string, Figure>) {
  return (args: Record<string, unknown>) =>
    (args.p_items as Array<{ product_id: string; variant_id: string | null }>).map((item) => {
      const f = figures[`${item.product_id}:${item.variant_id ?? ''}`] ?? { available: '0' }
      return {
        product_id: item.product_id,
        variant_id: item.variant_id,
        quantity: 1,
        available: f.unknown ? null : f.available,
        unknown: f.unknown ?? false,
        backorder: false,
        source: f.source ?? 'warehouse',
        in_stock: Number(f.available ?? 0) >= 1,
      }
    })
}

/**
 * `mode` decide si la sociedad tiene un almacén activo (sin vínculos, la
 * abastece a toda tienda: regla de `ebim.serving_warehouses`). `variants`
 * permite la ficha recién creada, sin variantes todavía.
 */
function backend(
  figures: Record<string, Figure>,
  { mode = 'warehouse', variants = true }: { mode?: 'warehouse' | 'catalog'; variants?: boolean } = {},
): FakeSupabase {
  return createFakeSupabase({
    session: makeSession(),
    tables: {
      bundle_items: [
        {
          id: ITEM,
          bundle_product_id: KIT,
          component_product_id: GUANTES,
          component_kind: 'variant',
          component_variant_id: GUANTES_M,
          quantity: '1.000000',
          uom_id: CAJA12,
          position: 0,
        },
      ],
      units_of_measure: [{ id: CAJA12, code: 'CJ12', name: 'Caja x 12', symbol: null, is_active: true }],
      product_variants: variants
        ? [variantRow(GUANTES_M, 'GU-M', 'Talla M', 999), variantRow(GUANTES_L, 'GU-L', 'Talla L', 999)]
        : [],
      warehouses:
        mode === 'warehouse'
          ? [{ id: ALMACEN, organization_id: ORG, company_id: COMPANY_A, is_active: true, code: 'LIMA', name: 'CD Lima' }]
          : [],
      store_warehouses: [],
      variant_attribute_values: [],
      attributes: [],
      attribute_values: [],
    },
    rpc: { inventory_availability: availability(figures) },
  })
}

function variantRow(id: string, sku: string, name: string, stock: number) {
  return {
    id,
    product_id: GUANTES,
    store_id: STORE_A,
    sku,
    name,
    price: null,
    compare_at_price: null,
    // La columna VIEJA: si alguna pantalla la enseña, el test lo ve (999).
    stock,
    barcode: null,
    position: 0,
    is_active: true,
    is_default: false,
  }
}

const scope = { organizationId: ORG, companyId: COMPANY_A, storeId: STORE_A, canWrite: true }

function render(fake: FakeSupabase, ui: React.ReactElement) {
  holder.client = fake
  return renderWithProviders(ui, { session: fake.state.session })
}

function availabilityCalls(fake: FakeSupabase) {
  return fake.state.rpcCalls.filter((call) => call.name === 'inventory_availability')
}

beforeEach(() => {
  holder.client = null
})

describe('Kit con un componente variante en Caja x12, tienda con almacenes', () => {
  const figures = {
    // 30 unidades base de la talla M → 2 cajas de 12 → 2 kits.
    [`${KIT}:`]: { available: '2' },
    [`${GUANTES}:${GUANTES_M}`]: { available: '30' },
  }

  it('los kits que salen y lo que hay del componente vienen de la base, por tienda y por variante', async () => {
    const fake = backend(figures)
    render(
      fake,
      <BundlePanel
        product={{ id: KIT, sku: 'KIT-1', name: 'Kit guantes', kind: 'bundle', price: '50.00', currency: 'PEN' }}
        products={[
          { id: GUANTES, sku: 'GU', name: 'Guantes nitrilo', kind: 'variant', stock: 999 },
        ]}
        {...scope}
      />,
    )

    // El chip dice 2, no el cálculo viejo del navegador.
    const chip = await screen.findByText(/Kits que se pueden armar ahora/)
    await waitFor(() => expect(chip).toHaveTextContent('Kits que se pueden armar ahora: 2'))

    // La fila del componente: su disponible en unidades base (30), no la
    // columna vieja (999) ni «—» por ser variante.
    const row = screen.getByText('Guantes nitrilo').closest('tr') as HTMLElement
    expect(within(row).getByText('CJ12')).toBeInTheDocument()
    expect(await within(row).findByText('30')).toBeInTheDocument()
    expect(within(row).queryByText('999')).not.toBeInTheDocument()

    // Una sola pregunta, a la tienda del panel, con el kit y la variante EXACTA.
    const calls = availabilityCalls(fake)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.args.p_store_id).toBe(STORE_A)
    expect(calls[0]?.args.p_items).toEqual(
      expect.arrayContaining([
        { product_id: KIT, variant_id: null },
        { product_id: GUANTES, variant_id: GUANTES_M },
      ]),
    )
  })

  it('la cifra es de la tienda del LISTADO (stockStoreId), y el panel dice cuál', async () => {
    const fake = backend(figures)
    render(
      fake,
      <BundlePanel
        product={{ id: KIT, sku: 'KIT-1', name: 'Kit guantes', kind: 'bundle', price: '50.00', currency: 'PEN' }}
        products={[{ id: GUANTES, sku: 'GU', name: 'Guantes nitrilo', kind: 'variant', stock: 999 }]}
        {...scope}
        stockStoreId={OUTLET}
        stockStoreName="Outlet"
      />,
    )
    expect(await screen.findByText('Disponibilidad en Outlet')).toBeInTheDocument()
    await waitFor(() => expect(availabilityCalls(fake)).toHaveLength(1))
    // Publicar sigue siendo de la tienda activa; la cifra, de la del listado.
    expect(availabilityCalls(fake)[0]?.args.p_store_id).toBe(OUTLET)
  })

  it('un dato del ERP vencido se dice «Sin dato», no un número', async () => {
    const fake = backend({ ...figures, [`${KIT}:`]: { available: null, unknown: true, source: 'erp' } })
    render(
      fake,
      <BundlePanel
        product={{ id: KIT, sku: 'KIT-1', name: 'Kit guantes', kind: 'bundle', price: '50.00', currency: 'PEN' }}
        products={[{ id: GUANTES, sku: 'GU', name: 'Guantes nitrilo', kind: 'variant', stock: 999 }]}
        {...scope}
      />,
    )
    const chip = await screen.findByText(/Kits que se pueden armar ahora/)
    await waitFor(() => expect(chip).toHaveTextContent('Sin dato'))
  })
})

describe('Variantes en una tienda con almacenes', () => {
  const guantes = { id: GUANTES, sku: 'GU', name: 'Guantes nitrilo', kind: 'variant' as const, price: '10.00', currency: 'PEN' }

  it('cada variante enseña su disponible en la tienda y el stock del formulario no se edita', async () => {
    const user = userEvent.setup()
    const fake = backend({
      [`${GUANTES}:${GUANTES_M}`]: { available: '30' },
      [`${GUANTES}:${GUANTES_L}`]: { available: '7' },
    })
    render(fake, <VariantsPanel product={guantes} {...scope} />)

    const filaM = (await screen.findByText('GU-M')).closest('tr') as HTMLElement
    expect(await within(filaM).findByText('30')).toBeInTheDocument()
    const filaL = screen.getByText('GU-L').closest('tr') as HTMLElement
    expect(await within(filaL).findByText('7')).toBeInTheDocument()
    expect(screen.queryByText('999')).not.toBeInTheDocument()
    expect(screen.getByText(/se mueve en Inventario/)).toBeInTheDocument()

    await user.click(within(filaM).getByRole('button', { name: /Editar: Talla M/ }))
    expect(await screen.findByLabelText('Stock')).toHaveAttribute('readonly')
  })

  it('sin almacenes (modo catálogo) el stock se sigue editando aquí', async () => {
    const user = userEvent.setup()
    const fake = backend(
      {
        [`${GUANTES}:${GUANTES_M}`]: { available: '12', source: 'catalog' },
        [`${GUANTES}:${GUANTES_L}`]: { available: '3', source: 'catalog' },
      },
      { mode: 'catalog' },
    )
    render(fake, <VariantsPanel product={guantes} {...scope} />)

    const filaM = (await screen.findByText('GU-M')).closest('tr') as HTMLElement
    expect(await within(filaM).findByText('12')).toBeInTheDocument()
    expect(screen.queryByText(/se mueve en Inventario/)).not.toBeInTheDocument()

    await user.click(within(filaM).getByRole('button', { name: /Editar: Talla M/ }))
    expect(await screen.findByLabelText('Stock')).not.toHaveAttribute('readonly')
  })

  it('la PRIMERA variante de una ficha nueva no deja editar stock si la tienda lleva almacenes', async () => {
    // Sin variantes no hay filas que consultar: el modo sale de la tienda.
    const user = userEvent.setup()
    const fake = backend({}, { variants: false })
    render(fake, <VariantsPanel product={guantes} {...scope} />)
    await user.click(await screen.findByRole('button', { name: 'Nueva variante' }))
    const campo = await screen.findByLabelText('Stock')
    // La nota del panel y la ayuda del propio campo.
    await waitFor(() => expect(screen.getAllByText(/se mueve en Inventario/)).toHaveLength(2))
    expect(campo).toHaveAttribute('readonly')
  })

  it('y en modo catálogo la primera variante sí lleva su stock', async () => {
    const user = userEvent.setup()
    const fake = backend({}, { variants: false, mode: 'catalog' })
    render(fake, <VariantsPanel product={guantes} {...scope} />)
    await user.click(await screen.findByRole('button', { name: 'Nueva variante' }))
    const campo = await screen.findByLabelText('Stock')
    await waitFor(() => expect(campo).not.toHaveAttribute('readonly'))
  })
})
