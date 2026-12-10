// @vitest-environment node
/**
 * `_shared/env.ts` (EBIM-STD-DB-001 · D-21): lectura de entorno del borde.
 * Los valores de prueba son inventados y cortos a propósito: no tienen la
 * forma de una clave real (ver `scripts/secret-scan.mjs`).
 */
import { describe, expect, it } from 'vitest'
import {
  pickKey,
  readEnv,
  requireEnv,
  supabasePublishableKey,
  supabaseSecretKey,
  supabaseUrl,
  type EnvReader,
} from '../functions/_shared/env.ts'

const reader = (vars: Record<string, string>): EnvReader => (name) => vars[name]

describe('readEnv / requireEnv', () => {
  it('vacío o solo espacios cuenta como ausente', () => {
    expect(readEnv(reader({ A: '   ' }), 'A')).toBeUndefined()
    expect(readEnv(reader({ A: ' x ' }), 'A')).toBe('x')
  })

  it('el error nombra la variable y nunca un valor', () => {
    expect(() => requireEnv(reader({}), 'EBIM_WORKER_KEY')).toThrowError(/EBIM_WORKER_KEY/)
    expect(() => supabaseUrl(reader({}))).toThrowError(/SUPABASE_URL/)
  })
})

describe('claves de Supabase: antigua primero, nueva de respaldo', () => {
  it('con las dos, manda la antigua (comportamiento de siempre)', () => {
    const get = reader({
      SUPABASE_ANON_KEY: 'anon-antigua',
      SUPABASE_PUBLISHABLE_KEYS: '{"default":"sb_publishable_nueva"}',
      SUPABASE_SERVICE_ROLE_KEY: 'srv-antigua',
      SUPABASE_SECRET_KEYS: '{"default":"srv-nueva"}',
    })
    expect(supabasePublishableKey(get)).toBe('anon-antigua')
    expect(supabaseSecretKey(get)).toBe('srv-antigua')
  })

  it('sin la antigua, toma la nueva', () => {
    const get = reader({
      SUPABASE_PUBLISHABLE_KEYS: '{"default":"sb_publishable_nueva"}',
      SUPABASE_SECRET_KEYS: '{"otra":"x","default":"srv-nueva"}',
    })
    expect(supabasePublishableKey(get)).toBe('sb_publishable_nueva')
    expect(supabaseSecretKey(get)).toBe('srv-nueva')
  })

  it('sin ninguna, falla nombrando las dos variables', () => {
    expect(() => supabaseSecretKey(reader({}))).toThrowError(
      /SUPABASE_SERVICE_ROLE_KEY \(o SUPABASE_SECRET_KEYS\)/,
    )
  })
})

describe('pickKey', () => {
  it.each([
    ['{"default":"k1"}', 'k1'],
    ['{"solo":"k2"}', 'k2'],
    ['{"a":"k1","b":"k2"}', undefined],
    ['{"default":""}', undefined],
    ['["k1"]', undefined],
    ['sb_publishable_suelta', 'sb_publishable_suelta'],
    ['no-es-clave', undefined],
  ])('%s → %s', (raw, esperado) => {
    expect(pickKey(raw)).toBe(esperado)
  })
})
