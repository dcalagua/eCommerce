import { describe, expect, it } from 'vitest'
import {
  DEFAULT_HOME_LAYOUT,
  DEFAULT_THEME_PRESET,
  HOME_SECTION_IDS,
  MAX_ITEMS_LIMITS,
  THEME_PRESETS,
  normalizeHomeLayout,
  normalizeStorefrontStyle,
  normalizeThemePreset,
  sanitizeHomeLayout,
} from './presets'

/**
 * Los contratos del Theme Engine.
 *
 * Todo lo que se prueba aquí entra por la puerta menos fiable que tiene la
 * vitrina: una respuesta pública de la base, que puede venir de una versión
 * anterior al despliegue, de una fila escrita a mano o de un editor que guardó
 * algo raro. La regla es una y no admite matices: **lo que no se entiende cae a
 * un valor seguro y la tienda sigue en pie**. Una vitrina en blanco porque un
 * JSON traía una clave de más no es un fallo de validación, es una tienda
 * cerrada.
 *
 * Por eso ninguna de estas funciones lanza. Normalizan.
 */

describe('el preset', () => {
  it('acepta los cinco y solo los cinco', () => {
    for (const preset of ['universal', 'retail', 'premium', 'catalog', 'departments'] as const) {
      expect(normalizeThemePreset(preset)).toBe(preset)
    }
    expect(Object.keys(THEME_PRESETS).sort()).toEqual([
      'catalog',
      'departments',
      'premium',
      'retail',
      'universal',
    ])
  })

  it('universal es el suelo: lo desconocido, lo ausente y lo que no es texto caen ahí', () => {
    expect(DEFAULT_THEME_PRESET).toBe('universal')
    for (const basura of ['pharmacy', 'fashion', '', null, undefined, 42, {}, [], true]) {
      expect(normalizeThemePreset(basura)).toBe('universal')
    }
  })

  /**
   * Sin normalizar mayúsculas ni espacios a propósito.
   *
   * El valor lo escribe la base contra una lista cerrada, no una persona. Si
   * llega `'Retail'` es que algo escribió fuera del contrato, y adivinar la
   * intención esconde el defecto en vez de enseñarlo.
   */
  it('no adivina: `Retail` no es `retail`', () => {
    expect(normalizeThemePreset('Retail')).toBe('universal')
    expect(normalizeThemePreset(' retail ')).toBe('universal')
  })
})

describe('los presets como datos', () => {
  it('los cuatro resuelven todas las variantes, sin huecos', () => {
    for (const [nombre, definicion] of Object.entries(THEME_PRESETS)) {
      expect(definicion.id, nombre).toBe(nombre)
      expect(definicion.headerVariant, nombre).toBeTruthy()
      expect(definicion.heroVariant, nombre).toBeTruthy()
      expect(definicion.productCardVariant, nombre).toBeTruthy()
      expect(definicion.categoryVariant, nombre).toBeTruthy()
      expect(definicion.contentWidth, nombre).toBeTruthy()
      expect(definicion.imageRatio, nombre).toBeTruthy()
      expect(definicion.sectionSpacing, nombre).toBeTruthy()
      expect(definicion.gridColumns.xs, nombre).toBeGreaterThan(0)
      expect(definicion.gridColumns.sm, nombre).toBeGreaterThan(0)
      expect(definicion.gridColumns.lg, nombre).toBeGreaterThan(0)
    }
  })

  /**
   * `universal` tiene que ser lo que la vitrina ya hacía.
   *
   * Es la mitad del contrato de compatibilidad: una tienda que nunca eligió
   * tema debe verse exactamente igual después de esta fase. Los valores de aquí
   * salen de los componentes actuales —`ProductGrid` reparte 2/3/4, la vitrina
   * va en `Container maxWidth="lg"`, `ProductMedia` viene con `1 / 1`— y
   * cambiarlos sin querer es cambiarle la tienda a todo el mundo.
   */
  it('universal sigue su lámina v3 (cinco por fila en escritorio)', () => {
    const universal = THEME_PRESETS.universal
    expect(universal.contentWidth).toBe('lg')
    expect(universal.imageRatio).toBe('square')
    expect(universal.productCardVariant).toBe('comfortable')
    expect(universal.gridColumns).toEqual({ xs: 2, sm: 3, lg: 5 })
  })

  it('los cinco se distinguen entre si: un preset que no cambia nada no es un preset', () => {
    const firmas = Object.values(THEME_PRESETS).map((d) =>
      JSON.stringify({ ...d, id: null }),
    )
    expect(new Set(firmas).size).toBe(5)
  })
})

