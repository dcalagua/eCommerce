import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/shared/i18n/I18nProvider'
import { DepartmentsHero } from './components/DepartmentsHero'
import { DepartmentsRail } from './components/DepartmentsRail'
import { resolveSectionPresentation } from './theme/presentation'
import type { StorePromotion } from './promotions'

const promo = (id: string, name: string) =>
  ({ id, name, description: null, imageUrl: null, endsAt: null }) as unknown as StorePromotion

const pintar = (ui: React.ReactElement) =>
  render(
    <I18nProvider>
      <MemoryRouter>{ui}</MemoryRouter>
    </I18nProvider>,
  )

describe('la portada de Departamentos', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const hero = () =>
    pintar(<DepartmentsHero promotions={[promo('a', 'Uno'), promo('b', 'Dos')]} storeSlug="x" currency="USD" />)
  const titulo = () => screen.getByRole('heading', { level: 2 }).textContent
  const avanzar = () => act(() => vi.advanceTimersByTime(6100))

  it('rota sola y vuelve al principio', () => {
    hero()
    expect(titulo()).toBe('Uno')
    avanzar()
    expect(titulo()).toBe('Dos')
    avanzar()
    expect(titulo()).toBe('Uno')
  })

  it('se detiene con el botón de pausa y al apuntarla', () => {
    hero()
    fireEvent.click(screen.getByRole('button', { name: 'Pausar' }))
    avanzar()
    expect(titulo()).toBe('Uno')
    fireEvent.click(screen.getByRole('button', { name: 'Reanudar' }))
    fireEvent.mouseEnter(document.querySelector('.sf-dep-hero')!)
    avanzar()
    expect(titulo()).toBe('Uno')
    fireEvent.mouseLeave(document.querySelector('.sf-dep-hero')!)
    avanzar()
    expect(titulo()).toBe('Dos')
  })

  it('no arranca si el sistema pide menos movimiento', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('reduced-motion'),
      addEventListener() {},
      removeEventListener() {},
    }))
    hero()
    avanzar()
    expect(titulo()).toBe('Uno')
  })

  it('con las flechas se pasa a mano', () => {
    hero()
    fireEvent.click(screen.getByRole('button', { name: 'Campaña anterior' }))
    expect(titulo()).toBe('Dos')
  })
})

it('solo la portada de Departamentos va a sangre', () => {
  const ancho = (preset: 'departments' | 'universal', id: 'hero' | 'brands') =>
    resolveSectionPresentation({
      id,
      presentation: undefined,
      preset,
      categoryVariant: 'circles',
      productCardVariant: 'comfortable',
    }).width
  expect(ancho('departments', 'hero')).toBe('bleed')
  expect(ancho('departments', 'brands')).toBe('contained')
  expect(ancho('universal', 'hero')).toBe('contained')
})

describe('el carrusel del catálogo', () => {
  const marcas = [
    { code: 'a', name: 'Marca A' },
    { code: 'b', name: 'Marca B' },
  ]
  const base = { storeSlug: 'x', brands: marcas, selectedBrands: ['a'] }

  it('ofrece las subcategorías si las hay', () => {
    const hijas = [
      { slug: 'h1', name: 'Hija 1', imageUrl: null },
      { slug: 'h2', name: 'Hija 2', imageUrl: null },
    ]
    pintar(<DepartmentsRail {...base} categories={hijas} onBrand={() => {}} />)
    expect(screen.getByRole('link', { name: 'Hija 1' })).toHaveAttribute('href', '/s/x?c=h1')
    expect(screen.queryByRole('button', { name: 'Marca A' })).toBeNull()
  })

  it('si no, las marcas, que filtran', () => {
    const onBrand = vi.fn()
    pintar(<DepartmentsRail {...base} categories={[]} onBrand={onBrand} />)
    expect(screen.getByRole('button', { name: 'Marca A' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Marca B' }))
    expect(onBrand).toHaveBeenCalledWith('b')
  })
})
