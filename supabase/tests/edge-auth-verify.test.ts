// @vitest-environment node
/**
 * EBIM-STD-DB-001 · D-18, D-19 y D-20, comprobados leyendo el código del borde.
 *
 *  - D-20: ninguna Edge Function lee claims de un token sin verificar su firma.
 *    `decodeClaims` solo lo llama `_runtime/verify.ts`, después de
 *    `auth.getUser()`; las funciones usan `requireVerifiedTenantContext` o
 *    `verifyHubToken`.
 *  - D-18: cada `verify_jwt = false` de `config.toml` lleva su comentario
 *    justo encima, que dice qué la autentica en lugar del gateway.
 *  - D-19: el `*` de CORS solo lo pide el código (`PUBLIC_ORIGINS`) y solo en
 *    las funciones públicas listadas aquí.
 */
import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, sep } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const FUNCTIONS = join(ROOT, 'supabase', 'functions')
const leer = (ruta: string) => readFileSync(ruta, 'utf8')
const rel = (ruta: string) => relative(FUNCTIONS, ruta).split(sep).join('/')

function archivosTs(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) return archivosTs(ruta)
    return nombre.endsWith('.ts') && !nombre.endsWith('.test.ts') ? [ruta] : []
  })
}

const TODOS = archivosTs(FUNCTIONS)
const ENTRADAS = readdirSync(FUNCTIONS)
  .filter((dir) => !dir.startsWith('_'))
  .map((dir) => join(FUNCTIONS, dir, 'index.ts'))
  .filter((ruta) => existsSync(ruta))

/** Únicas funciones que responden `*`: contenido público sin sesión. */
const PUBLICAS_CORS = new Set(['storefront-seo/index.ts'])

describe('D-20 · el token se verifica antes de leer el tenant', () => {
  it('decodeClaims solo se usa dentro de _runtime/verify.ts', () => {
    const usos = TODOS.filter((ruta) => !rel(ruta).startsWith('_shared/auth.ts'))
      .filter((ruta) => /\bdecodeClaims\s*\(/.test(leer(ruta)))
      .map(rel)
    expect(usos).toEqual(['_runtime/verify.ts'])
  })

  it('no existe un atajo sin verificar (requireTenantContext)', () => {
    const usos = TODOS.filter((ruta) => /\brequireTenantContext\b/.test(leer(ruta))).map(rel)
    expect(usos).toEqual([])
  })

  it('verifyHubToken valida con auth.getUser y compara el sub', () => {
    const src = leer(join(FUNCTIONS, '_runtime', 'verify.ts'))
    expect(src).toMatch(/auth\.getUser\(token\)/)
    expect(src).toMatch(/claims\.sub !== data\.user\.id/)
    expect(src).toMatch(/export async function requireVerifiedTenantContext/)
  })

  it.each(ENTRADAS.map(rel))('%s: si arma contexto de tenant, lo arma verificado', (archivo) => {
    const src = leer(join(FUNCTIONS, archivo))
    if (!/\btenantContext\s*\(|requireVerifiedTenantContext/.test(src)) return
    expect(src).toMatch(/await (requireVerifiedTenantContext|verifyHubToken)\(request\)/)
  })
})

describe('D-18 · verify_jwt = false siempre justificado', () => {
  const toml = leer(join(ROOT, 'supabase', 'config.toml')).replace(/\r\n/g, '\n')
  const lineas = toml.split('\n')
  const abiertas = lineas
    .map((linea, i) => ({ linea, i }))
    .filter(({ linea, i }) => /^\[functions\.[^\]]+\]$/.test(linea) && /^verify_jwt\s*=\s*false/.test(lineas[i + 1] ?? ''))

  it('hay funciones con verify_jwt = false que revisar', () => {
    expect(abiertas.length).toBeGreaterThan(0)
  })

  it.each(abiertas.map(({ linea, i }) => [linea, i] as const))('%s lleva comentario encima', (_, i) => {
    expect(lineas[i - 1] ?? '').toMatch(/^#/)
  })
})

describe('D-19 · CORS cerrado por defecto', () => {
  it('ninguna función escribe el comodín a mano', () => {
    const conComodin = TODOS.filter((ruta) => rel(ruta) !== '_shared/cors.ts')
      .filter((ruta) => /Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"]/.test(leer(ruta)))
      .map(rel)
    expect(conComodin).toEqual([])
  })

  it('PUBLIC_ORIGINS solo en las funciones públicas declaradas', () => {
    const usan = ENTRADAS.filter((ruta) => /\bPUBLIC_ORIGINS\b/.test(leer(ruta))).map(rel)
    for (const archivo of usan) expect(PUBLICAS_CORS.has(archivo), archivo).toBe(true)
  })
})
