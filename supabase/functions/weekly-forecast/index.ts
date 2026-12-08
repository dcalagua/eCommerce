/**
 * `weekly-forecast` — la usa SOLO el proceso semanal de previsión (Render), nunca
 * un navegador. Guía: docs/operacion/PREVISION_RENDER.md
 *
 * `verify_jwt = false` porque no hay usuario: autentica la clave de la tienda.
 * Sin CORS a propósito.
 */
import { serviceClient } from '../_runtime/clients.ts'
import { resolveTrace, traceHeaders } from '../_shared/observability/index.ts'
import { edgeSecurityHeaders } from '../_shared/securityHeaders.ts'
import { atender, type Respuesta } from '../_shared/weeklyForecastJob.ts'

Deno.serve(async (request: Request): Promise<Response> => {
  const trace = resolveTrace(request)
  let r: Respuesta
  try {
    r = await atender(request, async (huella, accion, datos) => {
      const { data, error } = await serviceClient(trace).rpc('weekly_forecast_job', {
        p_key_hash: huella,
        p_action: accion,
        p_payload: datos,
      })
      if (error) {
        console.error('[weekly-forecast]', {
          correlation_id: trace.correlationId,
          action: accion,
          code: error.code,
        })
      }
      return { data: data as unknown, error }
    })
  } catch (error) {
    console.error('[weekly-forecast]', {
      correlation_id: trace.correlationId,
      name: error instanceof Error ? error.name : 'Error',
    })
    r = {
      status: 503,
      body: { error: { code: 'SERVICIO_NO_DISPONIBLE', message: 'La operación no se pudo completar' } },
    }
  }
  return new Response(JSON.stringify(r.body), {
    status: r.status,
    headers: {
      ...edgeSecurityHeaders(),
      ...traceHeaders(trace),
      'Content-Type': 'application/json; charset=utf-8',
    },
  })
})
