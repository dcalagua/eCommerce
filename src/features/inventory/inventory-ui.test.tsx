import { screen, within } from '@testing-library/react'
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

/**
 * El inventario en pantalla (P06-SaaS).
 *
 * Lo que se comprueba aquí no es el reparto —eso vive en el servidor y se
 * prueba contra Postgres real— sino las cuatro cosas que solo se ven montando
 * el árbol: que es UNA pantalla con pestañas y un buscador por listado (§8),
 * que el módulo está gateado por lo que la sociedad CONTRATÓ, que las tres
 * cifras del almacén se distinguen (física, comprometida y disponible) y que
 * la regla «sin almacenes declarados, todos abastecen» está escrita donde se
 * configura y no solo en el SQL.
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
const { CapabilityGate } = await import('@/features/capabilities/CapabilityGate')
const { InventoryPage } = await import('./InventoryPage')

const LIMA = '88888888-8888-4888-8888-888888888801'
const AQP = '88888888-8888-4888-8888-888888888802'
const LEVEL = '88888888-8888-4888-8888-888888888803'
const PRODUCT = '88888888-8888-4888-8888-888888888804'
const MOVEMENT = '88888888-8888-4888-8888-888888888805'

const MULTIWAREHOUSE = ['ecommerce.inventory.multiwarehouse']

function backend(options: { entitlements?: string[]; links?: boolean } = {}): FakeSupabase {
  const { entitlements = MULTIWAREHOUSE, links = false } = options
  return createFakeSupabase({
    session: makeSession(),
    tables: {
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
      warehouses: [
        {
          id: LIMA,
          organization_id: ORG,
          company_id: COMPANY_A,
          code: 'LIMA',
          name: 'CD Lima',
          kind: 'warehouse',
          source: 'local',
          stale_after: null,
          stale_policy: 'unknown',
          allows_backorder: false,
          priority: 10,
          is_active: true,
          is_default: true,
          city: 'Lima',
          country: 'PE',
        },
        {
          id: AQP,
          organization_id: ORG,
          company_id: COMPANY_A,
          code: 'ERP-AQP',
          name: 'Arequipa (ERP)',
          kind: 'virtual',
          source: 'erp',
          stale_after: '01:00:00',
          stale_policy: 'unknown',
          allows_backorder: true,
          priority: 20,
          is_active: true,
          is_default: false,
          city: null,
          country: null,
        },
      ],
      store_warehouses: links
        ? [
            {
              id: '88888888-8888-4888-8888-888888888806',
              organization_id: ORG,
              company_id: COMPANY_A,
              store_id: STORE_A,
              warehouse_id: LIMA,
              priority: 10,
              is_active: true,
            },
          ]
        : [],
      inventory_levels: [
        {
          id: LEVEL,
          organization_id: ORG,
          company_id: COMPANY_A,
          warehouse_id: LIMA,
          store_id: STORE_A,
          product_id: PRODUCT,
          variant_id: null,
          on_hand_qty: '10.000000',
          reserved_qty: '4.000000',
          available_qty: '6.000000',
          safety_stock: '1.000000',
          reorder_point: '8.000000',
          synced_at: '2026-08-27T10:00:00.000Z',
          allow_backorder: false,
        },
      ],
      inventory_movements: [
        {
          id: MOVEMENT,
          organization_id: ORG,
          company_id: COMPANY_A,
          store_id: STORE_A,
          warehouse_id: LIMA,
          product_id: PRODUCT,
          variant_id: null,
          kind: 'receipt',
          quantity: '10.000000',
          on_hand_after: '10.000000',
          reason: 'compra a proveedor',
          reference_kind: 'manual',
          reference_id: null,
          external_ref: null,
          source: 'local',
          occurred_at: '2026-08-27T10:00:00.000Z',
        },
      ],
      inventory_reservations: [],
      inventory_alerts: [
        {
          store_id: STORE_A,
          warehouse_id: LIMA,
          warehouse_code: 'LIMA',
          product_id: PRODUCT,
          variant_id: null,
          sku: 'A-JABON',
          name: 'Jabón',
          kind: 'below_reorder',
          available_qty: '6.000000',
          reorder_point: '8.000000',
          synced_at: '2026-08-27T10:00:00.000Z',
        },
        {
          store_id: STORE_A,
          warehouse_id: null,
          warehouse_code: null,
          product_id: PRODUCT,
          variant_id: null,
          sku: 'A-CAMISETA',
          name: 'Camiseta',
          kind: 'unmapped',
          available_qty: null,
          reorder_point: null,
          synced_at: null,
        },
      ],
      products: [
        { id: PRODUCT, store_id: STORE_A, sku: 'A-JABON', name: 'Jabón', kind: 'simple' },
      ],
      admin_product_masters: [
        { id: PRODUCT, organization_id: ORG, company_id: COMPANY_A, sku: 'A-JABON', name: 'Jabón', kind: 'simple' },
        {
          id: '88888888-8888-4888-8888-888888888807',
          organization_id: ORG,
          company_id: COMPANY_A,
          sku: 'B-TALADRO',
          name: 'Taladro',
          kind: 'simple',
        },
      ],
      product_variants: [],
    },
    rpc: {
      effective_capabilities: () => makePlatformContext({ entitlements, source: 'hub' }),
      inventory_transfer: () => ({ reference: 'TRF-1', quantity: '5', from: 'LIMA', to: 'ERP-AQP' }),
    },
  })
}

function renderInventory(fake: FakeSupabase, route?: string) {
  holder.client = fake
  return renderWithProviders(
    <TenantProvider>
      <CapabilitiesProvider>
        <CapabilityGate capability="inventory.multiwarehouse">
          <InventoryPage />
        </CapabilityGate>
      </CapabilitiesProvider>
    </TenantProvider>,
    { session: fake.state.session, ...(route ? { route } : {}) },
  )
}

beforeEach(() => {
  holder.client = null
  // Las pestañas hacen deep-link con `#hash`: sin limpiarlo, el test anterior
  // decide qué pestaña abre el siguiente.
  window.history.replaceState(null, '', '/')
})

describe('Inventario — la pantalla', () => {
  it('es una sola pantalla con cuatro pestañas centradas, no cuatro entradas de menú', async () => {
    renderInventory(backend())
    const tabs = await screen.findAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      'Almacenes',
      'Existencias',
      'Movimientos',
      'Alertas',
    ])
  })

  it('lista los almacenes con su origen y un único buscador general', async () => {
    renderInventory(backend())
    expect(await screen.findByText('CD Lima')).toBeInTheDocument()
    expect(screen.getByText('Arequipa (ERP)')).toBeInTheDocument()
    expect(screen.getByText('Sistema de gestión')).toBeInTheDocument()
    expect(screen.getAllByRole('searchbox')).toHaveLength(1)
  })

  it('dice, donde se configura, que sin almacenes declarados abastecen todos', async () => {
    renderInventory(backend({ links: false }))
    expect(
      await screen.findByText(/se sirve de todos los activos/i),
    ).toBeInTheDocument()
  })

  it('y deja de decirlo en cuanto la tienda declara uno', async () => {
    renderInventory(backend({ links: true }))
    await screen.findByText('CD Lima')
    expect(screen.queryByText(/se sirve de todos los activos/i)).not.toBeInTheDocument()
  })

  it('marca el almacén que admite venta bajo pedido', async () => {
    renderInventory(backend())
    expect(await screen.findByText('Bajo pedido')).toBeInTheDocument()
  })

  it('el buscador filtra sin volver a consultar', async () => {
    const user = userEvent.setup()
    renderInventory(backend())
    expect(await screen.findByText('Arequipa (ERP)')).toBeInTheDocument()

    await user.type(screen.getAllByRole('searchbox')[0] as HTMLElement, 'lima')
    expect(screen.queryByText('Arequipa (ERP)')).not.toBeInTheDocument()
    expect(screen.getByText('CD Lima')).toBeInTheDocument()
  })

  it('las existencias distinguen físico, comprometido y disponible', async () => {
    const user = userEvent.setup()
    renderInventory(backend())
    await screen.findByText('CD Lima')

    await user.click(screen.getByRole('tab', { name: 'Existencias' }))

    expect(await screen.findByText('A-JABON')).toBeInTheDocument()
    // 10 físico − 4 comprometido = 6 disponible. Las tres cifras están, porque
    // con una sola no se puede explicar por qué la tienda dice «agotado».
    expect(screen.getByText('10')).toBeInTheDocument()
    expect(screen.getByText('4')).toBeInTheDocument()
    expect(screen.getByText('6')).toBeInTheDocument()
  })

  it('el movimiento elige el producto en UN campo que autocompleta por nombre o SKU', async () => {
    const user = userEvent.setup()
    renderInventory(backend())
    await screen.findByText('CD Lima')
    await user.click(screen.getByRole('tab', { name: 'Existencias' }))
    await user.click(await screen.findByRole('button', { name: 'Registrar movimiento' }))

    const campo = await screen.findByRole('combobox', { name: 'Producto' })
    // Ya no hay un buscador aparte encima de un desplegable: el campo ES el buscador.
    expect(screen.getByPlaceholderText('Buscar producto por SKU o nombre')).toBe(campo)

    await user.type(campo, 'tala')
    await user.click(await screen.findByRole('option', { name: /Taladro/ }))
    expect(campo).toHaveValue('Taladro')
  })

  it('avisa si el movimiento va a un almacén que no abastece a la tienda', async () => {
    // Antes la entrada se guardaba y su stock no aparecía en ningún sitio.
    const user = userEvent.setup()
    renderInventory(backend({ links: true }))
    await screen.findByText('CD Lima')
    await user.click(screen.getByRole('tab', { name: 'Existencias' }))
    await user.click(await screen.findByRole('button', { name: 'Registrar movimiento' }))
    const drawer = await screen.findByRole('dialog')
    const aviso = /no abastece a esta tienda/

    await user.click(within(drawer).getByRole('combobox', { name: 'Almacén' }))
    await user.click(await screen.findByRole('option', { name: 'LIMA · CD Lima' }))
    expect(within(drawer).queryByText(aviso)).not.toBeInTheDocument()

    await user.click(within(drawer).getByRole('combobox', { name: 'Almacén' }))
    await user.click(await screen.findByRole('option', { name: 'ERP-AQP · Arequipa (ERP)' }))
    expect(await within(drawer).findByText(aviso)).toBeInTheDocument()
  })

  it('2026-11-27 · filtrar por un almacén que no abastece la tienda explica por qué no hay filas', async () => {
    // Antes: «Nada coincide con tu búsqueda» aunque el almacén tuviera saldo
    // (p. ej. el que trae una fuente del ERP).
    const user = userEvent.setup()
    renderInventory(backend({ links: true }))
    await screen.findByText('CD Lima')
    await user.click(screen.getByRole('tab', { name: 'Existencias' }))
    await screen.findByText('A-JABON')
    const aviso = /ERP-AQP no abastece esta tienda/

    await user.click(screen.getByRole('combobox', { name: 'Almacén' }))
    await user.click(await screen.findByRole('option', { name: 'LIMA · CD Lima' }))
    expect(screen.queryByText(aviso)).not.toBeInTheDocument()

    await user.click(screen.getByRole('combobox', { name: 'Almacén' }))
    await user.click(await screen.findByRole('option', { name: /ERP-AQP · Arequipa \(ERP\).*no abastece/ }))
    expect(await screen.findByText(aviso)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ir a Almacenes' })).toHaveAttribute('href', '#almacenes')
  })

  it('sin almacenes declarados todos abastecen: no hay aviso', async () => {
    const user = userEvent.setup()
    renderInventory(backend({ links: false }))
    await screen.findByText('CD Lima')
    await user.click(screen.getByRole('tab', { name: 'Existencias' }))
    await screen.findByText('A-JABON')
    await user.click(screen.getByRole('combobox', { name: 'Almacén' }))
    await user.click(await screen.findByRole('option', { name: 'ERP-AQP · Arequipa (ERP)' }))
    expect(screen.queryByText(/no abastece esta tienda/)).not.toBeInTheDocument()
  })

  it('al elegir almacén y producto enseña su stock y cómo quedará', async () => {
    const user = userEvent.setup()
    renderInventory(backend())
    await screen.findByText('CD Lima')
    await user.click(screen.getByRole('tab', { name: 'Existencias' }))
    await user.click(await screen.findByRole('button', { name: 'Registrar movimiento' }))
    const drawer = await screen.findByRole('dialog')

    await user.click(within(drawer).getByRole('combobox', { name: 'Almacén' }))
    await user.click(await screen.findByRole('option', { name: 'LIMA · CD Lima' }))
    await user.type(within(drawer).getByRole('combobox', { name: 'Producto' }), 'jab')
    await user.click(await screen.findByRole('option', { name: /Jabón/ }))

    const panel = await within(drawer).findByText('Stock actual en LIMA')
    const caja = panel.parentElement as HTMLElement
    expect(within(caja).getByText('10')).toBeInTheDocument()
    expect(within(caja).getByText('4')).toBeInTheDocument()
    expect(within(caja).getByText('6')).toBeInTheDocument()
    // Entrada de 1 por defecto: 10 + 1.
    expect(within(caja).getByText('Después del movimiento: 11')).toBeInTheDocument()
  })

  it('«Traslado entre almacenes» manda las dos partes en UNA llamada', async () => {
    const user = userEvent.setup()
    const fake = backend()
    renderInventory(fake)
    await screen.findByText('CD Lima')
    await user.click(screen.getByRole('tab', { name: 'Existencias' }))
    await user.click(await screen.findByRole('button', { name: 'Registrar movimiento' }))
    const drawer = await screen.findByRole('dialog')

    await user.click(within(drawer).getByRole('button', { name: 'Traslado entre almacenes' }))
    await user.click(within(drawer).getByRole('combobox', { name: 'Almacén de origen' }))
    await user.click(await screen.findByRole('option', { name: 'LIMA · CD Lima' }))
    await user.type(within(drawer).getByRole('combobox', { name: 'Producto' }), 'jab')
    await user.click(await screen.findByRole('option', { name: /Jabón/ }))
    await user.click(within(drawer).getByRole('combobox', { name: 'Almacén de destino' }))
    // El origen no se ofrece como destino.
    expect(screen.queryByRole('option', { name: 'LIMA · CD Lima' })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('option', { name: 'ERP-AQP · Arequipa (ERP)' }))
    const cantidad = within(drawer).getByRole('spinbutton', { name: 'Cantidad' })
    await user.clear(cantidad)
    await user.type(cantidad, '5')
    await user.click(within(drawer).getByRole('button', { name: 'Trasladar' }))

    await vi.waitFor(() =>
      expect(fake.state.rpcCalls.filter((c) => c.name === 'inventory_transfer')).toHaveLength(1),
    )
    expect(fake.state.rpcCalls.find((c) => c.name === 'inventory_transfer')?.args).toMatchObject({
      p_from_warehouse_id: LIMA,
      p_to_warehouse_id: AQP,
      p_product_id: PRODUCT,
      p_quantity: 5,
    })
    expect(fake.state.rpcCalls.some((c) => c.name === 'adjust_inventory')).toBe(false)
  })

  it('el libro mayor enseña el motivo y el saldo que dejó cada asiento', async () => {
    const user = userEvent.setup()
    renderInventory(backend())
    await screen.findByText('CD Lima')

    await user.click(screen.getByRole('tab', { name: 'Movimientos' }))

    expect(await screen.findByText('Entrada')).toBeInTheDocument()
    expect(screen.getByText('+10')).toBeInTheDocument()
    expect(screen.getByText('compra a proveedor')).toBeInTheDocument()
  })

  it('las alertas ponen delante lo que no se puede vender', async () => {
    const user = userEvent.setup()
    renderInventory(backend())
    await screen.findByText('CD Lima')

    await user.click(screen.getByRole('tab', { name: 'Alertas' }))

    const rows = await screen.findAllByRole('row')
    // Fila 0 es la cabecera. «Publicado sin existencia» pesa más que «bajo el
    // umbral», así que va primero aunque llegue después de la base.
    expect(rows[1]?.textContent).toContain('Publicado sin existencia')
    expect(rows[2]?.textContent).toContain('Bajo punto de pedido')
  })

  it('2026-11-29 · el kit casi agotado de ESTA tienda sale con su componente limitante y sin «Reponer»', async () => {
    // `bundle_stock_alerts` calcula por tienda (`ebim.atp`); la pantalla la
    // filtra por la tienda activa. Un kit no se repone: se reponen sus
    // componentes, por eso la fila no ofrece el ingreso.
    const user = userEvent.setup()
    const fake = backend()
    const kitAlert = (store_id: string, sku: string, kits: string) => ({
      organization_id: ORG,
      company_id: COMPANY_A,
      store_id,
      warehouse_id: null,
      warehouse_code: null,
      product_id: '88888888-8888-4888-8888-8888888888b1',
      variant_id: null,
      sku,
      name: `Kit ${sku}`,
      kind: 'bundle_low',
      available_qty: kits,
      reorder_point: '5',
      synced_at: null,
      limiting_component: 'Talla M',
    })
    fake.state.tables.bundle_stock_alerts = [
      kitAlert(STORE_A, 'KIT-GU', '2'),
      kitAlert('99999999-9999-4999-8999-999999999999', 'KIT-OTRA-TIENDA', '0'),
    ]
    renderInventory(fake)
    await screen.findByText('CD Lima')
    await user.click(screen.getByRole('tab', { name: 'Alertas' }))

    const fila = (await screen.findByText('KIT-GU')).closest('tr') as HTMLElement
    expect(within(fila).getByText('Kit casi agotado')).toBeInTheDocument()
    expect(within(fila).getByText('Lo limita: Talla M')).toBeInTheDocument()
    expect(within(fila).getByText('2')).toBeInTheDocument()
    expect(within(fila).queryByRole('button', { name: /Reponer/ })).not.toBeInTheDocument()
    expect(screen.queryByText('KIT-OTRA-TIENDA')).not.toBeInTheDocument()
  })

  it('2026-11-20 · las alertas se filtran por tipo, con su cantidad', async () => {
    const user = userEvent.setup()
    renderInventory(backend())
    await screen.findByText('CD Lima')
    await user.click(screen.getByRole('tab', { name: 'Alertas' }))
    await user.click(await screen.findByRole('tab', { name: /^Bajo punto de pedido \(\d+\)$/ }))
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.textContent?.includes('Bajo punto de pedido'))).toBe(true)
  })

  it('2026-11-20 · el enlace del centro de vigilancia abre las alertas ya filtradas', async () => {
    // SectionTabs lee la pestaña del hash de la ventana (en el navegador lo pone la URL).
    window.location.hash = '#alertas'
    renderInventory(backend(), '/app/inventory?alerta=below_reorder#alertas')
    const filtro = await screen.findByRole('tab', { name: /^Bajo punto de pedido \(\d+\)$/ })
    expect(filtro).toHaveAttribute('aria-selected', 'true')
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows.every((r) => !r.textContent?.includes('Publicado sin existencia'))).toBe(true)
    window.location.hash = ''
  })
})

describe('Inventario — gating por lo contratado', () => {
  it('sin el addon, la pantalla no se monta y se explica por qué', async () => {
    renderInventory(backend({ entitlements: [] }))

    expect(await screen.findByText('Este módulo no está en tu plan')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Almacenes' })).not.toBeInTheDocument()
    // No es un error: nada falló.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('con el addon, los almacenes se abren sin más', async () => {
    renderInventory(backend())
    expect(await screen.findByRole('tab', { name: 'Almacenes' })).toBeInTheDocument()
  })
})

describe('Existencias desde un enlace (2026-11-22)', () => {
  it('`?buscar=<sku>#existencias` abre Existencias con el buscador ya puesto', async () => {
    window.history.replaceState(null, '', '/#existencias')
    renderInventory(backend(), '/app/inventory?buscar=SILLA-1#existencias')
    expect(await screen.findByDisplayValue('SILLA-1')).toBeInTheDocument()
  })
})

describe('Reponer desde una alerta (2026-11-23)', () => {
  it('el aviso de UN artículo abre solo sus alertas, y «Reponer» abre el ingreso ya rellenado', async () => {
    const user = userEvent.setup()
    window.location.hash = '#alertas'
    renderInventory(backend(), '/app/inventory?alerta=below_reorder&buscar=A-JABON#alertas')

    expect(await screen.findByText('Solo A-JABON')).toBeInTheDocument()
    const rows = (await screen.findAllByRole('row')).slice(1)
    expect(rows).toHaveLength(1)
    // El nombre lleva a la ficha del producto.
    expect(screen.getByRole('link', { name: 'Jabón' })).toHaveAttribute(
      'href',
      expect.stringContaining('/app/products?producto='),
    )

    await user.click(screen.getByRole('button', { name: 'Reponer: A-JABON · LIMA' }))
    // El cajón llega con el artículo elegido: no hay que buscarlo.
    expect(await screen.findByText('Registrar movimiento')).toBeInTheDocument()
    expect(screen.getAllByText(/A-JABON/).length).toBeGreaterThan(1)
    window.location.hash = ''
  })
})
