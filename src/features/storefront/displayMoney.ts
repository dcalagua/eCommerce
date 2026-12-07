import type { Locale } from '@/shared/i18n/messages'
import { formatMoney as formatReal } from '@/shared/lib/format'

/**
 * En qué moneda se MIRAN los precios del catálogo y del carrito.
 *
 * La tienda cobra en su moneda (soles); los productos se enseñan en dólares y el
 * comprador puede cambiar la vista (2026-12-07). Esto solo cambia el texto: lo
 * que viaja al servidor sigue siendo el importe real.
 *
 * Importan este `formatMoney` las piezas de catálogo y carrito. El pago, el
 * pedido y la cuenta usan el de `shared/lib/format`, así que lo que se COBRA no
 * puede salir convertido: no es una condición, es otro import.
 *
 * Es un valor del módulo y no un contexto porque lo leen también funciones que
 * no son componentes (`offer.ts`). Lo pone `StorefrontLayout` antes de pintar a
 * sus hijos, y lo quita al salir de la vitrina.
 */
export interface MoneyView {
  readonly from: string
  readonly to: string
  /** Cuánto vale UNA unidad de `to` en `from`. */
  readonly rate: number
}

let vista: MoneyView | null = null

export function setMoneyView(next: MoneyView | null): void {
  vista = next
}

/** El importe y la moneda que se enseñan. */
export function toView(amount: number, currency: string): { amount: number; currency: string } {
  if (!vista || vista.from !== currency) return { amount, currency }
  return { amount: Math.round((amount / vista.rate) * 100) / 100, currency: vista.to }
}

export function formatMoney(amount: number, currency: string, locale: Locale = 'es'): string {
  const visto = toView(amount, currency)
  return formatReal(visto.amount, visto.currency, locale)
}

export function formatMoneyOrDash(amount: string | null, currency: string, locale: Locale = 'es'): string {
  return amount === null ? '—' : formatMoney(Number(amount), currency, locale)
}

/** El filtro de precio: se escribe en la moneda que se ve, se busca en la real. */
export function priceToView(value: string | null): string | null {
  return value === null || !vista ? value : String(toView(Number(value), vista.from).amount)
}
export function priceFromView(value: string | null): string | null {
  return value === null || !vista ? value : String(Math.round(Number(value) * vista.rate * 100) / 100)
}
export function viewCurrency(): string | null {
  return vista?.to ?? null
}
