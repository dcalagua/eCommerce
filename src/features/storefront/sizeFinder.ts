import type { AttributeFacet, SearchFacets } from '@/domain'

/**
 * Buscador por MEDIDA (ancho · perfil · aro) y filtro por atributos en la URL.
 *
 * El filtro es genérico —`?at=codigo:valor;codigo:valor`— y viaja tal cual al
 * `SearchPort`, que ya sabía filtrar por atributos del PIM. La medida solo es la
 * primera pantalla que lo usa.
 *
 * No hay nada atado a una tienda: el buscador aparece donde el catálogo tiene
 * atributos filtrables de ancho y aro. Quien no vende por medida no lo ve.
 */

export type AttributeSelection = Readonly<Record<string, readonly string[]>>

export interface SizeAttributes {
  readonly width: AttributeFacet
  /** Opcional: hay catálogos cuyas medidas no llevan perfil. */
  readonly profile: AttributeFacet | null
  readonly rim: AttributeFacet
}

/** `jch_ancho` y `ancho` valen; `tancho`, no. */
const WIDTH = /(^|[_-])ancho$/i
const PROFILE = /(^|[_-])perfil$/i
const RIM = /(^|[_-])aro$/i

export function findSizeAttributes(attributes: SearchFacets['attributes']): SizeAttributes | null {
  const find = (pattern: RegExp) => attributes.find((item) => pattern.test(item.code)) ?? null
  const width = find(WIDTH)
  const rim = find(RIM)
  if (!width || !rim) return null
  return { width, profile: find(PROFILE), rim }
}

/** Los valores en orden de MEDIDA: 9.5 antes que 10, y lo no numérico («Sin perfil») delante. */
export function sortSizeValues(values: AttributeFacet['values']): AttributeFacet['values'] {
  const weight = (name: string) => {
    const number = Number(name)
    return Number.isFinite(number) ? number : -1
  }
  return [...values].sort((a, b) => weight(a.name) - weight(b.name) || a.name.localeCompare(b.name))
}

/** `at=jch_ancho:v-205;jch_aro:v-16` → selección. Lo mal escrito se ignora. */
export function parseAttributeParam(raw: string | null): AttributeSelection {
  const out: Record<string, string[]> = {}
  for (const part of (raw ?? '').split(';')) {
    const [code = '', list = ''] = part.split(':')
    const key = code.trim()
    const values = list
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    if (/^[\w-]+$/.test(key) && values.length > 0) out[key] = values
  }
  return out
}

/** La inversa. `null` cuando no queda nada, para quitar el parámetro. */
export function formatAttributeParam(selection: AttributeSelection): string | null {
  return (
    Object.entries(selection)
      .filter(([, values]) => values.length > 0)
      .map(([code, values]) => `${code}:${values.join(',')}`)
      .join(';') || null
  )
}
