import { Typography } from '@mui/material'
import { useI18n } from '@/shared/i18n/i18n-context'
import { formatMoney } from '@/shared/lib/format'
import { toView } from '../displayMoney'
import { useReferenceRate } from '../referencePrice'

/**
 * Junto al total, la otra moneda: en el carrito (que se ve en dólares), cuánto se
 * pagará en soles; en el pago (en soles), a cuántos dólares equivale.
 */
export function ReferenceTotal({ amount, currency, real = false }: { amount: number; currency: string; real?: boolean }) {
  const { t, locale } = useI18n()
  const referencia = useReferenceRate()
  if (!referencia || referencia.currency === currency) return null
  // Mirando el carrito ya en soles no hay nada que aclarar.
  if (!real && toView(amount, currency).currency === currency) return null
  const texto = real
    ? t('store.price.referenceTotal').replace(
        '{amount}',
        formatMoney(Math.round((amount / referencia.rate) * 100) / 100, referencia.currency, locale),
      )
    : t('store.price.payIn').replace('{amount}', formatMoney(amount, currency, locale))
  return (
    <Typography data-reference-total sx={{ fontSize: 12.5, color: 'var(--muted)', mt: 0.75, textAlign: 'right' }}>
      {texto.replace('{rate}', String(referencia.rate))}
    </Typography>
  )
}
