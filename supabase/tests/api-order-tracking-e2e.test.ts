// @vitest-environment node
/**
 * 2026-11-29 · P1-3 de la auditoría: `POST /v1/orders/{number}/tracking` de
 * punta a punta, sin QAS ni credenciales reales.
 *
 * `integration-events-complete.test.ts` prueba la RPC `api_order_tracking_add`
 * por separado y `api-gateway.test.ts` el gateway con puertos falsos. Aquí va
 * el RECORRIDO completo, con las piezas reales unidas:
 *   · el gateway (`handleApiRequest`), el mismo módulo que sirve la Edge
 *     Function `api`, con puertos idénticos a `functions/api/index.ts`;
 *   · la base: PGlite con todas las migraciones (`createTestDatabase`);
 *   · credenciales creadas por la misma puerta que el backoffice
 *     (`api_client_create` como owner) y token por `POST /v1/oauth/token`;
 *   · el dispatcher del worker (`dispatchWebhooks`), con puertos idénticos a
 *     `functions/integration-worker/index.ts`, contra un receptor HTTP LOCAL
 *     que verifica la firma.
 *
 * Todo es sintético: tenant de prueba del arnés, pedido «PRUEBA P1-3», guía
 * `PRUEBA-P13-GUIA-0001` y secreto de webhook inventado. El endpoint se
 * registra con un dominio reservado (`example.com`, la tabla exige https
 * público) y el puerto `send` lo dirige a 127.0.0.1: nada sale a la red.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { TENANT_A, asRole, claimsFor, createTestDatabase, vaciarPagosYEntregas } from './harness.ts'
import { handleApiRequest, type GatewayPorts } from '../functions/_shared/api/gateway.ts'
import { sha256Hex } from '../functions/_shared/checkout/request.ts'
import {
  dispatchWebhooks,
  webhookSecretEnvName,
  type DispatcherPorts,
  type OutboxMessage,
  type WebhookTarget,
} from '../functions/_shared/webhooks/dispatcher.ts'
import {
  EVENT_TYPE_HEADER,
  SIGNATURE_HEADER,
  verifyWebhookSignature,
} from '../functions/_shared/webhooks/signature.ts'

type Row = Record<string, unknown>
type Credential = { id: string; client_id: string; secret: string }
type ApiResult = { status: number; body: Row }
type Received = { type: string | null; signed: boolean; body: Row }

const TRACE = { correlationId: 'p13-e2e-correlation', requestId: 'p13-e2e-request-0001' }
const BASE = 'https://proyecto-de-prueba.supabase.co/functions/v1/api'
const LIMA = { address: 'Av. Primavera 120', city: 'Lima', region: 'Lima', postal_code: '15023', country: 'PE' }
const GUIA = 'PRUEBA-P13-GUIA-0001'
const SECRET_REF = 'EBIM_WEBHOOK_SECRET_PRUEBA'
const WEBHOOK_SECRET = 'secreto-sintetico-de-prueba-no-real-0000'
const ENTITLEMENTS = ['ecommerce.integrations.enterprise', 'ecommerce.fulfillment']

let db: PGlite | undefined
let receptor: Server | undefined
let receptorUrl = ''
let store = ''
let shipmentId = ''
let order = { id: '', number: '' }
const creds: Partial<Record<'escritura' | 'lectura', Credential>> = {}
const recibidos: Received[] = []

function base(): PGlite {
  if (!db) throw new Error('El banco de pruebas no está abierto')
  return db
}

async function svc<T = Row>(query: string, params: unknown[] = []): Promise<T[]> {
  return asRole(base(), 'service_role', null, async (tx) => (await tx.query<T>(query, params)).rows)
}

async function asOwner<T = Row>(query: string, params: unknown[] = []): Promise<T[]> {
  return asRole(base(), 'authenticated', claimsFor(TENANT_A), async (tx) => (await tx.query<T>(query, params)).rows)
}

function credential(kind: 'escritura' | 'lectura'): Credential {
  const c = creds[kind]
  if (!c) throw new Error(`Falta la credencial de ${kind}`)
  return c
}

/** `serviceClient().rpc(name, args)` de las Edge Functions, sobre PGlite. */
async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const keys = Object.keys(args)
  const sql = `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`
  const values = keys.map((k) => {
    const v = args[k]
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v
  })
  const [row] = await svc<{ r: unknown }>(sql, values)
  return row?.r
}

