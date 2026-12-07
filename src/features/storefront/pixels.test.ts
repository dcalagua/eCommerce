import { beforeEach, describe, expect, it, vi } from 'vitest'

type W = { fbq?: unknown; dataLayer?: ArrayLike<unknown>[] } & Record<string, unknown>
const w = window as unknown as W
const scripts = () => [...document.head.querySelectorAll('script')].map((s) => s.src)
const enviados = () => (w.dataLayer ?? []).map((a) => Array.from(a)).filter((a) => a[0] === 'event')

let px: typeof import('./pixels')
beforeEach(async () => {
  vi.resetModules()
  document.head.innerHTML = ''
  delete w.fbq
  delete w.dataLayer
  px = await import('./pixels')
})

describe('píxeles de la vitrina', () => {
  it('sin encender no se carga nada y ningún evento sale', () => {
    px.pixelEvent({ type: 'product_view', productId: 'p1' })
    expect(scripts()).toEqual([])
    expect(w.dataLayer).toBeUndefined()
  })

  it('las páginas con secretos o de una persona no se miden', () => {
    for (const p of ['/s/t', '/s/t/', '/s/t/product/x', '/s/t/p/envios', '/s/t/cart', '/s/t/checkout']) {
      expect(px.isMeasurablePath(p)).toBe(true)
    }
    for (const p of ['/s/t/order/EC-1', '/s/t/account', '/s/t/newsletter', '/s/t/unsubscribe', '/login', '/app']) {
      expect(px.isMeasurablePath(p)).toBe(false)
    }
  })

  it('encendido: carga cada script una vez, mide sin la query y calla al suspender', () => {
    window.history.replaceState(null, '', '/s/t?t=secreto')
    px.resumePixels({ meta: '123456', ga: 'G-ABC123' }, '/s/t')
    px.resumePixels({ meta: '123456', ga: 'G-ABC123' }, '/s/t/cart')
    expect(scripts()).toHaveLength(2)
    px.pixelEvent({ type: 'purchase', orderNumber: 'EC-1', total: 118, currency: 'PEN' })
    expect(enviados().at(-1)).toEqual([
      'event', 'purchase', { send_to: 'G-ABC123', transaction_id: 'EC-1', value: 118, currency: 'PEN' },
    ])
    expect(JSON.stringify(enviados())).not.toContain('secreto')
    px.suspendPixels()
    expect(w['ga-disable-G-ABC123']).toBe(true)
    const antes = enviados().length
    px.pixelEvent({ type: 'add_to_cart', productId: 'p1' })
    expect(enviados()).toHaveLength(antes)
  })

  it('un id con forma rara no llega a la URL de un script', () => {
    px.resumePixels({ meta: '1/../evil', ga: 'G-x?y=1' }, '/s/t')
    expect(scripts()).toEqual([])
  })
})
