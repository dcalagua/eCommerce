import { Alert, Button, FormControlLabel, Stack, Switch } from '@mui/material'
import { useEffect, useState } from 'react'
import { useI18n } from '@/shared/i18n/i18n-context'
import { useFeedback } from '@/shared/ui/feedback-context'
import { Field } from '@/shared/ui/Field'
import { useSaveReferenceRate, useStoreReferenceRate } from './referenceRate'

/**
 * Precio en dólares de referencia (2026-12-07). La tienda cobra en soles; aquí se
 * escribe el tipo de cambio. Su propio guardado: cambiarlo recalcula los precios
 * en la base, y no puede colarse al guardar otra cosa del formulario.
 */
export function ReferenceRateSection({ storeId, canManage }: { storeId: string | null; canManage: boolean }) {
  const { t } = useI18n()
  const { notify } = useFeedback()
  const actual = useStoreReferenceRate(storeId)
  const guardar = useSaveReferenceRate(storeId)
  const [enabled, setEnabled] = useState(false)
  const [rate, setRate] = useState('')

  useEffect(() => {
    if (actual.data === undefined) return
    setEnabled(actual.data !== null)
    setRate(actual.data === null ? '' : String(actual.data))
  }, [actual.data])

  const valor = Number(rate.replace(',', '.'))
  const valido = !enabled || (rate.trim() !== '' && valor >= 1 && valor <= 100)
  const cambia = enabled ? valor !== actual.data : actual.data !== null
  const busy = !canManage || guardar.isPending || !actual.isSuccess

  return (
    <Stack sx={{ gap: 2, maxWidth: 640 }}>
      <FormControlLabel
        control={<Switch checked={enabled} disabled={busy} onChange={(event) => setEnabled(event.target.checked)} />}
        label={t('settings.referenceRate.enabled')}
      />
      {enabled ? (
        <>
          <Field
            rule="decimal"
            maxLength={8}
            label={t('settings.referenceRate.rate')}
            helperText={t('settings.referenceRate.rateHelp')}
            value={rate}
            disabled={busy}
            error={rate !== '' && !valido}
            onChange={(event) => setRate(event.target.value)}
          />
          <Alert severity="warning">{t('settings.referenceRate.warning')}</Alert>
        </>
      ) : null}
      {actual.isError ? <Alert severity="error">{t('settings.referenceRate.loadError')}</Alert> : null}
      <Stack direction="row">
        <Button
          variant="contained"
          disabled={busy || !valido || !cambia}
          onClick={() =>
            guardar.mutate(enabled ? valor : null, {
              onSuccess: () => notify(t('settings.referenceRate.saved'), 'success'),
              onError: (error) =>
                notify(
                  t(
                    (error as { message?: string }).message?.includes('TIENDA_CON_MOVIMIENTOS')
                      ? 'settings.referenceRate.hasOrders'
                      : 'settings.referenceRate.error',
                  ),
                  'error',
                ),
            })
          }
        >
          {t('settings.referenceRate.save')}
        </Button>
      </Stack>
    </Stack>
  )
}
