import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded'
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded'
import PauseRoundedIcon from '@mui/icons-material/PauseRounded'
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded'
import { Box, IconButton, Stack, Typography } from '@mui/material'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useI18n } from '@/shared/i18n/i18n-context'
import { offerBadge, vigenciaTexto } from '../offer'
import { promotionHref, type StorePromotion } from '../promotions'
import { fuenteDeCampana } from './departmentsMedia'

/** Lo que tarda en pasar a la campaña siguiente. */
const CADA_MS = 6000

/**
 * Tema «Departamentos» · La portada: las campañas vigentes a todo el ancho, una
 * a una y rotando solas.
 *
 * El giro se detiene al apuntar, al enfocar con el teclado y con su botón de
 * pausa (WCAG 2.2.2), y no arranca si el sistema pide menos movimiento.
 */
export function DepartmentsHero({
  promotions,
  assets = {},
  storeSlug,
  currency,
}: {
  promotions: readonly StorePromotion[]
  assets?: Record<string, string>
  storeSlug: string
  currency: string
}) {
  const { t, locale } = useI18n()
  const [indice, setIndice] = useState(0)
  const [encima, setEncima] = useState(false)
  const [pausado, setPausado] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false,
  )
  const total = promotions.length

  // `indice` en las dependencias: pasar a mano reinicia la cuenta.
  useEffect(() => {
    if (pausado || encima || total < 2) return
    const reloj = window.setTimeout(() => setIndice((i) => (i + 1) % total), CADA_MS)
    return () => window.clearTimeout(reloj)
  }, [pausado, encima, total, indice])

  const actual = Math.min(indice, total - 1)
  const promo = promotions[actual]
  if (!promo) return null

  const foto = fuenteDeCampana(promo.imageUrl, assets)
  const badge = offerBadge(promo, t, locale, currency)
  const vigencia = vigenciaTexto(promo.endsAt, t, locale)
  const mover = (paso: number) => setIndice((actual + paso + total) % total)

  return (
    <Box
      component="section"
      aria-roledescription="carousel"
      aria-label={t('store.promos.title')}
      data-hero-layout="departments"
      className="sf-dep-hero"
      onMouseEnter={() => setEncima(true)}
      onMouseLeave={() => setEncima(false)}
      onFocus={() => setEncima(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setEncima(false)
      }}
    >
      {foto ? <img key={foto} className="sf-dep-hero-img" src={foto} alt="" /> : null}
      <Box className="sf-dep-hero-shade" aria-hidden />

      <Box className="sf-dep-hero-body">
        <Stack key={promo.id} className="sf-dep-hero-copy">
          {badge ? <span className="sf-dep-hero-badge">{badge}</span> : null}
          <Typography component="h2" className="sf-dep-hero-title">
            {promo.name}
          </Typography>
          {promo.description ? <p className="sf-dep-hero-text">{promo.description}</p> : null}
          <Link to={promotionHref(promo, storeSlug)} className="sf-dep-hero-cta">
            {t('store.promos.see')}
          </Link>
          {vigencia ? <span className="sf-dep-hero-until">{vigencia.texto}</span> : null}
        </Stack>
      </Box>

      {total > 1 ? (
        <>
          <IconButton
            className="sf-dep-hero-arrow"
            data-side="prev"
            aria-label={t('store.departments.prev')}
            onClick={() => mover(-1)}
          >
            <ChevronLeftRoundedIcon />
          </IconButton>
          <IconButton
            className="sf-dep-hero-arrow"
            data-side="next"
            aria-label={t('store.departments.next')}
            onClick={() => mover(1)}
          >
            <ChevronRightRoundedIcon />
          </IconButton>
          <Stack direction="row" className="sf-dep-hero-dots">
            <button
              type="button"
              className="sf-dep-hero-pause"
              aria-label={t(pausado ? 'store.departments.play' : 'store.departments.pause')}
              onClick={() => setPausado(!pausado)}
            >
              {pausado ? <PlayArrowRoundedIcon /> : <PauseRoundedIcon />}
            </button>
            {promotions.map((p, i) => (
              <button
                key={p.id}
                type="button"
                className="sf-dep-hero-dot"
                aria-label={`${i + 1} / ${total}: ${p.name}`}
                aria-current={i === actual}
                onClick={() => setIndice(i)}
              />
            ))}
          </Stack>
        </>
      ) : null}
    </Box>
  )
}
