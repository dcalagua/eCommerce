import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '@/test/render'
import { createFakeSupabase } from '@/test/supabaseMock'
import { findSizeAttributes, formatAttributeParam, parseAttributeParam, sortSizeValues } from './sizeFinder'

/**
 * Buscador por medida. Lo que se defiende: que la selección LLEGA al motor como
 * filtro de atributos, que las opciones salen del catálogo y que una tienda sin
 * medidas no lo ve.
 */

const holder = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/shared/lib/supabase', () => ({
  tryGetSupabaseClient: () => holder.client,
  getSupabaseClient: () => holder.client,
  tryGetStorefrontClient: () => holder.client,
  tryGetStorefrontRpcClient: () => holder.client,
  getStorefrontClient: () => holder.client,
}))

const { StorefrontLayout } = await import('./StorefrontLayout')
const { StoreHomePage } = await import('./StoreHomePage')

const STORE = 'aaaa1111-1111-4111-8111-111111111111'
type Tire = { name: string; attrs: Record<string, string> }
const LABELS: Record<string, string> = {
  jch_ancho: 'Ancho', jch_perfil: 'Perfil', jch_aro: 'Aro',
  'v-175': '175', 'v-205': '205', 'v-55': '55', 'v-70': '70', 'v-13': '13', 'v-16': '16', 'sin-perfil': 'Sin perfil',
}
const TIRES: Tire[] = [
  { name: 'Llanta 205/55 R16', attrs: { jch_ancho: 'v-205', jch_perfil: 'v-55', jch_aro: 'v-16' } },
  { name: 'Llanta 175/70 R13', attrs: { jch_ancho: 'v-175', jch_perfil: 'v-70', jch_aro: 'v-13' } },
  { name: 'Llanta 175 R13C', attrs: { jch_ancho: 'v-175', jch_perfil: 'sin-perfil', jch_aro: 'v-13' } },
]

/** El buscador es un bloque de la portada personalizada: sin él no se pinta. */
const CON_BUSCADOR = { version: 3, sections: [], custom: true, blocks: [{ id: 'medidas', type: 'sizes', enabled: true, settings: {} }] }

function render(tires: Tire[], route: string, home_layout: unknown = CON_BUSCADOR) {
  const sent: Record<string, unknown>[] = []
  holder.client = createFakeSupabase({
    rpc: {
      catalog_search_for_slug: (args: Record<string, unknown>) => {
        const filters = (args.p_filters ?? {}) as { attributes?: Record<string, string[]>; discounted?: boolean }
        sent.push(filters)
        const rows = tires.filter(
          (tire) =>
            !filters.discounted &&
            Object.entries(filters.attributes ?? {}).every(([code, values]) => values.includes(tire.attrs[code] ?? '')),
        )
        return {
          items: rows.map((tire) => ({
            product_id: `cccc${tires.indexOf(tire)}111-1111-4111-8111-111111111111`,
            slug: `llanta-${tires.indexOf(tire)}`, name: tire.name, price: '100.00', price_from: '100.00',
            currency: 'USD', in_stock: true, score: '1',
          })),
          total: rows.length, limit: 24, offset: 0, sort: 'relevance', mode: 'browse', query: null,
          facets: {
            attributes: ['jch_ancho', 'jch_aro', 'jch_perfil']
              .map((code) => ({
                code,
                name: LABELS[code],
                values: [...new Set(rows.flatMap((tire) => tire.attrs[code] ?? []))].map((value) => ({
                  code: value, label: LABELS[value], count: 1,
                })),
              }))
              .filter((facet) => facet.values.length > 0),
          },
        }
      },
      catalog_suggest_for_slug: () => [],
      store_page_for_slug: () => ({ cms: false, store_id: STORE, page: null, blocks: [], resolved_at: '2026-12-07T00:00:00Z' }),
      store_navigation_for_slug: () => [],
    },
    tables: {
      public_stores: [{ store_id: STORE, slug: 'llantas', name: 'Llantas', currency: 'USD', accent_color: '#172a68', logo_url: null, banner_url: null, home_layout }],
      public_categories: [],
      public_products: [],
    },
  })
  renderWithProviders(
    <Routes>
      <Route path="/s/:storeSlug" element={<StorefrontLayout />}>
        <Route index element={<StoreHomePage />} />
      </Route>
    </Routes>,
    { route },
  )
  return sent
}

