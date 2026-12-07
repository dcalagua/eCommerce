import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@/test/render'
import {
  COMPANY_A,
  ORG,
  STORE_A,
  USER,
  createFakeSupabase,
  makePlatformContext,
  makeSession,
  type FakeSupabase,
} from '@/test/supabaseMock'
import type { ProductMaster } from '../types'

/**
 * El PIM en pantalla (P03-SaaS).
 *
 * Tres cosas que no se ven mirando el SQL y que aquí se comprueban sobre el
 * árbol real: que el vocabulario del catálogo tiene su pantalla y se escribe
 * SIN que el tenant salga de un campo, que las pestañas del producto aparecen
 * y desaparecen con el módulo contratado, y que la variante se edita desde su
 * propia pestaña en vez de un formulario monolítico.
 */

const holder = vi.hoisted(() => ({ client: null as unknown }))

vi.mock('@/shared/lib/supabase', () => ({
  tryGetSupabaseClient: () => holder.client,
  getSupabaseClient: () => holder.client,
  tryGetStorefrontClient: () => holder.client,
  tryGetStorefrontRpcClient: () => holder.client,
  getStorefrontClient: () => holder.client,
}))

const { TenantProvider } = await import('@/features/tenant/TenantProvider')
const { CapabilitiesProvider } = await import('@/features/capabilities/CapabilitiesProvider')
const { PimPage } = await import('./PimPage')
const { ProductDrawer } = await import('../ProductDrawer')

const PRODUCT_ID = '88888888-8888-4888-8888-888888888888'
const VARIANT_ID = '99999999-9999-4999-8999-999999999911'
const BRAND_ID = '99999999-9999-4999-8999-999999999922'
const ATTRIBUTE_ID = '99999999-9999-4999-8999-999999999933'
const VALUE_ID = '99999999-9999-4999-8999-999999999944'
const UNIT_ID = '99999999-9999-4999-8999-999999999955'

const ADVANCED = ['ecommerce.catalog.advanced']

/** El producto MAESTRO (ADR 018): sin precio propio, publicado en su tienda de origen. */
function variantProduct() {
  return {
    id: PRODUCT_ID,
    organization_id: ORG,
    company_id: COMPANY_A,
    origin_store_id: STORE_A,
    sku: 'A-CAMISETA',
    name: 'Camiseta',
    description: null,
    stock: 0,
    updated_at: '2026-08-27T00:00:00.000Z',
    kind: 'variant',
    brand_id: null,
    brand_name: null,
    family_id: null,
    family_name: null,
    // Sin categoria fiscal propia: manda la que la sociedad marco por defecto.
    tax_category_id: null,
    legacy_sku_conflict: false,
    publication_count: 1,
    published_count: 0,
    store_ids: [STORE_A],
    published_store_names: [],
    category_ids: [],
    publication_state: 'draft',
  } satisfies ProductMaster
}

/** La publicación de origen, de donde las variantes heredan el precio base. */
const ORIGIN_PUBLICATION = {
  store_id: STORE_A,
  store_name: 'Mi Negocio',
  store_slug: 'mi-negocio',
  store_status: 'active',
  store_currency: 'PEN',
  is_origin: true,
  publication_id: '99999999-9999-4999-8999-999999999977',
  category_id: null,
  category_name: null,
  slug: 'camiseta',
  status: 'draft',
  published_at: null,
  price: '60.00',
  compare_at_price: null,
  currency: 'PEN',
  updated_at: '2026-08-27T00:00:00.000Z',
}

