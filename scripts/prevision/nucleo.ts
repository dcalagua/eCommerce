/**
 * Motor del piloto de previsión semanal: diagnóstico, modelos y backtesting.
 *
 * Puro a propósito: recibe el dataset de `weekly_forecast_dataset` y devuelve
 * cifras. Ni base, ni red, ni reloj: «hoy» viene en el dataset, y así el mismo
 * archivo da siempre el mismo resultado.
 *
 * Una fecha de CORTE es el primer día que se quiere prever. Se conoce todo lo
 * anterior a ese día y nada más: ni ventas ni cancelaciones posteriores.
 */

export interface Dataset {
  store: { id: string; slug: string; organization_id: string; company_id: string }
  today: string
  generated_at: string
  warehouses: { id: string; source: 'local' | 'erp'; shared: boolean }[]
  products: { id: string; sku: string; name: string; kind: string; status: string; component: boolean }[]
  /** producto, día, día de cancelación, unidades BASE, pedidos, líneas con presentación */
  sales: [string, string, string | null, number, number, number][]
  returns: Record<string, number>
  /** nivel, producto, existencia actual */
  levels: [string, string, number][]
  /** nivel, instante UTC, cantidad, saldo después */
  movements: [string, string, number, number][]
  forecasts: [string, string, number][]
}

export const MODELO_REFERENCIA = 'weekly_avg4_v1'
export const MODELO_CANDIDATO = 'weekly_holt_v1'

/** Reglas del piloto. Fijadas ANTES de mirar resultados. */
export const REGLAS = {
  /** Rotación frecuente: historia mínima y semanas con venta de las últimas 8. */
  semanasMinimas: 8,
  semanasConVenta: 4,
  /** Semanas de historia que usa el candidato. */
  ventana: 26,
  /** La alerta vigente de Inventario (`ai_inventory_facts`). */
  coberturaInventario: 14,
  /** Para decir que el candidato gana: */
  mejoraMinima: 0.05,
  cortesGanados: 2 / 3,
  sesgoExtra: 0.02,
  /** Para decir algo siquiera: */
  cortesMinimos: 8,
  skusMinimos: 20,
  quiebresMinimos: 10,
} as const

const DIA_MS = 86_400_000
/** `YYYY-MM-DD…` → número de día UTC. */
export const aDia = (fecha: string): number => Date.parse(`${fecha.slice(0, 10)}T00:00:00Z`) / DIA_MS
export const aFecha = (dia: number): string => new Date(dia * DIA_MS).toISOString().slice(0, 10)

interface Venta { dia: number; cancelada: number; unidades: number; pedidos: number; convertidas: number }
interface Libro { desde: number; /** saldo al cierre de cada día con movimiento, por nivel */ niveles: { dia: number; saldo: number }[][] }

export interface Producto {
  id: string; sku: string; name: string; kind: string; status: string; component: boolean
  ventas: Venta[]
  libro: Libro | null
}

/**
 * Indexa el dataset. El libro de existencias de un producto solo se da por
 * fiable si CUADRA: cada saldo es el anterior más el movimiento y el último es
 * la existencia actual. Un libro a medias inventaría quiebres.
 */
export function indexar(ds: Dataset): Producto[] {
  const ventas = new Map<string, Venta[]>()
  for (const [id, dia, cancelada, unidades, pedidos, convertidas] of ds.sales) {
    const lista = ventas.get(id) ?? []
    lista.push({ dia: aDia(dia), cancelada: cancelada ? aDia(cancelada) : Infinity, unidades, pedidos, convertidas })
    ventas.set(id, lista)
  }
  const movimientos = new Map<string, Dataset['movements']>()
  for (const m of ds.movements) {
    const lista = movimientos.get(m[0]) ?? []
    lista.push(m)
    movimientos.set(m[0], lista)
  }
  const compartido = ds.warehouses.some((w) => w.shared)

  const libroDe = (id: string): Libro | null => {
    const niveles = ds.levels.filter((l) => l[1] === id)
    if (niveles.length === 0 || compartido) return null
    let desde = -Infinity
    const saldos: { dia: number; saldo: number }[][] = []
    for (const [nivel, , actual] of niveles) {
      const asientos = movimientos.get(nivel) ?? []
      if (asientos.length === 0) return null
      const dias: { dia: number; saldo: number }[] = []
      let previo: number | null = null
      for (const [, instante, cantidad, despues] of asientos) {
        if (previo !== null && Math.abs(previo + cantidad - despues) > 1e-6) return null
        previo = despues
        dias.push({ dia: aDia(instante), saldo: despues })
      }
      if (previo === null || Math.abs(previo - actual) > 1e-6) return null
      desde = Math.max(desde, dias[0]!.dia)
      saldos.push(dias)
    }
    return { desde, niveles: saldos }
  }

  return ds.products.map((p) => ({ ...p, ventas: ventas.get(p.id) ?? [], libro: libroDe(p.id) }))
}

