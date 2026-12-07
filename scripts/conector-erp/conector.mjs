#!/usr/bin/env node
/**
 * Conector de escritorio ERP ↔ eCommerce. Corre en una PC del comercio (Node 20+)
 * y solo hace conexiones de SALIDA: no hay que abrir el ERP a internet.
 *
 *   entrada/productos*.csv  → productos      entrada/stock*.csv → saldos
 *   entrada/precios-<lista>*.csv → precios   salida/pedidos-*.csv ← pedidos nuevos
 *
 * Uso: node conector.mjs [--simular] [--carpeta C:\conector]
 */
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chunks, decode, idempotencyKey, ordersToCsv, parseCsv, toPrice, toProduct, toStock } from './lib.mjs'

const args = process.argv.slice(2)
const dryRun = args.includes('--simular')
const base = resolve(args.includes('--carpeta') ? (args[args.indexOf('--carpeta') + 1] ?? '.') : '.')

const config = {
  url: (process.env.ECOMMERCE_API_URL ?? '').replace(/\/+$/, ''),
  clientId: process.env.ECOMMERCE_CLIENT_ID ?? '',
  secret: process.env.ECOMMERCE_CLIENT_SECRET ?? '',
  store: process.env.ECOMMERCE_STORE ?? '',
}

/** Qué archivo va a qué ruta. Los topes son los de la API. */
function plan(name) {
  if (/^productos.*\.csv$/i.test(name)) {
    return { path: '/v1/catalog/products:batch', key: 'products', size: 500, map: (row) => toProduct(row, config.store) }
  }
  if (/^stock.*\.csv$/i.test(name)) return { path: '/v1/stock:batch', key: 'items', size: 2000, map: toStock }
  const list = /^precios-([a-z0-9][a-z0-9_]*).*\.csv$/i.exec(name)?.[1]
  if (list) {
    const path = `/v1/price-lists/${encodeURIComponent(list)}/items:batch?store=${encodeURIComponent(config.store)}`
    return { path, key: 'items', size: 2000, map: toPrice }
  }
  return null
}

async function call(path, options = {}, attempt = 1) {
  const response = await fetch(config.url + path, { ...options, signal: AbortSignal.timeout(120_000) }).catch((error) => {
    if (attempt >= 4) throw error
    return null
  })
  // Cupo, caída o corte de red: se espera y se repite con la MISMA clave.
  if (!response || response.status === 429 || response.status >= 500) {
    if (attempt >= 4) throw new Error(`La tienda no responde (${response?.status ?? 'sin conexión'})`)
    await new Promise((done) => setTimeout(done, attempt * 5000))
    return call(path, options, attempt + 1)
  }
  return { status: response.status, body: await response.json().catch(() => ({})) }
}

async function login() {
  const { status, body } = await call('/v1/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: config.clientId, client_secret: config.secret }),
  })
  if (status !== 200 || !body.access_token) throw new Error(`No se pudo iniciar sesión: ${body.error?.message ?? status}`)
  return { authorization: `Bearer ${body.access_token}`, 'content-type': 'application/json' }
}

async function upload(file, name, work, headers) {
  const { mtimeMs } = await stat(file)
  const rows = parseCsv(decode(await readFile(file))).map(work.map)
  if (rows.length === 0) throw new Error('El archivo no tiene filas')
  const parts = chunks(rows, work.size)
  // Cada lote es todo o nada; se simulan TODOS antes de escribir el primero.
  for (const simulate of dryRun ? [true] : [true, false]) {
    for (const [index, part] of parts.entries()) {
      const payload = { [work.key]: part }
      const path = simulate ? `${work.path}${work.path.includes('?') ? '&' : '?'}dry_run=true` : work.path
      const { status, body } = await call(path, {
        method: 'POST',
        headers: { ...headers, 'idempotency-key': idempotencyKey(`${simulate}|${name}`, mtimeMs, index, payload) },
        body: JSON.stringify(payload),
      })
      const failed = [...(body.rows ?? []), ...(body.items ?? [])].filter((row) => /error|reject/i.test(String(row.status)))
      if (status >= 300 || failed.length > 0) {
        throw new Error(
          [body.error?.message ?? `Lote ${index + 1} rechazado (${status})`, JSON.stringify(failed.length ? failed : body, null, 2)].join('\n'),
        )
      }
    }
  }
  return rows.length
}

async function downloadOrders(headers) {
  const stateFile = join(base, 'estado.json')
  const state = JSON.parse(await readFile(stateFile, 'utf8').catch(() => '{}'))
  const orders = []
  let cursor = null
  let serverTime = null
  do {
    const query = new URLSearchParams({ limit: '200', store: config.store })
    if (state.updated_since) query.set('updated_since', state.updated_since)
    if (cursor) query.set('cursor', cursor)
    const { status, body } = await call(`/v1/orders?${query}`, { headers })
    if (status !== 200) throw new Error(`No se pudieron leer los pedidos: ${body.error?.message ?? status}`)
    orders.push(...(body.data ?? body.orders ?? []))
    // La marca de la PRIMERA página: lo que cambie mientras se pagina entra en la próxima.
    serverTime ??= body.server_time ?? null
    cursor = body.next_cursor ?? null
  } while (cursor)
  if (orders.length > 0) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    await writeFile(join(base, 'salida', `pedidos-${stamp}.csv`), ordersToCsv(orders))
  }
  if (serverTime && !dryRun) await writeFile(stateFile, JSON.stringify({ updated_since: serverTime }))
  return orders.length
}

async function main() {
  const missing = Object.entries(config).filter(([, value]) => !value).map(([key]) => key)
  if (missing.length > 0) throw new Error(`Falta configurar: ${missing.join(', ')} (ver LEEME.md)`)
  // El secreto viaja en la petición: nunca sin cifrar.
  if (!config.url.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(config.url)) {
    throw new Error('ECOMMERCE_API_URL debe empezar con https://')
  }
  for (const dir of ['entrada', 'procesados', 'errores', 'salida']) await mkdir(join(base, dir), { recursive: true })

  const headers = await login()
  let failures = 0
  const order = (name) => (/^productos/i.test(name) ? 0 : 1)
  const names = (await readdir(join(base, 'entrada'))).sort((a, b) => order(a) - order(b) || a.localeCompare(b))
  for (const name of names) {
    const work = plan(name)
    if (!work) continue
    const file = join(base, 'entrada', name)
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    try {
      const total = await upload(file, name, work, headers)
      console.log(`${name}: ${total} filas ${dryRun ? 'correctas (simulación)' : 'cargadas'}`)
      if (!dryRun) await rename(file, join(base, 'procesados', `${stamp}-${name}`))
    } catch (error) {
      failures++
      console.error(`${name}: ${error.message}`)
      await writeFile(join(base, 'errores', `${stamp}-${name}.txt`), error.message)
      // Se queda en `entrada` si la red falló; si los datos están mal, se aparta.
      if (!dryRun && !/no responde|fetch failed/i.test(error.message)) {
        await rename(file, join(base, 'errores', `${stamp}-${name}`))
      }
    }
  }
  console.log(`Pedidos nuevos o modificados: ${await downloadOrders(headers)}`)
  if (failures > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
