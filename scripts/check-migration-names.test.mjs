// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { checkMigrationNames, invalidReason, LEGACY } from './check-migration-names.mjs'

const NOW = new Date('2026-12-10T12:00:00Z')

describe('check-migration-names (D-15)', () => {
  it('acepta el formato estándar', () => {
    expect(invalidReason('20261209153012_add_due_at_to_work_orders.sql', NOW)).toBeNull()
  })

  it.each([
    ['20261209253000_fix.sql', 'fecha u hora imposible'],
    ['20260231120000_fix.sql', 'fecha u hora imposible'],
    ['20261209126000_fix.sql', 'fecha u hora imposible'],
    ['migration_final_v2.sql', 'no sigue'],
    ['20261209120000_Add_Prices.sql', 'no sigue'],
    ['20261209120000_.sql', 'no sigue'],
    ['20271209120000_fix.sql', 'fecha en el futuro'],
  ])('rechaza %s', (name, motivo) => {
    expect(invalidReason(name, NOW)).toContain(motivo)
  })

  it('rechaza una versión repetida nueva', () => {
    const problems = checkMigrationNames(
      [...LEGACY.keys(), '20261209120000_add_prices.sql', '20261209120000_add_taxes.sql'],
      NOW,
    )
    expect(problems).toEqual([expect.stringContaining('versión 20261209120000 repetida')])
  })

  it('las excepciones históricas pasan, y solo por nombre exacto', () => {
    expect(checkMigrationNames([...LEGACY.keys()], NOW)).toEqual([])
    const problems = checkMigrationNames(
      [...LEGACY.keys(), '20260902240000_otra_cosa.sql'],
      NOW,
    )
    // Falla por la hora y, además, por repetir la versión de la excepción.
    expect(problems).toEqual([
      expect.stringContaining('20260902240000_otra_cosa.sql: fecha u hora imposible'),
      expect.stringContaining('versión 20260902240000 repetida'),
    ])
  })

  it('una excepción que desaparece obliga a limpiar la lista', () => {
    const [primera, ...resto] = [...LEGACY.keys()]
    expect(checkMigrationNames(resto, NOW)).toEqual([expect.stringContaining(`${primera}: excepción`)])
  })
})
