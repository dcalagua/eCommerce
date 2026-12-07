import { Box, Button, Skeleton, Stack, Typography } from '@mui/material'
import { Suspense, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { SearchQuery } from '@/domain/ports/search'
import { useI18n } from '@/shared/i18n/i18n-context'
import { visuallyHidden } from '@mui/utils'
import { CategoryCircles, CategoryDoorGrid, CategoryIconCards, CategoryPills } from '../components/CategoryDoors'
import { CategoryMosaic } from '../components/CategoryMosaic'
import { DepartmentsHero } from '../components/DepartmentsHero'
import { DepartmentsRail } from '../components/DepartmentsRail'
import { ProductGrid } from '../components/ProductGrid'
import { SectionHeading } from '../components/SectionHeading'
import { StoreSectionFrame } from '../components/StoreSectionFrame'
import { StoreValueProps } from '../components/StoreValueProps'
import { useBestSellers, useCatalogSearch, useSignedStoreAssets, useSignedThumbnails } from '../hooks'
import { isStorePreview } from '../previewBridge'
import { hitToPublicProduct } from '../search'
import { blockHref, inkOver, type BlockSettings, type HomeBlock } from '../theme/blocks'
import type { HomeSectionData } from './types'

/**
 * La portada personalizada: pinta los bloques del comercio, en su orden.
 *
 * Todo sale de listas cerradas (`theme/blocks.ts`) y de los mismos componentes
 * que usan los demás temas: las tarjetas conservan precio anterior, precio de
 * empresa y favorito.
 */
const AIRE = { none: 0, s: 1.5, m: 3, l: 6 } as const
const ALTO = {
  s: { xs: 220, md: 260 },
  m: { xs: 320, md: 420 },
  l: { xs: 420, md: 580 },
} as const

/** El fondo elegido y la tinta que se lee encima. */
function colores(s: BlockSettings, acento: string | null): { fondo: string | undefined; tinta: string | undefined } {
  const fondo = s.background
  if (fondo?.startsWith('#')) return { fondo, tinta: s.ink ?? inkOver(fondo) }
  if (fondo === 'accent') return { fondo: 'var(--accent)', tinta: s.ink ?? inkOver(acento ?? '#056769') }
  if (fondo === 'dark') return { fondo: '#14171c', tinta: s.ink ?? '#ffffff' }
  if (fondo === 'soft') return { fondo: 'color-mix(in srgb, var(--accent) 8%, var(--card))', tinta: s.ink }
  return { fondo: undefined, tinta: s.ink }
}

const JUSTIFICA = { left: 'flex-start', center: 'center', right: 'flex-end' } as const

/** Enlace interno con `Link`; externo con `<a>`. */
function Enlace({ href, children, label }: { href: string; children: ReactNode; label?: string | undefined }) {
  const sx = {
    display: 'block',
    color: 'inherit',
    textDecoration: 'none',
    '&:focus-visible': { outline: '3px solid var(--accent-deep)', outlineOffset: 2 },
  }
  return href.startsWith('/') ? (
    <Box component={Link} to={href} aria-label={label} sx={sx}>
      {children}
    </Box>
  ) : (
    <Box component="a" href={href} aria-label={label} sx={sx}>
      {children}
    </Box>
  )
}

function Boton({ href, children, claro }: { href: string; children: ReactNode; claro: boolean }) {
  const destino = href.startsWith('/') ? { component: Link, to: href } : { href }
  return (
    <Button
      {...destino}
      variant="contained"
      disableElevation
      sx={{
        px: 3.5,
        py: 1.25,
        borderRadius: 'var(--sf-pill)',
        textTransform: 'none',
        fontWeight: 800,
        fontSize: 15,
        bgcolor: claro ? '#fff' : 'var(--text)',
        color: claro ? '#14171c' : 'var(--bg)',
        '&:hover': { bgcolor: claro ? '#eceef1' : 'var(--text)', opacity: claro ? 1 : 0.88 },
      }}
    >
      {children}
    </Button>
  )
}

interface BlockProps {
  readonly s: BlockSettings
  readonly data: HomeSectionData
  readonly assets: Record<string, string>
}

function BloqueBanner({ s, data, assets }: BlockProps) {
  const foto = s.image ? (assets[s.image] ?? null) : null
  const href = blockHref(s.href, data.storeSlug)
  const { tinta } = colores(s, data.store.accent_color)
  const align = s.align ?? 'left'
  const hayTexto = Boolean(s.title || s.text || (s.button && href))
  const sobreFoto = Boolean(s.image)
  const tintaFinal = s.ink ?? (sobreFoto ? '#ffffff' : (tinta ?? 'var(--text)'))
  const oscuro = !(sobreFoto || tinta === '#ffffff')
  const velo =
    align === 'center'
      ? 'rgba(10,12,18,.5)'
      : `linear-gradient(${align === 'left' ? 90 : 270}deg, rgba(10,12,18,.72) 0%, rgba(10,12,18,.4) 45%, rgba(10,12,18,0) 80%)`

  const cuerpo = (
    <Box sx={{ position: 'relative', display: 'flex', alignItems: 'center', minHeight: ALTO[s.size ?? 'm'], overflow: 'hidden' }}>
      {foto ? (
        <Box
          component="img"
          src={foto}
          alt={hayTexto ? '' : (s.title ?? data.store.name)}
          sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
        />
      ) : null}
      {foto && hayTexto ? <Box aria-hidden sx={{ position: 'absolute', inset: 0, background: velo }} /> : null}
      {hayTexto ? (
        <Stack
          sx={{
            position: 'relative',
            width: '100%',
            maxWidth: 1536,
            mx: 'auto',
            px: { xs: 2.5, sm: 4, md: 8 },
            py: 4,
            gap: 2,
            color: tintaFinal,
            textAlign: align,
            alignItems: JUSTIFICA[align],
          }}
        >
          {s.title ? (
            <Typography
              component="h2"
              sx={{
                // `!important`: los temas fijan el tamaño de los `h2` de la página.
                fontSize: 'clamp(30px, 4.6vw, 60px) !important',
                fontWeight: 800,
                lineHeight: 1.08,
                letterSpacing: '-0.03em',
                maxWidth: 760,
                textWrap: 'balance',
                overflowWrap: 'anywhere',
              }}
            >
              {s.title}
            </Typography>
          ) : null}
          {s.text ? (
            <Typography sx={{ fontSize: { xs: 16, md: 19 }, lineHeight: 1.5, maxWidth: 620, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
              {s.text}
            </Typography>
          ) : null}
          {s.button && href ? (
            <Boton href={href} claro={!oscuro}>
              {s.button}
            </Boton>
          ) : null}
        </Stack>
      ) : null}
    </Box>
  )
  // Sin botón, el banner entero es el enlace.
  return href && !s.button ? (
    <Enlace href={href} label={s.title ?? data.store.name}>
      {cuerpo}
    </Enlace>
  ) : (
    cuerpo
  )
}

function BloqueCategorias({ s, data }: BlockProps) {
  const familias = data.categorias.slice(0, s.limit ?? 24)
  if (familias.length === 0) return null
  const titulo = s.title ?? data.t('store.categories.shopBy')
  const comunes = { categories: familias, storeSlug: data.storeSlug, ariaLabel: titulo }
  return (
    <Cuerpo titulo={titulo}>
      {s.layout === 'tiles' ? (
        <CategoryDoorGrid {...comunes} />
      ) : s.layout === 'mosaic' ? (
        <CategoryMosaic {...comunes} />
      ) : s.layout === 'icons' ? (
        <CategoryIconCards {...comunes} />
      ) : s.layout === 'pills' ? (
        <CategoryPills {...comunes} />
      ) : (
        <CategoryCircles {...comunes} />
      )}
    </Cuerpo>
  )
}

function BloqueProductos({ s, data }: BlockProps) {
  const fuente = s.source ?? 'recent'
  const limite = s.limit ?? 8
  const consulta: SearchQuery = useMemo(
    () => ({
      term: '',
      filters: {
        ...(fuente === 'offers' ? { discounted: true } : {}),
        ...(fuente === 'category' && s.category ? { category: s.category } : {}),
      },
      sort: fuente === 'offers' ? 'discount' : 'recent',
      limit: limite,
      offset: 0,
    }),
    [fuente, limite, s.category],
  )
  const deBusqueda = useCatalogSearch(data.storeSlug, consulta, fuente !== 'best')
  const masVendidos = useBestSellers(fuente === 'best' ? data.storeSlug : undefined, data.store.store_id)
  const productos =
    fuente === 'best'
      ? // Una tienda sin ventas todavía enseña lo recomendado, no un hueco.
        (masVendidos.data?.length ? masVendidos.data : data.masVendido).slice(0, limite)
      : (deBusqueda.data?.items ?? []).map((hit) => hitToPublicProduct(hit, data.store.store_id))
  const miniaturas = useSignedThumbnails(productos.map((p) => p.primary_image_path))
  const cargando = fuente === 'best' ? masVendidos.isPending : deBusqueda.isPending

  const familia = data.categorias.find((c) => c.slug === s.category)?.name
  const titulo =
    s.title ??
    (fuente === 'offers'
      ? data.t('store.nav.offers')
      : fuente === 'best'
        ? data.t('store.row.bestSellers')
        : fuente === 'category' && familia
          ? familia
          : data.t('store.row.new'))
  const verTodo =
    fuente === 'offers'
      ? '?ver=todo&oferta=1'
      : fuente === 'category' && s.category
        ? `?c=${encodeURIComponent(s.category)}`
        : '?ver=todo'
  const columnas = s.columns ?? 4

  if (!cargando && productos.length === 0) return null
  return (
    <Cuerpo
      titulo={titulo}
      accion={
        <Button
          component={Link}
          to={`/s/${data.storeSlug}${verTodo}`}
          size="small"
          // `!important`: el tema lo pinta con el acento, que no se lee sobre un fondo oscuro.
          sx={{ ...(s.background && s.background !== 'none' ? { color: 'inherit !important' } : {}), fontWeight: 700, textTransform: 'none' }}
        >
          {data.t('store.row.seeAll')}
        </Button>
      }
    >
      {cargando ? (
        <Skeleton variant="rounded" height={280} />
      ) : (
        <Box
          data-block-layout={s.layout === 'rail' ? 'rail' : 'grid'}
          sx={{
            '--sf-grid-lg': String(columnas),
            '--sf-grid-sm': String(Math.min(columnas, 3)),
            '--sf-grid-xs': String(Math.min(columnas, 2)),
            ...(s.layout === 'rail'
              ? {
                  '&& > div': {
                    gridTemplateColumns: 'none',
                    gridAutoFlow: 'column',
                    gridAutoColumns: {
                      xs: columnas === 1 ? '84%' : '46%',
                      sm: '31%',
                      lg: `calc((100% - ${(columnas - 1) * 20}px) / ${columnas})`,
                    },
                    overflowX: 'auto',
                    scrollSnapType: 'x proximity',
                    pb: 1,
                    '& > *': { scrollSnapAlign: 'start' },
                  },
                }
              : {}),
          }}
        >
          <ProductGrid
            products={productos}
            storeSlug={data.storeSlug}
            thumbnails={miniaturas}
            favorites={data.favorites}
            onToggleFavorite={data.onToggleFavorite}
            onQuickView={data.onQuickView}
            onPrefetch={data.onPrefetch}
          />
        </Box>
      )}
    </Cuerpo>
  )
}

function BloqueMarcas({ s, data }: BlockProps) {
  const marcas = data.brands.slice(0, s.limit ?? 24)
  if (marcas.length === 0) return null
  return (
    <Cuerpo titulo={s.title ?? data.t('store.brands.title')}>
      <Box
        sx={
          s.layout === 'grid'
            ? { '& .sf-dep-rail > * > *': { flexWrap: 'wrap', overflow: 'visible' } }
            : undefined
        }
      >
        <DepartmentsRail
          storeSlug={data.storeSlug}
          categories={[]}
          brands={marcas}
          selectedBrands={[]}
          onBrand={data.onSelectBrand}
        />
      </Box>
    </Cuerpo>
  )
}

function BloqueTexto({ s, data }: BlockProps) {
  const href = blockHref(s.href, data.storeSlug)
  if (!s.title && !s.text) return null
  const align = s.align ?? 'center'
  const { tinta } = colores(s, data.store.accent_color)
  const titular = { s: 'clamp(20px, 2vw, 24px)', m: 'clamp(24px, 3vw, 34px)', l: 'clamp(30px, 4.4vw, 52px)' }[s.size ?? 'm']
  return (
    <Stack sx={{ gap: 1.5, textAlign: align, alignItems: JUSTIFICA[align] }}>
      {s.title ? (
        <Typography component="h2" sx={{ fontSize: `${titular} !important`, fontWeight: 800, lineHeight: 1.15, letterSpacing: '-0.025em', overflowWrap: 'anywhere' }}>
          {s.title}
        </Typography>
      ) : null}
      {s.text ? (
        <Typography sx={{ fontSize: s.size === 'l' ? 18 : 16, lineHeight: 1.65, maxWidth: 760, whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
          {s.text}
        </Typography>
      ) : null}
      {s.button && href ? (
        <Boton href={href} claro={tinta === '#ffffff'}>
          {s.button}
        </Boton>
      ) : null}
    </Stack>
  )
}

function BloqueImagenes({ s, data, assets }: BlockProps) {
  const imagenes = s.images ?? []
  if (imagenes.length === 0) return null
  const columnas = Math.min(s.columns ?? 2, imagenes.length)
  const proporcion = { s: '3 / 1', m: '16 / 9', l: '1 / 1' }[s.size ?? 'm']
  return (
    <Cuerpo titulo={s.title}>
      <Box
        sx={{
          display: 'grid',
          gap: { xs: 1.25, md: 2 },
          gridTemplateColumns: {
            xs: `repeat(${columnas > 2 ? 2 : 1}, minmax(0, 1fr))`,
            md: `repeat(${columnas}, minmax(0, 1fr))`,
          },
        }}
      >
        {imagenes.map((imagen, i) => {
          const href = blockHref(imagen.href, data.storeSlug)
          const foto = (
            <Box sx={{ aspectRatio: proporcion, borderRadius: 'var(--sf-radius)', overflow: 'hidden', bgcolor: 'var(--neutral-soft)' }}>
              {assets[imagen.image] ? (
                <Box
                  component="img"
                  src={assets[imagen.image]}
                  alt={imagen.alt ?? ''}
                  loading="lazy"
                  sx={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              ) : null}
            </Box>
          )
          return href ? (
            <Enlace key={`${imagen.image}-${i}`} href={href} label={imagen.alt ?? s.title ?? data.store.name}>
              {foto}
            </Enlace>
          ) : (
            <Box key={`${imagen.image}-${i}`}>{foto}</Box>
          )
        })}
      </Box>
    </Cuerpo>
  )
}

function BloqueVideo({ s, data, assets }: BlockProps) {
  if (!s.video) return null
  const url = assets[s.video]
  return (
    <Cuerpo titulo={s.title}>
      <Box sx={{ width: '100%', maxWidth: { s: 480, m: 860, l: 'none' }[s.size ?? 'l'], mx: 'auto' }}>
        {url ? (
          <Box
            component="video"
            src={`${url}#t=0.5`}
            controls
            playsInline
            preload="metadata"
            aria-label={s.title ?? data.store.name}
            sx={{ display: 'block', width: '100%', maxHeight: '80vh', borderRadius: 'var(--sf-radius)', bgcolor: '#0b0b0b' }}
          />
        ) : (
          <Skeleton variant="rounded" sx={{ width: '100%', height: 'auto', aspectRatio: '16 / 9' }} />
        )}
      </Box>
    </Cuerpo>
  )
}

/** Título del bloque y, debajo, su contenido con la tinta normal (las tarjetas son claras). */
function Cuerpo({ titulo, accion, children }: { titulo?: string | undefined; accion?: ReactNode; children: ReactNode }) {
  return (
    <Stack component="section" {...(titulo ? { 'aria-label': titulo } : {})} sx={{ gap: 2, minWidth: 0 }}>
      {titulo ? <SectionHeading title={titulo} action={accion} /> : null}
      <Box sx={{ color: 'var(--text)', minWidth: 0 }}>{children}</Box>
    </Stack>
  )
}

/** Los que dibujan su propio fondo hasta el borde del marco. */
const AL_BORDE = new Set<HomeBlock['type']>(['banner', 'campaigns'])

function contenidoDe(block: HomeBlock, props: BlockProps, sizeFinder: ReactNode): ReactNode {
  const { data } = props
  switch (block.type) {
    case 'banner':
      return <BloqueBanner {...props} />
    case 'campaigns':
      return data.promociones.length > 0 ? (
        <DepartmentsHero
          promotions={data.promociones.slice(0, 6)}
          {...(data.promoAssets ? { assets: data.promoAssets } : {})}
          storeSlug={data.storeSlug}
          currency={data.store.currency}
        />
      ) : null
    case 'categories':
      return <BloqueCategorias {...props} />
    case 'products':
      return <BloqueProductos {...props} />
    case 'brands':
      return <BloqueMarcas {...props} />
    case 'text':
      return <BloqueTexto {...props} />
    case 'image':
      return <BloqueImagenes {...props} />
    case 'video':
      return <BloqueVideo {...props} />
    case 'benefits':
      return (
        <Cuerpo>
          <StoreValueProps store={data.store} />
        </Cuerpo>
      )
    case 'sizes':
      return <Cuerpo>{sizeFinder}</Cuerpo>
  }
}

/** Lo que aún no tiene qué enseñar: en la vista previa se dice, en la tienda no existe. */
function estaVacio(block: HomeBlock, data: HomeSectionData, sizeFinder: ReactNode): boolean {
  const s = block.settings
  switch (block.type) {
    case 'text':
      return !s.title && !s.text
    case 'banner':
      return !s.title && !s.text && !s.image
    case 'image':
      return !s.images?.length
    case 'video':
      return !s.video
    case 'campaigns':
      return data.promociones.length === 0
    case 'categories':
      return data.categorias.length === 0
    case 'brands':
      return data.brands.length === 0
    case 'sizes':
      return !sizeFinder
    default:
      return false
  }
}

export function HomeBlocks({
  blocks,
  data,
  sizeFinder,
}: {
  blocks: readonly HomeBlock[]
  data: HomeSectionData
  sizeFinder: ReactNode
}) {
  const { t } = useI18n()
  const [previa] = useState(isStorePreview)
  const activos = blocks.filter((b) => b.enabled)
  const assets = useSignedStoreAssets(
    activos.flatMap((b) => [
      b.settings.image ?? null,
      b.settings.video ?? null,
      ...(b.settings.images ?? []).map((i) => i.image),
    ]),
  )
  const pintables = previa ? activos : activos.filter((b) => !estaVacio(b, data, sizeFinder))
  const primero = pintables[0]
  const pegado = primero && AL_BORDE.has(primero.type) && primero.settings.wide && (primero.settings.space ?? 'none') === 'none'

  return (
    <Box data-home-blocks={pintables.length} {...(pegado ? { 'data-blocks-flush': '' } : {})} sx={{ minWidth: 0 }}>
      <Typography component="h1" sx={visuallyHidden}>
        {data.store.name}
      </Typography>
      {pintables.length === 0 ? (
        <Aviso>{t('store.blocks.empty')}</Aviso>
      ) : (
        pintables.map((block) => {
          const s = block.settings
          const vacio = estaVacio(block, data, sizeFinder)
          const { fondo, tinta } = colores(s, data.store.accent_color)
          const alBorde = AL_BORDE.has(block.type) && !vacio
          // Con fondo propio el aire va DENTRO del color; sin él, separa bloques.
          const aire = AIRE[s.space ?? 'm']
          return (
            <Box key={block.id} data-preview-section={block.id} data-block={block.type} sx={{ minWidth: 0 }}>
              <StoreSectionFrame
                presentation={{ variant: 'fixed', surface: 'plain', width: s.wide ? 'bleed' : 'contained' }}
                sectionId={block.id}
                background={fondo ?? (alBorde ? 'transparent' : undefined)}
                ink={tinta}
                flush={alBorde}
              >
                <Box sx={{ py: aire, minWidth: 0, ...(tinta ? { color: tinta } : {}) }}>
                  {vacio ? (
                    <Aviso>{t(`store.blocks.hint.${block.type}` as 'store.blocks.empty')}</Aviso>
                  ) : (
                    <Suspense fallback={null}>{contenidoDe(block, { s, data, assets }, sizeFinder)}</Suspense>
                  )}
                </Box>
              </StoreSectionFrame>
            </Box>
          )
        })
      )}
    </Box>
  )
}

/** Solo en la vista previa del taller. */
function Aviso({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        display: 'grid',
        placeItems: 'center',
        minHeight: 160,
        my: 2,
        p: 3,
        textAlign: 'center',
        fontWeight: 600,
        color: 'var(--muted)',
        border: '2px dashed var(--border)',
        borderRadius: 'var(--sf-radius)',
        bgcolor: 'var(--card)',
      }}
    >
      {children}
    </Box>
  )
}
