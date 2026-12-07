import { isSafeHref } from '@/domain/href'

/**
 * Portada personalizada: la lista de bloques que arma el comercio.
 *
 * Datos, nunca HTML ni CSS libre: tipos y valores de lista cerrada, textos
 * planos, colores `#rrggbb` e imágenes del bucket de la tienda. La misma regla
 * la impone la base en `ebim.home_block_is_valid`.
 */
export const HOME_BLOCK_TYPES = [
  'banner',
  'campaigns',
  'categories',
  'products',
  'brands',
  'text',
  'image',
  'video',
  'benefits',
  'sizes',
] as const
export type HomeBlockType = (typeof HOME_BLOCK_TYPES)[number]

export const BLOCK_ALIGNS = ['left', 'center', 'right'] as const
export const BLOCK_SIZES = ['s', 'm', 'l'] as const
export const BLOCK_SPACES = ['none', 's', 'm', 'l'] as const
export const BLOCK_SOURCES = ['recent', 'offers', 'best', 'category'] as const
export const BLOCK_LAYOUTS = ['grid', 'rail', 'circles', 'tiles', 'mosaic', 'icons', 'pills'] as const
/** Fondos con nombre; además se admite un color `#rrggbb`. */
export const BLOCK_BACKGROUNDS = ['none', 'soft', 'accent', 'dark'] as const

export const BLOCK_LIMITS = {
  blocks: 30,
  title: 120,
  text: 1000,
  button: 40,
  href: 300,
  images: 6,
  items: 24,
  columns: 6,
} as const

export interface BlockImage {
  readonly image: string
  readonly href?: string
  readonly alt?: string
}

export interface BlockSettings {
  readonly title?: string
  readonly text?: string
  readonly button?: string
  /** `https://…`, `/ruta` o `?ver=todo` (dentro de esta tienda). */
  readonly href?: string
  readonly image?: string
  readonly images?: readonly BlockImage[]
  readonly video?: string
  readonly align?: (typeof BLOCK_ALIGNS)[number]
  readonly size?: (typeof BLOCK_SIZES)[number]
  readonly space?: (typeof BLOCK_SPACES)[number]
  readonly source?: (typeof BLOCK_SOURCES)[number]
  readonly layout?: (typeof BLOCK_LAYOUTS)[number]
  /** Slug de la familia, con `source: 'category'`. */
  readonly category?: string
  readonly columns?: number
  readonly limit?: number
  readonly background?: string
  readonly ink?: string
  readonly wide?: boolean
}

export interface HomeBlock {
  readonly id: string
  readonly type: HomeBlockType
  readonly enabled: boolean
  readonly settings: BlockSettings
}

const ID_RE = /^[a-z0-9-]{1,40}$/i
const HEX_RE = /^#[0-9a-f]{6}$/i
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,119}$/i
const IMAGE_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[a-z]+\/[\w-]+\.(jpg|jpeg|png|webp|avif)$/i
const VIDEO_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/content\/video-[0-9a-f-]{36}\.(mp4|webm)$/i

/** Un destino publicable: dentro de la tienda (`?…`) o un enlace seguro. */
export function isBlockHref(valor: unknown): valor is string {
  if (typeof valor !== 'string' || valor.length > BLOCK_LIMITS.href) return false
  return /^\?[\w=&%.,:+#-]+$/.test(valor) || isSafeHref(valor)
}

/** El destino listo para pintar, o `null`. */
export function blockHref(valor: string | undefined, storeSlug: string): string | null {
  if (!isBlockHref(valor)) return null
  return valor.startsWith('?') ? `/s/${storeSlug}${valor}` : valor
}

const texto = (valor: unknown, max: number): string | undefined => {
  if (typeof valor !== 'string') return undefined
  // Nada que se parezca a una etiqueta, como en el resto del contenido.
  const limpio = valor
    .replace(/<(?=[a-zA-Z/!])/g, '')
    .trim()
    .slice(0, max)
  return limpio === '' || /<[a-zA-Z/!]/.test(limpio) ? undefined : limpio
}
const deLista = (valor: unknown, lista: readonly string[]) =>
  typeof valor === 'string' && lista.includes(valor) ? valor : undefined
const entero = (valor: unknown, max: number) =>
  typeof valor === 'number' && Number.isInteger(valor) ? Math.min(Math.max(valor, 1), max) : undefined
const conForma = (valor: unknown, forma: RegExp) =>
  typeof valor === 'string' && forma.test(valor) ? valor : undefined
const enlace = (valor: unknown) => (isBlockHref(valor) ? valor : undefined)

/** Quita las claves sin valor: lo que no se dijo no se guarda. */
function sinHuecos(valor: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(valor).filter(([, v]) => v !== undefined))
}

