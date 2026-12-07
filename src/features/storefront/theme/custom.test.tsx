import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderWithProviders } from '@/test/render'
import { CampaignBento } from '../components/CampaignBento'
import type { StorePromotion } from '../promotions'
import { resolveStoreFont } from './presets'
import { resolveStoreTheme } from './resolve'
import { themeDataAttributes } from './theme-context'

const blocks = [{ id: 'a', type: 'text', enabled: true, settings: { title: 'Hola' } }]
const tema = (theme_preset: string, home_layout: unknown) => resolveStoreTheme({ theme_preset, home_layout })

describe('tienda personalizada', () => {
  it('tiene identidad propia, venga del tema que venga', () => {
    const layout = { version: 3, sections: [], custom: true, blocks }
    for (const preset of ['retail', 'premium', 'universal']) {
      const resuelto = tema(preset, layout)
      expect(resuelto).toMatchObject({ preset: 'departments', custom: true })
      expect(themeDataAttributes(resuelto)).toHaveProperty('data-store-custom')
    }
    expect(resolveStoreFont(null, 'premium', layout)).toBe('archivo')
    expect(resolveStoreFont('jost', 'premium', layout)).toBe('jost')
  })

  it('apagada o sin bloques, la tienda conserva su tema', () => {
    for (const layout of [undefined, { custom: false, blocks }, { custom: true, blocks: [] }]) {
      const resuelto = tema('retail', layout)
      expect(resuelto).toMatchObject({ preset: 'retail', custom: false })
      expect(themeDataAttributes(resuelto)).not.toHaveProperty('data-store-custom')
    }
  })

  it('enseña todas las campañas a la vez, cada una con su enlace', () => {
    const promo = (id: string, categorySlug: string): StorePromotion => ({
      id, name: `Campaña ${id}`, description: null, kind: 'percentage', percentOff: 10, amountOff: null, buyQuantity: null,
      freeQuantity: null, minSubtotal: null, endsAt: null, imageUrl: null, categorySlug, brandCode: null,
    })
    renderWithProviders(<CampaignBento promotions={[promo('1', 'auto'), promo('2', 'suv')]} storeSlug="x" currency="USD" />)
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/s/x?c=auto', '/s/x?c=suv'])
    expect(screen.getAllByText('-10 %')).toHaveLength(2)
  })
})
