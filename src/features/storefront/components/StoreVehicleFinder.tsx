import SearchRoundedIcon from '@mui/icons-material/SearchRounded'
import { Alert, Box, Button, TextField, Typography } from '@mui/material'
import { useId, useState, type FormEvent } from 'react'
import { useI18n } from '@/shared/i18n/i18n-context'
import { TS } from '@/theme/tokens'
import type { AttributeSelection, SizeAttributes } from '../sizeFinder'
import { fitmentSelection, sizeLabel, sizesForYear, useVehicleFitments, yearsOf } from '../vehicleFinder'

/** Marca, modelo, año y medida. La medida se enseña siempre antes de buscar: es lo que hay que confirmar. */
export function StoreVehicleFinder({
  storeSlug,
  makes,
  attributes,
  onSearch,
}: {
  storeSlug: string
  makes: readonly string[]
  attributes: SizeAttributes
  onSearch: (selection: AttributeSelection) => void
}) {
  const { t } = useI18n()
  const [make, setMake] = useState('')
  const [model, setModel] = useState('')
  const [year, setYear] = useState('')
  const [size, setSize] = useState('')

  const models = useVehicleFitments(storeSlug, make, '', make !== '')
  const detail = useVehicleFitments(storeSlug, make, model, make !== '' && model !== '')
  const fitments = detail.data?.fitments ?? []
  const sizes = year ? sizesForYear(fitments, Number(year)) : []
  // Con una sola medida no hay nada que elegir.
  const chosen = sizes.length === 1 ? sizes[0] : sizes.find((item) => sizeLabel(item) === size)
  const selection = chosen ? fitmentSelection(attributes, chosen) : null

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (selection) onSearch(selection)
  }

  return (
    <Box component="form" onSubmit={submit}>
      <Box
        sx={{
          display: 'grid',
          gap: 1.5,
          alignItems: 'center',
          gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr)) auto' },
        }}
      >
        <Pick
          label={t('store.vehicle.make')}
          value={make}
          options={makes.map((item) => [item, item])}
          onChange={(next) => {
            setMake(next)
            setModel('')
            setYear('')
            setSize('')
          }}
        />
        <Pick
          label={t('store.vehicle.model')}
          value={model}
          disabled={!make || models.isPending}
          options={(models.data?.models ?? []).map((item) => [item, item])}
          onChange={(next) => {
            setModel(next)
            setYear('')
            setSize('')
          }}
        />
        <Pick
          label={t('store.vehicle.year')}
          value={year}
          disabled={!model || detail.isPending}
          options={yearsOf(fitments).map((item) => [String(item), String(item)])}
          onChange={(next) => {
            setYear(next)
            setSize('')
          }}
        />
        <Pick
          label={t('store.vehicle.size')}
          value={chosen ? sizeLabel(chosen) : ''}
          disabled={sizes.length === 0}
          options={sizes.map((item) => [
            sizeLabel(item),
            item.version ? `${sizeLabel(item)} · ${item.version}` : sizeLabel(item),
          ])}
          onChange={setSize}
        />
        <Button
          type="submit"
          variant="contained"
          disabled={!selection}
          startIcon={<SearchRoundedIcon />}
          sx={{ whiteSpace: 'nowrap', gridColumn: { sm: '1 / -1', md: 'auto' } }}
        >
          {t('store.vehicle.submit')}
        </Button>
      </Box>
      <Box aria-live="polite">
        {models.isError || detail.isError ? (
          <Alert severity="error" sx={{ mt: 1.5 }}>
            {t('store.vehicle.error')}
          </Alert>
        ) : chosen && !selection ? (
          <Alert severity="info" sx={{ mt: 1.5 }}>
            {t('store.vehicle.notSold').replace('{size}', sizeLabel(chosen))}
          </Alert>
        ) : null}
      </Box>
      <Typography sx={{ mt: 1.25, fontSize: TS.label, color: 'var(--muted)' }}>{t('store.vehicle.confirm')}</Typography>
    </Box>
  )
}

function Pick({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string
  value: string
  options: ReadonlyArray<readonly [string, string]>
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  const id = useId()
  return (
    <TextField
      select
      fullWidth
      size="small"
      id={id}
      label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
      sx={{ '& .MuiInputBase-root': { bgcolor: 'var(--card)' } }}
    >
      <option value="">{t('store.size.choose')}</option>
      {options.map(([code, name]) => (
        <option key={code} value={code}>
          {name}
        </option>
      ))}
    </TextField>
  )
}
