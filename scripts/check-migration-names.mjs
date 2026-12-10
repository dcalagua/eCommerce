#!/usr/bin/env node
/**
 * Nombres de migración (EBIM-STD-DB-001 · D-15). Corre en CI.
 *
 * Regla: `YYYYMMDDHHMMSS_verbo_objeto.sql`, con fecha y hora posibles, versión
 * única y no más de un día en el futuro (una fecha futura suele ser un dígito
 * mal puesto, y desordena todo lo que se cree después).
 *
 * Las migraciones YA APLICADAS con nombre inválido no se renombran: cambiar la
 * versión rompería el historial de cada base donde ya corrieron. Se listan aquí
 * por NOMBRE EXACTO, con su motivo, y no por patrón: una excepción nueva exige
 * editar este archivo en un PR, que es donde se discute.
 *
 * Uso:  node scripts/check-migration-names.mjs   (o `npm run check:migrations`)
 */
import { readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations')

/** Excepciones históricas, aplicadas antes de la regla (2026-12-10). */
export const LEGACY = new Map([
  ['20260902240000_catalog_discounted_filter.sql', 'hora 24: aplicada en QAS antes de D-15'],
])

const NAME_RE = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_[a-z0-9]+(?:_[a-z0-9]+)*\.sql$/

/** Devuelve el motivo por el que el nombre no vale, o null si vale. */
export function invalidReason(name, now = new Date()) {
  const m = NAME_RE.exec(name)
  if (!m) return 'no sigue YYYYMMDDHHMMSS_verbo_objeto.sql (minúsculas, números y _)'
  const [, y, mo, d, h, mi, s] = m.map(Number)
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s))
  const real =
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d &&
    date.getUTCHours() === h &&
    date.getUTCMinutes() === mi &&
    date.getUTCSeconds() === s
  if (!real) return 'fecha u hora imposible'
  if (date.getTime() > now.getTime() + 24 * 60 * 60 * 1000) return 'fecha en el futuro'
  return null
}

export function checkMigrationNames(names, now = new Date()) {
  const problems = []
  const byVersion = new Map()
  for (const name of names) {
    if (!name.endsWith('.sql')) continue
    const version = name.slice(0, 14)
    byVersion.set(version, [...(byVersion.get(version) ?? []), name])
    if (LEGACY.has(name)) continue
    const reason = invalidReason(name, now)
    if (reason) problems.push(`${name}: ${reason}`)
  }
  for (const [version, files] of byVersion) {
    if (files.length < 2) continue
    const nuevos = files.filter((f) => !LEGACY.has(f))
    if (nuevos.length > 0) problems.push(`versión ${version} repetida: ${files.join(', ')}`)
  }
  for (const name of LEGACY.keys()) {
    if (!names.includes(name)) problems.push(`${name}: excepción que ya no existe, quítala de LEGACY`)
  }
  return problems
}

const isMain = (a) => a && resolve(a).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
if (isMain(process.argv[1])) {
  const names = readdirSync(DIR).sort()
  const problems = checkMigrationNames(names)
  if (problems.length > 0) {
    console.error('[check:migrations] Nombres de migración inválidos (D-15):')
    for (const p of problems) console.error(`  - ${p}`)
    console.error('Crea las migraciones con `supabase migration new <verbo_objeto>`.')
    process.exit(1)
  }
  console.log(`[check:migrations] ${names.length} migraciones, nombres válidos.`)
}
