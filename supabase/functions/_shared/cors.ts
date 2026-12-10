/**
 * CORS compartido (EBIM-STD-DB-001 · D-19).
 *
 * Cerrado por defecto: sin lista de orígenes no se emite
 * `Access-Control-Allow-Origin` y el navegador bloquea la respuesta. Antes una
 * variable sin configurar abría la función a cualquier sitio (`*`), y eso es
 * exactamente lo que pasa en silencio cuando falta un secreto en un ambiente.
 *
 * `*` solo existe si el CÓDIGO lo pide con `PUBLIC_ORIGINS`, para contenido
 * público que no depende de quién pregunta (p. ej. `storefront-seo`). Nunca sale
 * de una variable de entorno: `parseAllowedOrigins` descarta el `*`. Un `*` con
 * `Authorization` es una invitación a que cualquier página use la sesión del
 * usuario.
 */

export const ALLOWED_HEADERS = [
  'authorization',
  'x-client-info',
  'apikey',
  'content-type',
  'x-correlation-id',
  'x-ebim-provisioning-key',
].join(', ')

/** Única forma de responder `*`: declararlo en el código de la función. */
export const PUBLIC_ORIGINS: readonly string[] = Object.freeze(['*'])

export type CorsOptions = {
  /** Orígenes permitidos. Vacío o ausente = ningún navegador. `PUBLIC_ORIGINS` = público. */
  allowedOrigins?: readonly string[]
  methods?: string[]
}

export function resolveAllowedOrigin(
  requestOrigin: string | null,
  allowedOrigins: readonly string[] | undefined,
): string | null {
  if (allowedOrigins === PUBLIC_ORIGINS) return '*'
  if (!requestOrigin || !allowedOrigins || allowedOrigins.length === 0) return null
  return allowedOrigins.includes(requestOrigin) ? requestOrigin : null
}

export function corsHeaders(
  requestOrigin: string | null,
  options: CorsOptions = {},
): Record<string, string> {
  const origin = resolveAllowedOrigin(requestOrigin, options.allowedOrigins)
  const methods = (options.methods ?? ['POST', 'OPTIONS']).join(', ')

  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': ALLOWED_HEADERS,
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
  if (origin) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

/** Lee la lista blanca de una variable de entorno separada por comas. */
export function parseAllowedOrigins(value: string | undefined | null): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item !== '*')
}