describe('el estilo de la tienda', () => {
  it('sin nada guardado, hereda del preset', () => {
    expect(normalizeStorefrontStyle(undefined, 'premium')).toEqual({
      headerVariant: THEME_PRESETS.premium.headerVariant,
      heroVariant: THEME_PRESETS.premium.heroVariant,
      productCardVariant: THEME_PRESETS.premium.productCardVariant,
      categoryVariant: THEME_PRESETS.premium.categoryVariant,
      contentWidth: THEME_PRESETS.premium.contentWidth,
      imageRatio: THEME_PRESETS.premium.imageRatio,
      sectionSpacing: THEME_PRESETS.premium.sectionSpacing,
      // Storefront V3 · P02 · El encaje de la foto, que salió de la tarjeta.
      productMediaFit: THEME_PRESETS.premium.productMediaFit,
    })
  })

  it('un override valido gana al preset; el resto sigue heredando', () => {
    const estilo = normalizeStorefrontStyle({ imageRatio: 'portrait' }, 'retail')
    expect(estilo.imageRatio).toBe('portrait')
    expect(estilo.contentWidth).toBe(THEME_PRESETS.retail.contentWidth)
  })

  it('un valor fuera de la lista cae al del preset, no rompe el objeto entero', () => {
    const estilo = normalizeStorefrontStyle(
      { imageRatio: 'cinemascope', contentWidth: 'xl' },
      'universal',
    )
    expect(estilo.imageRatio).toBe(THEME_PRESETS.universal.imageRatio)
    expect(estilo.contentWidth).toBe('xl')
  })

  /**
   * Nada de CSS, HTML, JavaScript ni URLs.
   *
   * No hace falta detectarlos ni sanearlos: la lista de claves es cerrada y la
   * de valores también, así que cualquier cosa que no esté en ellas se cae por
   * no estar. Es más seguro que cualquier filtro, porque no depende de haber
   * previsto el ataque.
   */
  it('ignora claves desconocidas, incluidas las peligrosas', () => {
    const estilo = normalizeStorefrontStyle(
      {
        css: 'body{display:none}',
        html: '<script>alert(1)</script>',
        onClick: 'alert(1)',
        backgroundUrl: 'https://evil.test/x.png',
        __proto__: { contaminado: true },
        contentWidth: 'xl',
      },
      'universal',
    )

    expect(estilo).not.toHaveProperty('css')
    expect(estilo).not.toHaveProperty('html')
    expect(estilo).not.toHaveProperty('onClick')
    expect(estilo).not.toHaveProperty('backgroundUrl')
    expect(estilo).not.toHaveProperty('contaminado')
    expect(Object.keys(estilo).sort()).toEqual([
      'categoryVariant',
      'contentWidth',
      'headerVariant',
      'heroVariant',
      'imageRatio',
      'productCardVariant',
      // Storefront V3 · P02
      'productMediaFit',
      'sectionSpacing',
    ])
    // Y lo valido del mismo objeto se conserva: una clave sucia no invalida
    // la configuracion entera.
    expect(estilo.contentWidth).toBe('xl')
  })

  it('lo que no es un objeto cae entero al preset', () => {
    for (const basura of [null, 'texto', 42, [], true]) {
      expect(normalizeStorefrontStyle(basura, 'catalog')).toEqual(
        normalizeStorefrontStyle({}, 'catalog'),
      )
    }
  })
})

