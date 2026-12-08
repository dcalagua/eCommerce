import {
  Alert,
  Button,
  Card,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  Typography,
} from '@mui/material'
import { useMemo, useState } from 'react'
import { termLabel } from '@/shared/i18n/codeLabels'
import { useI18n } from '@/shared/i18n/i18n-context'
import { downloadWorkbook } from '@/shared/lib/excel'
import { formatDate, formatDateTime } from '@/shared/lib/format'
import { StatusChip, type StatusTone } from '@/shared/ui/StatusChip'
import { TablePager } from '@/shared/ui/TablePager'
import { TableSkeleton } from '@/shared/ui/TableSkeleton'
import { useFeedback } from '@/shared/ui/feedback-context'
import { ErrorState } from '@/shared/ui/states'
import { usePagedRows } from '@/shared/ui/usePagedRows'
import { useWeeklyReview } from './hooks'
import { WEEKLY_STATUSES, type WeeklyItem, type WeeklyStatus } from './types'

const TONE: Record<WeeklyStatus, StatusTone> = { review: 'warning', insufficient: 'default', ok: 'success' }
const numero = (value: number | null) => (value === null ? '—' : String(Math.round(value * 10) / 10))

/**
 * Próximos 7 días: cuánto se estima vender y qué hay que revisar (piloto).
 *
 * El estado lo decide el servidor (`planning_weekly_review`); aquí no se calcula
 * nada. «Datos insuficientes» es un estado propio con su motivo: sin existencia
 * fiable o sin historial, un «alcanza» sería inventado.
 *
 * Sin corrida del piloto no pinta nada y la pestaña queda como siempre.
 */