/** ¿Contaba esta venta en la fecha de corte? Cancelada ese día o después, aún sí. */
const conocida = (v: Venta, corte: number) => v.dia < corte && v.cancelada >= corte

/** Unidades en [desde, hasta], con lo que se sabía en `corte`. */
export function vendido(p: Producto, desde: number, hasta: number, corte: number): number {
  let total = 0
  for (const v of p.ventas) if (v.dia >= desde && v.dia <= hasta && conocida(v, corte)) total += v.unidades
  return total
}

/** Lo que de verdad se vendió (sin los pedidos que acabaron cancelados). */
export function real(p: Producto, desde: number, hasta: number): number {
  let total = 0
  for (const v of p.ventas) if (v.dia >= desde && v.dia <= hasta && v.cancelada === Infinity) total += v.unidades
  return total
}

function primeraVenta(p: Producto, corte: number): number {
  let primera = Infinity
  for (const v of p.ventas) if (conocida(v, corte) && v.dia < primera) primera = v.dia
  return primera
}

/** Existencia al CIERRE de un día; null si el libro no llega tan atrás. */
export function existencia(p: Producto, dia: number): number | null {
  if (!p.libro || dia < p.libro.desde) return null
  let total = 0
  for (const nivel of p.libro.niveles) {
    let saldo = 0
    for (const m of nivel) {
      if (m.dia > dia) break
      saldo = m.saldo
    }
    total += saldo
  }
  return total
}

/** Días completos sin existencia en [desde, hasta]; null si no se puede saber. */
export function diasSinStock(p: Producto, desde: number, hasta: number): number | null {
  if (!p.libro || desde - 1 < p.libro.desde) return null
  let dias = 0
  for (let d = desde; d <= hasta; d++) {
    if (existencia(p, d - 1)! > 0 || existencia(p, d)! > 0) continue
    const repuso = p.libro.niveles.some((nivel) => nivel.some((m) => m.dia === d && m.saldo > 0))
    if (!repuso) dias++
  }
  return dias
}

export interface Serie { unidades: number; ajustada: number | null }

/** Semanas de 7 días hacia atrás desde el corte, de la más vieja a la más nueva. */
export function semanas(p: Producto, corte: number, maximo: number = REGLAS.ventana): Serie[] {
  const inicio = primeraVenta(p, corte)
  const salida: Serie[] = []
  for (let k = 1; k <= maximo && corte - 7 * k >= inicio; k++) {
    const desde = corte - 7 * k
    const unidades = vendido(p, desde, desde + 6, corte)
    const sin = diasSinStock(p, desde, desde + 6) ?? 0
    // Con media semana sin existencia, la venta ya no dice nada de la demanda.
    salida.unshift({ unidades, ajustada: sin === 0 ? unidades : sin <= 3 ? (unidades * 7) / (7 - sin) : null })
  }
  return salida
}

/** Producto simple y de rotación frecuente, con lo que se sabía en el corte. */
export function elegible(p: Producto, corte: number): boolean {
  if (p.kind !== 'simple' || p.component) return false
  const serie = semanas(p, corte, REGLAS.semanasMinimas)
  return (
    serie.length >= REGLAS.semanasMinimas &&
    serie.filter((s) => s.unidades > 0).length >= REGLAS.semanasConVenta
  )
}

// --- Modelos -----------------------------------------------------------------