/** Los mismos puertos que `supabase/functions/api/index.ts`. */
const gatewayPorts: GatewayPorts = {
  hash: (value) => sha256Hex(value),
  issueToken: async ({ clientId, secret, scopes }) =>
    (await rpc('api_token_issue', { p_client_id: clientId, p_secret: secret, p_scopes: scopes })) as Row,
  authenticate: async (tokenHash, scope) =>
    (await rpc('api_authenticate', { p_token_hash: tokenHash, p_scope: scope })) as Awaited<
      ReturnType<GatewayPorts['authenticate']>
    >,
  rateLimit: async ({ apiClientId, method, route }) =>
    (await rpc('api_rate_limit_hit', { p_api_client_id: apiClientId, p_method: method, p_route: route })) as Awaited<
      ReturnType<GatewayPorts['rateLimit']>
    >,
  completeRequest: async (requestId, status) => {
    await rpc('api_request_complete', { p_request_id: requestId, p_status: status })
  },
  idempotencyBegin: async ({ apiClientId, key, requestHash }) =>
    (await rpc('api_idempotency_begin', {
      p_api_client_id: apiClientId,
      p_key: key,
      p_request_hash: requestHash,
    })) as Awaited<ReturnType<GatewayPorts['idempotencyBegin']>>,
  idempotencyFinish: async ({ apiClientId, key, status, response }) => {
    await rpc('api_idempotency_finish', {
      p_api_client_id: apiClientId,
      p_key: key,
      p_status: status,
      p_response: response,
    })
  },
  callResource: (name, args) => rpc(name, args),
}

async function api(method: string, path: string, opts: { token?: string; body?: unknown; key?: string } = {}): Promise<ApiResult> {
  const headers: Record<string, string> = {}
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`
  if (opts.key) headers['Idempotency-Key'] = opts.key
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  const request = new Request(BASE + path, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const result = await handleApiRequest(request, gatewayPorts, TRACE)
  return { status: result.status, body: result.body as Row }
}

function tokenRequest(c: Credential): Promise<ApiResult> {
  return api('POST', '/v1/oauth/token', {
    body: { grant_type: 'client_credentials', client_id: c.client_id, client_secret: c.secret },
  })
}

async function token(c: Credential): Promise<string> {
  const res = await tokenRequest(c)
  expect(res.status, JSON.stringify(res.body)).toBe(200)
  return String(res.body.access_token)
}

function errorCode(res: ApiResult): unknown {
  return (res.body.error as Row | undefined)?.code
}

async function trackingEvents(): Promise<Row[]> {
  return svc(
    `select external_event_id, status::text as status, shipment_id
       from public.tracking_events where shipment_id = $1
      order by occurred_at, external_event_id`,
    [shipmentId],
  )
}

/** «Desactivar» del backoffice (`setApiClientActive`): is_active = false como owner. */
async function revoke(c: Credential): Promise<void> {
  await asOwner(`update public.api_clients set is_active = false where id = $1`, [c.id])
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => (raw += chunk))
    req.on('end', () => resolve(raw))
    req.on('error', reject)
  })
}

async function startReceiver(): Promise<void> {
  receptor = createServer((req, res) => {
    void (async () => {
      const raw = await readBody(req)
      const signature = req.headers[SIGNATURE_HEADER]
      const type = req.headers[EVENT_TYPE_HEADER]
      const signed = await verifyWebhookSignature({
        secret: WEBHOOK_SECRET,
        header: typeof signature === 'string' ? signature : null,
        rawBody: raw,
      })
      recibidos.push({ type: typeof type === 'string' ? type : null, signed, body: JSON.parse(raw || '{}') as Row })
      res.writeHead(signed ? 204 : 401).end()
    })().catch(() => res.writeHead(500).end())
  })
  const server = receptor
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  receptorUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/erp`
}

