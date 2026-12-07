import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { formatMoney as formatReal } from '@/shared/lib/format'
import { formatMoney, priceFromView, priceToView, setMoneyView } from './displayMoney'
import { useMoneyView } from './referencePrice'

const DOLARES = { from: 'PEN', to: 'USD', rate: 3.478 }
afterEach(() => {
  setMoneyView(null)
  localStorage.clear()
})

describe('el catálogo en dólares', () => {
  it('enseña el dólar exacto del que salió el precio en soles', () => {
    setMoneyView(DOLARES)
    for (const dolares of [39.36, 104, 298.1, 1999.99]) {
      const soles = Math.round(dolares * DOLARES.rate * 100) / 100
      expect(formatMoney(soles, 'PEN')).toBe(formatReal(dolares, 'USD'))
    }
  })

  it('lo que se cobra nunca sale convertido', () => {
    setMoneyView(DOLARES)
    expect(formatReal(361.71, 'PEN')).toContain('361.71')
  })

  it('el filtro de precio se escribe en lo que se ve y busca en soles', () => {
    expect(priceFromView('50')).toBe('50')
    setMoneyView(DOLARES)
    expect(priceFromView('50')).toBe('173.9')
    expect(priceToView('173.9')).toBe('50')
    expect(priceToView(null)).toBeNull()
  })
})

describe('el botón de moneda', () => {
  const montar = (real = false) => {
    const client = new QueryClient()
    client.setQueryData(['storefront', 'reference-rate', 'jch'], { currency: 'USD', rate: 3.478 })
    return renderHook(() => useMoneyView('jch', 'PEN', real), {
      wrapper: ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children),
    })
  }

  it('empieza en dólares, cambia a soles y lo recuerda', () => {
    const { result, unmount } = montar()
    expect(result.current).toMatchObject({ current: 'USD', other: 'PEN' })
    expect(formatMoney(347.8, 'PEN')).toBe(formatReal(100, 'USD'))
    act(() => result.current.toggle())
    expect(result.current).toMatchObject({ current: 'PEN', other: 'USD' })
    expect(formatMoney(347.8, 'PEN')).toBe(formatReal(347.8, 'PEN'))
    unmount()
    expect(montar().result.current.current).toBe('PEN')
  })

  it('en el pago no existe y todo va en soles', () => {
    expect(montar(true).result.current.other).toBeNull()
    expect(formatMoney(347.8, 'PEN')).toBe(formatReal(347.8, 'PEN'))
  })
})
