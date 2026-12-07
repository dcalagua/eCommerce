/**
 * Píxeles de Meta y Google en la vitrina (2026-12-07).
 *
 * · Solo con consentimiento. Sin él no se descarga NINGÚN script de terceros.
 * · Solo en páginas públicas (`isMeasurablePath`): la URL del pedido lleva su
 *   secreto y la de «Mi cuenta» es de una persona. Por eso la compra se mide en
 *   el checkout, ANTES de navegar al pedido, y después se calla.
 * · Sin datos personales: ni correo, ni nombre, ni teléfono, ni lo que se busca.
 * · Nunca rompe la tienda: si el script no carga, no pasa nada.
 */

export interface PixelIds {
  readonly meta: string | null
  readonly ga: string | null
}

export type PixelEvent =
  | { readonly type: 'product_view' | 'add_to_cart'; readonly productId: string; readonly quantity?: number }
  | { readonly type: 'search' }
  | { readonly type: 'purchase'; readonly orderNumber: string; readonly total: number; readonly currency: string }

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void
  queue?: unknown[]
  push?: unknown
  loaded?: boolean
  version?: string
  disablePushState?: boolean
}
interface PixelWindow {
  fbq?: Fbq
  _fbq?: Fbq
  dataLayer?: unknown[]
  [gaDisable: `ga-disable-${string}`]: boolean
}

const META_ID = /^[0-9]{5,20}$/
const GA_ID = /^G-[A-Z0-9]{4,20}$/

let active: PixelIds | null = null
let metaReady: string | null = null
let gaReady: string | null = null

/** Portada, producto, página del comercio, carrito y checkout. Lo demás no se mide. */
export function isMeasurablePath(pathname: string): boolean {
  return /^\/s\/[^/]+(?:\/?|\/product\/[^/]+|\/p\/[^/]+|\/cart|\/checkout)$/.test(pathname)
}

const win = () => window as unknown as PixelWindow

function addScript(src: string): void {
  const script = document.createElement('script')
  script.async = true
  script.src = src
  document.head.appendChild(script)
}

/** gtag distingue un comando por ser un objeto `arguments`: un array no vale. */
const gtag: (...args: unknown[]) => void = function () {
  const w = win()
  w.dataLayer = w.dataLayer ?? []
  // eslint-disable-next-line prefer-rest-params
  w.dataLayer.push(arguments)
}

function loadMeta(id: string): void {
  const w = win()
  if (!w.fbq) {
    const fbq: Fbq = (...args: unknown[]) => {
      if (fbq.callMethod) fbq.callMethod(...args)
      else fbq.queue?.push(args)
    }
    fbq.queue = []
    fbq.push = fbq
    fbq.loaded = true
    fbq.version = '2.0'
    // Sin esto, cada cambio de ruta mandaría la URL por su cuenta.
    fbq.disablePushState = true
    w.fbq = fbq
    w._fbq = fbq
    addScript('https://connect.facebook.net/en_US/fbevents.js')
  }
  w.fbq('consent', 'grant')
  if (metaReady !== id) {
    // Sin recogida automática de clics ni formularios.
    w.fbq('set', 'autoConfig', false, id)
    w.fbq('init', id)
    metaReady = id
  }
}

function loadGa(id: string): void {
  win()[`ga-disable-${id}`] = false
  if (gaReady !== id) {
    if (gaReady === null) {
      addScript(`https://www.googletagmanager.com/gtag/js?id=${id}`)
      gtag('js', new Date())
    }
    gtag('config', id, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false })
    gaReady = id
  }
}

/** Enciende la medición y cuenta la página. Se llama en cada ruta MEDIBLE. */
export function resumePixels(ids: PixelIds, pathname: string): void {
  const meta = ids.meta && META_ID.test(ids.meta) ? ids.meta : null
  const ga = ids.ga && GA_ID.test(ids.ga) ? ids.ga : null
  active = { meta, ga }
  if (meta) {
    loadMeta(meta)
    win().fbq?.('trackSingle', meta, 'PageView')
  }
  if (ga) {
    loadGa(ga)
    // Sin la parte de `?…`: ahí es donde viajan los secretos.
    const page = { page_location: `${window.location.origin}${pathname}`, page_path: pathname }
    gtag('set', page)
    gtag('event', 'page_view', { send_to: ga, ...page })
  }
}

/** Calla la medición: ruta privada, consentimiento retirado o salida de la tienda. */
export function suspendPixels(): void {
  active = null
  if (metaReady) win().fbq?.('consent', 'revoke')
  if (gaReady) win()[`ga-disable-${gaReady}`] = true
}

export function pixelEvent(event: PixelEvent): void {
  if (!active) return
  const { meta, ga } = active
  const fb = (name: string, data: Record<string, unknown>) => {
    if (meta) win().fbq?.('trackSingle', meta, name, data)
  }
  const g = (name: string, data: Record<string, unknown>) => {
    if (ga) gtag('event', name, { send_to: ga, ...data })
  }

  switch (event.type) {
    case 'product_view':
      fb('ViewContent', { content_ids: [event.productId], content_type: 'product' })
      g('view_item', { items: [{ item_id: event.productId }] })
      return
    case 'add_to_cart':
      fb('AddToCart', { content_ids: [event.productId], content_type: 'product' })
      g('add_to_cart', { items: [{ item_id: event.productId, quantity: event.quantity ?? 1 }] })
      return
    case 'search':
      // Lo tecleado puede ser un correo o un teléfono: se cuenta, no se manda.
      fb('Search', {})
      g('search', {})
      return
    case 'purchase':
      fb('Purchase', { value: event.total, currency: event.currency })
      g('purchase', { transaction_id: event.orderNumber, value: event.total, currency: event.currency })
      return
  }
}

// ---------------------------------------------------------------------------
// Consentimiento
// ---------------------------------------------------------------------------

export type CookieChoice = 'accepted' | 'rejected' | null

const choiceKey = (storeId: string) => `ebim.cookies.${storeId}`

export function readCookieChoice(storeId: string): CookieChoice {
  try {
    const value = window.localStorage.getItem(choiceKey(storeId))
    return value === 'accepted' || value === 'rejected' ? value : null
  } catch {
    return null
  }
}

export function saveCookieChoice(storeId: string, choice: Exclude<CookieChoice, null>): void {
  try {
    window.localStorage.setItem(choiceKey(storeId), choice)
  } catch {
    // Almacenamiento bloqueado: vale para esta visita y se volverá a preguntar.
  }
}
