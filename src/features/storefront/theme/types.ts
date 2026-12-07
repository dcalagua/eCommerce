import type { HomeBlock } from './blocks'

/**
 * Los contratos del Theme Engine de la vitrina. Tipos y nada más.
 *
 * ## Qué decide este archivo y qué no
 *
 * Aquí vive **la presentación**: qué variante de cabecera, de portada, de
 * tarjeta; cuánto ancho, qué proporción de imagen, cuánto aire entre secciones.
 * Nada de esto toca precio, stock, promociones, impuestos ni checkout, y esa
 * frontera no es una recomendación: es la condición para que el mismo código
 * sirva a una farmacia y a una tienda de ropa sin bifurcarse.
 *
 * Lo que **no** vive aquí, porque ya tiene dueño:
 *
 *  · el modo claro/oscuro, el color de acento, la tipografía, el radio y la
 *    densidad son de `AppearanceProvider` (`src/theme/`). Repetirlos aquí
 *    crearía dos fuentes de verdad para el mismo píxel, y el día que
 *    discreparan nadie sabría cuál manda;
 *  · el contenido editorial es del CMS. El orden de la Home dice QUÉ se pinta y
 *    en qué orden, nunca con qué texto ni con qué foto.
 *
 * ## Por qué todas las listas son cerradas
 *
 * Un tenant no escribe CSS, ni HTML, ni JavaScript, ni URLs. Escribe **una
 * opción de una lista**. Eso no se consigue filtrando lo peligroso —siempre se
 * escapa algo— sino no aceptando nada que no esté nombrado de antemano. Un
 * valor fuera de la lista no se rechaza con un error: cae al del preset, porque
 * una tienda en blanco por un JSON raro es una tienda cerrada.
 */

// ---------------------------------------------------------------------------
// Preset
// ---------------------------------------------------------------------------

/**
 * Los cinco presets, y no hay más.
 *
 * NO son rubros. No existe `pharmacy` ni `fashion`: una farmacia se ve como una
 * farmacia porque elige `retail` y tiene su catálogo, no porque el código
 * pregunte a qué se dedica. En cuanto una condición mire el rubro, el mismo
 * código deja de servir para el rubro siguiente.
 */
export const THEME_PRESET_IDS = ['universal', 'retail', 'premium', 'catalog', 'departments'] as const
export type ThemePreset = (typeof THEME_PRESET_IDS)[number]

// ---------------------------------------------------------------------------
// Variantes de presentación
//
// Cada lista está anclada a un componente que YA existe. No se declara ninguna
// variante que hoy no tenga dónde aplicarse: un contrato con opciones que no
// hacen nada es un contrato que miente.
// ---------------------------------------------------------------------------

/**
 * La cabecera: completa, reducida o de marca.
 *
 * `brand` llega en V3 y es una COMPOSICIÓN distinta, no una medida: la marca
 * pasa al centro y la navegación baja a su propia fila. Existe porque una
 * tienda de marca no compite por el clic en la primera pantalla —compite por
 * ser reconocida— y una cabecera con buscador, carrito y cuenta apretados
 * contra el logotipo dice lo contrario.
 *
 * Las dos de V2 se conservan tal cual: `standard` sigue siendo el defecto y
 * ninguna tienda cambia de cabecera por aplicar V3.
 */
export const HEADER_VARIANTS = ['standard', 'compact', 'brand'] as const
export type HeaderVariant = (typeof HEADER_VARIANTS)[number]

/**
 * Las dos portadas que la vitrina ya tiene: `StoreFeaturedHero` —producto,
 * precio y descuento— y `StoreHero` —el lema del comercio—.
 *
 * Es una PREFERENCIA, no una orden: sin productos rebajados no hay portada de
 * producto que pintar, y la regla actual de caer al lema se conserva.
 */
/**
 * `bento` llega con el Resumen v2 (contrato V4): la oferta principal grande y
 * dos piezas al lado. Llena el centro que la portada de producto dejaba vacío.
 */
export const HERO_VARIANTS = ['product', 'statement', 'bento'] as const
export type HeroVariant = (typeof HERO_VARIANTS)[number]

/**
 * La tarjeta de producto: cómoda, compacta o editorial.
 *
 * `editorial` llega en V3 para lo que `comfortable` no puede dar: una tarjeta
 * que deja mandar a la fotografía, sin recuadro y con el texto debajo en vez de
 * dentro. No es «cómoda con más aire»; es otra jerarquía —primero la imagen,
 * después el nombre, el precio al final—, que es lo que pide una tienda que
 * vende por contemplación.
 */