function backend(
  options: {
    entitlements?: string[]
    masters?: ProductMaster[]
    bundleItems?: Record<string, unknown>[]
    /** Atributos y valores extra: p. ej. uno de lista que NO es eje. */
    extraAttributes?: Record<string, unknown>[]
    extraValues?: Record<string, unknown>[]
    productAttributeValues?: Record<string, unknown>[]
  } = {},
): FakeSupabase {
  const {
    entitlements = ADVANCED,
    masters,
    bundleItems = [],
    extraAttributes = [],
    extraValues = [],
    productAttributeValues,
  } = options
  return createFakeSupabase({
    session: makeSession(),
    tables: {
      ...(masters ? { admin_product_masters: masters } : {}),
      tenants: [{ organization_id: ORG, slug: 'mi-negocio', name: 'Mi Negocio', status: 'active' }],
      tenant_members: [
        { organization_id: ORG, company_id: COMPANY_A, user_id: USER, role: 'admin', status: 'active' },
      ],
      stores: [
        {
          id: STORE_A,
          organization_id: ORG,
          company_id: COMPANY_A,
          slug: 'mi-negocio',
          name: 'Mi Negocio',
          status: 'active',
          currency: 'PEN',
        },
      ],
      brands: [
        {
          id: BRAND_ID,
          organization_id: ORG,
          company_id: COMPANY_A,
          code: 'aurora',
          name: 'Aurora',
          description: null,
          is_active: true,
        },
      ],
      product_families: [],
      attributes: [
        {
          id: ATTRIBUTE_ID,
          organization_id: ORG,
          company_id: COMPANY_A,
          code: 'color',
          name: 'Color',
          data_type: 'option',
          unit: null,
          is_variant_axis: true,
          is_filterable: true,
          position: 0,
          is_active: true,
        },
        ...extraAttributes,
      ],
      attribute_values: [
        {
          id: VALUE_ID,
          organization_id: ORG,
          company_id: COMPANY_A,
          attribute_id: ATTRIBUTE_ID,
          code: 'rojo',
          label: 'Rojo',
          position: 0,
          is_active: true,
        },
        ...extraValues,
      ],
      units_of_measure: [
        {
          id: UNIT_ID,
          organization_id: ORG,
          company_id: COMPANY_A,
          code: 'CAJA',
          name: 'Caja x 12',
          symbol: null,
          is_active: true,
        },
      ],
      product_variants: [
        {
          id: VARIANT_ID,
          organization_id: ORG,
          company_id: COMPANY_A,
          store_id: STORE_A,
          product_id: PRODUCT_ID,
          sku: 'A-CAMISETA-ROJO',
          name: 'Rojo',
          price: null,
          compare_at_price: null,
          stock: 7,
          barcode: null,
          position: 0,
          is_active: true,
          is_default: true,
        },
      ],
      variant_attribute_values: [
        {
          id: '99999999-9999-4999-8999-999999999966',
          organization_id: ORG,
          company_id: COMPANY_A,
          store_id: STORE_A,
          variant_id: VARIANT_ID,
          attribute_id: ATTRIBUTE_ID,
          value_id: VALUE_ID,
        },
      ],
      product_uoms: [],
      bundle_items: bundleItems,
      ...(productAttributeValues ? { product_attribute_values: productAttributeValues } : {}),
      product_relations: [],
      product_images: [],
    },
    rpc: {
      effective_capabilities: () => makePlatformContext({ entitlements, source: 'hub' }),
      product_store_publications: () => [ORIGIN_PUBLICATION],
    },
  })
}

function renderPim(fake: FakeSupabase) {
  holder.client = fake
  return renderWithProviders(
    <TenantProvider>
      <CapabilitiesProvider>
        <PimPage />
      </CapabilitiesProvider>
    </TenantProvider>,
    { session: fake.state.session },
  )
}

function renderDrawer(fake: FakeSupabase, product: ProductMaster | null) {
  holder.client = fake
  return renderWithProviders(
    <TenantProvider>
      <CapabilitiesProvider>
        <ProductDrawer
          open
          product={product}
          categories={[]}
          products={product ? [product] : []}
          organizationId={ORG}
          companyId={COMPANY_A}
          storeId={STORE_A}
          storeName="Mi Negocio"
          currency="PEN"
          canWrite
          onClose={() => {}}
        />
      </CapabilitiesProvider>
    </TenantProvider>,
    { session: fake.state.session },
  )
}

beforeEach(() => {
  holder.client = null
})

