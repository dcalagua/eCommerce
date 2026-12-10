import { Box, Button, Skeleton, Stack, Typography } from '@mui/material'
import { Suspense, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { SearchQuery } from '@/domain/ports/search'
import { useI18n } from '@/shared/i18n/i18n-context'
import { visuallyHidden } from '@mui/utils'
import { iconoDe } from '../categoryIcon'
import { AutoRail } from '../components/AutoRail'
import { CampaignBento } from '../components/CampaignBento'
import { DepartmentsRail } from '../components/DepartmentsRail'
import { ProductGrid } from '../components/ProductGrid'
import { SectionHeading } from '../components/SectionHeading'
import { StoreSectionFrame } from '../components/StoreSectionFrame'
import { StoreValueProps } from '../components/StoreValueProps'
import { useBestSellers, useCatalogSearch, useSignedStoreAssets, useSignedThumbnails } from '../hooks'
import { isStorePreview } from '../previewBridge'
import { hitToPublicProduct } from '../search'
import { discountPercent } from '../types'
import { blockHref, inkOver, type BlockSettings, type HomeBlock } from '../theme/blocks'
import type { HomeSectionData } from './types'

/**
 * La portada personalizada: pinta los bloques del comercio, en su orden.
 *
 * Todo sale de listas cerradas (`theme/blocks.ts`) y se viste en `custom.css`. Las
 * tarjetas son las de siempre: conservan precio anterior, precio de empresa y favorito.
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
        px: 4,
        py: 1.75,
        borderRadius: 0,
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
  const { fondo, tinta } = colores(s, data.store.accent_color)
  const align = s.align ?? 'left'
  const hayTexto = Boolean(s.title || s.text || (s.button && href))
  const sobreFoto = Boolean(s.image)
  // Con texto a un lado, la foto va al otro en diagonal; al centro, detrás del texto.
  const partido = Boolean(sobreFoto && hayTexto && align !== 'center')
  // Sin fondo elegido el banner va sobre la tinta de la tienda, y encima de una foto hay velo: blanco.
  const tintaFinal = s.ink ?? (!fondo || (sobreFoto && !partido) ? '#ffffff' : (tinta ?? 'var(--text)'))

  const cuerpo = (
    <Box
      className="cx-banner"
      data-split={partido ? align : undefined}
      sx={{
        minHeight: ALTO[s.size ?? 'm'],
        background: fondo ?? 'var(--cx-ink)',
      }}
    >
      {foto ? (
        <Box
          component="img"
          src={foto}
          alt={hayTexto ? '' : (s.title ?? data.store.name)}
          className="cx-banner-img"
        />
      ) : null}
      {foto && hayTexto && !partido ? <Box aria-hidden sx={{ position: 'absolute', inset: 0, background: 'rgba(10,12,18,.58)' }} /> : null}
      {hayTexto ? (
        <Stack
          className="cx-banner-copy"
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
                fontSize: 'clamp(36px, 6vw, 92px) !important',
                fontWeight: 800,
                lineHeight: 0.98,
                letterSpacing: '-0.035em',
                maxWidth: 980,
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
            <Boton href={href} claro={tintaFinal === '#ffffff'}>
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
  return (
    <Cuerpo titulo={titulo}>
      <Box component="nav" aria-label={titulo} className="cx-cats" data-layout={s.layout ?? 'circles'} data-count={familias.length}>
        {familias.map((familia) => {
          const Icono = iconoDe(familia.name)
          return (
            <Link key={familia.category_id} to={`/s/${data.storeSlug}?c=${encodeURIComponent(familia.slug)}`} className="cx-cat">
              <span className="cx-cat-media" aria-hidden data-fit={familia.imageFit ?? 'cover'}>
                {familia.imageUrl && s.layout !== 'icons' ? <img src={familia.imageUrl} alt="" loading="lazy" /> : <Icono />}
              </span>
              <span className="cx-cat-name">{familia.name}</span>
            </Link>
          )
        })}
      </Box>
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
  const carril = s.layout === 'rail'
  // En carril, o con la foto de su familia, el bloque es un estante: un panel a color y los productos al lado.
  const estante = carril || fuente === 'category'
  const foto = data.categorias.find((c) => c.slug === s.category)?.imageUrl
  const rebaja = fuente === 'offers' ? Math.max(0, ...productos.map((p) => discountPercent(p) ?? 0)) : 0
  // En rejilla, la primera oferta ocupa cuatro casillas si las demás completan las filas.
  const destaca = fuente === 'offers' && !estante && columnas >= 3 && productos.length >= columnas
  const visibles = destaca
    ? productos.slice(0, Math.floor((productos.length + 3) / columnas) * columnas - 3)
    : productos
  const enlace = `/s/${data.storeSlug}${verTodo}`

  if (!cargando && productos.length === 0) return null

  const rejilla = cargando ? (
    <Skeleton variant="rounded" height={280} />
  ) : (
    <Box
      data-block-layout={carril ? 'rail' : 'grid'}
      {...(destaca ? { 'data-block-lead': '' } : {})}
      sx={{
        '--sf-grid-lg': String(columnas),
        '--sf-grid-sm': String(Math.min(columnas, estante ? 2 : 3)),
        '--sf-grid-xs': String(Math.min(columnas, 2)),
        ...(carril
          ? {
              '&& > div': {
                gridTemplateColumns: 'none',
                gridAutoFlow: 'column',
                gridAutoColumns: {
                  xs: columnas === 1 ? '84%' : '58%',
                  sm: '44%',
                  lg: `calc((100% - ${Math.max(1, columnas - 2) * 12}px) / ${Math.max(2, columnas - 1)} - 10px)`,
                },
              },
            }
          : {}),
      }}
    >
      <ProductGrid
        products={visibles}
        storeSlug={data.storeSlug}
        thumbnails={miniaturas}
        favorites={data.favorites}
        onToggleFavorite={data.onToggleFavorite}
        onQuickView={data.onQuickView}
        onPrefetch={data.onPrefetch}
      />
    </Box>
  )

  if (estante) {
    return (
      <Box component="section" aria-label={titulo} className="cx-shelf" data-source={fuente}>
        <div className="cx-shelf-panel">
          <Typography component="h2" className="cx-shelf-title">
            {titulo}
          </Typography>
          {rebaja > 0 ? <span className="cx-shelf-pct">{`-${rebaja}%`}</span> : null}
          {fuente === 'category' && foto ? <img className="cx-shelf-img" src={foto} alt="" loading="lazy" /> : null}
          <Link to={enlace} className="cx-go">
            {data.t('store.row.seeAll')}
          </Link>
        </div>
        <Box className="cx-shelf-body" sx={{ color: 'var(--text)' }}>
          {carril && !cargando ? <AutoRail>{rejilla}</AutoRail> : rejilla}
        </Box>
      </Box>
    )
  }

  return (
    <Cuerpo
      titulo={titulo}
      accion={
        <Link to={enlace} className="cx-go">
          {data.t('store.row.seeAll')}
        </Link>
      }
    >
      {rejilla}
    </Cuerpo>
  )
}

function BloqueMarcas({ s, data }: BlockProps) {
  const marcas = data.brands.slice(0, s.limit ?? 24)
  if (marcas.length === 0) return null
  return (
    <Cuerpo titulo={s.title ?? data.t('store.brands.title')}>
      <Box className="cx-brands" data-layout={s.layout === 'grid' ? 'grid' : 'rail'}>
        <DepartmentsRail
          storeSlug={data.storeSlug}
          categories={[]}
          brands={marcas}
          auto={s.layout !== 'grid'}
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
  const titular = { s: 'clamp(24px, 2.6vw, 34px)', m: 'clamp(32px, 4.8vw, 68px)', l: 'clamp(40px, 7vw, 108px)' }[s.size ?? 'm']
  return (
    <Stack className="cx-text" data-align={align} sx={{ gap: 2, textAlign: align, alignItems: JUSTIFICA[align] }}>
      {s.title ? (
        <Typography component="h2" sx={{ fontSize: `${titular} !important`, fontWeight: 800, lineHeight: 1, letterSpacing: '-0.035em', textWrap: 'balance', overflowWrap: 'anywhere' }}>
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
        className="cx-images"
        // La primera foto ocupa cuatro casillas si las demás completan las filas.
        data-lead={columnas >= 3 && (imagenes.length + 3) % columnas === 0 ? '' : undefined}
        sx={{
          display: 'grid',
          gap: 1,
          gridTemplateColumns: {
            xs: `repeat(${columnas > 2 ? 2 : 1}, minmax(0, 1fr))`,
            md: `repeat(${columnas}, minmax(0, 1fr))`,
          },
        }}
      >
        {imagenes.map((imagen, i) => {
          const href = blockHref(imagen.href, data.storeSlug)
          const foto = (
            <Box className="cx-image" sx={{ aspectRatio: proporcion, overflow: 'hidden', bgcolor: 'var(--neutral-soft)' }}>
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
      <Box className="cx-video" sx={{ width: '100%', maxWidth: { s: 480, m: 860, l: 'none' }[s.size ?? 'l'], mx: 'auto' }}>
        {url ? (
          <Box
            component="video"
            src={`${url}#t=0.5`}
            controls
            playsInline
            preload="metadata"
            aria-label={s.title ?? data.store.name}
            sx={{ display: 'block', width: '100%', maxHeight: '80vh', borderRadius: 'var(--sf-radius)', bgcolor: 'var(--media-bg)' }}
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
        <CampaignBento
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
