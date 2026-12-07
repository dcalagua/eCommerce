import { describe, expect, it } from 'vitest'
import { renderEmail } from '../functions/_shared/notifications/templates.ts'

const BASE = 'https://tienda.example'
const TOKEN = 'a'.repeat(64)
const campana = {
  store_slug: 'llantas', store_name: 'Llantas', subject: 'Oferta', title: 'Cambia tus llantas',
  message: 'Hola <b>tú</b>\nSolo hoy', action_label: 'Ver ofertas', action_path: '?ver=ofertas', unsubscribe_token: TOKEN,
}

describe('correo de campaña', () => {
  it('escapa lo que escribió la tienda, respeta los saltos y lleva la baja', () => {
    const html = renderEmail('marketing.campaign', 'es', campana, BASE)?.html ?? ''
    expect(html).toContain('Hola &lt;b&gt;tú&lt;/b&gt;<br />Solo hoy')
    expect(html).toContain('href="https://tienda.example/s/llantas?ver=ofertas"')
    expect(html).toContain(`/s/llantas/newsletter?action=unsubscribe&amp;token=${TOKEN}`)
  })

  it('sin enlace de baja, o con un botón hacia fuera, no sale', () => {
    expect(renderEmail('marketing.campaign', 'es', { ...campana, unsubscribe_token: '' }, BASE)).toBeNull()
    expect(renderEmail('marketing.campaign', 'es', { ...campana, action_path: '//malo.com' }, BASE)).toBeNull()
  })
})

it('la confirmación lleva a la tienda con su secreto, y sin secreto no sale', () => {
  const html = renderEmail('marketing.confirm', 'es', { store_slug: 'llantas', confirm_token: TOKEN }, BASE)?.html ?? ''
  expect(html).toContain(`/s/llantas/newsletter?action=confirm&amp;token=${TOKEN}`)
  expect(renderEmail('marketing.confirm', 'es', { store_slug: 'llantas' }, BASE)).toBeNull()
})
