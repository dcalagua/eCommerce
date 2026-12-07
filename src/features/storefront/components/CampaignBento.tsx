import { Box, Typography } from '@mui/material'
import { Link } from 'react-router-dom'
import { useI18n } from '@/shared/i18n/i18n-context'
import { offerBadge, vigenciaTexto } from '../offer'
import { promotionHref, type StorePromotion } from '../promotions'
import { fuenteDeCampana } from './departmentsMedia'

/** Tienda «Personalizado» · Todas las campañas a la vez, en un mural. Nada rota. */
export function CampaignBento({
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
  return (
    <Box component="section" aria-label={t('store.promos.title')} className="cx-campaigns" data-count={promotions.length}>
      {promotions.map((promo, i) => {
        const foto = fuenteDeCampana(promo.imageUrl, assets)
        const badge = offerBadge(promo, t, locale, currency)
        const vigencia = vigenciaTexto(promo.endsAt, t, locale)
        return (
          <Link key={promo.id} to={promotionHref(promo, storeSlug)} className="cx-campaign">
            {foto ? <img src={foto} alt="" loading={i === 0 ? 'eager' : 'lazy'} /> : null}
            <span className="cx-campaign-copy">
              {badge ? <span className="cx-campaign-badge" data-word={/\d/.test(badge) ? undefined : ''}>{badge}</span> : null}
              <Typography component="h2" className="cx-campaign-title">
                {promo.name}
              </Typography>
              {promo.description ? <span className="cx-campaign-text">{promo.description}</span> : null}
              <span className="cx-campaign-foot">
                <span className="cx-go">{t('store.promos.see')}</span>
                {vigencia ? <span>{vigencia.texto}</span> : null}
              </span>
            </span>
          </Link>
        )
      })}
    </Box>
  )
}
