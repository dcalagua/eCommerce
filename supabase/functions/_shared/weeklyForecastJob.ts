/**
 * Puerta HTTP del proceso semanal de previsión (Render). Pura: la base entra
 * como puerto y se prueba sin red.
 *
 * La credencial es `x-ebim-forecast-key`. Vale para UNA tienda y solo para estas
 * cinco acciones. El cuerpo no puede nombrar tienda ni sociedad: si lo hace, 400.
 */
const ACCIONES = new Map<string, readonly string[]>([
  ['ping', []],
  ['start', ['run_id', 'publish', 'code_version']],
  ['dataset', ['run_id']],
  ['finish', ['run_id', 'model_code', 'period_start', 'generated_at', 'rows', 'evaluation']],
  ['fail', ['run_id', 'code', 'message']],
])
const MAX_LARGO = 4_000_000
const CLAVE = /^pf_[a-f0-9]{64}$/

/** Errores de negocio que el proceso puede leer. Cualquier otro es un 503 sin detalle. */
const ESTADO = new Map<string, number>([
  ['CREDENCIAL_INVALIDA', 401],
  ['TRABAJO_DESACTIVADO', 403],
  ['PUBLICACION_NO_AUTORIZADA', 403],
  ['MODULO_NO_CONTRATADO', 403],
  ['TENANT_SUSPENDED', 403],
  ['EJECUCION_NO_ENCONTRADA', 404],
  ['EJECUCION_CERRADA', 409],
  ['DATOS_INVALIDOS', 422],
  ['MODELO_NO_PERMITIDO', 422],
  ['PERIODO_INVALIDO', 422],
  ['SIN_FILAS', 422],
  ['FILAS_INVALIDAS', 422],
])

export type PuertoBase = (
  huella: string,
  accion: string,
  datos: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>

export interface Respuesta {
  status: number
  body: unknown
}

const fallo = (status: number, code: string, message: string): Respuesta => ({
  status,
  body: { error: { code, message } },
})

async function sha256(texto: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function leerObjeto(texto: string): Record<string, unknown> | null {
  try {
    const leido: unknown = JSON.parse(texto)
    return typeof leido === 'object' && leido !== null && !Array.isArray(leido)
      ? (leido as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export async function atender(request: Request, base: PuertoBase): Promise<Respuesta> {
  if (request.method !== 'POST') return fallo(405, 'METODO_NO_PERMITIDO', 'Solo POST')

  const clave = request.headers.get('x-ebim-forecast-key') ?? ''
  if (!CLAVE.test(clave)) return fallo(401, 'CREDENCIAL_INVALIDA', 'Clave ausente o mal formada')

  const texto = await request.text()
  if (texto.length > MAX_LARGO) return fallo(413, 'CUERPO_EXCESIVO', 'El cuerpo es demasiado grande')
  const cuerpo = leerObjeto(texto)
  if (!cuerpo) return fallo(400, 'JSON_INVALIDO', 'Se espera un objeto JSON')

  const { action, ...datos } = cuerpo
  const permitidos = typeof action === 'string' ? ACCIONES.get(action) : undefined
  if (typeof action !== 'string' || !permitidos) {
    return fallo(400, 'ACCION_DESCONOCIDA', 'Acción desconocida')
  }
  const sobra = Object.keys(datos).find((campo) => !permitidos.includes(campo))
  if (sobra) return fallo(400, 'CAMPO_NO_PERMITIDO', `«${sobra.slice(0, 40)}» no se admite`)

  const { data, error } = await base(await sha256(clave), action, datos)
  if (!error) return { status: 200, body: { data } }
  const code = /^([A-Z][A-Z_]+):/.exec(error.message)?.[1] ?? ''
  const status = ESTADO.get(code)
  return status
    ? fallo(status, code, error.message.slice(0, 200))
    : fallo(503, 'SERVICIO_NO_DISPONIBLE', 'La operación no se pudo completar')
}