describe('Catálogo avanzado — vocabulario de la sociedad', () => {
  it('se organiza en pestañas centradas, no en cuatro entradas de menú', async () => {
    renderPim(backend())
    const tabs = await screen.findAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Marcas',
      'Familias',
      'Atributos',
      'Unidades',
      'Vehículos',
    ])
    // Importar vive en la barra del listado, junto a actualizar.
    expect(await screen.findByRole('button', { name: /importar/i })).toBeInTheDocument()
  })

  it('lista las marcas de la sociedad con un único buscador general', async () => {
    renderPim(backend())
    expect(await screen.findByText('Aurora')).toBeInTheDocument()
    // Un buscador, y solo uno: nada de panel de filtros multi-campo (§8).
    expect(screen.getAllByRole('searchbox')).toHaveLength(1)
  })

  it('el buscador filtra por nombre y por código', async () => {
    const user = userEvent.setup()
    renderPim(backend())
    await screen.findByText('Aurora')

    await user.type(screen.getByRole('searchbox'), 'boreal')
    await waitFor(() => expect(screen.queryByText('Aurora')).not.toBeInTheDocument())
    expect(screen.getByText('Nada coincide con tu búsqueda')).toBeInTheDocument()
  })

  it('crear una marca escribe el tenant del JWT, no un campo del formulario', async () => {
    const user = userEvent.setup()
    const fake = backend()
    renderPim(fake)
    await screen.findByText('Aurora')

    await user.click(screen.getByRole('button', { name: 'Nueva marca' }))
    const drawer = await screen.findByRole('dialog')
    await user.type(within(drawer).getByLabelText('Nombre'), 'Boreal')
    await user.click(within(drawer).getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(fake.state.tables.brands).toHaveLength(2))
    const created = fake.state.tables.brands?.[1] as Record<string, unknown>
    expect(created.name).toBe('Boreal')
    // El código se sugiere desde el nombre, como el slug del producto.
    expect(created.code).toBe('boreal')
    expect(created.organization_id).toBe(ORG)
    expect(created.company_id).toBe(COMPANY_A)

    // Y el formulario NO tiene un campo de tenant que alguien pueda teclear.
    expect(within(drawer).queryByLabelText(/organization/i)).not.toBeInTheDocument()
    expect(within(drawer).queryByLabelText(/sociedad/i)).not.toBeInTheDocument()
  })

  it('el atributo enseña sus valores admitidos y deja añadir uno', async () => {
    const user = userEvent.setup()
    const fake = backend()
    renderPim(fake)

    await user.click(await screen.findByRole('tab', { name: 'Atributos' }))
    await user.click(await screen.findByRole('button', { name: /Editar: Color/ }))

    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('Rojo')).toBeInTheDocument()

    // El formulario de valores tiene nombre accesible propio: sin el, sus
    // campos "Codigo" y los del atributo serian indistinguibles.
    const nuevoValor = within(drawer).getByRole('form', { name: 'Nuevo valor' })
    await user.type(within(nuevoValor).getByLabelText('Etiqueta'), 'Azul')
    await user.type(within(nuevoValor).getByLabelText('Código'), 'azul')
    await user.click(within(nuevoValor).getByRole('button', { name: 'Añadir' }))

    await waitFor(() => expect(fake.state.tables.attribute_values).toHaveLength(2))
    const created = fake.state.tables.attribute_values?.[1] as Record<string, unknown>
    expect(created.attribute_id).toBe(ATTRIBUTE_ID)
    expect(created.label).toBe('Azul')
  })
})

