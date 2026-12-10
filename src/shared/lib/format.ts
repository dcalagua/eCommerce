import type { Locale } from '@/shared/i18n/messages'

const LOCALE_TAG: Record<Locale, string> = { es: 'es-PE', en: 'en-US' }

/**
 * EL formateador de dinero de la app (EBIM-STD-FE-001 · F-10): moneda del dato,
 * nunca cableada, y siempre `Intl.NumberFormat`. Acepta el importe como texto
 * porque así llega de la base (`numeric::text`). Ningún otro archivo formatea
 * dinero por su cuenta: lo comprueba `src/architecture.test.ts`.
 *
 * `storefront/displayMoney.ts` lo envuelve para la moneda que el comprador
 * elige ver en la vitrina; no es una copia.
 */
export function formatMoney(amount: number | string, currency: string, locale: Locale = 'es'): string {
  const value = typeof amount === 'string' ? Number(amount) : amount
  try {
    return new Intl.NumberFormat(LOCALE_TAG[locale], {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
    }).format(value)
  } catch {
    // Código de moneda que Intl no conoce: el número igual sale localizado.
    const number = new Intl.NumberFormat(LOCALE_TAG[locale], {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value)
    return `${currency} ${number}`
  }
}

/**
 * Importe de cartel: «S/ 20», no «S/ 20.00». Los céntimos de un precio son
 * obligatorios; los de un descuento redondo alargan el medallón. Con céntimos,
 * igual que `formatMoney`.
 */
export function formatMoneyRound(amount: number, currency: string, locale: Locale = 'es'): string {
  if (!Number.isInteger(amount)) return formatMoney(amount, currency, locale)
  try {
    return new Intl.NumberFormat(LOCALE_TAG[locale], {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount)
  } catch {
    return formatMoney(amount, currency, locale)
  }
}

/** Solo el símbolo de la moneda («S/», «US$»), o vacío si Intl no la conoce. */
export function currencySymbol(currency: string, locale: Locale = 'es'): string {
  try {
    return (
      new Intl.NumberFormat(LOCALE_TAG[locale], { style: 'currency', currency })
        .formatToParts(0)
        .find((part) => part.type === 'currency')?.value ?? ''
    )
  } catch {
    return ''
  }
}

/**
 * Importe en texto o raya cuando no hay importe. Un precio que no existe se
 * pinta «—», nunca «S/ 0.00»: un cero en una columna de precios se lee como
 * «gratis».
 */
export function formatMoneyOrDash(amount: string | null, currency: string, locale: Locale = 'es'): string {
  return amount === null ? '—' : formatMoney(Number(amount), currency, locale)
}

/**
 * Fecha de CALENDARIO (`2026-09-23`), sin hora ni zona: la base ya cortó el día
 * en la zona de quien mira, y `new Date('2026-09-23')` la leería como medianoche
 * UTC —el 22 en Lima—. `day` → «23 sept»; `month` → «sept 2026».
 */
export function formatCalendarDate(isoDate: string, style: 'day' | 'month', locale: Locale = 'es'): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  if (!year || !month) return '—'
  const date = new Date(year, month - 1, day || 1)
  return new Intl.DateTimeFormat(
    LOCALE_TAG[locale],
    style === 'month' ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' },
  ).format(date)
}

/**
 * Fecha con hora (`timestamptz`) o de calendario (`2026-09-30`). La de
 * calendario se lee como día LOCAL: con `new Date('2026-09-30')` sería
 * medianoche UTC y en Lima se pintaría el 29 —la vigencia de una cotización o
 * la próxima fecha de un programado saldrían un día antes—.
 */
export function formatDate(value: string | Date, locale: Locale = 'es'): string {
  const calendario = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null
  const date = value instanceof Date
    ? value
    : calendario
      ? new Date(Number(calendario[1]), Number(calendario[2]) - 1, Number(calendario[3]))
      : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(LOCALE_TAG[locale], { dateStyle: 'medium' }).format(date)
}

/** Fecha + hora para la bitácora: un cambio de estado se identifica por minuto. */
export function formatDateTime(value: string | Date, locale: Locale = 'es'): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(LOCALE_TAG[locale], {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

/**
 * Solo la hora. En un listado donde muchas filas comparten dia, repetir la
 * fecha completa gasta ancho sin distinguir nada: lo que separa un pedido de
 * otro es la hora.
 */
export function formatTime(value: string | Date, locale: Locale = 'es'): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(LOCALE_TAG[locale], { timeStyle: 'short' }).format(date)
}

/**
 * Tiempo relativo («hace 3 d»). En un listado operativo la pregunta no suele
 * ser «que dia fue» sino «cuanto lleva ahi»: un pedido de hace cuatro dias sin
 * cobrar se ve de un vistazo, y una fecha absoluta obliga a restar mentalmente.
 *
 * Usa `Intl.RelativeTimeFormat`, que ya sabe decirlo en cada idioma: componerlo
 * a mano obliga a traducir plurales y a acertar con el genero.
 */
export function formatRelative(value: string | Date, locale: Locale = 'es'): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''

  const seconds = Math.round((date.getTime() - Date.now()) / 1000)
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ]

  const rtf = new Intl.RelativeTimeFormat(LOCALE_TAG[locale], { numeric: 'auto' })
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit)
  }
  return rtf.format(Math.round(seconds), 'second')
}
