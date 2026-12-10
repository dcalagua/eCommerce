#!/usr/bin/env node
/**
 * Tenencia en migraciones NUEVAS (EBIM-STD-DB-001 · D-02, D-03). Corre en CI.
 *
 * - D-02: toda tabla con `company_id` declara una clave única que incluye `id`
 *   y `company_id` —la convención del repo es `unique (id, organization_id,
 *   company_id)`—, y sus referencias a otra tabla de negocio incluyen la
 *   compañía: `foreign key (x_id, organization_id, company_id) references t
 *   (id, organization_id, company_id)`. Así una fila nunca apunta a otra
 *   compañía aunque una policy falle.
 * - D-03: un índice sobre una tabla de negocio empieza por `company_id` u
 *   `organization_id`: la RLS filtra por esa columna en cada consulta.
 *
 * Solo mira migraciones con versión >= CUTOFF. Las anteriores ya están
 * aplicadas y no se editan (D-16); se ponen al día al tocar cada tabla, con una
 * migración nueva (fase 5 del plan de lineamientos, ADR 024).
 *
 * Es un chequeo ESTÁTICO por patrones, no un parser de SQL: cubre la forma en
 * que este repo escribe migraciones. Si da un falso positivo legítimo, se
 * agrega una excepción con motivo en EXCEPTIONS, en un PR.
 *
 * Uso:  node scripts/check-migration-tenancy.mjs
 */
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations')

export const CUTOFF = '20261211000000'

/** `archivo.sql:tabla` → motivo. Vacío a propósito. */
export const EXCEPTIONS = new Map()

function stripSqlComments(sql) {
  return sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '')
}

const norm = (name) => name.toLowerCase().replace(/"/g, '').replace(/^public\./, '')

/** Cuerpo entre paréntesis balanceados a partir de `start` (que apunta a `(`). */
function balanced(sql, start) {
  let depth = 0
  for (let i = start; i < sql.length; i++) {
    if (sql[i] === '(') depth++
    else if (sql[i] === ')' && --depth === 0) return sql.slice(start + 1, i)
  }
  return sql.slice(start + 1)
}

/** Tablas creadas en un archivo: [{ name, body }]. */
export function createdTables(sql) {
  const clean = stripSqlComments(sql)
  const re = /create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."]+)\s*\(/gi
  const out = []
  for (let m; (m = re.exec(clean)); ) out.push({ name: norm(m[1]), body: balanced(clean, re.lastIndex - 1) })
  return out
}

const hasCompanyColumn = (body) => /(^|[,(\s])company_id\s+uuid\b/i.test(body)

/** Nombres de las tablas de negocio (con company_id) en TODAS las migraciones. */
export function tenantTables(files) {
  const set = new Set()
  for (const sql of files) for (const t of createdTables(sql)) if (hasCompanyColumn(t.body)) set.add(t.name)
  return set
}

/** `unique (...)` o `primary key (...)` cuya lista lleva `id` y `company_id`, en cualquier orden. */
const UNIQUE_LIST = /(?:unique(?:\s+nulls\s+not\s+distinct)?|primary\s+key)\s*\(([^)]*)\)/gi
const listHasTenantKey = (list) => {
  const cols = list.split(',').map((c) => c.trim().toLowerCase())
  return cols.includes('id') && cols.includes('company_id')
}
const hasCompositeUnique = (text) => [...text.matchAll(UNIQUE_LIST)].some((m) => listHasTenantKey(m[1] ?? ''))

/** Problemas de un archivo nuevo. `tenant` = tablas de negocio conocidas. */
export function checkTenancy(fileName, sql, tenant) {
  const problems = []
  const clean = stripSqlComments(sql)
  const skip = (table) => EXCEPTIONS.has(`${fileName}:${table}`)

  for (const { name, body } of createdTables(sql)) {
    if (!hasCompanyColumn(body) || skip(name)) continue
    const alters = [...clean.matchAll(new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?(?:public\\.)?"?${name.replace(/^.*\./, '')}"?\\s[^;]*`, 'gi'))].map((m) => m[0])
    if (!hasCompositeUnique(body) && !alters.some(hasCompositeUnique)) {
      problems.push(`${fileName}: ${name} no declara unique (id, organization_id, company_id) (D-02)`)
    }
    // Referencias simples a otra tabla de negocio: `references t (id)` o `references t`.
    const refRe = /references\s+([\w."]+)\s*(\(([^)]*)\))?/gi
    for (let m; (m = refRe.exec(body)); ) {
      const target = norm(m[1])
      if (!tenant.has(target)) continue
      const cols = (m[3] ?? 'id').split(',').map((c) => c.trim().toLowerCase())
      if (!cols.includes('company_id')) {
        problems.push(`${fileName}: ${name} referencia ${target} sin la compañía; usa (…, organization_id, company_id) (D-02). Si ${target} aún no tiene unique (id, organization_id, company_id), agrégalo en esta misma migración`)
      }
    }
  }

  const indexRe = /create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?[\w"]*\s+on\s+(?:only\s+)?([\w."]+)\s*(?:using\s+\w+\s*)?\(/gi
  for (let m; (m = indexRe.exec(clean)); ) {
    const table = norm(m[1])
    if (!tenant.has(table) || skip(table)) continue
    const first = balanced(clean, indexRe.lastIndex - 1).split(',')[0].trim().toLowerCase()
    if (first !== 'company_id' && first !== 'organization_id') {
      problems.push(`${fileName}: índice sobre ${table} empieza por «${first}»; va primero company_id u organization_id (D-03)`)
    }
  }
  return problems
}

export function checkAll(entries, cutoff = CUTOFF) {
  const tenant = tenantTables(entries.map((e) => e.sql))
  return entries.filter((e) => e.name.slice(0, 14) >= cutoff).flatMap((e) => checkTenancy(e.name, e.sql, tenant))
}

const isMain = (a) => a && resolve(a).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
if (isMain(process.argv[1])) {
  const entries = readdirSync(DIR)
    .filter((n) => n.endsWith('.sql'))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(DIR, name), 'utf8') }))
  const problems = checkAll(entries)
  if (problems.length > 0) {
    console.error('[check:migrations] Tenencia en migraciones nuevas (D-02/D-03):')
    for (const p of problems) console.error(`  - ${p}`)
    process.exit(1)
  }
  const nuevas = entries.filter((e) => e.name.slice(0, 14) >= CUTOFF).length
  console.log(`[check:migrations] ${nuevas} migraciones desde ${CUTOFF}, tenencia correcta.`)
}