describe('El cajón del producto se gatea por `catalog.advanced`', () => {
  it('con el módulo contratado aparecen las pestañas del PIM', async () => {
    renderDrawer(backend(), variantProduct())
    const drawer = await screen.findByRole('dialog')

    await waitFor(() =>
      expect(within(drawer).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
        'General',
        'Tiendas',
        'Imágenes',
        'Variantes',
        'Unidades',
        'Ficha técnica',
        'Relacionados',
      ]),
    )
  })

  it('sin el módulo, el catálogo simple sigue funcionando y las pestañas no salen', async () => {
    renderDrawer(backend({ entitlements: [] }), variantProduct())
    const drawer = await screen.findByRole('dialog')

    await waitFor(() =>
      expect(within(drawer).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
        'General',
        'Tiendas',
        'Imágenes',
      ]),
    )
    // El campo de tipo tampoco: sin el módulo no hay nada que elegir.
    expect(within(drawer).queryByLabelText('Tipo de producto')).not.toBeInTheDocument()
  })

  it('la pestaña de variantes lista la variante con su precio heredado', async () => {
    const user = userEvent.setup()
    renderDrawer(backend(), variantProduct())
    const drawer = await screen.findByRole('dialog')

    await user.click(await within(drawer).findByRole('tab', { name: 'Variantes' }))

    expect(await within(drawer).findByText('A-CAMISETA-ROJO')).toBeInTheDocument()
    // Hereda 60.00 del maestro y se dice que lo hereda, en vez de repetir la
    // cifra como si fuera suya.
    expect(within(drawer).getByText(/60,00|60\.00/)).toBeInTheDocument()
    expect(within(drawer).getByText('Hereda del producto')).toBeInTheDocument()
    // El eje resuelto: la variante ES "Rojo".
    expect(within(drawer).getAllByText('Rojo').length).toBeGreaterThan(0)
  })

  it('una variante nueva se guarda con su tenant y sus ejes', async () => {
    const user = userEvent.setup()
    const fake = backend()
    renderDrawer(fake, variantProduct())
    const drawer = await screen.findByRole('dialog')

    await user.click(await within(drawer).findByRole('tab', { name: 'Variantes' }))
    await user.click(await within(drawer).findByRole('button', { name: 'Nueva variante' }))

    // Cadenas cortas a proposito: cada pulsacion repinta el cajon entero y
    // `user.type` es la parte lenta de este test.
    const form = await within(drawer).findByRole('form', { name: 'Nueva variante' })
    await user.type(within(form).getByLabelText('SKU'), 'V-AZUL')
    await user.type(within(form).getByLabelText('Nombre'), 'Azul')

    await user.click(within(form).getByRole('button', { name: 'Guardar' }))

    await waitFor(() => expect(fake.state.tables.product_variants).toHaveLength(2))
    const created = fake.state.tables.product_variants?.[1] as Record<string, unknown>
    expect(created.sku).toBe('V-AZUL')
    expect(created.product_id).toBe(PRODUCT_ID)
    expect(created.organization_id).toBe(ORG)
    expect(created.company_id).toBe(COMPANY_A)
    // Precio vacío = hereda. Guardar 0 aquí sería regalar el producto.
    expect(created.price).toBeNull()
  })

  it('el kit elige componentes de TODO el catálogo, no de la página filtrada del listado', async () => {
    // Regresión: con el buscador del listado puesto en el kit, la página solo
    // traía el kit; el selector quedaba vacío y «Añadir componente» no salía.
    const kit = { ...variantProduct(), kind: 'bundle' as const, sku: 'KIT-1', name: 'Kit taladro' }
    const taladro = {
      ...variantProduct(),
      id: '77777777-7777-4777-8777-777777777777',
      kind: 'simple' as const,
      sku: 'TAL-1',
      name: 'Taladro percutor',
      stock: 9,
    }
    const user = userEvent.setup()
    // El cajón recibe SOLO el kit, como si el listado estuviera filtrado.
    renderDrawer(backend({ masters: [kit, taladro] }), kit)
    const drawer = await screen.findByRole('dialog')

    await user.click(await within(drawer).findByRole('tab', { name: 'Componentes' }))
    await user.click(await within(drawer).findByRole('button', { name: 'Añadir componente' }))
    const form = await within(drawer).findByRole('form', { name: 'Añadir componente' })
    await user.click(within(form).getByRole('combobox', { name: 'Componente' }))

    expect(await screen.findByRole('option', { name: 'TAL-1 · Taladro percutor' })).toBeInTheDocument()
    // Un kit no puede ser componente de otro kit.
    expect(screen.queryByRole('option', { name: 'KIT-1 · Kit taladro' })).not.toBeInTheDocument()
  })

  it('el componente del kit enseña su cantidad limpia y se puede quitar', async () => {
    const kit = { ...variantProduct(), kind: 'bundle' as const, sku: 'KIT-1', name: 'Kit taladro' }
    const taladro = {
      ...variantProduct(),
      id: '77777777-7777-4777-8777-777777777777',
      kind: 'simple' as const,
      sku: 'TAL-1',
      name: 'Taladro percutor',
      stock: 9,
    }
    const ITEM_ID = '66666666-6666-4666-8666-666666666666'
    const fake = backend({
      masters: [kit, taladro],
      bundleItems: [
        {
          id: ITEM_ID,
          organization_id: ORG,
          company_id: COMPANY_A,
          store_id: STORE_A,
          bundle_product_id: PRODUCT_ID,
          component_product_id: taladro.id,
          component_kind: 'simple',
          component_variant_id: null,
          // numeric de Postgres: llega con seis decimales.
          quantity: '2.000000',
          uom_id: null,
          position: 0,
        },
      ],
    })
    const user = userEvent.setup()
    renderDrawer(fake, kit)
    const drawer = await screen.findByRole('dialog')
    await user.click(await within(drawer).findByRole('tab', { name: 'Componentes' }))

    const row = (await within(drawer).findByText('Taladro percutor')).closest('tr') as HTMLElement
    expect(within(row).getByText('2')).toBeInTheDocument()
    expect(within(row).queryByText('2.000000')).not.toBeInTheDocument()

    await user.click(within(row).getByRole('button', { name: 'Quitar Taladro percutor del kit' }))
    await waitFor(() => expect(fake.state.tables.bundle_items).toHaveLength(0))
    expect(await within(drawer).findByText('Este kit todavía no tiene componentes')).toBeInTheDocument()
  })

  it('elegir «Sin asignar» en un atributo de lista quita el valor guardado', async () => {
    // Antes el cambio a vacío se ignoraba: rellenado una vez, no tenía vuelta.
    const MATERIAL = '99999999-9999-4999-8999-999999999a01'
    const ACERO = '99999999-9999-4999-8999-999999999a02'
    const fake = backend({
      extraAttributes: [
        {
          id: MATERIAL,
          organization_id: ORG,
          company_id: COMPANY_A,
          code: 'material',
          name: 'Material',
          data_type: 'option',
          unit: null,
          is_variant_axis: false,
          is_filterable: true,
          position: 1,
          is_active: true,
        },
      ],
      extraValues: [
        {
          id: ACERO,
          organization_id: ORG,
          company_id: COMPANY_A,
          attribute_id: MATERIAL,
          code: 'acero',
          label: 'Acero',
          position: 0,
          is_active: true,
        },
      ],
      productAttributeValues: [
        {
          id: '99999999-9999-4999-8999-999999999a03',
          organization_id: ORG,
          company_id: COMPANY_A,
          store_id: STORE_A,
          product_id: PRODUCT_ID,
          attribute_id: MATERIAL,
          value_id: ACERO,
          value_text: null,
          value_number: null,
          value_boolean: null,
          value_date: null,
        },
      ],
    })
    const user = userEvent.setup()
    renderDrawer(fake, { ...variantProduct(), kind: 'simple' })
    const drawer = await screen.findByRole('dialog')
    await user.click(await within(drawer).findByRole('tab', { name: 'Ficha técnica' }))

    const material = await within(drawer).findByRole('combobox', { name: 'Material' })
    await waitFor(() => expect(material).toHaveTextContent('Acero'))
    await user.click(material)
    await user.click(await screen.findByRole('option', { name: 'Sin asignar' }))

    await waitFor(() => expect(fake.state.tables.product_attribute_values).toHaveLength(0))
  })

  it('un producto simple no ofrece la pestaña de componentes de kit', async () => {
    renderDrawer(backend(), { ...variantProduct(), kind: 'simple' })
    const drawer = await screen.findByRole('dialog')

    await waitFor(() => {
      const labels = within(drawer).getAllByRole('tab').map((tab) => tab.textContent)
      expect(labels).not.toContain('Componentes')
      expect(labels).not.toContain('Variantes')
    })
  })
})
