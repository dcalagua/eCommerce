// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  MODELO_CANDIDATO, MODELO_REFERENCIA, aDia, aFecha, backtest, decidir, diagnosticar, diasSinStock,
  elegible, indexar, prever, real, referencia, semanas, vendido, type Backtest, type Dataset,
} from './nucleo'

const HOY = '2026-12-07'
const dia = (atras: number) => aFecha(aDia(HOY) - atras)

/** Un SKU que vende `porSemana(k)` unidades k semanas antes de hoy, de una vez. */
function dataset(porSemana: (k: number) => number, n = 20, extra: Partial<Dataset> = {}): Dataset {
  return {
    store: { id: 's', slug: 's', organization_id: 'o', company_id: 'c' },
    today: HOY,
    generated_at: `${HOY}T00:00:00Z`,
    warehouses: [{ id: 'w', source: 'local', shared: false }],
    products: [{ id: 'p', sku: 'P', name: 'P', kind: 'simple', status: 'published', component: false }],
    sales: Array.from({ length: n }, (_, i) => n - i)
      .filter((k) => porSemana(k) > 0)
      .map((k) => ['p', dia(7 * k), null, porSemana(k), 1, 0]),
    returns: {},
    levels: [],
    movements: [],
    forecasts: [],
    ...extra,
  }
}
const uno = (ds: Dataset) => indexar(ds)[0]!

describe('fecha de corte', () => {
  it('el futuro no cambia nada de lo que se calcula en un corte', () => {
    const corte = aDia(HOY) - 35
    const a = uno(dataset((k) => (k > 5 ? 10 : 10)))
    const b = uno(dataset((k) => (k > 5 ? 10 : 9999)))
    expect(referencia(b, corte)).toBe(referencia(a, corte))
    expect(semanas(b, corte)).toEqual(semanas(a, corte))
    expect(referencia(a, corte)).toBe(10)
  })

  it('el propio día de corte ya es futuro', () => {
    const ds = dataset(() => 10, 20, {})
    ds.sales.push(['p', HOY, null, 500, 1, 0])
    expect(referencia(uno(ds), aDia(HOY))).toBe(10)
  })

  it('un pedido cancelado DESPUÉS del corte aún era venta; antes, ya no', () => {
    const ds = dataset(() => 0, 0)
    ds.sales = [['p', dia(10), dia(5), 8, 1, 0]]
    const p = uno(ds)
    expect(vendido(p, aDia(dia(12)), aDia(dia(8)), aDia(dia(7)))).toBe(8)
    expect(vendido(p, aDia(dia(12)), aDia(dia(8)), aDia(dia(4)))).toBe(0)
    // Contra lo que se MIDE es siempre lo que acabó siendo venta.
    expect(real(p, aDia(dia(12)), aDia(dia(8)))).toBe(0)
  })

  it('los cortes del backtesting van en orden y su semana ya cerró', () => {
    const bt = backtest(dataset(() => 10, 30), 5)
    const fechas = bt.cortes.map((c) => c.corte)
    expect(fechas).toEqual([35, 28, 21, 14, 7].map(dia))
    expect(bt.total.referencia.wape).toBe(0)
  })
})

describe('elegibilidad y referencia', () => {
  it('promedia 28 días, contando las semanas sin venta', () => {
    expect(referencia(uno(dataset((k) => (k === 2 ? 0 : 12))), aDia(HOY))).toBe(9)
  })
  it('fuera: poca historia, poca rotación, kits y componentes', () => {
    const corte = aDia(HOY)
    expect(elegible(uno(dataset(() => 5)), corte)).toBe(true)
    expect(elegible(uno(dataset(() => 5, 6)), corte)).toBe(false)
    expect(elegible(uno(dataset((k) => (k % 6 === 0 ? 5 : 0))), corte)).toBe(false)
    for (const cambio of [{ kind: 'bundle' }, { kind: 'variant' }, { component: true }]) {
      const ds = dataset(() => 5)
      Object.assign(ds.products[0]!, cambio)
      expect(elegible(uno(ds), corte)).toBe(false)
      expect(prever(ds, MODELO_REFERENCIA)).toEqual([])
    }
  })
  it('una serie constante se prevé igual con los dos modelos', () => {
    const ds = dataset(() => 7)
    expect(prever(ds, MODELO_REFERENCIA)).toEqual([{ product_id: 'p', quantity: 7 }])
    expect(prever(ds, MODELO_CANDIDATO)).toEqual([{ product_id: 'p', quantity: 7 }])
  })
})

