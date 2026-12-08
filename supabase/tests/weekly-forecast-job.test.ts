// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { MODELO_CANDIDATO, MODELO_REFERENCIA, prever, type Dataset } from '../../scripts/prevision/nucleo'
import { sqlMuestra } from '../../scripts/prevision/muestra'
import { atender } from '../functions/_shared/weeklyForecastJob'
import { asRole, claimsFor, createTestDatabase, expectFailure, TENANT_A, TENANT_B } from './harness'

/** La puerta del proceso semanal programado: HTTP → Edge Function → Postgres real. */

type Json = Record<string, unknown>
const CLAVE_A = `pf_${'a'.repeat(64)}`
const CLAVE_B = `pf_${'b'.repeat(64)}`
const ORDERS = '0a000000-0000-4000-8000-00000000fb01'
const CATALOG = '0a000000-0000-4000-8000-00000000fb02'

let db: PGlite
let STORE_A = ''
let STORE_B = ''

const q = async <T = Json>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows

/** Una petición como la de Render. */
async function pedir(action: string, datos: Json = {}, clave = CLAVE_A) {
  const r = await atender(
    new Request('https://x/functions/v1/weekly-forecast', {
      method: 'POST', headers: { 'x-ebim-forecast-key': clave }, body: JSON.stringify({ action, ...datos }),
    }),
    (huella, accion, cuerpo) =>
      asRole(db, 'service_role', null, async () => {
        try {
          const [fila] = await q<{ r: unknown }>(`select public.weekly_forecast_job($1, $2, $3::jsonb) as r`,
            [huella, accion, JSON.stringify(cuerpo)])
          return { data: fila!.r, error: null }
        } catch (e) {
          return { data: null, error: { message: (e as Error).message } }
        }
      }),
  )
  const { data, error } = r.body as { data?: Json; error?: { code: string } }
  return { status: r.status, data: data as Json, code: error?.code }
}

const modo = (mode: string, origen = 'synthetic') =>
  q(`update public.weekly_forecast_jobs set mode = $1, data_origin = $2 where store_id = $3`, [mode, origen, STORE_A])
const previsiones = () =>
  q<{ model_code: string; forecast_quantity: string; product_id: string }>(
    `select product_id, model_code, forecast_quantity::text from public.demand_forecasts order by 1, 2`)
const ejecucion = async (id: string) => (await q(`select * from public.weekly_forecast_runs where id = $1`, [id]))[0]!

async function abrir(publish = true) {
  const run_id = randomUUID()
  expect(await pedir('start', { run_id, publish, code_version: 'abc' })).toMatchObject({ status: 200 })
  const ds = (await pedir('dataset', { run_id })).data as unknown as Dataset
  return { run_id, ds }
}
const cierre = (run_id: string, ds: Dataset, modelo = MODELO_REFERENCIA, extra: Json = {}) => ({
  run_id, model_code: modelo, period_start: ds.today, generated_at: ds.generated_at,
  rows: prever(ds, modelo), evaluation: { decision: 'recopilar_datos' }, ...extra,
})

