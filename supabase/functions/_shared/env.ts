/**
 * Lectura de variables de entorno del borde (EBIM-STD-DB-001 · D-21).
 *
 * TypeScript PURO: el lector se inyecta (`Deno.env.get` en runtime, un objeto
 * en las pruebas), igual que en `aiCore.ts`. Reglas:
 *
 *  - Un valor vacío o con solo espacios cuenta como ausente.
 *  - Los errores nombran la VARIABLE, nunca su valor.
 *  - Claves de Supabase: se acepta el formato antiguo (`SUPABASE_ANON_KEY`,
 *    `SUPABASE_SERVICE_ROLE_KEY`) y el nuevo (`SUPABASE_PUBLISHABLE_KEYS`,
 *    `SUPABASE_SECRET_KEYS`). Manda la antigua mientras exista, que es el
 *    comportamiento de siempre; la nueva cubre el día en que la plataforma
 *    retire la antigua.
 */
import { AppError } from './errors.ts'

export type EnvReader = (name: string) => string | undefined

export function readEnv(get: EnvReader, name: string): string | undefined {
  const value = get(name)?.trim()
  return value ? value : undefined
}

export function requireEnv(get: EnvReader, name: string): string {
  const value = readEnv(get, name)
  if (!value) {
    throw new AppError('CONFIG_INCOMPLETA', `Falta la variable de entorno ${name}`, 500)
  }
  return value
}

/**
 * Las claves nuevas llegan como un objeto JSON `{ "default": "sb_..." }` (una
 * por nombre). Se toma `default`, o la única que haya. Un texto que no es JSON
 * se acepta tal cual si ya tiene forma de clave.
 */
export function pickKey(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '',
      )
      const preferred = entries.find(([name]) => name === 'default') ?? (entries.length === 1 ? entries[0] : undefined)
      return preferred?.[1].trim()
    }
    return undefined
  } catch {
    return raw.startsWith('sb_') ? raw : undefined
  }
}

function firstKey(get: EnvReader, legacy: string, current: string): string {
  const value = readEnv(get, legacy) ?? pickKey(readEnv(get, current))
  if (!value) {
    throw new AppError('CONFIG_INCOMPLETA', `Falta la variable de entorno ${legacy} (o ${current})`, 500)
  }
  return value
}

export function supabaseUrl(get: EnvReader): string {
  return requireEnv(get, 'SUPABASE_URL')
}

/** Clave publicable: cliente del usuario y cliente anónimo. RLS decide. */
export function supabasePublishableKey(get: EnvReader): string {
  return firstKey(get, 'SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS')
}

/** Clave de servicio: SALTA RLS. Solo la usa `_runtime/clients.ts`. */
export function supabaseSecretKey(get: EnvReader): string {
  return firstKey(get, 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS')
}