export function WeeklyReviewSection({ storeId, search }: { storeId: string | null; search: string }) {
  const { t, locale } = useI18n()
  const { notify } = useFeedback()
  const query = useWeeklyReview(storeId)
  const [filtro, setFiltro] = useState<WeeklyStatus | 'all'>('all')

  const review = query.data
  const encontradas = useMemo(() => {
    const term = search.trim().toLowerCase()
    const items = review?.items ?? []
    if (!term) return items
    return items.filter(
      (i) => i.name.toLowerCase().includes(term) || i.sku.toLowerCase().includes(term) || i.product_id === term,
    )
  }, [review, search])
  const filas = useMemo(
    () => (filtro === 'all' ? encontradas : encontradas.filter((i) => i.status === filtro)),
    [encontradas, filtro],
  )
  const pager = usePagedRows(filas)

  if (storeId === null) return null
  if (query.isPending) return <Card><TableSkeleton columns={5} /></Card>
  if (query.isError) return <Card><ErrorState error={query.error} onRetry={() => void query.refetch()} /></Card>
  if (!review?.model_code) return null

  const contar = (status: WeeklyStatus) => encontradas.filter((i) => i.status === status).length
  const motivo = (item: WeeklyItem) => (item.reason ? t(`weeklyForecast.reason.${item.reason}`) : null)
  const periodo = t('weeklyForecast.period')
    .replace('{from}', formatDate(review.period_start ?? '', locale))
    .replace('{to}', formatDate(review.period_end ?? '', locale))

  const exportar = () => {
    const columna = (header: string, format: 'text' | 'decimal') => ({ header, description: header, format })
    void downloadWorkbook(
      {
        fileName: `prevision-semanal-${review.period_start}`,
        guide: { title: t('weeklyForecast.title'), paragraphs: [periodo, t('weeklyForecast.help')] },
        sheets: [
          {
            name: t('weeklyForecast.sheet'),
            columns: [
              columna('SKU', 'text'),
              columna(t('planning.field.product'), 'text'),
              columna(t('weeklyForecast.status'), 'text'),
              columna(t('planning.field.reason'), 'text'),
              columna(t('weeklyForecast.forecast'), 'decimal'),
              columna(t('weeklyForecast.remaining'), 'decimal'),
              columna(t('weeklyForecast.sellable'), 'decimal'),
              columna(t('weeklyForecast.cover'), 'decimal'),
            ],
            rows: filas.map((i) => [
              i.sku, i.name, t(`weeklyForecast.status.${i.status}`), motivo(i),
              i.forecast, i.remaining, i.sellable, i.cover_days,
            ]),
          },
        ],
      },
      t,
    ).catch(() => notify(t('excel.error.download'), 'error'))
  }

  return (
    <Card component="section" aria-label={t('weeklyForecast.title')}>
      <Stack spacing={1} sx={{ p: 2, pb: 0 }}>
        <Stack direction="row" spacing={2} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Typography component="h2" variant="h6">{t('weeklyForecast.title')}</Typography>
          <Typography sx={{ color: 'var(--muted)' }}>{periodo}</Typography>
          <Button variant="outlined" disabled={filas.length === 0} onClick={exportar} sx={{ ml: 'auto' }}>
            {t('common.export')}
          </Button>
        </Stack>
        <Typography variant="body2" sx={{ color: 'var(--muted)' }}>
          {t('weeklyForecast.help')} {termLabel(t, 'model', review.model_code)}
          {review.generated_at &&
            ` · ${t('weeklyForecast.generated').replace('{at}', formatDateTime(review.generated_at, locale))}`}
        </Typography>
        {review.expired && <Alert severity="warning">{t('weeklyForecast.expired')}</Alert>}
      </Stack>

      <Tabs
        value={filtro}
        onChange={(_, next: WeeklyStatus | 'all') => setFiltro(next)}
        variant="scrollable"
        allowScrollButtonsMobile
        aria-label={t('weeklyForecast.status')}
        sx={{ borderBottom: '1px solid var(--border)', '& .MuiTab-root': { fontWeight: 700, textTransform: 'none', minHeight: 44 } }}
      >
        <Tab value="all" label={`${t('common.all')} (${encontradas.length})`} />
        {WEEKLY_STATUSES.map((status) => (
          <Tab key={status} value={status} label={`${t(`weeklyForecast.status.${status}`)} (${contar(status)})`} />
        ))}
      </Tabs>

      {filas.length === 0 ? (
        <Typography sx={{ p: 3, color: 'var(--muted)' }}>{t('weeklyForecast.empty')}</Typography>
      ) : (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('planning.field.product')}</TableCell>
                <TableCell>{t('weeklyForecast.status')}</TableCell>
                <TableCell align="right">{t('weeklyForecast.forecast')}</TableCell>
                <TableCell align="right">{t('weeklyForecast.remaining')}</TableCell>
                <TableCell align="right">{t('weeklyForecast.sellable')}</TableCell>
                <TableCell align="right">{t('weeklyForecast.cover')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pager.rows.map((item) => (
                <TableRow key={item.product_id} hover>
                  <TableCell>
                    {item.name}
                    <Typography variant="caption" component="div" sx={{ color: 'var(--muted)' }}>{item.sku}</Typography>
                  </TableCell>
                  <TableCell>
                    <StatusChip tone={TONE[item.status]} label={t(`weeklyForecast.status.${item.status}`)} />
                    {item.reason && (
                      <Typography variant="caption" component="div" sx={{ color: 'var(--muted)' }}>{motivo(item)}</Typography>
                    )}
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>{numero(item.forecast)}</TableCell>
                  <TableCell align="right">{numero(item.remaining)}</TableCell>
                  <TableCell align="right">{numero(item.sellable)}</TableCell>
                  <TableCell align="right">
                    {item.cover_days === null ? '—' : t('weeklyForecast.coverDays').replace('{n}', numero(item.cover_days))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {pager.total > 0 && (
        <TablePager page={pager.page} pageSize={pager.pageSize} total={pager.total} onPageChange={pager.setPage} />
      )}
    </Card>
  )
}