export const PRODUCT_CARD_VARIANTS = ['comfortable', 'compact', 'editorial'] as const
export type ProductCardVariant = (typeof PRODUCT_CARD_VARIANTS)[number]

/**
 * Las familias: azulejos, píldoras o mosaico.
 *
 * `mosaic` llega en V3 y es la tercera composición: azulejos de tamaños
 * DISTINTOS, donde la primera familia ocupa el doble. Los azulejos iguales
 * reparten la atención a partes iguales, y eso es correcto cuando ninguna
 * familia manda; un mosaico dice cuál manda, que es lo que hace una portada
 * editorial.
 */
/**
 * `circles` llega con el contrato V4: las familias en una fila de círculos.
 * `icons` con el V5 (Retail «Feria de ofertas»): tarjetas con icono y, al final,
 * la puerta a todas las ofertas.
 */
export const CATEGORY_VARIANTS = ['tiles', 'pills', 'mosaic', 'circles', 'icons'] as const
export type CategoryVariant = (typeof CATEGORY_VARIANTS)[number]

/** Los valores de `Container` que la vitrina usa hoy. */
export const CONTENT_WIDTHS = ['lg', 'xl'] as const
export type ContentWidth = (typeof CONTENT_WIDTHS)[number]

/** Se traduce a la prop `ratio` de `ProductMedia`, que hoy viene con `1 / 1`. */
export const IMAGE_RATIOS = ['square', 'portrait', 'landscape'] as const
export type ImageRatio = (typeof IMAGE_RATIOS)[number]

/**
 * Cómo encaja la foto en su marco (Storefront V3 · P02).
 *
 * ## Por qué esto tenía que salir del componente
 *
 * `ProductCard` traía `fit="contain"` CABLEADO. Es la decisión correcta para un
 * catálogo de referencias fotografiadas sobre fondo blanco —recortar un tornillo
 * o una caja de medicamento pierde justo lo que identifica el producto— y la
 * equivocada para una tienda de moda, donde el encuadre completo deja franjas
 * vacías arriba y abajo de cada prenda y la rejilla se ve descosida.
 *
 * Con la decisión dentro del componente no había forma de tener las dos cosas
 * sin un `if` por tema dentro de la tarjeta, que es exactamente lo que este
 * contrato existe para evitar.
 *
 *  · `cover` — la foto llena el marco y se recorta. Encuadre limpio, rejilla
 *    perfecta; pierde los bordes de la imagen.
 *  · `contain` — la foto cabe entera, con aire alrededor. No pierde nada;
 *    admite fotos de proporciones distintas sin deformarlas.
 */
export const PRODUCT_MEDIA_FITS = ['cover', 'contain'] as const
export type ProductMediaFit = (typeof PRODUCT_MEDIA_FITS)[number]

/** El `gap` entre secciones de la Home, hoy fijo en `{ xs: 2, md: 3 }`. */
export const SECTION_SPACINGS = ['compact', 'comfortable', 'spacious'] as const
export type SectionSpacing = (typeof SECTION_SPACINGS)[number]

/** Columnas de `ProductGrid`, que hoy reparte 2 / 3 / 4. */
export interface GridColumns {
  readonly xs: number
  readonly sm: number
  readonly lg: number
}

/**
 * Lo que un preset resuelve, como DATOS.
 *
 * Datos y no JSX: cuatro presets con cuatro árboles de React serían cuatro
 * aplicaciones disfrazadas de una, y la quinta industria obligaría a la quinta
 * copia. Los componentes leen estos valores; no preguntan qué tema hay puesto.
 */
export interface ThemeDefinition {
  readonly id: ThemePreset
  readonly headerVariant: HeaderVariant
  readonly heroVariant: HeroVariant
  readonly productCardVariant: ProductCardVariant
  readonly categoryVariant: CategoryVariant
  readonly contentWidth: ContentWidth
  readonly imageRatio: ImageRatio
  readonly sectionSpacing: SectionSpacing
  /** Storefront V3 · P02. Sale de la tarjeta, donde estaba cableado. */
  readonly productMediaFit: ProductMediaFit
  readonly gridColumns: GridColumns
}