/** REFERENCIA: promedio de las últimas 4 semanas. */
export const referencia = (p: Producto, corte: number): number => vendido(p, corte - 28, corte - 1, corte) / 4

interface Parametros { alfa: number; beta: number }
const REJILLA: Parametros[] = [0.1, 0.2, 0.3, 0.5].flatMap((alfa) => [0, 0.1, 0.2].map((beta) => ({ alfa, beta })))
const FI = 0.9

/** Holt amortiguado. Devuelve la previsión y el error a un paso dentro del historial. */
function holt(serie: Serie[], { alfa, beta }: Parametros): { previsto: number; error: number } {
  const x = serie.map((s) => s.ajustada).filter((v): v is number => v !== null)
  if (x.length < 5) return { previsto: NaN, error: 0 }
  let nivel = (x[0]! + x[1]! + x[2]! + x[3]!) / 4
  let pendiente = 0
  let error = 0
  for (const valor of x.slice(4)) {
    const previsto = nivel + FI * pendiente
    error += Math.abs(valor - Math.max(0, previsto))
    const previo = nivel
    nivel = alfa * valor + (1 - alfa) * previsto
    pendiente = beta * (nivel - previo) + (1 - beta) * FI * pendiente
  }
  return { previsto: Math.max(0, nivel + FI * pendiente), error }
}

/** CANDIDATO: un juego de parámetros para toda la tienda, elegido solo con el pasado. */
export function candidato(productos: Producto[], corte: number): Map<string, number> {
  const series = productos.map((p) => [p, semanas(p, corte)] as const)
  let mejor = REJILLA[0]!
  let menor = Infinity
  for (const parametros of REJILLA) {
    const error = series.reduce((s, [, serie]) => s + holt(serie, parametros).error, 0)
    if (error < menor - 1e-9) [menor, mejor] = [error, parametros]
  }
  return new Map(
    series.map(([p, serie]) => {
      const { previsto } = holt(serie, mejor)
      return [p.id, Number.isFinite(previsto) ? previsto : referencia(p, corte)]
    }),
  )
}

export interface Fila { product_id: string; quantity: number }

/** Lo que se escribiría hoy. */
export function prever(ds: Dataset, modelo: string): Fila[] {
  const corte = aDia(ds.today)
  const lista = indexar(ds).filter((p) => p.status === 'published' && elegible(p, corte))
  const cifras =
    modelo === MODELO_CANDIDATO
      ? candidato(lista, corte)
      : new Map(lista.map((p) => [p.id, referencia(p, corte)]))
  return lista.map((p) => ({ product_id: p.id, quantity: Math.round(cifras.get(p.id)! * 1000) / 1000 }))
}

// --- Diagnóstico -------------------------------------------------------------

export interface LineaDiagnostico {
  sku: string
  motivo: 'piloto' | 'no_simple' | 'componente_kit' | 'no_publicado' | 'sin_historial' | 'baja_rotacion'
  semanas: number
  semanasSinVenta: number
  pedidos: number
  pedidosCancelados: number
  unidades: number
  devueltas: number
  lineasConvertidas: number
  /** Semanas del historial cubiertas por un libro de existencias que cuadra. */
  semanasConStock: number
  diasSinStock: number | null
  previsiones: string
}

export function diagnosticar(ds: Dataset): LineaDiagnostico[] {
  const corte = aDia(ds.today)
  return indexar(ds).map((p) => {
    const serie = semanas(p, corte, 200)
    const validas = p.ventas.filter((v) => v.cancelada === Infinity && v.dia < corte)
    const desdeLibro = p.libro ? Math.max(p.libro.desde + 1, corte - 7 * serie.length) : Infinity
    return {
      sku: p.sku,
      motivo:
        p.kind !== 'simple' ? 'no_simple'
        : p.component ? 'componente_kit'
        : p.status !== 'published' ? 'no_publicado'
        : serie.length < REGLAS.semanasMinimas ? 'sin_historial'
        : elegible(p, corte) ? 'piloto' : 'baja_rotacion',
      semanas: serie.length,
      semanasSinVenta: serie.filter((s) => s.unidades === 0).length,
      pedidos: validas.reduce((s, v) => s + v.pedidos, 0),
      pedidosCancelados: p.ventas.filter((v) => v.cancelada !== Infinity).reduce((s, v) => s + v.pedidos, 0),
      unidades: validas.reduce((s, v) => s + v.unidades, 0),
      devueltas: ds.returns[p.id] ?? 0,
      lineasConvertidas: p.ventas.reduce((s, v) => s + v.convertidas, 0),
      semanasConStock: Math.max(0, Math.floor((corte - desdeLibro) / 7)) || 0,
      diasSinStock: desdeLibro < corte ? diasSinStock(p, desdeLibro, corte - 1) : null,
      previsiones: ds.forecasts.filter((f) => f[0] === p.id).map((f) => `${f[1]}×${f[2]}`).join(' '),
    }
  })
}

