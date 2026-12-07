// @vitest-environment node
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { BLOCK_DEFAULTS, HOME_BLOCK_TYPES, sanitizeHomeBlocks } from '../../src/features/storefront/theme/blocks'
import { asRole, claimsFor, createTestDatabase, expectFailure, TENANT_A, TENANT_B } from './harness'

/** La portada personalizada en la base: qué entra en `home_layout.blocks`. */
let db: PGlite
const tiendas: Record<string, string> = {}
const UUID = '0a000000-0000-4000-8000-0000000000f1'

beforeAll(async () => {
  db = await createTestDatabase()
  for (const tenant of [TENANT_A, TENANT_B]) {
    await db.query(`select public.bootstrap_tenant($1, $2, $3, $4, $5, $6, $7, $8, 'PEN')`, [
      tenant.organizationId,
      tenant.companyId,
      tenant.slug,
      `Cuenta ${tenant.slug}`,
      tenant.adminEmail,
      tenant.ownerId,
      tenant.storeSlug,
      `Tienda ${tenant.slug}`,
    ])
    const { rows } = await db.query<{ id: string }>('select id from public.stores where slug = $1', [tenant.storeSlug])
    tiendas[tenant.slug] = rows[0]!.id
  }
})
afterAll(() => db.close())

const guardar = (blocks: unknown, extra: object = {}, tienda = tiendas[TENANT_A.slug]!) =>
  asRole(db, 'authenticated', claimsFor(TENANT_A), async () => {
    const { rows } = await db.query<{ store_id: string }>(
      'update public.store_settings set home_layout = $1 where store_id = $2 returning store_id',
      [{ version: 3, sections: [], custom: true, blocks, ...extra }, tienda],
    )
    return rows
  })
const bloque = (settings: object, resto: object = {}) => ({ id: 'a', type: 'banner', enabled: true, settings, ...resto })

describe('la base y la portada personalizada', () => {
  it('acepta todos los bloques tal como nacen y los campos completos', async () => {
    const todos = HOME_BLOCK_TYPES.map((type) => ({ id: type, type, enabled: true, settings: BLOCK_DEFAULTS[type] }))
    expect(await guardar(todos)).toHaveLength(1)

    const completo = bloque({
      title: 'Hola',
      text: 'Línea 1\nLínea 2',
      button: 'Ver',
      href: '?ver=todo&oferta=1',
      image: `${UUID}/${UUID}/content/content-${UUID}.jpg`,
      images: [{ image: `${UUID}/${UUID}/content/content-${UUID}.webp`, href: 'https://ejemplo.com/a?b=1', alt: 'Foto' }],
      video: `${UUID}/${UUID}/content/video-${UUID}.mp4`,
      background: '#a1B2c3',
      ink: '#000000',
      category: '4x4-suv',
      columns: 6,
      limit: 24,
      wide: false,
    })
    // Lo mismo que admite la base es lo que no toca el saneador de la aplicación.
    expect(sanitizeHomeBlocks([completo])).toEqual([completo])
    expect(await guardar([completo])).toHaveLength(1)
    expect(await guardar([])).toHaveLength(1)
  })

  it.each([
    ['un tipo desconocido', bloque({}, { type: 'html' })],
    ['una clave desconocida', bloque({ css: 'x' })],
    ['marcado en el texto', bloque({ text: '<script>' })],
    ['un enlace peligroso', bloque({ href: 'javascript:alert(1)' })],
    ['un enlace a otro dominio disfrazado', bloque({ href: '//otro.com' })],
    ['la barra invertida', bloque({ href: '/\\otro.com' })],
    ['una imagen de fuera del bucket', bloque({ image: 'https://otro.com/x.jpg' })],
    ['un enlace peligroso en una imagen', bloque({ images: [{ image: `${UUID}/${UUID}/content/a.jpg`, href: 'data:x' }] })],
    ['imágenes que no son lista', bloque({ images: 'x' })],
    ['un color que no lo es', bloque({ background: 'url(x)' })],
    ['más columnas de las que hay', bloque({ columns: 7 })],
    ['ajustes que no son objeto', bloque([] as object)],
  ])('rechaza %s', async (_, malo) => {
    await expectFailure(() => guardar([malo]))
  })

  it('rechaza bloques repetidos, más de treinta y bloques en la versión 2', async () => {
    await expectFailure(() => guardar([bloque({}), bloque({})]))
    await expectFailure(() => guardar(Array.from({ length: 31 }, (_, i) => bloque({}, { id: `b${i}` }))))
    await expectFailure(() => guardar([bloque({})], { version: 2 }))
  })

  it('una sociedad no cambia la portada de otra', async () => {
    const antes = await db.query('select home_layout from public.store_settings where store_id = $1', [tiendas[TENANT_B.slug]])
    expect(await guardar([bloque({})], {}, tiendas[TENANT_B.slug])).toHaveLength(0)
    const despues = await db.query('select home_layout from public.store_settings where store_id = $1', [tiendas[TENANT_B.slug]])
    expect(despues.rows).toEqual(antes.rows)
  })
})
