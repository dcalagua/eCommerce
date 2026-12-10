import AddShoppingCartRoundedIcon from '@mui/icons-material/AddShoppingCartRounded'
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded'
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded'
import { Box, IconButton, Stack, Typography } from '@mui/material'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useI18n } from '@/shared/i18n/i18n-context'
import { formatMoney } from '@/features/storefront/displayMoney'
import { TS } from '@/theme/tokens'
import { track } from '../analytics'
import { useAddToCart } from '../cart/useAddToCart'
import { discountPercent, type PublicProduct } from '../types'
import { useCatalogCommercialPrices } from '../commerce/catalogPrices'
import { ProductCard } from './ProductCard'
import { ProductMedia } from './ProductMedia'
import { SectionHeading } from './SectionHeading'
import { StoreSplitBand } from './StoreSplitBand'

/**
 * La banda que ocupa el centro de la portada: lo REBAJADO y lo DESTACADO.
 *
 * ## Por qué las dos juntas y en dos anchos distintos
 *
 * Son dos preguntas seguidas y no la misma: «¿qué está de oferta?» se responde
 * con tres productos y su porcentaje —una lista corta que se compara— y «¿qué
 * vendéis?» necesita ver variedad, que son seis y en rejilla. Puestas en dos
 * columnas de distinto ancho, cada una se lee por lo que es; apiladas en dos
 * filas iguales, la segunda parecía «más de lo mismo».
 *
 * En móvil se apilan, claro: dos columnas de 190 px no son dos columnas.
 */
