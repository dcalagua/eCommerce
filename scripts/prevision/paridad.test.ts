// @vitest-environment node
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MODELO_CANDIDATO, MODELO_REFERENCIA, aDia, aFecha, backtest, decidir, prever, type Dataset } from './nucleo'

/**
 * El proceso programado calcula en Python (`jobs/prevision/motor.py`) y la
 * herramienta de análisis en TypeScript. Los dos tienen que dar lo mismo:
 * este archivo fija los resultados y `jobs/prevision/tests` comprueba los suyos.
 *
 * Al cambiar una regla: ACTUALIZAR_PARIDAD=1 npx vitest run scripts/prevision/paridad.test.ts
 */
const ARCHIVO = fileURLToPath(new URL('../../jobs/prevision/tests/paridad.json', import.meta.url))
const HOY = '2026-12-07'

function azar(semilla: number) {
  let s = semilla
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 26 productos y 34 semanas. `crece` da ventaja al candidato; sin ello, la venta es estable. */
function caso(semilla: number, crece: boolean, shared: boolean): Dataset {
  const rnd = azar(semilla)
  const hoy = aDia(HOY)
  const ds: Dataset = {
    store: { id: 's', slug: 's', organization_id: 'o', company_id: 'c' },
    today: HOY, generated_at: `${HOY}T07:00:00Z`,
    warehouses: [{ id: 'w', source: 'local', shared }],
    products: [], sales: [], returns: {}, levels: [], movements: [], forecasts: [],
  }
  for (let n = 0; n < 26; n++) {
    const id = `p${n}`
    ds.products.push({
      id, sku: id, name: id, kind: n === 23 ? 'bundle' : 'simple',
      status: n === 24 ? 'archived' : 'published', component: n === 25,
    })
    const semanas = n === 22 ? 5 : 34
    const base = 4 + rnd() * 20
    const conLibro = n % 3 === 0
    let saldo = conLibro ? 200 : 0
    if (conLibro) ds.movements.push([`n${n}`, `${aFecha(hoy - 7 * 34 - 1)}T06:00:00`, saldo, saldo])
    for (let k = semanas; k >= 1; k--) {
      for (const d of [1, 4]) {
        const dia = hoy - 7 * k + d
        const media = base * (crece ? 1.07 ** (34 - k) : 1)
        let unidades = Math.round(media * (crece ? 0.9 + rnd() * 0.2 : 1) * 2) / 2
        if (n === 21 && k % 5 !== 0) unidades = 0
        if (conLibro) {
          unidades = Math.min(unidades, saldo)
          if (unidades > 0) {
            saldo -= unidades
            ds.movements.push([`n${n}`, `${aFecha(dia)}T15:00:00`, -unidades, saldo])
          }
          if (rnd() < 0.25) {
            const llega = Math.round(media * 6)
            saldo += llega
            ds.movements.push([`n${n}`, `${aFecha(dia)}T18:00:00`, llega, saldo])
          }
        }
        if (unidades > 0) {
          const cancelada = rnd() < 0.06 ? aFecha(dia + 1 + Math.floor(rnd() * 12)) : null
          ds.sales.push([id, aFecha(dia), cancelada && cancelada <= HOY ? cancelada : null, unidades, 1, 0])
        }
      }
    }
    // Uno de los libros no cuadra: no se puede usar.
    if (conLibro) ds.levels.push([`n${n}`, id, n === 9 ? saldo + 1 : saldo])
  }
  return ds
}

const nulo = (x: number) => (Number.isFinite(x) ? x : null)
function esperado(ds: Dataset) {
  const bt = backtest(ds)
  const medida = (e: { n: number; wape: number; sesgo: number }) => ({ n: e.n, wape: nulo(e.wape), sesgo: nulo(e.sesgo) })
  const veredicto = (origen: 'real' | 'sintetico') => {
    const { decision, modelo } = decidir(bt, origen)
    return { decision, modelo }
  }
  return {
    cortes: bt.cortes.map((c) => ({
      corte: c.corte, n: c.n, referencia: medida(c.referencia), candidato: medida(c.candidato),
    })),
    referencia: medida(bt.total.referencia), candidato: medida(bt.total.candidato), skus: bt.skus,
    real: veredicto('real'), sintetico: veredicto('sintetico'),
    filas: { [MODELO_REFERENCIA]: prever(ds, MODELO_REFERENCIA), [MODELO_CANDIDATO]: prever(ds, MODELO_CANDIDATO) },
  }
}

describe('paridad con el proceso de Python', () => {
  const casos = { tendencia: caso(7, true, false), estable: caso(11, false, true) }
  const actual = Object.fromEntries(
    Object.entries(casos).map(([nombre, dataset]) => [nombre, { dataset, esperado: esperado(dataset) }]))

  it('la muestra cubre los dos veredictos y censura semanas con quiebre', () => {
    expect(actual.tendencia!.esperado.real.decision).toBe('promover')
    expect(actual.estable!.esperado.real.decision).toBe('conservar_referencia')
    expect(backtest(casos.tendencia).censurados).toBeGreaterThan(0)
  })

  it('los resultados son los del archivo que comprueba Python', () => {
    const json = JSON.parse(JSON.stringify(actual)) as unknown
    if (process.env.ACTUALIZAR_PARIDAD) writeFileSync(ARCHIVO, `${JSON.stringify(json)}\n`)
    expect(existsSync(ARCHIVO)).toBe(true)
    expect(JSON.parse(readFileSync(ARCHIVO, 'utf8'))).toEqual(json)
  })
})