async function seed(): Promise<void> {
  await svc(`select public.bootstrap_tenant($1, $2, $3, $3, $4, $5, $6, 'Tienda', 'PEN')`, [
    TENANT_A.organizationId,
    TENANT_A.companyId,
    TENANT_A.slug,
    TENANT_A.adminEmail,
    TENANT_A.ownerId,
    TENANT_A.storeSlug,
  ])
  const [row] = await svc<{ id: string }>(`select id from public.stores where slug = $1`, [TENANT_A.storeSlug])
  store = String(row?.id)
  await svc(`update public.stores set status = 'active' where id = $1`, [store])
  await vaciarPagosYEntregas(base(), [store])
  await svc(`select public.sync_platform_context($1, $2, true, $3, 'hub'::public.entitlement_source, null)`, [
    TENANT_A.organizationId,
    TENANT_A.companyId,
    ENTITLEMENTS,
  ])

  const S = [TENANT_A.organizationId, TENANT_A.companyId, store]
  const [product] = await svc<{ id: string }>(
    `insert into public.products
       (organization_id, company_id, store_id, sku, slug, name, price, currency, stock, status, published_at, shipping_weight)
     values ($1, $2, $3, 'PRUEBA-P13', 'prueba-p13', 'Producto de prueba P1-3', 100.00, 'PEN', 500, 'published', now(), 1.000)
     returning id`,
    S,
  )
  const [zona] = await svc<{ id: string }>(
    `insert into public.delivery_zones (organization_id, company_id, store_id, code, name, country, regions, postal_prefixes)
     values ($1, $2, $3, 'lima', 'Lima', 'PE', array['Lima'], array['150']) returning id`,
    S,
  )
  const [metodo] = await svc<{ id: string }>(
    `insert into public.delivery_methods
       (organization_id, company_id, store_id, code, strategy, display_name, lead_time_min_days, lead_time_max_days, is_active)
     values ($1, $2, $3, 'estandar', 'ship', 'Envio estandar', 1, 3, true) returning id`,
    S,
  )
  await svc(
    `insert into public.delivery_rates
       (organization_id, company_id, store_id, delivery_method_id, zone_id, currency, base_amount, free_over_subtotal)
     values ($1, $2, $3, $4, $5, 'PEN', 15.00, 500.00)`,
    [...S, metodo?.id, zona?.id],
  )

  // Las dos credenciales, por la misma puerta que el backoffice.
  for (const [kind, scopes] of [
    ['escritura', ['order.read', 'order.update']],
    ['lectura', ['order.read']],
  ] as const) {
    const [created] = await asOwner<{ d: { id: string; client_id: string; client_secret: string } }>(
      `select public.api_client_create($1, $2) as d`,
      [`prueba-p13-${kind}`, scopes],
    )
    creds[kind] = { id: String(created?.d.id), client_id: String(created?.d.client_id), secret: String(created?.d.client_secret) }
  }

  // El receptor ERP de prueba, suscrito a pedidos y envíos.
  const [endpoint] = await asOwner<{ id: string }>(
    `insert into public.webhook_endpoints (name, url, secret_ref, organization_id, company_id)
     values ('erp-prueba-local', 'https://erp-prueba.example.com/hooks', $3, $1, $2) returning id`,
    [TENANT_A.organizationId, TENANT_A.companyId, SECRET_REF],
  )
  for (const eventType of ['order.*', 'shipment.*']) {
    await asOwner(
      `insert into public.webhook_subscriptions (organization_id, company_id, endpoint_id, event_type) values ($1, $2, $3, $4)`,
      [TENANT_A.organizationId, TENANT_A.companyId, endpoint?.id, eventType],
    )
  }

  // El pedido SINTÉTICO, marcado como prueba en nombre, notas y correo.
  const [placed] = await svc<{ r: { order_id: string; order_number: string } }>(
    `select public.create_order_for_slug($1, $2, $3::jsonb, 'PRUEBA P1-3 (sintetico)', '+51999999999', $4::jsonb,
       'PRUEBA P1-3: pedido sintetico, no procesar', null, 'storefront', null, null, null, null, $5::jsonb) as r`,
    [
      TENANT_A.storeSlug,
      'prueba.p13@correo.test',
      JSON.stringify([{ product_id: product?.id, quantity: 1 }]),
      JSON.stringify(LIMA),
      JSON.stringify({ method_code: 'estandar' }),
    ],
  )
  order = { id: String(placed?.r.order_id), number: String(placed?.r.order_number) }

  // La guía, por la ruta que ya existía: POST /v1/orders/{number}/status.
  const status = await api('POST', `/v1/orders/${order.number}/status`, {
    token: await token(credential('escritura')),
    key: 'prueba-p13-status-0001',
    body: { shipment: { tracking_number: GUIA, carrier: 'courier-local' } },
  })
  expect(status.status, JSON.stringify(status.body)).toBe(200)
  const [shipment] = await svc<{ id: string }>(`select id from public.shipments where tracking_number = $1`, [GUIA])
  shipmentId = String(shipment?.id)
}