describe('el orden de la Home', () => {
  it('sin nada guardado devuelve el orden heredado', () => {
    expect(normalizeHomeLayout(undefined)).toEqual(DEFAULT_HOME_LAYOUT)
    expect(normalizeHomeLayout(null)).toEqual(DEFAULT_HOME_LAYOUT)
    expect(normalizeHomeLayout('{}')).toEqual(DEFAULT_HOME_LAYOUT)
  })

  it('el orden por defecto es el que la vitrina ya pintaba', () => {
    expect(DEFAULT_HOME_LAYOUT.version).toBe(1)
    expect(DEFAULT_HOME_LAYOUT.sections.filter((s) => s.enabled).map((s) => s.id)).toEqual([
      'hero',
      'services',
      'offers',
      'cms',
      'promotions',
      'brands',
      'new-arrivals',
      'best-sellers',
      'trust',
    ])
  })

  it('respeta el orden guardado', () => {
    const layout = normalizeHomeLayout({
      version: 1,
      sections: [
        { id: 'brands', enabled: true },
        { id: 'hero', enabled: true },
      ],
    })
    expect(layout.sections.slice(0, 2).map((s) => s.id)).toEqual(['brands', 'hero'])
  })

  /**
   * Una sección que el editor no conocía tiene que aparecer igual.
   *
   * El layout se guarda una vez y el catálogo de secciones crece después. Si lo
   * guardado fuera la lista completa, cada sección nueva exigiría reescribir la
   * configuración de todas las tiendas, y hasta entonces sería invisible. Se
   * añaden al final con su estado por defecto: lo que el comercio ordenó se
   * respeta, y lo que no conocía no se pierde.
   */
  it('completa con las secciones que faltan, al final y con su valor por defecto', () => {
    const layout = normalizeHomeLayout({ version: 1, sections: [{ id: 'trust', enabled: true }] })
    expect(layout.sections[0]?.id).toBe('trust')
    expect(layout.sections.map((s) => s.id).sort()).toEqual([...HOME_SECTION_IDS].sort())
  })

  it('ignora los identificadores que no existen', () => {
    const layout = normalizeHomeLayout({
      version: 1,
      sections: [{ id: 'hero', enabled: true }, { id: 'banner-magico', enabled: true }],
    })
    expect(layout.sections.map((s) => s.id)).not.toContain('banner-magico')
  })

  it('un id repetido no pinta la seccion dos veces: gana la primera', () => {
    const layout = normalizeHomeLayout({
      version: 1,
      sections: [
        { id: 'hero', enabled: false },
        { id: 'hero', enabled: true },
      ],
    })
    expect(layout.sections.filter((s) => s.id === 'hero')).toHaveLength(1)
    expect(layout.sections[0]).toMatchObject({ id: 'hero', enabled: false })
  })

  it('apagar una seccion la conserva en la lista, apagada', () => {
    const layout = normalizeHomeLayout({
      version: 1,
      sections: [{ id: 'promotions', enabled: false }],
    })
    expect(layout.sections.find((s) => s.id === 'promotions')?.enabled).toBe(false)
  })

  it('`enabled` que no es booleano cae al valor por defecto de la seccion', () => {
    const layout = normalizeHomeLayout({
      version: 1,
      sections: [{ id: 'hero', enabled: 'si' }],
    })
    expect(layout.sections.find((s) => s.id === 'hero')?.enabled).toBe(true)
  })
})

describe('maxItems', () => {
  it('solo existe donde hay una coleccion que recortar', () => {
    const layout = normalizeHomeLayout({
      version: 1,
      sections: [
        { id: 'offers', enabled: true, maxItems: 6 },
        { id: 'hero', enabled: true, maxItems: 6 },
      ],
    })
    expect(layout.sections.find((s) => s.id === 'offers')?.maxItems).toBe(6)
    // El hero enseña UNA cosa: un tope ahí no significa nada.
    expect(layout.sections.find((s) => s.id === 'hero')).not.toHaveProperty('maxItems')
  })

  it('se recorta a los limites, no se rechaza la seccion entera', () => {
    const layout = normalizeHomeLayout({
      version: 1,
      sections: [
        { id: 'offers', enabled: true, maxItems: 9999 },
        { id: 'brands', enabled: true, maxItems: 0 },
      ],
    })
    expect(layout.sections.find((s) => s.id === 'offers')?.maxItems).toBe(MAX_ITEMS_LIMITS.max)
    expect(layout.sections.find((s) => s.id === 'brands')?.maxItems).toBe(MAX_ITEMS_LIMITS.min)
  })

  it('lo que no es un entero se ignora y la seccion usa su tope natural', () => {
    for (const basura of ['12', 4.5, NaN, Infinity, null, {}]) {
      const layout = normalizeHomeLayout({
        version: 1,
        sections: [{ id: 'offers', enabled: true, maxItems: basura }],
      })
      expect(layout.sections.find((s) => s.id === 'offers')).not.toHaveProperty('maxItems')
    }
  })
})

