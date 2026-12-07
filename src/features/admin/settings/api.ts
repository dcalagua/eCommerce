import type { SupabaseClient } from '@supabase/supabase-js'
import type { MessageKey } from '@/shared/i18n/messages'
import { UiError, codeFromDbError, type PostgrestLike } from '@/shared/lib/appError'
import { optimizeImageFile } from '@/shared/lib/imageOptimizer'
import { tryGetSupabaseClient } from '@/shared/lib/supabase'
import {
  STORES_TABLE,
  STORE_ASSETS_BUCKET,
  STORE_SETTINGS_TABLE,
  buildAssetPath,
  isExternalAsset,
  orNull,
  storeSettingsSchema,
  validateAssetFile,
  type AssetKind,
  type StoreFormValues,
  type StoreSettings,
} from './types'
import { sanitizeHomeLayout } from '@/features/storefront/theme/presets'

/**
 * Configuración de la tienda: lectura y escritura bajo RLS.
 *
 * Aquí no hay Edge Function y no hace falta: `store_settings` y `stores` tienen
 * policies de escritura para `owner`/`admin` (P02), así que la autorización ya
 * la decide la base con el JWT. Añadir un borde intermedio solo movería la
 * misma comprobación de sitio.
 *
 * Ninguna consulta lleva filtro de tenant: `store_id` es alcance de pantalla,
 * el aislamiento lo pone la RLS.
 */

export class SettingsError extends UiError {
  constructor(key: MessageKey, code: string) {
    super({ boundary: 'configuration', key, code })
    this.name = 'SettingsError'
  }
}

export function mapSettingsCode(code: string): MessageKey {
  switch (code) {
    // Dar acceso exige que esa persona YA tenga cuenta: la identidad es de la
    // plataforma y esta pantalla solo reparte membresía. Decirlo evita el
    // «algo salió mal» que no indica qué hacer.
    case 'SIN_CUENTA':
      return 'settings.members.error.noAccount'
    case 'ROL_NO_ASIGNABLE':
      return 'settings.members.error.ownerRole'
    case 'SIN_PERMISO':
    case 'NO_AUTENTICADO':
    case '42501':
      return 'settings.error.forbidden'
    case 'DUPLICADO':
    case '23505':
      return 'settings.error.duplicate'
    case '23514':
    case 'CAMPO_INVALIDO':
      return 'settings.error.invalid'
    default:
      return 'settings.error.generic'
  }
}

function settingsErrorFromDb(error: PostgrestLike): SettingsError {
  const code = codeFromDbError(error)
  return new SettingsError(mapSettingsCode(code), code)
}

const SETTINGS_COLUMNS = [
  'store_id',
  'organization_id',
  'company_id',
  'accent_color',
  'logo_url',
  'banner_url',
  'white_label',
  'checkout_requires_account',
  'require_payment_before_dispatch',
  'tax_inclusive',
  'default_locale',
  'support_email',
  'hero_title',
  'hero_subtitle',
  'contact_phone',
  'contact_address',
  'favicon_url',
  'font_family',
  'ui_radius',
  'ui_density',
  'business_display_name',
  'email_from_name',
  'email_reply_to',
  'custom_domain_status',
  'custom_domain_verified_at',
]

/**
 * Las columnas de CONFIGURACIÓN DE VITRINA, aparte.
 *
 * ## Por qué no van en la lista de arriba sin más
 *
 * Porque PostgREST no ignora una columna que no existe: responde 400 con
 * `42703` y **la consulta entera se cae**. Con estas dentro de la lista, una
 * base a la que todavía no se le ha aplicado la migración no deja abrir
 * Configuración: ni General, ni Marca, ni Impuestos. Una pantalla de ajustes
 * que muere porque una migración va por detrás es exactamente el fallo que un
 * despliegue en dos pasos produce, y no puede costar el backoffice entero.
 *
 * ## Por qué son UN grupo y no uno por migración
 *
 * Porque el error 42703 dice que FALTA UNA columna, no cuál — y leerlo del
 * texto está prohibido en este repositorio con razón (`architecture.test.ts`:
 * ramificar por el mensaje del servidor se rompe en cuanto cambia una palabra).
 * Con un grupo hay UNA relectura y el resto de Configuración sigue sirviendo;
 * con un grupo por migración habría que adivinar cuál falló o pagar una
 * consulta de sondeo por grupo en cada apertura de la pantalla.
 *
 * La consecuencia se asume y se documenta: mientras falte CUALQUIERA de estas
 * columnas, la pantalla de Diseño y el editor de propuestas de valor quedan
 * apagados, aunque alguna de las otras sí exista. Es un estado transitorio de
 * despliegue, y apagar una pantalla que no puede guardar es mejor que ofrecerla
 * y perder lo que la persona escriba.
 *
 * ## Por qué aquí no vale el `*` que usa la vitrina
 *
 * La vitrina pide `public_stores` con `*` porque esa VISTA es la frontera:
 * enumera a mano lo publicable y todo lo que hay dentro ya es público. Esto es
 * la TABLA `store_settings`, que además guarda `config`, `tax_rate` y el token
 * de verificación del dominio. La lista explícita es lo que mantiene esos tres
 * fuera del navegador, así que se queda.
 */