beforeAll(async () => {
  db = await createTestDatabase()
  for (const t of [TENANT_A, TENANT_B]) {
    await q(`select public.bootstrap_tenant($1, $2, $3, $4, $5, $6, $7, 'Tienda', 'PEN')`, [
      t.organizationId, t.companyId, t.slug, t.slug, t.adminEmail, t.ownerId, t.storeSlug])
    await q(
      `insert into public.tenant_entitlements (organization_id, company_id, entitlement_code, is_active, source)
       values ($1, $2, 'ecommerce.planning.demand', true, 'hub')
       on conflict (organization_id, company_id, entitlement_code) do update set is_active = true`,
      [t.organizationId, t.companyId])
  }
  const id = async (slug: string) => (await q<{ id: string }>(`select id from public.stores where slug = $1`, [slug]))[0]!.id
  STORE_A = await id(TENANT_A.storeSlug)
  STORE_B = await id(TENANT_B.storeSlug)
  await q(
    `insert into public.tenant_members (organization_id, company_id, user_id, email, role)
     values ($1, $2, $3, 'p@tenant-a.com', 'orders'), ($1, $2, $4, 'c@tenant-a.com', 'catalog')`,
    [TENANT_A.organizationId, TENANT_A.companyId, ORDERS, CATALOG])
  const hoy = (await q<{ d: string }>(`select ((now() at time zone 'UTC')::date)::text as d`))[0]!.d
  await db.exec(sqlMuestra({ organizationId: TENANT_A.organizationId, companyId: TENANT_A.companyId, storeId: STORE_A }, hoy))
  for (const [t, store, clave] of [[TENANT_A, STORE_A, CLAVE_A], [TENANT_B, STORE_B, CLAVE_B]] as const) {
    await q(
      `insert into public.weekly_forecast_jobs (organization_id, company_id, store_id, mode, key_hash) values ($1, $2, $3, 'publish', $4)`,
      [t.organizationId, t.companyId, store, createHash('sha256').update(clave).digest('hex')])
  }
})
afterAll(() => db?.close())
beforeEach(async () => {
  await q(`delete from public.demand_forecasts`)
  await q(`delete from public.weekly_forecast_runs`)
  await modo('publish')
})

describe('credencial', () => {
  it('una clave desconocida, ausente o mal formada no entra', async () => {
    expect(await pedir('ping', {}, `pf_${'c'.repeat(64)}`)).toMatchObject({ status: 401, code: 'CREDENCIAL_INVALIDA' })
    for (const mala of ['', 'pf_x', CLAVE_A.toUpperCase()]) expect((await pedir('ping', {}, mala)).status).toBe(401)
  })

  it('cada clave solo conoce su tienda', async () => {
    expect((await pedir('ping')).data).toMatchObject({ store: TENANT_A.storeSlug })
    expect((await pedir('ping', {}, CLAVE_B)).data).toMatchObject({ store: TENANT_B.storeSlug })
    const { run_id, ds } = await abrir()
    expect(ds.store.id).toBe(STORE_A)
    expect(ds.sales.length).toBeGreaterThan(0)
    // Con la ejecución de A en la mano, la clave de B no lee, no cierra ni la estropea.
    for (const [accion, datos] of [['start', { run_id }], ['dataset', { run_id }], ['finish', cierre(run_id, ds)], ['fail', { run_id }]] as const) {
      expect(await pedir(accion, datos, CLAVE_B)).toMatchObject({ status: 404, code: 'EJECUCION_NO_ENCONTRADA' })
    }
    expect((await ejecucion(run_id)).status).toBe('running')
    const deB = randomUUID()
    await pedir('start', { run_id: deB, publish: true }, CLAVE_B)
    expect(((await pedir('dataset', { run_id: deB }, CLAVE_B)).data as unknown as Dataset).sales).toEqual([])
    // Ni publicando productos de A con la clave de B.
    const dsB = (await pedir('dataset', { run_id: deB }, CLAVE_B)).data as unknown as Dataset
    expect(await pedir('finish', cierre(deB, dsB, MODELO_REFERENCIA, { rows: prever(ds, MODELO_REFERENCIA) }), CLAVE_B))
      .toMatchObject({ status: 422, code: 'FILAS_INVALIDAS' })
  })

  it.each(['store_id', 'organization_id', 'company_id', 'p_store_id'])('rechaza %s en el cuerpo', async (campo) => {
    expect(await pedir('start', { run_id: randomUUID(), [campo]: STORE_B })).toMatchObject({ status: 400, code: 'CAMPO_NO_PERMITIDO' })
  })

  it('una acción desconocida, o heredada de Object, no pasa', async () => {
    for (const a of ['borrar', 'constructor', '__proto__', '']) expect((await pedir(a)).status).toBe(400)
  })

  it('un error interno no cuenta nada por dentro', async () => {
    const r = await atender(
      new Request('https://x', { method: 'POST', headers: { 'x-ebim-forecast-key': CLAVE_A }, body: '{"action":"ping"}' }),
      async () => ({ data: null, error: { message: 'relation "secreta" does not exist' } }))
    expect(r.status).toBe(503)
    expect(JSON.stringify(r)).not.toContain('secreta')
  })

  it('los navegadores no pueden llamar a la función ni tocar las tablas', async () => {
    for (const rol of ['anon', 'authenticated'] as const) {
      for (const sql of [
        `select public.weekly_forecast_job('x', 'ping', '{}')`,
        `select key_hash from public.weekly_forecast_jobs`,
        `update public.weekly_forecast_jobs set mode = 'publish'`,
        `delete from public.weekly_forecast_runs`,
      ]) {
        expect(await expectFailure(() => asRole(db, rol, rol === 'anon' ? null : claimsFor(TENANT_A), () => q(sql))))
          .toMatch(/permission denied/)
      }
    }
  })
})

