import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded'
import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
} from '@mui/material'
import { useState } from 'react'
import { useTenant } from '@/features/tenant/tenant-context'
import { useI18n } from '@/shared/i18n/i18n-context'
import type { MessageKey } from '@/shared/i18n/messages'
import { formatDate } from '@/shared/lib/format'
import { FilterBar } from '@/shared/ui/FilterBar'
import { FormDrawer } from '@/shared/ui/FormDrawer'
import { SearchField } from '@/shared/ui/SearchField'
import { SelectField } from '@/shared/ui/SelectField'
import { StatusChip } from '@/shared/ui/StatusChip'
import { useFeedback } from '@/shared/ui/feedback-context'
import { EmptyState } from '@/shared/ui/states'
import {
  SEGMENTS,
  marketingErrorKey,
  useDeleteCampaign,
  useSaveCampaign,
  useSendCampaign,
  useStopCampaign,
  type Campaign,
  type CampaignInput,
  type MarketingOverview,
} from './api'

const EMPTY: CampaignInput = { subject: '', title: '', message: '', action_label: '', action_path: '', segment: 'all' }

const TONE = { draft: 'default', sent: 'success', cancelled: 'warning' } as const

export function CampaignsSection({ overview }: { overview: MarketingOverview }) {
  const { t, locale } = useI18n()
  const { notify } = useFeedback()
  const { activeStore } = useTenant()
  const storeId = activeStore?.id ?? null
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null)
  const [sending, setSending] = useState<Campaign | null>(null)
  const send = useSendCampaign(storeId)
  const stop = useStopCampaign(storeId)
  const remove = useDeleteCampaign(storeId)
  const fail = (error: unknown) => notify(t(marketingErrorKey(error)), 'error')

  const segmentName = (code: string): string =>
    code.startsWith('category:')
      ? t('marketing.segment.category').replace('{name}', overview.categories[code] ?? '—')
      : t(`marketing.segment.${code}` as MessageKey)
  const term = search.trim().toLowerCase()
  const rows = overview.campaigns.filter((row) => `${row.subject} ${row.title}`.toLowerCase().includes(term))

  /** Solo abre WhatsApp con el texto escrito: quien envía es la persona. */
  const whatsapp = (row: Campaign) => {
    const url = `${window.location.origin}/s/${activeStore?.slug ?? ''}${row.action_path}`
    return `https://wa.me/?text=${encodeURIComponent(`${row.title}\n${row.message}\n${url}`)}`
  }

  return (
    <>
      <FilterBar
        actions={
          <Button variant="contained" onClick={() => setEditing('new')}>
            {t('marketing.new')}
          </Button>
        }
      >
        <SearchField value={search} onChange={setSearch} placeholder={t('common.search')} />
      </FilterBar>
      <Card sx={{ overflowX: 'auto' }}>
        {rows.length === 0 ? (
          <EmptyState title={t('marketing.empty')} icon={<CampaignRoundedIcon fontSize="small" />} />
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('marketing.field.subject')}</TableCell>
                <TableCell>{t('marketing.field.segment')}</TableCell>
                <TableCell>{t('common.status')}</TableCell>
                <TableCell>{t('marketing.col.result')}</TableCell>
                <TableCell align="right">{t('common.actions')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} hover>
                  <TableCell sx={{ fontWeight: 700 }}>{row.subject}</TableCell>
                  <TableCell>{segmentName(row.segment)}</TableCell>
                  <TableCell>
                    <StatusChip tone={TONE[row.status]} label={t(`marketing.status.${row.status}`)} />
                  </TableCell>
                  <TableCell>
                    {row.sent_at ? `${row.delivered} / ${row.recipients} · ${formatDate(row.sent_at, locale)}` : '—'}
                  </TableCell>
                  <TableCell align="right">
                    <Stack direction="row" sx={{ gap: 0.5, justifyContent: 'flex-end' }}>
                      <Button size="small" component="a" href={whatsapp(row)} target="_blank" rel="noopener noreferrer">
                        {t('marketing.whatsapp')}
                      </Button>
                      {row.status === 'draft' && (
                        <>
                          <Button size="small" onClick={() => setEditing(row)}>
                            {t('common.edit')}
                          </Button>
                          <Button
                            size="small"
                            color="error"
                            disabled={remove.isPending}
                            onClick={() => remove.mutate(row.id, { onError: fail })}
                          >
                            {t('common.delete')}
                          </Button>
                          <Button size="small" variant="contained" onClick={() => setSending(row)}>
                            {t('marketing.send')}
                          </Button>
                        </>
                      )}
                      {row.status === 'sent' && row.queued > 0 && (
                        <Button
                          size="small"
                          color="error"
                          disabled={stop.isPending}
                          onClick={() =>
                            stop.mutate(row.id, {
                              onSuccess: (n) => notify(t('marketing.stopped').replace('{n}', String(n)), 'success'),
                              onError: fail,
                            })
                          }
                        >
                          {t('marketing.stop')}
                        </Button>
                      )}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      {editing && (
        <CampaignDrawer
          campaign={editing === 'new' ? null : editing}
          overview={overview}
          segmentName={segmentName}
          onClose={() => setEditing(null)}
        />
      )}

      <Dialog open={sending !== null} onClose={() => setSending(null)}>
        <DialogTitle>{t('marketing.sendTitle')}</DialogTitle>
        <DialogContent>
          {sending &&
            t('marketing.sendBody')
              .replace('{subject}', () => sending.subject)
              .replace('{n}', String(overview.segments[sending.segment] ?? 0))}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSending(null)}>{t('common.cancel')}</Button>
          <Button
            variant="contained"
            disabled={send.isPending}
            onClick={() =>
              sending &&
              send.mutate(sending.id, {
                onSuccess: (n) => notify(t('marketing.sent').replace('{n}', String(n)), 'success'),
                onError: fail,
                onSettled: () => setSending(null),
              })
            }
          >
            {t('marketing.send')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

function CampaignDrawer({
  campaign,
  overview,
  segmentName,
  onClose,
}: {
  campaign: Campaign | null
  overview: MarketingOverview
  segmentName: (code: string) => string
  onClose: () => void
}) {
  const { t } = useI18n()
  const { notify } = useFeedback()
  const { activeStore, activeCompanyId, tenant } = useTenant()
  const [values, setValues] = useState<CampaignInput>(() =>
    campaign
      ? {
          subject: campaign.subject,
          title: campaign.title,
          message: campaign.message,
          action_label: campaign.action_label,
          action_path: campaign.action_path,
          segment: campaign.segment,
        }
      : EMPTY,
  )
  const save = useSaveCampaign(
    activeStore && activeCompanyId && tenant
      ? { organizationId: tenant.organization_id, companyId: activeCompanyId, storeId: activeStore.id }
      : null,
  )
  const bind = (field: keyof CampaignInput, label: MessageKey, max: number) => ({
    label: t(label),
    value: values[field],
    inputProps: { maxLength: max },
    onChange: (event: { target: { value: string } }) => setValues((prev) => ({ ...prev, [field]: event.target.value })),
  })
  const submit = () =>
    save.mutate(
      { id: campaign?.id ?? null, values: { ...values, action_path: values.action_path.trim() } },
      {
        onSuccess: () => {
          notify(t('marketing.saved'), 'success')
          onClose()
        },
      },
    )

  return (
    <FormDrawer
      open
      title={t(campaign ? 'marketing.edit' : 'marketing.new')}
      onClose={onClose}
      busy={save.isPending}
      actions={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="contained" disabled={save.isPending} onClick={submit}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <Stack spacing={2}>
        {save.isError && <Alert severity="error">{t(marketingErrorKey(save.error))}</Alert>}
        <SelectField
          label={t('marketing.field.segment')}
          value={values.segment}
          onChange={(event) => setValues((prev) => ({ ...prev, segment: event.target.value }))}
        >
          {[...SEGMENTS, ...Object.keys(overview.categories)].map((code) => (
            <MenuItem key={code} value={code}>
              {`${segmentName(code)} (${overview.segments[code] ?? 0})`}
            </MenuItem>
          ))}
        </SelectField>
        <TextField required {...bind('subject', 'marketing.field.subject', 120)} />
        <TextField required {...bind('title', 'marketing.field.title', 120)} />
        <TextField required multiline minRows={5} {...bind('message', 'marketing.field.message', 3000)} />
        <TextField required {...bind('action_label', 'marketing.field.action', 40)} />
        <TextField {...bind('action_path', 'marketing.field.path', 300)} helperText={t('marketing.field.pathHelp')} />
      </Stack>
    </FormDrawer>
  )
}
