import CallRoundedIcon from '@mui/icons-material/CallRounded'
import DirectionsRoundedIcon from '@mui/icons-material/DirectionsRounded'
import RouteRoundedIcon from '@mui/icons-material/RouteRounded'
import { Box, Button, Card, MenuItem, Stack, Typography } from '@mui/material'
import { useState } from 'react'
import { useTenant } from '@/features/tenant/tenant-context'
import { useCan } from '@/features/tenant/useCan'
import { useI18n } from '@/shared/i18n/i18n-context'
import type { MessageKey } from '@/shared/i18n/messages'
import { PageHeader } from '@/shared/ui/PageHeader'
import { SelectField } from '@/shared/ui/SelectField'
import { StatusChip } from '@/shared/ui/StatusChip'
import { EmptyState, ErrorState, LoadingState } from '@/shared/ui/states'
import { mapsUrl, texto } from './driverMaps'
import { PodDrawer } from './PodDrawer'
import type { RouteStop } from './routing-api'
import { useRoute } from './routing-hooks'

/**
 * La pantalla del chofer, pensada para el teléfono: una tarjeta por parada, en
 * el orden de la hoja, con llamar, cómo llegar y registrar la entrega.
 */
export function DriverPage() {
  const { t } = useI18n()
  const { tenant, activeCompanyId } = useTenant()
  const can = useCan()
  const canWrite = can('orders.write')
  const route = useRoute()
  const [planId, setPlanId] = useState('')
  const [signing, setSigning] = useState<RouteStop | null>(null)

  const all = route.data ?? []
  const plans = [...new Map(all.map((item) => [item.plan.id, item.plan])).values()]
  const current = plans.find((plan) => plan.id === planId) ?? plans[0]
  const stops = all.filter((item) => item.plan.id === current?.id)
  const done = stops.filter((item) => item.pod?.outcome === 'delivered').length

  return (
    <>
      <PageHeader icon={<RouteRoundedIcon />} title={t('driver.title')} subtitle={t('driver.subtitle')} />
      {route.isPending && <LoadingState />}
      {route.isError && <ErrorState error={route.error} onRetry={() => void route.refetch()} />}
      {route.isSuccess && !current && (
        <Card>
          <EmptyState
            title={t('driver.empty')}
            description={t('driver.emptyBody')}
            icon={<RouteRoundedIcon fontSize="small" />}
          />
        </Card>
      )}
      {current && (
        <Stack spacing={2} sx={{ maxWidth: 640, mx: 'auto' }}>
          {plans.length > 1 && (
            <SelectField
              fullWidth
              label={t('driver.plan')}
              value={current.id}
              onChange={(event) => setPlanId(event.target.value)}
            >
              {plans.map((plan) => (
                <MenuItem key={plan.id} value={plan.id}>
                  {plan.driver_name ? `${plan.code} · ${plan.driver_name}` : plan.code}
                </MenuItem>
              ))}
            </SelectField>
          )}
          <Typography aria-live="polite" sx={{ fontWeight: 700 }}>
            {t('driver.progress').replace('{done}', String(done)).replace('{total}', String(stops.length))}
          </Typography>
          {stops.map((item) => (
            <StopCard key={item.stop.id} item={item} canWrite={canWrite} onSign={() => setSigning(item)} />
          ))}
        </Stack>
      )}
      <PodDrawer
        open={signing !== null}
        fulfillmentId={signing?.stop.fulfillment_id ?? null}
        stopId={signing?.stop.id ?? null}
        scope={
          tenant && activeCompanyId && signing
            ? { organizationId: tenant.organization_id, companyId: activeCompanyId, storeId: signing.plan.store_id }
            : null
        }
        canWrite={canWrite}
        onClose={() => setSigning(null)}
      />
    </>
  )
}

function StopCard({ item, canWrite, onSign }: { item: RouteStop; canWrite: boolean; onSign: () => void }) {
  const { t } = useI18n()
  const { delivery, pod, stop } = item
  const delivered = pod?.outcome === 'delivered'
  const map = mapsUrl(delivery.address)
  const agency = texto(delivery.address.agency)
  const place = [texto(delivery.address.address), texto(delivery.address.city)].filter(Boolean).join(' · ')
  const name = `${delivery.order_number}`
  return (
    <Card component="article" aria-label={name} sx={{ p: 2, opacity: delivered ? 0.7 : 1 }}>
      <Stack spacing={1.25}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
          <Typography sx={{ fontWeight: 800 }}>{`${stop.sequence}. ${delivery.contact_name ?? name}`}</Typography>
          {pod ? (
            <StatusChip
              tone={delivered ? 'success' : 'warning'}
              label={t(`fulfillment.outcome.${pod.outcome}` as MessageKey)}
            />
          ) : delivery.payment_status !== 'paid' ? (
            <StatusChip tone="warning" label={t('driver.unpaid')} />
          ) : null}
        </Stack>
        <Box sx={{ fontSize: 14, color: 'var(--muted)' }}>
          <Box>{[name, t('driver.units').replace('{n}', String(delivery.unit_count))].join(' · ')}</Box>
          {place && <Box sx={{ color: 'var(--text)' }}>{place}</Box>}
          {texto(delivery.address.reference) && <Box>{texto(delivery.address.reference)}</Box>}
          {agency && <Box>{t('driver.agency').replace('{agency}', agency)}</Box>}
        </Box>
        <Stack direction="row" spacing={1}>
          {delivery.contact_phone && (
            <Button
              fullWidth
              variant="outlined"
              href={`tel:${delivery.contact_phone.replace(/[^\d+]/g, '')}`}
              startIcon={<CallRoundedIcon />}
            >
              {t('driver.call')}
            </Button>
          )}
          {map && (
            <Button
              fullWidth
              variant="outlined"
              href={map}
              target="_blank"
              rel="noopener noreferrer"
              startIcon={<DirectionsRoundedIcon />}
            >
              {t('driver.map')}
            </Button>
          )}
        </Stack>
        {!delivered && (
          <Button fullWidth size="large" variant="contained" disabled={!canWrite} onClick={onSign}>
            {t(pod ? 'driver.retry' : 'driver.deliver')}
          </Button>
        )}
      </Stack>
    </Card>
  )
}