describe('quiebres', () => {
  // Vende 10 el primer día de cada semana; sin existencia los días 14 a 8 atrás.
  const conLibro = (actual: number): Dataset =>
    dataset((k) => (k === 2 ? 0 : 10), 20, {
      levels: [['n', 'p', actual]],
      movements: [
        ['n', `${dia(200)}T06:00:00`, 100, 100],
        ['n', `${dia(15)}T20:00:00`, -100, 0],
        ['n', `${dia(7)}T06:00:00`, 50, 50],
      ],
    })

  it('la semana sin existencia no cuenta como falta de demanda', () => {
    const p = uno(conLibro(50))
    expect(diasSinStock(p, aDia(dia(14)), aDia(dia(8)))).toBe(7)
    expect(semanas(p, aDia(HOY)).at(-2)).toEqual({ unidades: 0, ajustada: null })
    expect(prever(conLibro(50), MODELO_REFERENCIA)[0]!.quantity).toBe(7.5)
    expect(prever(conLibro(50), MODELO_CANDIDATO)[0]!.quantity).toBe(10)
  })
  it('esa semana tampoco entra en la medida del error', () => {
    const bt = backtest(conLibro(50), 3)
    expect(bt.censurados).toBe(1)
    expect(bt.cortes).toHaveLength(2)
  })
  it('un libro que no cuadra con la existencia actual se ignora entero', () => {
    const p = uno(conLibro(49))
    expect(p.libro).toBeNull()
    expect(diasSinStock(p, aDia(dia(14)), aDia(dia(8)))).toBeNull()
    expect(diagnosticar(conLibro(49))[0]).toMatchObject({ semanasConStock: 0, diasSinStock: null })
  })
  it('con almacén compartido la existencia no es de esta tienda', () => {
    const ds = conLibro(50)
    ds.warehouses[0]!.shared = true
    expect(uno(ds).libro).toBeNull()
  })
})

describe('el veredicto', () => {
  const e = (wape: number, sesgo = 0) => ({ n: 30, mae: 1, wape, sesgo })
  const bt = (cand: number, ref = 0.4): Backtest => ({
    ...backtest(dataset(() => 1)),
    cortes: Array.from({ length: 12 }, (_, i) => ({ corte: `c${i}`, n: 30, referencia: e(ref), candidato: e(cand) })),
    total: { referencia: e(ref), candidato: e(cand) },
    skus: 30,
  })

  it('con datos sintéticos NUNCA promueve, por mucho que gane', () => {
    expect(decidir(bt(0.1), 'sintetico')).toMatchObject({
      decision: 'recopilar_datos', modelo: MODELO_REFERENCIA, superaReferencia: true,
    })
  })
  it('con datos reales promueve solo si gana con margen', () => {
    expect(decidir(bt(0.3), 'real')).toMatchObject({ decision: 'promover', modelo: MODELO_CANDIDATO })
    expect(decidir(bt(0.39), 'real')).toMatchObject({ decision: 'conservar_referencia', modelo: MODELO_REFERENCIA })
  })
  it('ganar en el total por un par de cortes no es consistente', () => {
    const b = bt(0.3)
    b.cortes.forEach((c, i) => { if (i % 2) c.candidato = e(0.5) })
    expect(decidir(b, 'real').decision).toBe('conservar_referencia')
  })
  it('con pocos cortes o pocos SKU pide más datos', () => {
    expect(decidir({ ...bt(0.3), skus: 5 }, 'real').decision).toBe('recopilar_datos')
    expect(decidir({ ...bt(0.3), cortes: [] }, 'real').decision).toBe('recopilar_datos')
  })
})