const THEME_COLUMNS = [
  'theme_preset',
  'storefront_style',
  'home_layout',
  // Storefront V2 · P01. Contenido de portada, no marca blanca.
  'value_props',
  /**
   * Storefront V3 · P01 · Identidad con roles semánticos.
   *
   * Entran en ESTE grupo y no en la lista general por lo mismo que las cuatro
   * de arriba: hasta que su migración esté aplicada, pedirlas tumba la consulta
   * entera con un 42703 y deja sin abrir toda la pantalla de Configuración.
   *
   * Y entran en el MISMO grupo, no en uno nuevo, porque el 42703 no dice qué
   * columna falta: con dos grupos habría que adivinar cuál falló o pagar una
   * consulta de sondeo por grupo en cada apertura. La consecuencia se asume —
   * mientras falte cualquiera de las nueve, los controles que dependen de ellas
   * quedan apagados— y es preferible a ofrecer campos que no se van a guardar.
   */
  'store_description',
  'hero_kicker',
  'brand_lockup',
  'show_theme_toggle',
  'announcement_messages',
] as const

const SETTINGS_SELECT = [...SETTINGS_COLUMNS, ...THEME_COLUMNS].join(', ')
const SETTINGS_SELECT_SIN_TEMA = SETTINGS_COLUMNS.join(', ')

/** `undefined_column`: la columna pedida no existe todavía en esta base. */
const COLUMNA_INEXISTENTE = '42703'

/**
 * ¿Tiene esta base las columnas del tema?
 *
 * `null` mientras no se sabe. Lo resuelve la primera lectura de ajustes y se
 * recuerda para lo que queda de sesión: no tiene sentido volver a pagar una
 * consulta que ya se sabe que falla.
 *
 * Es estado de DESPLIEGUE, no de aplicación: describe qué versión del esquema
 * hay enfrente, y deja de importar en cuanto la migración se aplica.
 */
let temaEnLaBase: boolean | null = null

/** Para la pantalla de diseño, que no puede ofrecer lo que no se va a guardar. */
export function themeColumnsReady(): boolean {
  return temaEnLaBase !== false
}

/** Para las pruebas: cada una parte sin saber nada de la base. */
export function resetThemeColumnsProbe(): void {
  temaEnLaBase = null
}

function client(): SupabaseClient {
  const supabase = tryGetSupabaseClient()
  if (!supabase) throw new SettingsError('auth.notConfigured', 'CONFIG_INCOMPLETA')
  return supabase
}

export async function fetchStoreSettings(storeId: string | null): Promise<StoreSettings | null> {
  if (!storeId) return null

  const leer = (select: string) =>
    client().from(STORE_SETTINGS_TABLE).select(select).eq('store_id', storeId).maybeSingle()

  let { data, error } = await leer(
    temaEnLaBase === false ? SETTINGS_SELECT_SIN_TEMA : SETTINGS_SELECT,
  )

  // La base va por detrás del código: se relee sin las columnas del tema y la
  // pantalla de Configuración sigue sirviendo para todo lo demás.
  if (error && temaEnLaBase !== false && error.code === COLUMNA_INEXISTENTE) {
    temaEnLaBase = false
    ;({ data, error } = await leer(SETTINGS_SELECT_SIN_TEMA))
  }

  if (error) throw settingsErrorFromDb(error)
  if (data && temaEnLaBase === null) temaEnLaBase = true
  return data ? storeSettingsSchema.parse(data) : null
}

export interface SaveSettingsInput {
  storeId: string
  organizationId: string
  companyId: string
  /** Nombre actual en `stores`: solo se escribe si cambió. */
  currentName: string
  values: StoreFormValues
  /**
   * ¿La sociedad tiene `content.white_label` (contrato §4.3)?
   *
   * Sin ella los campos PREMIUM no se envían en vez de enviarse vacíos: el
   * guardado de un nombre comercial no puede apagar de paso una marca blanca
   * que el tenant tenía. Son `white_label` y la identidad de correo; los de
   * tematización (acento, logo, favicon, radio, densidad y, desde Resumen v2,
   * la tipografía) van siempre. Si alguien los forzara
   * igualmente, la policy `store_settings_update_admin` lo rechaza — esto solo
   * evita el 403.
   */
  canWhiteLabel: boolean
}