/**
 * Home Layout V2: la presentación por sección (Storefront V3 · P06).
 *
 * ## Lo que estas pruebas protegen
 *
 * Que una fila guardada en V1 **se resuelva exactamente igual que antes**. Es la
 * mitad del trato de la fase: la base acepta las dos versiones, y el
 * normalizador tiene que leer la vieja sin cambiarla de significado. Si V1
 * empezara a resolverse distinto, aplicar V3 cambiaría la portada de cada tienda
 * que existe hoy — y ninguna lo pidió.
 *
 * Y que la versión describa el CONTENIDO y no la fecha del despliegue: una
 * tienda que solo ordenó sus secciones sigue siendo V1.
 */
describe('el orden de la Home acepta V1 y V2', () => {
  it('una configuración V1 se lee igual que siempre', () => {
    const guardado = { version: 1, sections: [{ id: 'offers', enabled: false, maxItems: 8 }] }
    const layout = normalizeHomeLayout(guardado)

    const ofertas = layout.sections.find((s) => s.id === 'offers')
    expect(ofertas).toEqual({ id: 'offers', enabled: false, maxItems: 8 })
    // Y sin presentación: la ausencia significa `auto`, que es lo que resuelve
    // el compositor con el tema.
    expect(ofertas?.presentation).toBeUndefined()
  })

  it('lo que se GUARDA de una configuración V1 sigue declarando V1', () => {
    // La versión describe el contenido. Escribir `2` en la fila de una tienda
    // que no usa presentaciones haría creer que usa algo que no usa.
    const guardado = { version: 1, sections: [{ id: 'hero', enabled: true }] }
    expect(sanitizeHomeLayout(guardado).version).toBe(1)
  })

  it('en cuanto hay una presentación, lo guardado declara V2', () => {
    const guardado = {
      version: 1,
      sections: [{ id: 'featured', enabled: true, presentation: { variant: 'grid' } }],
    }
    const saneado = sanitizeHomeLayout(guardado)

    expect(saneado.version).toBe(2)
    expect(saneado.sections[0]?.presentation).toEqual({ variant: 'grid' })
  })

  it('una presentación que no encaja con su sección no se guarda', () => {
    // `logos` es de marcas: en una fila de producto no significa nada.
    const saneado = sanitizeHomeLayout({
      version: 2,
      sections: [{ id: 'featured', enabled: true, presentation: { variant: 'logos' } }],
    })

    expect(saneado.sections[0]?.presentation).toBeUndefined()
    // Y al no quedar ninguna presentación, vuelve a declararse V1.
    expect(saneado.version).toBe(1)
  })

  it('las secciones SIN tope también pueden tener presentación', () => {
    // El ritmo de las familias o de las marcas no depende de cuántos elementos
    // enseñan, así que el saneador no puede atarlo al tope.
    const saneado = sanitizeHomeLayout({
      version: 2,
      sections: [{ id: 'categories', enabled: true, presentation: { variant: 'mosaic' } }],
    })

    expect(saneado.sections[0]).toEqual({
      id: 'categories',
      enabled: true,
      presentation: { variant: 'mosaic' },
    })
  })

  it('el CSS colado en una presentación no sobrevive al saneador', () => {
    const saneado = sanitizeHomeLayout({
      version: 2,
      sections: [
        {
          id: 'offers',
          enabled: true,
          presentation: { css: '.x{display:none}', variant: 'band', surface: 'soft' },
        },
      ],
    })

    // El CSS no sobrevive; la variante y la superficie sí, porque las eligió el
    // comercio. `band` se guarda aunque hoy coincida con lo que su tema
    // resolvería: una elección explícita tiene que seguir en pie el día que el
    // tema cambie de opinión.
    expect(saneado.sections[0]?.presentation).toEqual({ variant: 'band', surface: 'soft' })
  })
})