beforeAll(async () => {
  await startReceiver()
  db = await createTestDatabase()
  await seed()
}, 240_000)

// Limpieza aunque falle una aserción o la preparación: credenciales
// revocadas, base cerrada y receptor apagado, cada paso por su cuenta. Un
// fallo al revocar no se traga: se reporta DESPUÉS de cerrar todo lo demás.
afterAll(async () => {
  const errors: unknown[] = []
  try {
    for (const c of Object.values(creds)) {
      if (!c || !db) continue
      try {
        await revoke(c)
      } catch (error) {
        errors.push(error)
      }
    }
  } finally {
    try {
      await db?.close()
    } finally {
      const server = receptor
      if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, 'No se pudieron revocar las credenciales temporales del test')
  }
})

/** Los mismos puertos que `supabase/functions/integration-worker/index.ts`. */
function dispatcherPorts(): DispatcherPorts {
  const envName = webhookSecretEnvName(TENANT_A.companyId, SECRET_REF)
  return {
    // `integration_claim` devuelve SETOF integration_outbox.
    claim: async (provider, worker, limit) =>
      svc<OutboxMessage>(`select * from public.integration_claim($1, $2, $3)`, [provider, worker, limit]),
    resolveTarget: async (targetId) => {
      const [e] = await svc<WebhookTarget & { is_active: boolean }>(
        `select id, name, url, api_version, secret_ref, is_active from public.webhook_endpoints where id = $1`,
        [targetId],
      )
      return e && e.is_active === true ? e : null
    },
    resolveSecret: (name) => (name === envName ? WEBHOOK_SECRET : null),
    // La URL registrada es pública (la tabla lo exige); la prueba entrega en local.
    send: async ({ body, headers, timeoutMs }) => {
      const r = await fetch(receptorUrl, {
        method: 'POST',
        body,
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
      })
      await r.body?.cancel()
      return { status: r.status }
    },
    succeed: async (id, latencyMs, statusCode) => {
      await rpc('integration_succeed', { p_outbox_id: id, p_latency_ms: latencyMs, p_status_code: statusCode })
    },
    fail: async (id, message, statusCode) => {
      await rpc('integration_fail', { p_outbox_id: id, p_error: message, p_status_code: statusCode })
    },
    now: () => Date.now(),
  }
}

