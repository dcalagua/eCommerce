import { Button, Stack, TextField } from '@mui/material'
import { useState } from 'react'
import { useI18n } from '@/shared/i18n/i18n-context'
import { useFeedback } from '@/shared/ui/feedback-context'
import { useSetTracking } from './hooks'
import type { ShipmentRow } from './types'

/** La guía de un courier sin integración: se escribe y el comprador la ve en su pedido. */
export function ManualTracking({ shipment, disabled }: { shipment: ShipmentRow; disabled: boolean }) {
  const { t } = useI18n()
  const { notify } = useFeedback()
  const [number, setNumber] = useState(shipment.tracking_number ?? '')
  const [url, setUrl] = useState(shipment.tracking_url ?? '')
  const save = useSetTracking()

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <TextField
        size="small"
        label={t('fulfillment.manual.number')}
        value={number}
        disabled={disabled}
        onChange={(event) => setNumber(event.target.value)}
        inputProps={{ maxLength: 120 }}
      />
      <TextField
        size="small"
        fullWidth
        label={t('fulfillment.manual.url')}
        placeholder="https://"
        value={url}
        disabled={disabled}
        onChange={(event) => setUrl(event.target.value)}
        inputProps={{ maxLength: 2000 }}
      />
      <Button
        size="small"
        disabled={disabled || save.isPending || number.trim() === ''}
        onClick={() =>
          save.mutate(
            { shipmentId: shipment.id, number, url },
            {
              onSuccess: () => notify(t('fulfillment.manual.saved'), 'success'),
              onError: () => notify(t('fulfillment.manual.error'), 'error'),
            },
          )
        }
      >
        {t('common.save')}
      </Button>
    </Stack>
  )
}
