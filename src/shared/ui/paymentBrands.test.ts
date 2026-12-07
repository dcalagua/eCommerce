import { describe, expect, it } from 'vitest'
import { paymentBrands } from './paymentBrands'

const marcas = (kind: string, display_name: string, instructions = '', extra = {}) =>
  paymentBrands({ code: 'x', kind, display_name, instructions, ...extra }).map((m) => m.id)

describe('las marcas de un medio de pago', () => {
  it('salen de lo que escribió el comercio', () => {
    expect(marcas('wallet', 'Yape')).toEqual(['yape'])
    expect(marcas('bank_transfer', 'Transferencia', 'Cuenta BCP 191 o BBVA')).toEqual(['bcp', 'bbva'])
    expect(marcas('card', 'Tarjeta', 'Visa, Mastercard o Diners')).toEqual(['visa', 'mastercard', 'diners'])
    expect(paymentBrands({ code: 'plin_tienda', kind: 'wallet', display_name: 'Billetera' })[0]?.id).toBe('plin')
  })

  it('no se suponen', () => {
    expect(marcas('card', 'Tarjeta de crédito')).toEqual([])
    expect(marcas('bank_transfer', 'Transferencia', 'No es Yape')).toEqual([])
    expect(marcas('cash', 'Efectivo', 'Frente al BCP')).toEqual([])
    expect(marcas('card', 'Tarjeta', '', { accepts_yape: true })).toEqual([])
    expect(marcas('card', 'Tarjeta', '', { accepts_yape: true, checkout_public_key: 'pk' })).toEqual(['yape'])
  })
})
