import { Box, Link, Stack, Typography } from '@mui/material'
import { useI18n } from '@/shared/i18n/i18n-context'
import type { MessageKey } from '@/shared/i18n/messages'
import { useDeliveryProofs } from './routing-hooks'

/** Quién recibió y con qué foto. Sin pruebas no ocupa nada. */
export function DeliveryProofs({ fulfillmentId }: { fulfillmentId: string }) {
  const { t, locale } = useI18n()
  const proofs = useDeliveryProofs(fulfillmentId).data ?? []
  if (proofs.length === 0) return null
  return (
    <Box sx={{ mt: 2 }}>
      <Typography sx={{ fontWeight: 700, fontSize: 13 }}>{t('fulfillment.pod.proofs')}</Typography>
      {proofs.map((proof) => (
        <Stack key={proof.id} spacing={0.75} sx={{ mt: 0.75 }}>
          <Typography sx={{ fontSize: 13 }}>
            {[
              t(`fulfillment.outcome.${proof.outcome}` as MessageKey),
              proof.received_by,
              proof.document_id,
              proof.reason,
              new Date(proof.created_at).toLocaleString(locale),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Typography>
          <Stack direction="row" spacing={1}>
            {proof.photos.map((url) => (
              <Link key={url} href={url} target="_blank" rel="noopener noreferrer">
                <Box
                  component="img"
                  src={url}
                  alt={t('fulfillment.pod.photoAlt')}
                  sx={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 1, display: 'block' }}
                />
              </Link>
            ))}
          </Stack>
        </Stack>
      ))}
    </Box>
  )
}