// --- Backtesting -------------------------------------------------------------

export interface Error_ { n: number; mae: number; /** error absoluto / unidades reales */ wape: number; /** + sobreestima, − subestima */ sesgo: number }
export interface Alertas { alertas: number; detectados: number; falsas: number; perdidos: number; diasAviso: number | null }

export interface Backtest {
  cortes: { corte: string; n: number; referencia: Error_; candidato: Error_ }[]
  total: { referencia: Error_; candidato: Error_ }
  skus: number
  /** SKU-semana fuera de la medida: hubo días sin existencia y la venta no mide la demanda. */
  censurados: number
  inventario: {
    evaluados: number
    quiebres: number
    quiebres14: number
    suficiente: boolean
    referencia: Alertas
    candidato: Alertas
    reglaVigente: Alertas
    /** La misma regla juzgada a 14 días, que es el plazo que ella mira. */
    reglaVigente14: Alertas
  }
}

function medir(pares: { previsto: number; real: number }[]): Error_ {
  const n = pares.length
  const abs = pares.reduce((s, x) => s + Math.abs(x.previsto - x.real), 0)
  const dif = pares.reduce((s, x) => s + x.previsto - x.real, 0)
  const suma = pares.reduce((s, x) => s + x.real, 0)
  return { n, mae: n ? abs / n : NaN, wape: suma ? abs / suma : NaN, sesgo: suma ? dif / suma : NaN }
}

function medirAlertas(casos: { alerta: boolean; dia: number | null }[]): Alertas {
  const buenas = casos.filter((c) => c.alerta && c.dia !== null)
  return {
    alertas: casos.filter((c) => c.alerta).length,
    detectados: buenas.length,
    falsas: casos.filter((c) => c.alerta && c.dia === null).length,
    perdidos: casos.filter((c) => !c.alerta && c.dia !== null).length,
    diasAviso: buenas.length ? buenas.reduce((s, c) => s + c.dia!, 0) / buenas.length : null,
  }
}

/** Días desde el corte hasta el primer cierre sin existencia, o null si no hubo. */
function quiebre(p: Producto, corte: number, plazo: number): number | null {
  for (let k = 0; k < plazo; k++) if (existencia(p, corte + k)! <= 0) return k
  return null
}

