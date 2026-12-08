/**
 * Piloto de previsión semanal. Guía: docs/operacion/PREVISION_SEMANAL.md
 *
 *   npm run prevision -- diagnostico --tienda <slug>
 *   npm run prevision -- evaluar     --tienda <slug> [--origen real]
 *   npm run prevision -- generar     --tienda <slug> [--escribir]
 *   npm run prevision -- muestra     --tienda <slug>      (SQL sintético)
 *   npm run prevision -- sql         --id <uuid tienda>   (extracción de solo lectura)
 *
 * `--archivo datos.json` lee un dataset ya extraído en vez de la base.
 *
 * Por defecto SOLO LOCAL: la conexión llega por PREVISION_SUPABASE_URL y
 * PREVISION_SERVICE_KEY y todo host que no sea localhost se rechaza.
 *
 * `--qas` usa el `.env` del repositorio y SOLO admite la tienda de demostración
 * (`TIENDA_DEMO_QAS`): ninguna otra se puede leer ni escribir por aquí.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  MODELO_CANDIDATO, MODELO_REFERENCIA, backtest, decidir, diagnosticar, prever,
  type Alertas, type Dataset, type Error_, type Origen,
} from './nucleo.ts'
import { sqlMuestra } from './muestra.ts'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    tienda: { type: 'string' },
    id: { type: 'string' },
    archivo: { type: 'string' },
    origen: { type: 'string', default: 'sintetico' },
    salida: { type: 'string' },
    escribir: { type: 'boolean', default: false },
    qas: { type: 'boolean', default: false },
  },
})

/** Autorizada por el operador el 2026-12-07. Añadir otra exige la misma autorización. */
const TIENDA_DEMO_QAS = 'prevision-demo'

function salir(mensaje: string): never {
  console.error(mensaje)
  process.exit(1)
}