function ajustes(crudo: Record<string, unknown>): BlockSettings {
  const imagenes = (Array.isArray(crudo.images) ? crudo.images : [])
    .filter((i): i is Record<string, unknown> => typeof i === 'object' && i !== null)
    .flatMap((i) => {
      const image = conForma(i.image, IMAGE_RE)
      return image ? [sinHuecos({ image, href: enlace(i.href), alt: texto(i.alt, BLOCK_LIMITS.title) })] : []
    })
    .slice(0, BLOCK_LIMITS.images)

  return sinHuecos({
    title: texto(crudo.title, BLOCK_LIMITS.title),
    text: texto(crudo.text, BLOCK_LIMITS.text),
    button: texto(crudo.button, BLOCK_LIMITS.button),
    href: enlace(crudo.href),
    image: conForma(crudo.image, IMAGE_RE),
    images: imagenes.length > 0 ? imagenes : undefined,
    video: conForma(crudo.video, VIDEO_RE),
    align: deLista(crudo.align, BLOCK_ALIGNS),
    size: deLista(crudo.size, BLOCK_SIZES),
    space: deLista(crudo.space, BLOCK_SPACES),
    source: deLista(crudo.source, BLOCK_SOURCES),
    layout: deLista(crudo.layout, BLOCK_LAYOUTS),
    category: conForma(crudo.category, SLUG_RE),
    columns: entero(crudo.columns, BLOCK_LIMITS.columns),
    limit: entero(crudo.limit, BLOCK_LIMITS.items),
    background: deLista(crudo.background, BLOCK_BACKGROUNDS) ?? conForma(crudo.background, HEX_RE),
    ink: conForma(crudo.ink, HEX_RE),
    wide: typeof crudo.wide === 'boolean' ? crudo.wide : undefined,
  }) as BlockSettings
}

/** Los bloques reconocibles, en su orden. Lo que no encaja no se pinta ni se guarda. */
export function sanitizeHomeBlocks(valor: unknown): HomeBlock[] {
  if (!Array.isArray(valor)) return []
  const salida: HomeBlock[] = []
  const vistos = new Set<string>()
  for (const entrada of valor) {
    if (typeof entrada !== 'object' || entrada === null) continue
    const crudo = entrada as Record<string, unknown>
    const type = deLista(crudo.type, HOME_BLOCK_TYPES) as HomeBlockType | undefined
    const id = conForma(crudo.id, ID_RE)
    if (!type || !id || vistos.has(id)) continue
    vistos.add(id)
    const settings = typeof crudo.settings === 'object' && crudo.settings !== null ? crudo.settings : {}
    salida.push({
      id,
      type,
      enabled: crudo.enabled !== false,
      settings: ajustes(settings as Record<string, unknown>),
    })
    if (salida.length === BLOCK_LIMITS.blocks) break
  }
  return salida
}

/** Con qué ajustes nace cada bloque. */
export const BLOCK_DEFAULTS: Readonly<Record<HomeBlockType, BlockSettings>> = {
  banner: { size: 'm', align: 'left', wide: true, space: 'none', background: 'accent' },
  campaigns: { wide: true, space: 'none' },
  categories: { layout: 'circles', space: 'm' },
  products: { source: 'recent', layout: 'grid', columns: 4, limit: 8, space: 'm' },
  brands: { layout: 'rail', space: 'm' },
  text: { align: 'center', size: 'm', space: 'm' },
  image: { columns: 2, size: 'm', space: 'm' },
  video: { size: 'l', space: 'm' },
  benefits: { space: 'm' },
  sizes: { space: 'm' },
}

/** Blanco o casi negro: el que se lee mejor sobre un color. */
export function inkOver(hex: string): string {
  const canal = (i: number) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  const luz = 0.2126 * canal(1) + 0.7152 * canal(3) + 0.0722 * canal(5)
  return luz > 0.179 ? '#14171c' : '#ffffff'
}
