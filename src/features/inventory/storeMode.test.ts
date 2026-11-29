import { describe, expect, it } from 'vitest'
import { servesFromWarehouses } from './types'

/**
 * 2026-11-29 · Espejo en el cliente de `ebim.serving_warehouses`
 * (20260827200100). Decide si el backoffice enseña el stock legacy
 * (`products.stock`) o lo bloquea; si se desviara de la base, el backoffice
 * volvería a ofrecer filtrar por una columna que no es la verdad.
 */
const W1 = { id: 'w1', is_active: true }
const W2 = { id: 'w2', is_active: true }
const CERRADO = { id: 'w0', is_active: false }

describe('servesFromWarehouses (regla de ebim.serving_warehouses)', () => {
  it('sin almacenes la tienda está en modo catálogo', () => {
    expect(servesFromWarehouses([], [])).toBe(false)
  })

  it('sin vínculos la abastecen todos los almacenes activos de la sociedad', () => {
    expect(servesFromWarehouses([W1], [])).toBe(true)
  })

  it('sin vínculos y solo almacenes inactivos: catálogo', () => {
    expect(servesFromWarehouses([CERRADO], [])).toBe(false)
  })

  it('un vínculo INACTIVO no cuenta: es como no tener vínculos', () => {
    // Con almacén activo en la sociedad → la abastecen todos los activos.
    expect(servesFromWarehouses([W1], [{ warehouse_id: 'w1', is_active: false }])).toBe(true)
    // Sin almacén activo → catálogo, aunque el vínculo exista.
    expect(servesFromWarehouses([CERRADO], [{ warehouse_id: 'w0', is_active: false }])).toBe(false)
  })

  it('con vínculos activos solo cuentan esos, y solo si su almacén está activo', () => {
    // El único vínculo activo apunta a un almacén cerrado: no la abastece nadie,
    // aunque la sociedad tenga otro almacén activo.
    expect(servesFromWarehouses([W1, CERRADO], [{ warehouse_id: 'w0', is_active: true }])).toBe(false)
    expect(servesFromWarehouses([W1, W2], [{ warehouse_id: 'w2', is_active: true }])).toBe(true)
  })

  it('un vínculo a un almacén de otra sociedad (fuera de la lista) no abastece', () => {
    expect(servesFromWarehouses([W1], [{ warehouse_id: 'ajeno', is_active: true }])).toBe(false)
  })
})
