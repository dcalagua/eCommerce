// Regenera src/size-baseline.json (F-03 / F-11). Úsalo SOLO para bajar un
// número después de partir un archivo: la prueba de arquitectura rechaza que
// un archivo crezca o que entre uno nuevo por encima del límite.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC = 'src'
export const LIMITS = { tsx: 800, ts: 400 }
export const EXEMPT = [/^shared\/i18n\/messages\./, /^shared\/lib\/database\.types\.ts$/]

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full)
  }
  return out
}

// Nunca sube un número ya registrado: regenerar no puede servir para crecer.
const FILE = join(SRC, 'size-baseline.json')
const previous = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}
const baseline = {}
for (const full of walk(SRC).sort()) {
  const path = relative(SRC, full).replace(/\\/g, '/')
  if (path.startsWith('test/') || EXEMPT.some((re) => re.test(path))) continue
  const lines = readFileSync(full, 'utf8').split(/\r?\n/).length
  const limit = path.endsWith('.tsx') ? LIMITS.tsx : LIMITS.ts
  if (lines > limit) baseline[path] = path in previous ? Math.min(previous[path], lines) : lines
}
writeFileSync(FILE, JSON.stringify(baseline, null, 2) + '\n')
console.log(`${Object.keys(baseline).length} archivos por encima del límite`)
