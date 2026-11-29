import { Skeleton, Tooltip, Typography } from '@mui/material'
import { useI18n } from '@/shared/i18n/i18n-context'
import { formatQuantity, type AvailabilityRow } from '@/features/inventory/types'

/**
 * La cifra de stock del backoffice (2026-11-28).
 *
 * Sale de `inventory_availability` (`ebim.atp`) para la tienda que se mira: la
 * misma cuenta que decide «hay / no hay» en la vitrina. Antes cada pantalla
 * leía `products.stock`, que deja de moverse en cuanto la tienda lleva
 * almacenes, y el operador veía 181 donde la vitrina vendía 753.
 *
 * `unknown` gana sobre la cifra, igual que en la base: si el dato del ERP está
 * vencido, la tienda no promete, y enseñar un número aquí diría lo contrario.
 */
export function StockFigure({
  row,
  pending,
  failed,
}: {
  row: AvailabilityRow | undefined
  pending: boolean
  failed: boolean
}) {
  const { t } = useI18n()

  if (pending) {
    return (
      <Skeleton
        variant="text"
        width={32}
        sx={{ display: 'inline-block' }}
        aria-label={t('common.loading')}
      />
    )
  }
  if (failed || !row) {
    return (
      <Tooltip title={t('catalog.stock.error')}>
        <span tabIndex={0} aria-label={t('catalog.stock.error')}>
          —
        </span>
      </Tooltip>
    )
  }
  if (row.unknown) {
    return (
      <Tooltip title={t('catalog.stock.unknownHint')}>
        <span tabIndex={0}>{t('catalog.stock.unknown')}</span>
      </Tooltip>
    )
  }
  return (
    <>
      {formatQuantity(row.available ?? 0)}
      {row.backorder && (
        <Typography component="span" sx={{ color: 'var(--muted)', fontSize: 11, ml: 0.5 }}>
          · {t('catalog.stock.backorder')}
        </Typography>
      )}
    </>
  )
}