/** `n` cortes semanales, sin solaparse, el último con su semana ya cerrada. */
export function backtest(ds: Dataset, n = 16): Backtest {
  const hoy = aDia(ds.today)
  const productos = indexar(ds)
  const cortes: Backtest['cortes'] = []
  const todos: { ref: number; cand: number; real: number; id: string }[] = []
  const a7: { ref: boolean; cand: boolean; regla: boolean; dia: number | null }[] = []
  const a14: { alerta: boolean; dia: number | null }[] = []
  let censurados = 0

  for (let i = n; i >= 1; i--) {
    const corte = hoy - 7 * i
    const lista = productos.filter((p) => elegible(p, corte))
    const cifras = candidato(lista, corte)
    const filas: typeof todos = []
    for (const p of lista) {
      const ref = referencia(p, corte)
      const cand = cifras.get(p.id)!

      const stock = existencia(p, corte - 1)
      if (stock !== null && stock > 0) {
        const ritmo = vendido(p, corte - 30, corte - 1, corte) / 30
        const regla = ritmo > 0 && stock / ritmo < REGLAS.coberturaInventario
        a7.push({ ref: stock < ref, cand: stock < cand, regla, dia: quiebre(p, corte, 7) })
        if (corte + 14 <= hoy) a14.push({ alerta: regla, dia: quiebre(p, corte, 14) })
      }

      if ((diasSinStock(p, corte, corte + 6) ?? 0) > 0) {
        censurados++
        continue
      }
      filas.push({ ref, cand, real: real(p, corte, corte + 6), id: p.id })
    }
    if (filas.length === 0) continue
    todos.push(...filas)
    cortes.push({
      corte: aFecha(corte),
      n: filas.length,
      referencia: medir(filas.map((f) => ({ previsto: f.ref, real: f.real }))),
      candidato: medir(filas.map((f) => ({ previsto: f.cand, real: f.real }))),
    })
  }

  const quiebres = a7.filter((c) => c.dia !== null).length
  return {
    cortes,
    total: {
      referencia: medir(todos.map((f) => ({ previsto: f.ref, real: f.real }))),
      candidato: medir(todos.map((f) => ({ previsto: f.cand, real: f.real }))),
    },
    skus: new Set(todos.map((f) => f.id)).size,
    censurados,
    inventario: {
      evaluados: a7.length,
      quiebres,
      quiebres14: a14.filter((c) => c.dia !== null).length,
      suficiente: quiebres >= REGLAS.quiebresMinimos,
      referencia: medirAlertas(a7.map((c) => ({ alerta: c.ref, dia: c.dia }))),
      candidato: medirAlertas(a7.map((c) => ({ alerta: c.cand, dia: c.dia }))),
      reglaVigente: medirAlertas(a7.map((c) => ({ alerta: c.regla, dia: c.dia }))),
      reglaVigente14: medirAlertas(a14),
    },
  }
}

export type Origen = 'real' | 'sintetico'
export interface Veredicto {
  decision: 'promover' | 'conservar_referencia' | 'recopilar_datos'
  /** El modelo que puede ser fuente de previsión HOY. */
  modelo: string
  superaReferencia: boolean
  motivos: string[]
}

/**
 * El candidato solo pasa a ser la fuente si gana de forma consistente Y con
 * datos reales. Con datos sintéticos la respuesta es siempre «faltan datos»:
 * ganar en una muestra que escribimos nosotros no demuestra nada.
 */
export function decidir(bt: Backtest, origen: Origen): Veredicto {
  const { referencia: ref, candidato: cand } = bt.total
  const mejora = (ref.wape - cand.wape) / ref.wape
  const ganados = bt.cortes.filter((c) => c.candidato.wape < c.referencia.wape).length
  const proporcion = bt.cortes.length ? ganados / bt.cortes.length : 0
  const sesgoOk = Math.abs(cand.sesgo) <= Math.abs(ref.sesgo) + REGLAS.sesgoExtra
  const superaReferencia = mejora >= REGLAS.mejoraMinima && proporcion >= REGLAS.cortesGanados && sesgoOk
  const bastan = bt.cortes.length >= REGLAS.cortesMinimos && bt.skus >= REGLAS.skusMinimos

  const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)} %` : 'n/d')
  const motivos = [
    `mejora del error ${pct(mejora)} (mínimo ${pct(REGLAS.mejoraMinima)})`,
    `gana ${ganados} de ${bt.cortes.length} cortes (mínimo ${pct(REGLAS.cortesGanados)})`,
    `sesgo ${pct(cand.sesgo)} frente a ${pct(ref.sesgo)} de la referencia`,
  ]
  if (!bastan) motivos.push(`muestra corta: ${bt.cortes.length} cortes y ${bt.skus} SKU`)
  if (origen === 'sintetico') motivos.push('datos SINTÉTICOS: no demuestran mejora comercial')

  if (origen === 'sintetico' || !bastan) {
    return { decision: 'recopilar_datos', modelo: MODELO_REFERENCIA, superaReferencia, motivos }
  }
  return superaReferencia
    ? { decision: 'promover', modelo: MODELO_CANDIDATO, superaReferencia, motivos }
    : { decision: 'conservar_referencia', modelo: MODELO_REFERENCIA, superaReferencia, motivos }
}
