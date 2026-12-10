import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded'
import DirectionsCarRoundedIcon from '@mui/icons-material/DirectionsCarRounded'
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded'
import { Alert, Box, Button, Card, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type ChangeEvent } from 'react'
import { useTenant } from '@/features/tenant/tenant-context'
import { useCan } from '@/features/tenant/useCan'
import { useI18n } from '@/shared/i18n/i18n-context'
import { FilterBar } from '@/shared/ui/FilterBar'
import { RowActions } from '@/shared/ui/RowActions'
import { SearchField } from '@/shared/ui/SearchField'
import { StatusChip } from '@/shared/ui/StatusChip'
import { TablePager } from '@/shared/ui/TablePager'
import { TableSkeleton } from '@/shared/ui/TableSkeleton'
import { useFeedback } from '@/shared/ui/feedback-context'
import { EmptyState, ErrorState } from '@/shared/ui/states'
import { CatalogError } from '../api/errors'
import { downloadTemplate, readWorkbook } from '../import/excel'
import { deleteVehicle, fetchVehicles, importVehicles, toggleVehicleVerified } from './vehiclesApi'
import { VEHICLE_HEADERS, parseVehicleSheet } from './vehicleSheet'

const PAGE_SIZE = 25

/**
 * Qué medida lleva cada vehículo: lo que alimenta «Buscar por vehículo» en la
 * vitrina. Se carga por Excel —son cientos de filas— y aquí se busca, se marca
 * como comprobada y se borra.
 */
export function VehiclesSection() {
  const { t } = useI18n()
  const { notify } = useFeedback()
  const { activeCompanyId } = useTenant()
  const can = useCan()
  const canWrite = can('catalog.write')
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => setPage(0), [search, activeCompanyId])

  const list = useQuery({
    queryKey: ['catalog', 'vehicles', activeCompanyId, search, page] as const,
    enabled: Boolean(activeCompanyId),
    queryFn: () => fetchVehicles({ companyId: activeCompanyId ?? '', search, page, pageSize: PAGE_SIZE }),
  })

  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['catalog', 'vehicles'] })
  const fail = (error: unknown) =>
    notify(t(error instanceof CatalogError ? error.key : 'catalog.error.generic'), 'error')

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const sheet = (await readWorkbook(file))[0]
      const parsed = parseVehicleSheet(sheet?.data ?? [])
      if (parsed.missingHeaders.length > 0) {
        setProblem(t('pim.vehicles.missing').replace('{columns}', parsed.missingHeaders.join(', ')))
        return 0
      }
      if (parsed.badRows.length > 0) {
        setProblem(t('pim.vehicles.badRows').replace('{rows}', parsed.badRows.slice(0, 20).join(', ')))
        return 0
      }
      if (parsed.rows.length === 0) {
        setProblem(t('pim.vehicles.noRows'))
        return 0
      }
      await importVehicles(parsed.rows)
      return parsed.rows.length
    },
    onMutate: () => setProblem(null),
    onSuccess: (total) => {
      if (total > 0) notify(t('pim.vehicles.imported').replace('{n}', String(total)), 'success')
    },
    onError: (error) => setProblem(t(error instanceof CatalogError ? error.key : 'pim.vehicles.unreadable')),
    // También si falló a medias: las tandas anteriores ya están guardadas.
    onSettled: refresh,
  })
  const verify = useMutation({ mutationFn: toggleVehicleVerified, onSuccess: refresh, onError: fail })
  const remove = useMutation({ mutationFn: deleteVehicle, onSuccess: refresh, onError: fail })

  const template = () =>
    void downloadTemplate('vehiculos.xlsx', [
      {
        name: 'Vehículos',
        header: VEHICLE_HEADERS,
        rows: [['Marca ejemplo', 'Modelo ejemplo', null, 2018, 2024, 185, 60, 15, 'no']],
      },
    ])

  const rows = list.data?.rows ?? []
  const total = list.data?.total ?? 0

  return (
    <Stack spacing={2}>
      <Typography sx={{ color: 'var(--muted)' }}>{t('pim.vehicles.help')}</Typography>
      <FilterBar
        actions={
          <>
            <Button onClick={template}>{t('pim.vehicles.template')}</Button>
            {canWrite && (
              <Button variant="contained" component="label" disabled={upload.isPending}>
                {t('pim.vehicles.import')}
                <input
                  hidden
                  type="file"
                  accept=".xlsx"
                  data-vehicles-file
                  onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) upload.mutate(file)
                  }}
                />
              </Button>
            )}
          </>
        }
      >
        <Box sx={{ minWidth: { xs: '100%', sm: 280 } }}>
          <SearchField value={search} onChange={setSearch} placeholder={t('pim.search')} />
        </Box>
      </FilterBar>
      {problem && <Alert severity="error">{problem}</Alert>}
      <Card sx={{ overflowX: 'auto' }}>
        {list.isPending && <TableSkeleton columns={5} />}
        {list.isError && <ErrorState error={list.error} onRetry={() => void list.refetch()} />}
        {list.isSuccess && rows.length === 0 && (
          <EmptyState
            title={search ? t('pim.noResults') : t('pim.vehicles.empty')}
            icon={<DirectionsCarRoundedIcon fontSize="small" />}
          />
        )}
        {rows.length > 0 && (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('store.vehicle.make')}</TableCell>
                <TableCell>{t('store.vehicle.model')}</TableCell>
                <TableCell>{t('pim.vehicles.years')}</TableCell>
                <TableCell>{t('store.vehicle.size')}</TableCell>
                <TableCell>{t('common.status')}</TableCell>
                <TableCell align="right">{t('common.actions')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => {
                const name = `${row.make} ${row.model}`
                return (
                  <TableRow key={row.id} hover>
                    <TableCell sx={{ fontWeight: 700 }}>{row.make}</TableCell>
                    <TableCell>{row.version ? `${row.model} · ${row.version}` : row.model}</TableCell>
                    <TableCell>{`${row.year_from}–${row.year_to}`}</TableCell>
                    <TableCell>{`${row.width}${row.profile ? `/${row.profile}` : ''} R${row.rim}`}</TableCell>
                    <TableCell>
                      <StatusChip
                        tone={row.is_verified ? 'success' : 'default'}
                        label={t(row.is_verified ? 'pim.vehicles.verified' : 'pim.vehicles.unverified')}
                      />
                    </TableCell>
                    <TableCell align="right">
                      {canWrite && (
                        <RowActions
                          actions={[
                            {
                              id: 'verify',
                              icon: <VerifiedRoundedIcon fontSize="small" />,
                              label: `${t('pim.vehicles.toggle')}: ${name}`,
                              tone: 'neutral',
                              onClick: () => verify.mutate(row),
                            },
                            {
                              id: 'delete',
                              icon: <DeleteOutlineRoundedIcon fontSize="small" />,
                              label: `${t('common.delete')}: ${name}`,
                              tone: 'danger',
                              onClick: () => remove.mutate(row.id),
                            },
                          ]}
                        />
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
        {total > 0 && <TablePager page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />}
      </Card>
    </Stack>
  )
}