const finder = () => screen.findByRole('region', { name: 'Buscar por medida' }, { timeout: 8000 })
const options = (name: string) =>
  within(screen.getByRole('combobox', { name })).getAllByRole('option').map((option) => option.textContent)

beforeEach(() => {
  holder.client = null
})

describe('buscador por medida', () => {
  it('encuentra una medida existente y manda los atributos al motor', async () => {
    const sent = render(TIRES, '/s/llantas')
    await finder()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Ancho' }), '205')
    await waitFor(() => expect(options('Perfil')).toEqual(['Todos', '55']))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Perfil' }), '55')
    await waitFor(() => expect(options('Aro')).toEqual(['Todos', '16']))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Aro' }), '16')
    await userEvent.click(screen.getByRole('button', { name: 'Buscar medida' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Medida 205 · 55 · 16' })).toBeInTheDocument()
    expect((await screen.findAllByText('Llanta 205/55 R16')).length).toBeGreaterThan(0)
    expect(screen.queryByText('Llanta 175 R13C')).not.toBeInTheDocument()
    expect(sent).toContainEqual(
      expect.objectContaining({ attributes: { jch_ancho: ['v-205'], jch_perfil: ['v-55'], jch_aro: ['v-16'] } }),
    )
  }, 20000)

  it('encuentra una medida SIN perfil sin mezclarla con las que sí lo tienen', async () => {
    render(TIRES, '/s/llantas')
    await finder()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Ancho' }), '175')
    await waitFor(() => expect(options('Perfil')).toEqual(['Todos', 'Sin perfil', '70']))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Perfil' }), 'Sin perfil')
    await userEvent.click(screen.getByRole('button', { name: 'Buscar medida' }))

    expect((await screen.findAllByText('Llanta 175 R13C')).length).toBeGreaterThan(0)
    await waitFor(() => expect(screen.queryByText('Llanta 175/70 R13')).not.toBeInTheDocument())
  }, 20000)

  it('un enlace con una medida sin resultados lo dice y deja quitarla', async () => {
    render(TIRES, '/s/llantas?at=jch_ancho:v-205;jch_perfil:v-70;jch_aro:v-13')
    expect(await screen.findByText('Sin resultados', {}, { timeout: 8000 })).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: /limpiar|quitar/i })[0]!)
    await waitFor(() => expect(screen.queryByText('Sin resultados')).not.toBeInTheDocument())
  }, 20000)

  it('sin el bloque, ni la portada ni el catálogo lo enseñan', async () => {
    render(TIRES, '/s/llantas?ver=todo', null)
    expect((await screen.findAllByText('Llanta 205/55 R16', {}, { timeout: 8000 })).length).toBeGreaterThan(0)
    expect(screen.queryByRole('region', { name: 'Buscar por medida' })).not.toBeInTheDocument()
  }, 20000)

  it('una tienda sin medidas no lo ve ni paga consultas por él', async () => {
    const sent = render([{ name: 'Silla', attrs: {} }], '/s/llantas?ver=todo')
    expect((await screen.findAllByText('Silla', {}, { timeout: 8000 })).length).toBeGreaterThan(0)
    expect(screen.queryByRole('region', { name: 'Buscar por medida' })).not.toBeInTheDocument()
    expect(sent.some((filters) => 'attributes' in filters)).toBe(false)
  }, 20000)
})

describe('piezas', () => {
  it('el parámetro de la URL va y vuelve, e ignora lo mal escrito', () => {
    const selection = { jch_ancho: ['v-205'], jch_aro: ['v-16', 'v-17'] }
    expect(parseAttributeParam(formatAttributeParam(selection))).toEqual(selection)
    expect(parseAttributeParam(';x;:y;a b:c;ok:')).toEqual({})
    expect(formatAttributeParam({ a: [] })).toBeNull()
  })

  it('reconoce los atributos por su nombre y ordena como números', () => {
    const facet = (code: string) => ({ code, name: code, values: [] })
    expect(findSizeAttributes([facet('jch_ancho'), facet('jch_aro_permitido')])).toBeNull()
    expect(findSizeAttributes([facet('ancho'), facet('aro')])?.profile).toBeNull()
    const value = (name: string) => ({ code: name, name, count: 1 })
    expect(sortSizeValues(['10', '205', 'Sin perfil', '9.5'].map(value)).map((item) => item.name)).toEqual([
      'Sin perfil', '9.5', '10', '205',
    ])
  })
})