export function OffersFeaturedBand({
  offers,
  featured,
  storeSlug,
  offersThumbs,
  featuredThumbs,
  favorites,
  onToggleFavorite,
  onQuickView,
  presentacion = 'band',
}: {
  offers: readonly PublicProduct[]
  featured: readonly PublicProduct[]
  storeSlug: string
  offersThumbs: Record<string, string>
  featuredThumbs: Record<string, string>
  favorites?: ReadonlySet<string>
  onToggleFavorite?: (productId: string) => void
  onQuickView?: (slug: string) => void
  /**
   * Cómo se reparte la banda (contrato `offers`, pintado en V3 · P08).
   *
   * `band` es la de siempre: lo rebajado y lo destacado uno al lado del otro,
   * 5fr y 7fr. Cabe todo en una franja, y es lo correcto cuando las dos cosas
   * son listas cortas.
   *
   * `split` le da a cada familia el ancho ENTERO y presenta lo rebajado como
   * mensaje al lado de los productos. La diferencia no es el adorno: en `band`
   * lo rebajado son tres tarjetas en dos quintos de pantalla —a 1280 px, 200 px
   * por tarjeta— y en `split` el descuento se lee desde la misma distancia que
   * el titular. Es lo que quiere quien vive de la promoción; el precio es que la
   * banda ocupa más alto, y por eso no es el defecto de ningún tema.
   */
  presentacion?: 'band' | 'split'
}) {
  const { t } = useI18n()
  if (offers.length === 0 && featured.length === 0) return null

  /**
   * Storefront V2 · P06 · Dos columnas SOLO si hay dos cosas que poner.
   *
   * La banda repartía siempre 5fr para lo rebajado y 7fr para lo destacado. Con
   * las dos mitades llenas está bien; con una sola —una tienda que empieza, o
   * un comercio que separó lo destacado a su propia fila— la mitad vacía se
   * quedaba reservada y la banda salía con un 40 % o un 58 % de blanco al lado
   * de su contenido.
   *
   * No es un caso raro: es el estado normal de una tienda con pocos productos,
   * que es justo cuando peor sienta.
   */
  const ambas = offers.length > 0 && featured.length > 0
  // Partida, las dos familias se apilan: cada una se queda con el ancho entero.
  const partida = presentacion === 'split'

  /**
   * «Ver todo» de las OFERTAS lleva al catálogo filtrado por lo rebajado, no al
   * catálogo entero: soltar al visitante en los 568 productos es hacerle perder
   * justo la oferta que estaba mirando.
   *
   * Sale a una constante porque en `band` va pegado al título —como acción de
   * la cabecera— y en `split` va debajo del mensaje, que es donde se pulsa
   * cuando el mensaje ocupa media pantalla. El destino es el mismo en las dos.
   */
  const verLoRebajado = (
    <Box
      component={Link}
      to={`/s/${storeSlug}?ver=todo&oferta=1`}
      sx={{
        fontSize: TS.label,
        fontWeight: 800,
        color: 'var(--accent-deep)',
        textDecoration: 'none',
        whiteSpace: 'nowrap',
        '&:hover': { textDecoration: 'underline' },
      }}
    >
      {t('store.row.seeAll')}
      <Box component="span" aria-hidden sx={{ ml: 0.5 }}>
        →
      </Box>
    </Box>
  )

  /**
   * Cuántas ofertas caben, y en cuántas columnas.
   *
   * Compartiendo banda con lo destacado caben tres. Con el ancho ENTERO —lo
   * destacado va aparte, o no hay— caben cinco.
   *
   * Las columnas NO bajan de cuatro con el ancho entero. Antes eran «tantas
   * como ofertas»: con una sola, una columna de 1.344 px, y como la foto es
   * cuadrada la tarjeta medía casi 1.500 px de alto (le pasó a `ferromax` con
   * una manguera). Un hueco a la derecha se lee como «hay pocas ofertas»; una
   * tarjeta gigante se lee como una tienda rota.
   */
  // Partida, las tarjetas comparten fila con el panel del mensaje: no es ancho entero.
  const anchoEntero = !ambas && !partida
  const tope = anchoEntero ? 5 : 3
  const visibles = offers.slice(0, tope)
  const columnas = anchoEntero ? Math.max(visibles.length, 4) : Math.min(Math.max(visibles.length, 2), 3)

  const tarjetasRebajadas = (
    <Box
      data-offer-columns={columnas}
      sx={{
        display: 'grid',
        gap: 1.25,
        gridTemplateColumns: {
          xs: 'repeat(2, minmax(0, 1fr))',
          sm: `repeat(${Math.min(columnas, 3)}, minmax(0, 1fr))`,
          md: `repeat(${columnas}, minmax(0, 1fr))`,
        },
      }}
    >
      {visibles.map((product) => (
        <OfferCard
          key={product.product_id}
          product={product}
          storeSlug={storeSlug}
          imageUrl={
            product.primary_image_path ? (offersThumbs[product.primary_image_path] ?? null) : null
          }
        />
      ))}
    </Box>
  )

  /**
   * Lo rebajado, en una de sus dos composiciones.
   *
   * En `band` es lo de siempre: cabecera con su enlace y las tarjetas debajo.
   * En `split` el titular y el enlace se van a su propia columna y las tarjetas
   * a la otra — el mismo primitivo que usa el CMS, así que el reparto y el
   * apilado en el teléfono están decididos en un solo sitio.
   */
  function SeccionRebajados() {
    const cabecera = (
      <SectionHeading
        title={t('store.row.weekDeals')}
        {...(partida ? {} : { action: verLoRebajado })}
      />
    )

    /**
     * Partida, el mensaje es un PANEL y no un título suelto.
     *
     * Era la cabecera y un enlace en media pantalla: un título pequeño flotando
     * sobre blanco al lado de tres tarjetas. Ahora la columna es una pieza con
     * el degradado de la tienda y lo único que se puede afirmar sin inventar: el
     * mayor descuento REAL de lo rebajado y cuántos productos lo están.
     */
    const mayor = offers.reduce((max, product) => Math.max(max, discountPercent(product) ?? 0), 0)
    const panel = (
      <Stack
        data-offers-panel="true"
        sx={{
          height: '100%',
          minHeight: { md: 260 },
          justifyContent: 'center',
          gap: 1.25,
          p: { xs: 2.5, md: 4 },
          borderRadius: 'var(--sf-radius)',
          background: 'var(--hero-grad)',
          color: 'var(--on-dark)',
        }}
      >
        <Typography
          component="h2"
          sx={{ fontSize: TS.label, fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', opacity: 0.9 }}
        >
          {t('store.row.weekDeals')}
        </Typography>
        {mayor > 0 ? (
          <Typography sx={{ fontSize: { xs: 40, md: 56 }, fontWeight: 900, lineHeight: 1, letterSpacing: '-0.03em' }}>
            {t('store.offers.upTo').replace('{n}', String(mayor))}
          </Typography>
        ) : null}
        <Typography sx={{ fontSize: TS.body, opacity: 0.92, maxWidth: 320 }}>
          {t('store.offers.count').replace('{n}', String(offers.length))}
        </Typography>
        <Box
          component={Link}
          to={`/s/${storeSlug}?ver=todo&oferta=1`}
          sx={{
            alignSelf: 'flex-start',
            mt: 0.5,
            px: 2,
            py: 1,
            borderRadius: 'var(--sf-pill)',
            bgcolor: 'var(--on-dark)',
            color: 'var(--accent-deep)',
            fontSize: TS.body,
            fontWeight: 800,
            textDecoration: 'none',
            '&:hover': { opacity: 0.92 },
          }}
        >
          {t('store.offers.seeAll')} →
        </Box>
      </Stack>
    )

    return (
      <Stack component="section" aria-label={t('store.row.weekDeals')} sx={{ gap: 1.25 }}>
        {partida ? (
          <StoreSplitBand copy={panel} content={tarjetasRebajadas} />
        ) : (
          <>
            {cabecera}
            {tarjetasRebajadas}
          </>
        )}
      </Stack>
    )
  }

  return (
    <Box
      data-offers-band={ambas ? 'both' : offers.length > 0 ? 'offers' : 'featured'}
      data-offers-presentation={presentacion}
      sx={{
        display: 'grid',
        gap: { xs: 2.5, md: 3 },
        gridTemplateColumns: {
          xs: '1fr',
          md: ambas && !partida ? 'minmax(0, 5fr) minmax(0, 7fr)' : '1fr',
        },
        alignItems: 'start',
      }}
    >
      {offers.length > 0 ? <SeccionRebajados /> : null}

      {featured.length > 0 ? (
        <Stack component="section" aria-label={t('store.row.highlighted')} sx={{ gap: 1.25 }}>
          <SectionHeading
            title={t('store.row.highlighted')}
            action={
              <Box
                component={Link}
                to={`/s/${storeSlug}?ver=todo`}
                sx={{
                  fontSize: TS.label,
                  fontWeight: 800,
                  color: 'var(--accent-deep)',
                  textDecoration: 'none',
                  whiteSpace: 'nowrap',
                  '&:hover': { textDecoration: 'underline' },
                }}
              >
                {t('store.row.seeAll')}
                <Box component="span" aria-hidden sx={{ ml: 0.5 }}>
                  →
                </Box>
              </Box>
            }
          />

          <FeaturedCarousel
            products={featured}
            storeSlug={storeSlug}
            thumbnails={featuredThumbs}
            {...(favorites ? { favorites } : {})}
            {...(onToggleFavorite ? { onToggleFavorite } : {})}
            {...(onQuickView ? { onQuickView } : {})}
          />
        </Stack>
      ) : null}
    </Box>
  )
}

/**
 * La tarjeta de OFERTA: el porcentaje manda.
 *
 * No es la tarjeta del catálogo con otro color. Aquí lo que decide es cuánto se
 * ahorra, así que el sello va arriba a la izquierda —donde empieza la lectura—
 * y el precio anterior viaja pegado al nuevo, que es como se compara sin
 * calcular.
 */
function OfferCard({
  product,
  storeSlug,
  imageUrl,
}: {
  product: PublicProduct
  storeSlug: string
  imageUrl: string | null
}) {
  const { t, locale } = useI18n()
  const { agregar, pending } = useAddToCart()
  const descuento = discountPercent(product)
  const disponible = product.in_stock !== false

  return (
    <Box
      sx={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        gap: 0.5,
        p: 1,
        borderRadius: 'var(--sf-radius)',
        border: '1px solid var(--sf-line)',
        bgcolor: 'var(--card)',
        boxShadow: 'var(--sf-shadow)',
      }}
    >
      {descuento !== null ? (
        <Box
          sx={{
            position: 'absolute',
            top: 8,
            left: 8,
            zIndex: 1,
            px: 0.875,
            borderRadius: 'var(--sf-pill)',
            bgcolor: 'var(--sf-discount-bg, var(--accent-deep))',
            color: 'var(--sf-discount-fg, #fff)',
            fontSize: TS.label,
            fontWeight: 800,
            lineHeight: 1.8,
          }}
        >
          {`-${descuento}%`}
        </Box>
      ) : null}

      <ProductMedia url={imageUrl} alt={product.primary_image_alt ?? product.name} fit="contain" />

      <Typography
        component={Link}
        to={`/s/${storeSlug}/product/${product.slug}`}
        sx={{
          fontSize: 12.5,
          fontWeight: 700,
          lineHeight: 1.3,
          color: 'var(--text)',
          textDecoration: 'none',
          display: '-webkit-box',
          WebkitLineClamp: 2,
          WebkitBoxOrient: 'vertical',
          overflow: 'hidden',
          // La capa que hace pulsable la tarjeta entera; el botón de comprar va
          // por encima, así que pulsarlo compra en vez de navegar.
          '&::after': { content: '""', position: 'absolute', inset: 0 },
        }}
      >
        {product.name}
      </Typography>

      <Stack direction="row" sx={{ alignItems: 'center', gap: 0.75, mt: 'auto' }}>
        <Stack sx={{ minWidth: 0 }}>
          <Typography className="tnum" sx={{ fontSize: 15, fontWeight: 900, lineHeight: 1.2 }}>
            {formatMoney(Number(product.price), product.currency, locale)}
          </Typography>
          {product.compare_at_price ? (
            <Typography
              component="s"
              className="tnum"
              sx={{ fontSize: 11.5, color: 'var(--muted)', fontWeight: 600 }}
            >
              {formatMoney(Number(product.compare_at_price), product.currency, locale)}
            </Typography>
          ) : null}
        </Stack>

        <IconButton
          size="small"
          disabled={!disponible || pending}
          aria-label={t('store.product.addToCart')}
          onClick={() => {
            void agregar(product, 1, null)
            track(storeSlug, { type: 'add_to_cart', product_id: product.product_id, quantity: 1 })
          }}
          sx={{
            position: 'relative',
            zIndex: 1,
            ml: 'auto',
            bgcolor: 'var(--accent-soft)',
            color: 'var(--accent-deep)',
            '&:hover': { bgcolor: 'var(--accent-soft)' },
          }}
        >
          <AddShoppingCartRoundedIcon sx={{ fontSize: 17 }} />
        </IconButton>
      </Stack>
    </Box>
  )
}

/** Cada cuánto avanza el escaparate. */
const PASO_MS = 5000
/** Cuántos productos entran en cada vuelta. */
const POR_VUELTA = 3

/**
 * El escaparate de destacados, pasando solo de tres en tres.
 *
 * Antes eran seis en rejilla de dos filas, y la columna de al lado —tres
 * ofertas— terminaba antes: quedaba un rectángulo blanco a la izquierda que no
 * decía nada. Con una sola fila que rota, las dos columnas acaban a la misma
 * altura y además caben más productos sin ocupar más sitio.
 *
 * Se para al pasar el ratón y con el foco dentro, y no se mueve si el sistema
 * pide menos movimiento: mismas reglas que el carrusel de ofertas, porque es el
 * mismo trato — contenido que se mueve sin que nadie lo pida.
 */
function FeaturedCarousel({
  products,
  storeSlug,
  thumbnails,
  favorites,
  onToggleFavorite,
  onQuickView,
}: {
  products: readonly PublicProduct[]
  storeSlug: string
  thumbnails: Record<string, string>
  favorites?: ReadonlySet<string>
  onToggleFavorite?: (productId: string) => void
  onQuickView?: (slug: string) => void
}) {
  const { t } = useI18n()
  const [vuelta, setVuelta] = useState(0)
  const [parado, setParado] = useState(false)

  const vueltas: PublicProduct[][] = []
  for (let i = 0; i < products.length; i += POR_VUELTA) {
    vueltas.push(products.slice(i, i + POR_VUELTA))
  }
  const total = vueltas.length

  useEffect(() => {
    if (total <= 1 || parado) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const id = window.setInterval(() => setVuelta((v) => (v + 1) % total), PASO_MS)
    return () => window.clearInterval(id)
  }, [total, parado])

  useEffect(() => {
    if (vuelta >= total) setVuelta(0)
  }, [vuelta, total])

  // Toda la banda en UNA cotización, no una por vuelta (N03).
  const commercial = useCatalogCommercialPrices(storeSlug, products)
  const actuales = vueltas[Math.min(vuelta, Math.max(total - 1, 0))] ?? []
  if (actuales.length === 0) return null

  return (
    <Stack
      sx={{ gap: 1 }}
      onMouseEnter={() => setParado(true)}
      onMouseLeave={() => setParado(false)}
      onFocusCapture={() => setParado(true)}
      onBlurCapture={() => setParado(false)}
    >
      <Box
        sx={{
          display: 'grid',
          gap: 1.25,
          gridTemplateColumns: {
            xs: 'repeat(2, minmax(0, 1fr))',
            sm: `repeat(${POR_VUELTA}, minmax(0, 1fr))`,
          },
          gridAutoRows: '1fr',
        }}
      >
        {actuales.map((product) => (
          <ProductCard
            key={product.product_id}
            reduced
            product={product}
            storeSlug={storeSlug}
            commercialPrice={commercial.get(product.product_id) ?? null}
            {...(onQuickView ? { onQuickView } : {})}
            {...(onToggleFavorite ? { onToggleFavorite } : {})}
            favorite={favorites?.has(product.product_id) ?? false}
            imageUrl={
              product.primary_image_path ? (thumbnails[product.primary_image_path] ?? null) : null
            }
          />
        ))}
      </Box>

      {total > 1 ? (
        <Stack direction="row" sx={{ gap: 0.5, alignItems: 'center', justifyContent: 'center' }}>
          <IconButton
            size="small"
            aria-label={t('store.promos.prev')}
            onClick={() => setVuelta((v) => (v - 1 + total) % total)}
          >
            <ChevronLeftRoundedIcon fontSize="small" />
          </IconButton>

          {vueltas.map((grupo, index) => (
            <Box
              key={grupo[0]?.product_id ?? index}
              component="button"
              type="button"
              aria-label={t('store.row.page').replace('{n}', String(index + 1))}
              aria-current={index === vuelta ? 'true' : undefined}
              onClick={() => setVuelta(index)}
              sx={{
                border: 0,
                p: 0,
                cursor: 'pointer',
                height: 6,
                width: index === vuelta ? 20 : 6,
                borderRadius: 999,
                bgcolor: index === vuelta ? 'var(--accent-deep)' : 'var(--sf-line-strong)',
                transition: 'width .2s ease',
                '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
              }}
            />
          ))}

          <IconButton
            size="small"
            aria-label={t('store.promos.next')}
            onClick={() => setVuelta((v) => (v + 1) % total)}
          >
            <ChevronRightRoundedIcon fontSize="small" />
          </IconButton>
        </Stack>
      ) : null}
    </Stack>
  )
}
