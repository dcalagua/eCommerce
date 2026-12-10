import { describe, expect, it } from 'vitest'
import { currencySymbol, formatDate, formatMoney, formatMoneyRound } from './format'

/**
 * Se corre con la zona de Lima (UTC−5) forzada en el propio test: es donde se
 * vio el fallo, y con la zona del equipo que lo ejecuta (a menudo UTC) pasaría
 * aunque estuviera roto.
 */
describe('formatDate', () => {
  const original = process.env.TZ
  const conZona = <T,>(tz: string, fn: () => T): T => {
    process.env.TZ = tz
    try {
      return fn()
    } finally {
      process.env.TZ = original
    }
  }

  it('una fecha de calendario no retrocede un día al oeste de UTC', () => {
    const texto = conZona('America/Lima', () => formatDate('2026-09-30'))
    expect(texto).toMatch(/30/)
    expect(texto).not.toMatch(/29/)
  })

  it('un instante con zona se sigue leyendo como instante', () => {
    const texto = conZona('America/Lima', () => formatDate('2026-09-30T03:00:00Z'))
    // 03:00 UTC es aún el 29 en Lima.
    expect(texto).toMatch(/29/)
  })

  it('texto que no es fecha → raya', () => {
    expect(formatDate('no-es-fecha')).toBe('—')
  })
})

/** Intl separa el símbolo con un espacio duro; se compara con espacios normales. */
const plano = (text: string) => text.replace(/\s/g, ' ')

describe('formatMoney (F-10)', () => {
  it('formatea con la moneda del dato', () => {
    expect(plano(formatMoney(1250.5, 'PEN'))).toBe('S/ 1,250.50')
    expect(plano(formatMoney(980, 'USD'))).toBe('USD 980.00')
  })

  it('acepta el importe como texto, como llega de la base', () => {
    expect(plano(formatMoney('1250.50', 'PEN'))).toBe('S/ 1,250.50')
  })

  it('una moneda que Intl no conoce sale con su código y el número localizado', () => {
    expect(plano(formatMoney(1250.5, 'XX1'))).toBe('XX1 1,250.50')
  })
})

describe('formatMoneyRound', () => {
  it('sin céntimos cuando el importe es redondo', () => {
    expect(plano(formatMoneyRound(20, 'PEN'))).toBe('S/ 20')
  })

  it('con céntimos cuando no lo es', () => {
    expect(plano(formatMoneyRound(19.9, 'PEN'))).toBe('S/ 19.90')
  })
})

describe('currencySymbol', () => {
  it('devuelve solo el símbolo, o vacío si la moneda no existe', () => {
    expect(currencySymbol('PEN')).toBe('S/')
    expect(currencySymbol('XX1')).toBe('')
  })
})