describe('habilitación', () => {
  it('apagada no lee nada', async () => {
    await modo('off')
    expect(await pedir('start', { run_id: randomUUID() })).toMatchObject({ status: 403, code: 'TRABAJO_DESACTIVADO' })
  })

  it('en simulación calcula, registra y no publica', async () => {
    await modo('simulate')
    expect(await pedir('start', { run_id: randomUUID(), publish: true })).toMatchObject({ status: 403, code: 'PUBLICACION_NO_AUTORIZADA' })
    const { run_id, ds } = await abrir(false)
    const r = await pedir('finish', cierre(run_id, ds))
    expect(r.data).toMatchObject({ status: 'simulated', result: { dry_run: true } })
    expect(await previsiones()).toEqual([])
  })

  it('apagar la publicación a mitad de una corrida la detiene', async () => {
    const { run_id, ds } = await abrir()
    await modo('simulate')
    expect((await pedir('finish', cierre(run_id, ds))).code).toBe('PUBLICACION_NO_AUTORIZADA')
    expect(await previsiones()).toEqual([])
  })

  it('sin el módulo contratado, nada', async () => {
    const cambiar = (v: boolean) => q(
      `update public.tenant_entitlements set is_active = $1 where organization_id = $2 and entitlement_code = 'ecommerce.planning.demand'`,
      [v, TENANT_A.organizationId])
    await cambiar(false)
    try {
      expect((await pedir('ping')).code).toBe('MODULO_NO_CONTRATADO')
    } finally {
      await cambiar(true)
    }
  })
})

