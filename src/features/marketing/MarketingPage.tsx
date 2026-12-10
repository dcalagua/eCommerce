import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded'
import { Alert, Box, Button, Card, FormControlLabel, Stack, Switch, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material'
import { useMemo, useState } from 'react'
import { useTenant } from '@/features/tenant/tenant-context'
import { useCan } from '@/features/tenant/useCan'
import { useI18n } from '@/shared/i18n/i18n-context'
import { formatDate } from '@/shared/lib/format'
import { FilterBar } from '@/shared/ui/FilterBar'
import { PageHeader } from '@/shared/ui/PageHeader'
import { SearchField } from '@/shared/ui/SearchField'
import { SectionTabs } from '@/shared/ui/SectionTabs'
import { StatusChip } from '@/shared/ui/StatusChip'
import { TablePager } from '@/shared/ui/TablePager'
import { TableSkeleton } from '@/shared/ui/TableSkeleton'
import { useFeedback } from '@/shared/ui/feedback-context'
import { EmptyState, ErrorState, UnauthorizedState } from '@/shared/ui/states'
import {
  exportContacts,
  marketingErrorKey,
  useConfigureMarketing,
  useContacts,
  useMarketing,
  type MarketingOverview,
} from './api'
import { CampaignsSection } from './CampaignsSection'

const PAGE_SIZE = 25

/** Marketing: campañas por correo, quién quiere recibirlas y los píxeles. */
export function MarketingPage() {
  const { t } = useI18n()
  const { activeStore, status } = useTenant()
  const can = useCan()
  const storeId = activeStore?.id ?? null
  const allowed = can('store.manage')
  const overview = useMarketing(allowed ? storeId : null)
  const data = overview.data

  const items = useMemo(
    () =>
      data && storeId
        ? [
            { id: 'campanas', label: t('marketing.tab.campaigns'), content: <CampaignsSection key={storeId} overview={data} /> },
            { id: 'suscriptores', label: t('marketing.tab.contacts'), content: <ContactsSection key={storeId} storeId={storeId} /> },
            { id: 'ajustes', label: t('marketing.tab.settings'), content: <SettingsSection key={storeId} storeId={storeId} settings={data.settings} /> },
          ]
        : [],
    [t, data, storeId],
  )

  if (items.length > 0) {
    return (
      <SectionTabs
        items={items}
        ariaLabel={t('marketing.title')}
        header={(tabs) => (
          <PageHeader icon={<CampaignRoundedIcon />} title={t('marketing.title')} subtitle={activeStore?.name} center={tabs} />
        )}
      />
    )
  }

  return (
    <>
      <PageHeader icon={<CampaignRoundedIcon />} title={t('marketing.title')} subtitle={t('marketing.subtitle')} />
      <Card>
        {status === 'loading' || (allowed && storeId && overview.isPending) ? (
          <TableSkeleton columns={4} />
        ) : !allowed ? (
          <UnauthorizedState />
        ) : !storeId ? (
          <EmptyState title={t('admin.store.none')} description={t('admin.store.noneBody')} />
        ) : (
          <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
        )}
      </Card>
    </>
  )
}

function ContactsSection({ storeId }: { storeId: string }) {
  const { t, locale } = useI18n()
  const { notify } = useFeedback()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const list = useContacts(storeId, search, page, PAGE_SIZE)
  const rows = list.data?.rows ?? []
  const total = list.data?.total ?? 0

  return (
    <>
      <FilterBar
        actions={
          <Button
            disabled={total === 0}
            onClick={() => void exportContacts(storeId, search, t).catch(() => notify(t('excel.error.download'), 'error'))}
          >
            {t('common.export')}
          </Button>
        }
      >
        <Box sx={{ minWidth: { xs: '100%', sm: 280 } }}>
          <SearchField
            value={search}
            onChange={(next) => {
              setSearch(next)
              setPage(0)
            }}
            placeholder={t('marketing.contacts.search')}
          />
        </Box>
      </FilterBar>
      <Card sx={{ overflowX: 'auto' }}>
        {list.isPending && <TableSkeleton columns={3} />}
        {list.isError && <ErrorState error={list.error} onRetry={() => void list.refetch()} />}
        {list.isSuccess && rows.length === 0 && (
          <EmptyState
            title={t('marketing.contacts.empty')}
            description={t('marketing.contacts.emptyHelp')}
            icon={<CampaignRoundedIcon fontSize="small" />}
          />
        )}
        {rows.length > 0 && (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('marketing.contacts.email')}</TableCell>
                <TableCell>{t('common.status')}</TableCell>
                <TableCell>{t('marketing.contacts.date')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} hover>
                  <TableCell>{row.email}</TableCell>
                  <TableCell>
                    <StatusChip
                      tone={row.status === 'subscribed' ? 'success' : 'default'}
                      label={t(`marketing.contacts.${row.status}`)}
                    />
                  </TableCell>
                  <TableCell>{formatDate(row.created_at, locale)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {total > 0 && <TablePager page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />}
      </Card>
    </>
  )
}

function SettingsSection({ storeId, settings }: { storeId: string; settings: MarketingOverview['settings'] }) {
  const { t } = useI18n()
  const { notify } = useFeedback()
  const [newsletter, setNewsletter] = useState(settings.newsletter_enabled)
  const [meta, setMeta] = useState(settings.meta_pixel_id ?? '')
  const [ga, setGa] = useState(settings.ga_measurement_id ?? '')
  const save = useConfigureMarketing(storeId)

  return (
    <Card sx={{ p: 3, maxWidth: 640, mx: 'auto' }}>
      <Stack
        component="form"
        spacing={2}
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate({ newsletter, meta, ga }, { onSuccess: () => notify(t('marketing.saved'), 'success') })
        }}
      >
        <FormControlLabel
          control={<Switch checked={newsletter} onChange={(event) => setNewsletter(event.target.checked)} />}
          label={t('marketing.settings.newsletter')}
        />
        <TextField
          label={t('marketing.settings.meta')}
          placeholder="1234567890"
          value={meta}
          onChange={(event) => setMeta(event.target.value)}
        />
        <TextField
          label={t('marketing.settings.ga')}
          placeholder="G-XXXXXXX"
          value={ga}
          onChange={(event) => setGa(event.target.value)}
        />
        <Typography sx={{ color: 'var(--muted)' }}>{t('marketing.settings.help')}</Typography>
        {save.isError && <Alert severity="error">{t(marketingErrorKey(save.error))}</Alert>}
        <Box sx={{ textAlign: 'right' }}>
          <Button type="submit" variant="contained" disabled={save.isPending}>
            {t('common.save')}
          </Button>
        </Box>
      </Stack>
    </Card>
  )
}