/**
 * Lo que una tienda puede pisarle a su preset.
 *
 * Es un subconjunto de `ThemeDefinition` a propósito: `gridColumns` queda
 * fuera. Es el único campo que no es una elección entre opciones nombradas sino
 * tres números, y abrirlo a configuración libre invita a una rejilla de once
 * columnas en un móvil. Si algún día hace falta, será una lista cerrada de
 * densidades, no tres enteros sueltos.
 */
export interface StorefrontStyle {
  readonly headerVariant: HeaderVariant
  readonly heroVariant: HeroVariant
  readonly productCardVariant: ProductCardVariant
  readonly categoryVariant: CategoryVariant
  readonly contentWidth: ContentWidth
  readonly imageRatio: ImageRatio
  readonly sectionSpacing: SectionSpacing
  readonly productMediaFit: ProductMediaFit
}

// ---------------------------------------------------------------------------
// Composición de la Home
// ---------------------------------------------------------------------------

/**
 * Las secciones que la Home sabe pintar.
 *
 * Cerrada por el mismo motivo que todo lo demás: una sección desconocida no se
 * pinta, se ignora. Y el orden de esta constante es el orden de reserva — el
 * que reciben las secciones que una configuración guardada no mencionaba.
 *
 * Ojo con `newsletter`: **no tiene componente todavía**. Se declara porque el
 * contrato la contempla y porque una sección declarada y apagada es más honesta
 * que un identificador que aparece de golpe tres fases después; se queda apagada
 * hasta que exista dónde guardar una suscripción y su consentimiento.
 *
 * `business-info` estuvo en el mismo caso hasta P09 y ya pinta. Sigue apagada
 * por defecto, que es distinto: ahí decide el comercio, no la plataforma.
 */
export const HOME_SECTION_IDS = [
  'hero',
  'services',
  'offers',
  'cms',
  'promotions',
  'categories',
  'brands',
  'new-arrivals',
  'best-sellers',
  'featured',
  'trust',
  'business-info',
  'newsletter',
  // 2026-10-04 · Carrusel de videos del comercio (30 s a 1 min), uno tras otro.
  'videos',
] as const
export type HomeSectionId = (typeof HOME_SECTION_IDS)[number]

/**
 * Lo que una sección guarda sobre su presentación (Storefront V3 · P06).
 *
 * Se declara aquí —y no en `presentation.ts`— porque `HomeSectionConfig` lo
 * necesita y `presentation.ts` importa de este archivo: al revés serían dos
 * módulos importándose entre sí.
 *
 * Los tres campos son opcionales y cada uno tiene su lista cerrada POR SECCIÓN,
 * que es lo que `presentation.ts` resuelve. `variant` es `string` aquí porque
 * su lista depende del `id`; el tipado fino lo da el saneador.
 */
export interface SectionPresentation {
  readonly variant?: string
  readonly surface?: 'plain' | 'soft' | 'contrast'
  readonly width?: 'contained' | 'bleed'
}

export interface HomeSectionConfig {
  readonly id: HomeSectionId
  readonly enabled: boolean
  /** Solo en las secciones que pintan una colección. Ver `SECTIONS_WITH_MAX_ITEMS`. */
  readonly maxItems?: number
  /**
   * Cómo se enseña esta sección (Storefront V3 · P06).
   *
   * Opcional, y su ausencia significa `auto`: «lo que mi tema considere correcto
   * aquí». Por eso ninguna tienda existente cambia de portada al aplicar V3 —
   * todas tienen exactamente esto: nada.
   *
   * Las opciones válidas dependen de la SECCIÓN, no son un juego común: una
   * presentación de producto en el hero no se rechaza porque sea peligrosa, se
   * rechaza porque no significa nada. Ver `theme/presentation.ts`.
   */
  readonly presentation?: SectionPresentation
}

export interface HomeLayout {
  /**
   * La versión del contrato de composición.
   *
   * `1` es orden y encendido; `2` añade la presentación por sección. Las dos se
   * leen —una fila guardada en V1 sigue siendo válida y se resuelve igual que
   * antes— y el editor guarda `2` en cuanto alguien toca una presentación.
   *
   * Existe justamente para esto: poder crecer sin adivinar qué significa una
   * fila antigua.
   */
  readonly version: 1 | 2 | 3
  readonly sections: readonly HomeSectionConfig[]
  /** Portada personalizada encendida: se pintan `blocks` en vez de `sections`. */
  readonly custom?: boolean
  /** Se conservan aunque esté apagada: volver a ella no obliga a rearmarla. */
  readonly blocks?: readonly HomeBlock[]
}