async function api<T>(ruta: string, cuerpo?: unknown): Promise<T> {
  if (values.qas) {
    if (values.tienda !== TIENDA_DEMO_QAS) salir(`En QAS solo se admite --tienda ${TIENDA_DEMO_QAS}.`)
    process.loadEnvFile(new URL('../../.env', import.meta.url))
  }
  const url = values.qas ? process.env.VITE_SUPABASE_URL : process.env.PREVISION_SUPABASE_URL
  const clave = values.qas ? process.env.SUPABASE_SECRET_KEY : process.env.PREVISION_SERVICE_KEY
  if (!url || !clave) salir('Faltan PREVISION_SUPABASE_URL y PREVISION_SERVICE_KEY (pila local).')
  const { hostname } = new URL(url)
  if (!values.qas && !['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) {
    salir(`Se niega a conectar con ${hostname}: sin --qas, solo una pila local.`)
  }
  const r = await fetch(`${url.replace(/\/$/, '')}/rest/v1/${ruta}`, {
    method: cuerpo === undefined ? 'GET' : 'POST',
    headers: { apikey: clave, Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json' },
    ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
  })
  const texto = await r.text()
  if (!r.ok) salir(`${ruta} → ${r.status} ${texto.slice(0, 400)}`)
  return JSON.parse(texto) as T
}

interface Tienda { id: string; organization_id: string; company_id: string }
async function tienda(): Promise<Tienda> {
  if (!values.tienda) salir('Falta --tienda <slug>')
  const filas = await api<Tienda[]>(`stores?slug=eq.${encodeURIComponent(values.tienda)}&select=id,organization_id,company_id`)
  if (filas.length !== 1) salir(`«${values.tienda}» no identifica una tienda (${filas.length} encontradas)`)
  return filas[0]!
}

async function dataset(): Promise<Dataset> {
  const crudo = values.archivo
    ? (JSON.parse(readFileSync(values.archivo, 'utf8')) as Dataset | null)
    : await api<Dataset | null>('rpc/weekly_forecast_dataset', { p_store_id: (await tienda()).id })
  if (!crudo?.store) salir('El dataset está vacío: esa tienda no existe.')
  return crudo
}

function guardar(valor: unknown) {
  if (values.salida) writeFileSync(values.salida, JSON.stringify(valor, null, 2))
}

const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)} %` : 'n/d')
const error = (e: Error_) => ({ n: e.n, 'MAE (u)': +e.mae.toFixed(2), WAPE: pct(e.wape), sesgo: pct(e.sesgo) })
const alertas = (a: Alertas) => ({ ...a, diasAviso: a.diasAviso === null ? 'n/d' : +a.diasAviso.toFixed(1) })

const origen = values.origen as Origen
if (origen !== 'real' && origen !== 'sintetico') salir('--origen es real o sintetico')

switch (positionals[0]) {
  case 'diagnostico': {
    const ds = await dataset()
    const lineas = diagnosticar(ds)
    console.log(`Tienda ${ds.store.slug} · ${ds.today} · origen: ${origen.toUpperCase()}`)
    console.log(`Almacenes: ${ds.warehouses.length} (compartidos: ${ds.warehouses.filter((w) => w.shared).length})`)
    console.table(lineas)
    console.log(`En el piloto: ${lineas.filter((l) => l.motivo === 'piloto').length} de ${lineas.length} SKU`)
    guardar(lineas)
    break
  }
  case 'evaluar': {
    const bt = backtest(await dataset())
    const veredicto = decidir(bt, origen)
    console.log(`Backtesting · origen: ${origen.toUpperCase()} · ${bt.cortes.length} cortes · ${bt.skus} SKU · ${bt.censurados} SKU-semana con quiebre fuera de la medida`)
    console.table(bt.cortes.map((c) => ({
      corte: c.corte, n: c.n, 'WAPE ref': pct(c.referencia.wape), 'WAPE cand': pct(c.candidato.wape),
      'sesgo ref': pct(c.referencia.sesgo), 'sesgo cand': pct(c.candidato.sesgo),
    })))
    console.table({ [MODELO_REFERENCIA]: error(bt.total.referencia), [MODELO_CANDIDATO]: error(bt.total.candidato) })
    const inv = bt.inventario
    console.log(inv.suficiente
      ? `Quiebres: ${inv.quiebres} en 7 días y ${inv.quiebres14} en 14, sobre ${inv.evaluados} SKU-semana`
      : `Capacidad de anticipar quiebres SIN VERIFICAR: ${inv.quiebres} quiebres observados`)
    console.table({
      'referencia (7 d)': alertas(inv.referencia), 'candidato (7 d)': alertas(inv.candidato),
      'regla <14 d (7 d)': alertas(inv.reglaVigente), 'regla <14 d (14 d)': alertas(inv.reglaVigente14),
    })
    console.log(`VEREDICTO: ${veredicto.decision} · fuente de previsión: ${veredicto.modelo}\n - ${veredicto.motivos.join('\n - ')}`)
    guardar({ origen, backtest: bt, veredicto })
    break
  }
  case 'generar': {
    const ds = await dataset()
    const { modelo } = decidir(backtest(ds), origen)
    const filas = prever(ds, modelo)
    const sku = new Map(ds.products.map((p) => [p.id, p.sku]))
    console.log(`${values.escribir ? 'ESCRITURA' : 'SIMULACIÓN'} · ${ds.store.slug} · ${modelo} · 7 días desde ${ds.today}`)
    console.table(filas.map((f) => ({ sku: sku.get(f.product_id), unidades: f.quantity })))
    guardar({ modelo, desde: ds.today, filas })
    if (values.archivo) {
      if (values.escribir) salir('Con --archivo no se escribe: el dataset no es el de esta base.')
      break
    }
    if (filas.length === 0) salir('Ningún SKU cumple las reglas del piloto: no hay nada que escribir.')
    console.log(await api('rpc/weekly_forecast_write', {
      p_store_id: ds.store.id, p_model_code: modelo, p_period_start: ds.today,
      p_generated_at: ds.generated_at, p_rows: filas, p_dry_run: !values.escribir,
    }))
    break
  }
  case 'muestra': {
    const t = await tienda()
    console.log(sqlMuestra(
      { organizationId: t.organization_id, companyId: t.company_id, storeId: t.id },
      new Date().toISOString().slice(0, 10),
    ))
    break
  }
  case 'sql': {
    if (!/^[0-9a-f-]{36}$/i.test(values.id ?? '')) salir('Falta --id <uuid de la tienda>')
    const migracion = readFileSync(new URL('../../supabase/migrations/20261207200000_weekly_forecast.sql', import.meta.url), 'utf8')
    const cuerpo = migracion.split('$dataset$')[1]!
    console.log(cuerpo.replaceAll('p_store_id', `'${values.id}'::uuid`).replaceAll('p_days', '730').trim() + ';')
    break
  }
  default:
    salir('Uso: npm run prevision -- diagnostico | evaluar | generar | muestra | sql  (ver scripts/prevision/cli.ts)')
}
