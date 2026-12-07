/**
 * Lo último que se vio en ESTA tienda (2026-12-07), en este navegador.
 *
 * Solo ids de producto y sin nada de la persona: no sale del dispositivo. El
 * precio y el stock se piden frescos al pintar la fila.
 */
const PREFIX = 'ebim.recent.'
export const MAX_RECENT = 12

export function readRecent(storeId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(PREFIX + storeId) ?? '[]')
    // Lo que entra por localStorage se valida: un id que no es uuid rompería la consulta entera.
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)).slice(0, MAX_RECENT)
      : []
  } catch {
    return []
  }
}

export function rememberViewed(storeId: string, productId: string): void {
  try {
    const next = [productId, ...readRecent(storeId).filter((id) => id !== productId)].slice(0, MAX_RECENT)
    globalThis.localStorage?.setItem(PREFIX + storeId, JSON.stringify(next))
  } catch {
    /* sin almacenamiento no hay historial, y la tienda sigue */
  }
}

export function forgetViewed(storeId: string): void {
  try {
    globalThis.localStorage?.removeItem(PREFIX + storeId)
  } catch {
    /* ídem */
  }
}