/**
 * Guarda el nombre comercial en `stores` y el resto en `store_settings`.
 *
 * Son dos tablas y por tanto dos escrituras: el nombre de la tienda es la
 * identidad de la fila (y lo usa el storefront para el `<title>` y el fallback
 * de logo), mientras que el branding vive en su tabla separada justo para poder
 * dar GRANT por columna a `anon` sin exponer `tax_rate` ni `config` (P02).
 *
 * `store_settings` nace con el tenant (`bootstrap_tenant`), pero si por lo que
 * sea no existiera, se inserta en vez de fallar en silencio con "0 filas
 * actualizadas" — un guardado que no guardó nada es peor que un error (P04 #32).
 */
export async function saveStoreSettings(input: SaveSettingsInput): Promise<void> {
  const supabase = client()
  const { values } = input

  if (values.name.trim() !== input.currentName) {
    const { error } = await supabase
      .from(STORES_TABLE)
      .update({ name: values.name.trim() })
      .eq('id', input.storeId)
      .select('id')
      .maybeSingle()
    if (error) throw settingsErrorFromDb(error)
  }

  const patch = {
    accent_color: values.accent_color.trim().toLowerCase(),
    hero_subtitle: orNull(values.hero_subtitle),
    // Resumen v2 · el titular de la portada (vacío = el nombre de la tienda).
    hero_title: orNull(values.hero_title),
    support_email: orNull(values.support_email),
    contact_phone: orNull(values.contact_phone),
    contact_address: orNull(values.contact_address),
    logo_url: values.logo_url,
    banner_url: values.banner_url,
    favicon_url: values.favicon_url,
    // Tematización: no exige el addon. El lockup de la suite sigue puesto.
    ui_radius: orNull(values.ui_radius),
    ui_density: orNull(values.ui_density),
    // Resumen v2 · Tematización (migración 20260927100000): cada tema propone
    // una tipografía y cualquier tienda la cambia. Vacío = la del tema.
    font_family: orNull(values.font_family),
    business_display_name: orNull(values.business_display_name),
    // P18 · Regla de negocio del comercio, no addon: se envía siempre.
    checkout_requires_account: values.checkout_requires_account,
    // P19 · Misma naturaleza: regla de negocio del comercio, se envía siempre.
    require_payment_before_dispatch: values.require_payment_before_dispatch,
    // 2026-10-02 · Precios con impuesto incluido: regla del comercio, se envía siempre.
    tax_inclusive: values.tax_inclusive,
    // Theme Engine · Tematización, NO addon. Va fuera del bloque premium a
    // propósito: elegir entre cuatro disposiciones de los mismos componentes no
    // quita el lockup de la suite, y cobrar por ello sería vender una casilla en
    // vez de una capacidad. La policy no lo gatea; esto no lo gatea tampoco.
    //
    // La condición NO es de permisos: es de esquema. Si la base todavía no
    // tiene estas columnas, enviarlas devuelve 400 y se pierde también el
    // teléfono que la persona acababa de escribir. La pantalla de diseño está
    // apagada en ese caso, así que aquí no hay nada que guardar.
    ...(temaEnLaBase === false
      ? {}
      : {
          theme_preset: values.theme_preset,
          storefront_style: values.storefront_style,
          // Lo escrito a medias en un bloque (un enlace sin terminar) no se guarda.
          home_layout: sanitizeHomeLayout(values.home_layout),
          // Storefront V2 · P01 · CONTENIDO del comercio, no marca blanca: se
          // envía siempre que la columna exista. Lo que la tienda no configura
          // no se rellena aquí — la vitrina cae a lo que la plataforma puede
          // afirmar de cualquier tienda. Ver `storefront/valueProps.ts`.
          value_props: values.value_props,
          /**
           * Storefront V3 · P01 · Identidad con roles semánticos.
           *
           * Van en el mismo bloque condicionado por el esquema, no porque sean
           * tema, sino porque comparten el grupo de columnas que una base sin
           * la migración aplicada no tiene: enviarlas ahí devolvería 400 y se
           * perdería de paso el teléfono que la persona acababa de escribir.
           *
           * Y son CONTENIDO del comercio, no marca blanca: no exigen addon.
           */
          store_description: orNull(values.store_description),
          hero_kicker: orNull(values.hero_kicker),
          brand_lockup: values.brand_lockup,
          show_theme_toggle: values.show_theme_toggle,
          announcement_messages: values.announcement_messages,
        }),
    // PREMIUM. Igual que `white_label` desde P02: sin la capacidad el campo NO
    // se envía, en vez de enviarse vacío. Guardar el teléfono de contacto no
    // puede apagar de paso una tipografía que el tenant tenía. Si alguien lo
    // forzara igualmente, la policy `store_settings_update_admin` lo rechaza —
    // esto solo evita el 403.
    ...(input.canWhiteLabel
      ? {
          white_label: values.white_label,
          email_from_name: orNull(values.email_from_name),
          email_reply_to: orNull(values.email_reply_to),
        }
      : {}),
  }

  const { data, error } = await supabase
    .from(STORE_SETTINGS_TABLE)
    .update(patch)
    .eq('store_id', input.storeId)
    .select('store_id')
    .maybeSingle()

  if (error) throw settingsErrorFromDb(error)
  if (data) return

  const { error: insertError } = await supabase.from(STORE_SETTINGS_TABLE).insert({
    store_id: input.storeId,
    organization_id: input.organizationId,
    company_id: input.companyId,
    ...patch,
  })
  if (insertError) throw settingsErrorFromDb(insertError)
}