describe('POST /v1/orders/{number}/tracking de punta a punta (gateway + base + worker)', () => {
  // Ningún caso depende de otro: cada uno mide antes y después lo que toca, y
  // la revocación usa su propia credencial (las compartidas las revoca afterAll).
  it('premisa: el pedido sintético tiene un solo envío, el de la guía', async () => {
    const shipments = await svc<{ id: string; tracking_number: string }>(
      `select s.id, s.tracking_number from public.shipments s
         join public.fulfillments f on f.id = s.fulfillment_id where f.order_id = $1`,
      [order.id],
    )
    expect(shipments).toEqual([{ id: shipmentId, tracking_number: GUIA }])
  })

  it('con solo order.read se rechaza por permiso y no se guarda nada', async () => {
    const [before] = await svc(`select state::text as state, updated_at from public.shipments where id = $1`, [shipmentId])
    const eventsBefore = await trackingEvents()
    const res = await api('POST', `/v1/orders/${order.number}/tracking`, {
      token: await token(credential('lectura')),
      key: 'prueba-p13-track-ro-0001',
      body: { tracking_number: GUIA, events: [{ id: 'p13-ev-ro', status: 'delivered' }] },
    })
    expect(res.status).toBe(403)
    expect(errorCode(res)).toBe('SCOPE_INSUFICIENTE')
    expect(await trackingEvents()).toEqual(eventsBefore)
    expect(eventsBefore.some((e) => e.external_event_id === 'api:p13-ev-ro')).toBe(false)
    const [after] = await svc(`select state::text as state, updated_at from public.shipments where id = $1`, [shipmentId])
    expect(after).toEqual(before)
  })

  // Un solo caso, en orden: lo que entrega el worker es lo que registró la API.
  it('con order.update: registra en el envío correcto, no duplica y el worker lo entrega firmado una vez', async () => {
    const tk = await token(credential('escritura'))
    const body = { tracking_number: GUIA, events: [{ id: 'p13-ev-001', status: 'out_for_delivery', location: 'Lima' }] }

    const first = await api('POST', `/v1/orders/${order.number}/tracking`, { token: tk, key: 'prueba-p13-track-0001', body })
    expect(first.status, JSON.stringify(first.body)).toBe(200)
    expect(first.body.tracking).toMatchObject({ accepted: 1, duplicated: 0, shipment_id: shipmentId })

    // Misma Idempotency-Key: la API devuelve la MISMA respuesta y no vuelve a ejecutar.
    const replay = await api('POST', `/v1/orders/${order.number}/tracking`, { token: tk, key: 'prueba-p13-track-0001', body })
    expect(replay.status).toBe(200)
    expect(replay.body).toEqual(first.body)

    // Otra Idempotency-Key, mismo id de evento: lo deduplica el dominio.
    const again = await api('POST', `/v1/orders/${order.number}/tracking`, { token: tk, key: 'prueba-p13-track-0002', body })
    expect(again.status).toBe(200)
    expect(again.body.tracking).toMatchObject({ accepted: 0, duplicated: 1, shipment_id: shipmentId })

    expect(await trackingEvents()).toEqual([
      { external_event_id: 'api:p13-ev-001', status: 'out_for_delivery', shipment_id: shipmentId },
    ])
    const [shipment] = await svc(`select state::text as state from public.shipments where id = $1`, [shipmentId])
    expect(shipment?.state).toBe('out_for_delivery')

    // El worker: todo lo encolado sale firmado, y el seguimiento sale UNA vez.
    const report = await dispatchWebhooks(dispatcherPorts(), { worker: 'p13-e2e', batchSize: 50 })
    expect(report.failed).toBe(0)
    expect(report.claimed).toBeGreaterThan(0)
    expect(report.delivered).toBe(report.claimed)
    expect(recibidos.length).toBe(report.delivered)
    expect(recibidos.every((r) => r.signed)).toBe(true)

    const tracking = recibidos.filter((r) => r.type === 'shipment.updated')
    expect(tracking).toHaveLength(1)
    expect((tracking[0]?.body.data as Row | undefined)?.tracking_number).toBe(GUIA)
    expect(JSON.stringify(tracking[0]?.body)).toContain(shipmentId)

    // Entregado queda cerrado: la cola lo marca succeeded y un segundo despacho no reclama nada.
    const pending = await svc(
      `select o.status::text as status from public.integration_outbox o
        where o.provider_code = 'webhook' and o.payload ->> 'event_type' = 'shipment.updated'
          and o.payload #>> '{aggregate,id}' = $1`,
      [shipmentId],
    )
    expect(pending.map((r) => r.status)).toEqual(['succeeded'])
    const second = await dispatchWebhooks(dispatcherPorts(), { worker: 'p13-e2e-2', batchSize: 50 })
    expect(second.claimed).toBe(0)
    expect(recibidos.filter((r) => r.type === 'shipment.updated')).toHaveLength(1)
  })

  it('GET /v1/orders/{number} responde con una credencial válida y enseña el envío con su guía', async () => {
    const res = await api('GET', `/v1/orders/${order.number}`, { token: await token(credential('lectura')) })
    expect(res.status).toBe(200)
    expect(res.body.number).toBe(order.number)
    const fulfillments = (res.body.fulfillments as Row[] | undefined) ?? []
    const shipments = fulfillments.flatMap((f) => (f.shipments as Row[] | undefined) ?? [])
    expect(shipments.map((sh) => sh.tracking_number)).toEqual([GUIA])
  })

  it('una credencial revocada deja de obtener token', async () => {
    // Su propia credencial: así no depende de cuándo corran los demás casos.
    const [created] = await asOwner<{ d: { id: string; client_id: string; client_secret: string } }>(
      `select public.api_client_create($1, $2) as d`,
      ['prueba-p13-revocar', ['order.read']],
    )
    const own: Credential = {
      id: String(created?.d.id),
      client_id: String(created?.d.client_id),
      secret: String(created?.d.client_secret),
    }
    try {
      expect((await tokenRequest(own)).status).toBe(200)
      await revoke(own)
      const res = await tokenRequest(own)
      expect(res.status).toBe(401)
      expect(errorCode(res)).toBe('CREDENCIAL_INVALIDA')
    } finally {
      await revoke(own)
    }
  })
})
