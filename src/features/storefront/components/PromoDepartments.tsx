import { Box, Typography } from '@mui/material'
import { Link } from 'react-router-dom'
import { useI18n } from '@/shared/i18n/i18n-context'
import { offerBadge, vigenciaTexto } from '../offer'
import { promotionHref, type StorePromotion } from '../promotions'
import { fuenteDeCampana } from './departmentsMedia'
import { SectionHeading } from './SectionHeading'

/** Tema «Departamentos» · Las campañas en bloques con foto; toda la pieza es el enlace. */
export function PromoDepartments({
  promotions,
  storeSlug,
  currency,
  assets = {},
}: {
  promotions: readonly StorePromotion[]
  storeSlug: string
  currency: string
  assets?: Record<string, string>
}) {
  const { t, locale } = useI18n()
  const piezas = promotions.slice(0, 4)
  if (piezas.length === 0) return null

  return (
    <Box
      component="section"
      id="ofertas"
      aria-label={t('store.promos.title')}
      data-promotions-presentation="departments"
      sx={{ scrollMarginTop: 96 }}
    >
      <SectionHeading title={t('store.departments.campaigns')} />
      <Box className="sf-dep-promos" data-count={piezas.length}>
        {piezas.map((promo) => {
          const foto = fuenteDeCampana(promo.imageUrl, assets)
          const badge = offerBadge(promo, t, locale, currency)
          const vigencia = vigenciaTexto(promo.endsAt, t, locale)
          return (
            <Link key={promo.id} to={promotionHref(promo, storeSlug)} className="sf-dep-promo">
              {foto ? <img src={foto} alt="" loading="lazy" decoding="async" /> : null}
              <span className="sf-dep-promo-shade" aria-hidden />
              <span className="sf-dep-promo-copy">
                {badge ? <span className="sf-dep-hero-badge">{badge}</span> : null}
                <Typography component="h3" className="sf-dep-promo-title">
                  {promo.name}
                </Typography>
                {vigencia ? <span className="sf-dep-hero-until">{vigencia.texto}</span> : null}
                <span className="sf-dep-promo-see">{t('store.promos.see')}</span>
              </span>
            </Link>
          )
        })}
      </Box>
    </Box>
  )
}