/**
 * Sube un asset de branding al bucket privado y devuelve su RUTA.
 *
 * La ruta es lo que se guarda en `logo_url`/`banner_url`: una URL firmada
 * caduca en una hora y dejaría la vitrina sin logo al día siguiente. Quien
 * firma para ver es cada lado —el backoffice con la sesión del usuario, la
 * vitrina con el cliente anónimo— y cada uno bajo su propia policy.
 */
/**
 * El orden importa: primero se REDUCE y después se valida (V3 · P11).
 *
 * Al revés, una foto de teléfono de 6 MB se rechazaba por tamaño aunque
 * reducida pesara ciento cincuenta kilobytes — y el comercio se quedaba sin
 * foto, que es el peor resultado posible. Lo que se valida es lo que de verdad
 * se va a subir.
 *
 * Y la ruta se construye con el tipo del archivo YA reducido: si la conversión
 * acabó en WebP, la extensión del objeto tiene que decirlo.
 */
export async function uploadStoreAsset(input: {
  organizationId: string
  storeId: string
  kind: AssetKind
  file: File
}): Promise<string> {
  // El logotipo se pinta a 44 px en el muro de marcas y a 120 en la cabecera;
  // el banner es la única imagen que llega al ancho completo de la ventana.
  const { file } = await optimizeImageFile(input.file, input.kind === 'logo' ? 'logo' : 'banner')

  const validation = validateAssetFile(file)
  if (!validation.ok) throw new SettingsError(validation.key, 'ARCHIVO_INVALIDO')

  const path = buildAssetPath({
    organizationId: input.organizationId,
    storeId: input.storeId,
    kind: input.kind,
    mimeType: file.type,
  })

  const { error } = await client()
    .storage.from(STORE_ASSETS_BUCKET)
    .upload(path, file, {
      contentType: file.type,
      upsert: false,
      // Mismo criterio que las fotos de producto: ruta con uuid, contenido
      // inmutable, siete días de caché de navegador.
      cacheControl: '604800',
    })

  if (error) throw settingsErrorFromDb(error)
  return path
}

/**
 * URL pintable de un asset. Una `https://` externa (el logo-auto del contrato
 * §4.3) se devuelve tal cual; una ruta se firma contra el bucket privado.
 */
export async function resolveAssetUrls(
  supabase: SupabaseClient,
  values: Array<string | null>,
): Promise<Record<string, string>> {
  const map: Record<string, string> = {}
  const paths: string[] = []

  for (const value of values) {
    if (!value) continue
    if (isExternalAsset(value)) map[value] = value
    else paths.push(value)
  }
  if (paths.length === 0) return map

  const { data, error } = await supabase.storage
    .from(STORE_ASSETS_BUCKET)
    .createSignedUrls([...new Set(paths)], 3600)

  // Una firma que falle no puede tumbar la pantalla: el asset cae al hueco
  // neutral y el resto de la configuración se sigue viendo y guardando.
  if (error) return map
  for (const item of data ?? []) {
    if (item.path && item.signedUrl) map[item.path] = item.signedUrl
  }
  return map
}

/** Vista de backoffice: firma con la sesión del usuario (policy de miembro). */
export async function signOwnAssets(values: Array<string | null>): Promise<Record<string, string>> {
  return resolveAssetUrls(client(), values)
}
