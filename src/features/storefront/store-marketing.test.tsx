import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@/test/render'
import { createFakeSupabase } from '@/test/supabaseMock'

const holder = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/shared/lib/supabase', () => ({
  tryGetStorefrontClient: () => holder.client,
  getSupabaseClient: () => holder.client,
  tryGetSupabaseClient: () => holder.client,
}))

const { StoreMarketing } = await import('./components/StoreMarketing')
const scripts = () => [...document.head.querySelectorAll('script')].map((s) => s.src)

function pintar(marketing: Record<string, unknown>) {
  const fake = createFakeSupabase({
    rpc: { store_marketing_for_slug: () => marketing, newsletter_subscribe: () => true },
  })
  holder.client = fake
  window.history.replaceState(null, '', '/s/llantas')
  renderWithProviders(<StoreMarketing storeId="st1" storeSlug="llantas" inCheckout={false} />, { route: '/s/llantas' })
  return fake
}

beforeEach(() => {
  window.localStorage.clear()
  document.head.querySelectorAll('script').forEach((s) => s.remove())
})

describe('boletín y cookies de la vitrina', () => {
  it('sin responder, o rechazando, no se carga ningún script de terceros', async () => {
    pintar({ newsletter: false, meta_pixel_id: '123456', ga_measurement_id: null })
    const rechazar = await screen.findByRole('button', { name: 'Rechazar' })
    expect(scripts()).toEqual([])
    await userEvent.click(rechazar)
    expect(scripts()).toEqual([])
    expect(screen.getByRole('button', { name: 'Preferencias de cookies' })).toBeInTheDocument()
  })

  it('al aceptar, se carga', async () => {
    pintar({ newsletter: false, meta_pixel_id: '123456', ga_measurement_id: null })
    await userEvent.click(await screen.findByRole('button', { name: 'Aceptar' }))
    await waitFor(() => expect(scripts()).toEqual(['https://connect.facebook.net/en_US/fbevents.js']))
  })

  it('suscribirse pide confirmar en el correo', async () => {
    pintar({ newsletter: true, meta_pixel_id: null, ga_measurement_id: null })
    await userEvent.type(await screen.findByLabelText(/Tu correo/), 'ana@x.com')
    await userEvent.click(screen.getByRole('button', { name: 'Suscribirme' }))
    expect(await screen.findByText(/confirma la suscripción/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Aceptar' })).toBeNull()
  })
})