describe('publicación', () => {
  it('guarda cada cifra con su método y deja registro', async () => {
    const { run_id, ds } = await abrir()
    const datos = cierre(run_id, ds)
    expect((await pedir('finish', datos)).data).toMatchObject({ status: 'published', result: { inserted: datos.rows.length } })
    const filas = await previsiones()
    expect(filas).toHaveLength(datos.rows.length)
    expect(new Set(filas.map((f) => f.model_code))).toEqual(new Set([MODELO_REFERENCIA]))
    expect(await ejecucion(run_id)).toMatchObject({
      status: 'published', model_code: MODELO_REFERENCIA, products: filas.length, code_version: 'abc',
      organization_id: TENANT_A.organizationId, company_id: TENANT_A.companyId, evaluation: { decision: 'recopilar_datos' },
    })
  })

  it('repetir la llamada o la corrida entera no duplica', async () => {
    const { run_id, ds } = await abrir()
    const primera = await pedir('finish', cierre(run_id, ds))
    expect(await pedir('finish', cierre(run_id, ds))).toEqual(primera)
    const antes = await previsiones()
    const otra = await abrir()
    expect((await pedir('finish', cierre(otra.run_id, otra.ds))).data).toMatchObject({ status: 'published', result: { inserted: 0 } })
    expect(await previsiones()).toEqual(antes)
    expect(await q(`select 1 from public.weekly_forecast_runs`)).toHaveLength(2)
  })

  it('cambiar de método en la misma semana reemplaza, no duplica', async () => {
    await modo('publish', 'real')
    const a = await abrir()
    await pedir('finish', cierre(a.run_id, a.ds, MODELO_REFERENCIA))
    const b = await abrir()
    expect((await pedir('finish', cierre(b.run_id, b.ds, MODELO_CANDIDATO))).status).toBe(200)
    expect(new Set((await previsiones()).map((f) => f.model_code))).toEqual(new Set([MODELO_CANDIDATO]))
    expect(await previsiones()).toHaveLength(prever(a.ds, MODELO_REFERENCIA).length)
  })

  it('una corrida más vieja no pisa a la nueva, aunque use otro método', async () => {
    await modo('publish', 'real')
    const vieja = await abrir()
    const nueva = await abrir()
    await pedir('finish', cierre(nueva.run_id, nueva.ds, MODELO_CANDIDATO))
    const antes = await previsiones()
    expect((await pedir('finish', cierre(vieja.run_id, vieja.ds, MODELO_REFERENCIA))).data).toMatchObject({ status: 'skipped' })
    expect(await previsiones()).toEqual(antes)
  })

  it('con datos sintéticos solo se admite la referencia', async () => {
    const { run_id, ds } = await abrir()
    for (const modelo of [MODELO_CANDIDATO, 'weekly_otro_v1', 'naive_v1', null]) {
      expect(await pedir('finish', cierre(run_id, ds, MODELO_REFERENCIA, { model_code: modelo })))
        .toMatchObject({ status: 422, code: 'MODELO_NO_PERMITIDO' })
    }
  })

  it('cualquier fallo conserva la previsión anterior', async () => {
    const buena = await abrir()
    await pedir('finish', cierre(buena.run_id, buena.ds))
    const antes = await previsiones()
    const { run_id, ds } = await abrir()
    const filas = prever(ds, MODELO_REFERENCIA)
    for (const extra of [
      { rows: [] }, { rows: null }, { rows: 'x' },
      { rows: [...filas.slice(1), { product_id: filas[0]!.product_id, quantity: -1 }] },
      { rows: [...filas, filas[0]] },
      { rows: [{ product_id: 'no-es-uuid', quantity: 1 }] },
      { period_start: '2020-01-01' }, { period_start: null },
      { generated_at: '2999-01-01T00:00:00Z' }, { generated_at: '2020-01-01T00:00:00Z' },
    ]) {
      expect((await pedir('finish', cierre(run_id, ds, MODELO_REFERENCIA, extra))).status, JSON.stringify(extra).slice(0, 60))
        .toBeGreaterThanOrEqual(400)
      expect(await previsiones()).toEqual(antes)
    }
    await pedir('fail', { run_id, code: 'ERROR_INTERNO', message: 'x'.repeat(900) })
    const fila = await ejecucion(run_id)
    expect(fila).toMatchObject({ status: 'failed', error_code: 'ERROR_INTERNO' })
    expect(String(fila.error_message)).toHaveLength(300)
    expect((await pedir('finish', cierre(run_id, ds))).code).toBe('EJECUCION_CERRADA')
    expect(await previsiones()).toEqual(antes)
  })

  it('avisar de un fallo después de publicar no deshace lo publicado', async () => {
    const { run_id, ds } = await abrir()
    await pedir('finish', cierre(run_id, ds))
    expect((await pedir('fail', { run_id, code: 'SIN_CONEXION', message: '' })).data).toMatchObject({ status: 'published' })
  })

  it('un proceso que murió sin avisar queda como fallido en la siguiente corrida', async () => {
    const { run_id } = await abrir()
    await q(`update public.weekly_forecast_runs set started_at = now() - interval '2 hours' where id = $1`, [run_id])
    await abrir()
    expect(await ejecucion(run_id)).toMatchObject({ status: 'failed', error_code: 'ABANDONADA' })
  })
})

describe('quién ve el registro', () => {
  it('dueño y pedidos de la sociedad; catálogo y otra sociedad, no', async () => {
    await abrir()
    const ver = (claims: ReturnType<typeof claimsFor>) =>
      asRole(db, 'authenticated', claims, async () => (await q(`select id from public.weekly_forecast_runs`)).length)
    expect(await ver(claimsFor(TENANT_A))).toBe(1)
    expect(await ver({ ...claimsFor(TENANT_A), sub: ORDERS })).toBe(1)
    expect(await ver({ ...claimsFor(TENANT_A), sub: CATALOG })).toBe(0)
    expect(await ver(claimsFor(TENANT_B))).toBe(0)
  })
})
