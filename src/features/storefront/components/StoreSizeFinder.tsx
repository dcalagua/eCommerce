import SearchRoundedIcon from '@mui/icons-material/SearchRounded'
import { Box, Button, Stack, Tab, Tabs, TextField, Typography } from '@mui/material'
import { useId, useMemo, useState, type FormEvent } from 'react'
import type { AttributeFacet, SearchQuery } from '@/domain'
import { useI18n } from '@/shared/i18n/i18n-context'
import { TS } from '@/theme/tokens'
import { useCatalogPages } from '../hooks'
import { useVehicleFitments } from '../vehicleFinder'
import { StoreVehicleFinder } from './StoreVehicleFinder'
import { sortSizeValues, type AttributeSelection, type SizeAttributes } from '../sizeFinder'

/** Solo interesan las facetas: una fila es lo mínimo que devuelve el motor. */
const facetQuery = (attributes: AttributeSelection): SearchQuery => ({
  term: '',
  filters: { attributes },
  sort: 'relevance',
  limit: 1,
  offset: 0,
})

/**
 * «Buscar por medida»: ancho, perfil y aro.
 *
 * Va en CASCADA: al elegir el ancho, los otros dos solo ofrecen lo que existe
 * con ese ancho. Los selectores no pueden armar una medida que la tienda no
 * vende; a un resultado vacío solo se llega por un enlace o sumando filtros.
 *
 * Busca en toda la tienda, no en la categoría abierta: quien trae la medida
 * apuntada no sabe en qué familia la clasificó el comercio.
 */
export function StoreSizeFinder({
  storeSlug,
  attributes,
  selection,
  onSearch,
  onClear,
}: {
  storeSlug: string
  /** Los atributos de medida con TODAS sus opciones en la tienda. */
  attributes: SizeAttributes
  selection: AttributeSelection
  onSearch: (selection: AttributeSelection) => void
  onClear: () => void
}) {
  const { t } = useI18n()
  const titleId = useId()
  // Sin vehículos cargados (o si la consulta falla) el buscador es el de siempre.
  const makes = useVehicleFitments(storeSlug).data?.makes ?? []
  const [mode, setMode] = useState<'size' | 'vehicle'>('size')
  const byVehicle = mode === 'vehicle' && makes.length > 0
  const { width: widthAttr, profile: profileAttr, rim: rimAttr } = attributes
  const widthCode = widthAttr.code
  const profileCode = profileAttr?.code ?? ''
  const [width, setWidth] = useState(selection[widthCode]?.[0] ?? '')
  const [profile, setProfile] = useState(selection[profileCode]?.[0] ?? '')
  const [rim, setRim] = useState(selection[rimAttr.code]?.[0] ?? '')

  const byWidth = useMemo(() => facetQuery({ [widthCode]: [width] }), [width, widthCode])
  const byProfile = useMemo(
    () => facetQuery({ [widthCode]: [width], [profileCode]: [profile] }),
    [width, widthCode, profile, profileCode],
  )
  const widthPages = useCatalogPages(width ? storeSlug : undefined, byWidth)
  const profilePages = useCatalogPages(width && profile ? storeSlug : undefined, byProfile)
  const rimPages = profile ? profilePages : widthPages

  /** Las opciones que quedan; si la consulta falla, las de toda la tienda. */
  const remaining = (pages: typeof widthPages, attribute: AttributeFacet): AttributeFacet['values'] => {
    if (!width) return []
    if (pages.isError) return attribute.values
    return pages.data?.pages[0]?.facets.attributes.find((item) => item.code === attribute.code)?.values ?? []
  }
  const busy = (pages: typeof widthPages) => pages.isPending || pages.isPlaceholderData

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!width) return
    onSearch({
      [widthCode]: [width],
      ...(profile ? { [profileCode]: [profile] } : {}),
      ...(rim ? { [rimAttr.code]: [rim] } : {}),
    })
  }

  const selectors = `repeat(${profileAttr ? 3 : 2}, minmax(0, 1fr))`

  return (
    <Box
      component="section"
      aria-labelledby={titleId}
      data-size-finder
      sx={{
        p: { xs: 2, md: 2.5 },
        borderRadius: 'var(--sf-radius)',
        border: '1px solid var(--sf-line)',
        bgcolor: 'color-mix(in srgb, var(--accent) 6%, var(--card))',
      }}
    >
      <Typography
        id={titleId}
        component="h2"
        sx={{ fontSize: TS.body, fontWeight: 800, mb: makes.length > 0 ? 0.5 : 1.75 }}
      >
        {t(byVehicle ? 'store.vehicle.heading' : 'store.size.heading')}
      </Typography>
      {makes.length > 0 ? (
        <Tabs
          value={mode}
          onChange={(_, next: 'size' | 'vehicle') => setMode(next)}
          aria-label={t('store.vehicle.modes')}
          sx={{ mb: 2, minHeight: 40 }}
        >
          <Tab value="size" label={t('store.vehicle.bySize')} />
          <Tab value="vehicle" label={t('store.vehicle.byVehicle')} />
        </Tabs>
      ) : null}
      {byVehicle ? (
        <StoreVehicleFinder storeSlug={storeSlug} makes={makes} attributes={attributes} onSearch={onSearch} />
      ) : (
      <Box
        component="form"
        onSubmit={submit}
        sx={{
          display: 'grid',
          gap: 1.5,
          alignItems: 'center',
          gridTemplateColumns: { xs: '1fr', sm: selectors, md: `${selectors} auto` },
        }}
      >
        <SizeSelect
          attribute={widthAttr}
          values={widthAttr.values}
          value={width}
          emptyLabel={t('store.size.choose')}
          onChange={(next) => {
            setWidth(next)
            setProfile('')
            setRim('')
          }}
        />
        {profileAttr ? (
          <SizeSelect
            attribute={profileAttr}
            values={remaining(widthPages, profileAttr)}
            value={profile}
            emptyLabel={t('store.size.any')}
            disabled={!width || busy(widthPages)}
            onChange={(next) => {
              setProfile(next)
              setRim('')
            }}
          />
        ) : null}
        <SizeSelect
          attribute={rimAttr}
          values={remaining(rimPages, rimAttr)}
          value={rim}
          emptyLabel={t('store.size.any')}
          disabled={!width || busy(rimPages)}
          onChange={setRim}
        />
        <Stack direction="row" sx={{ gap: 1, gridColumn: { sm: '1 / -1', md: 'auto' } }}>
          <Button
            type="submit"
            variant="contained"
            disabled={!width}
            startIcon={<SearchRoundedIcon />}
            sx={{ flex: 1, whiteSpace: 'nowrap' }}
          >
            {t('store.size.submit')}
          </Button>
          {Object.keys(selection).length > 0 ? (
            <Button type="button" onClick={onClear} sx={{ whiteSpace: 'nowrap', color: 'var(--accent-deep)' }}>
              {t('store.size.clear')}
            </Button>
          ) : null}
        </Stack>
      </Box>
      )}
    </Box>
  )
}

/** Select NATIVO: en el teléfono abre la rueda del sistema, lo rápido con cuarenta anchos. */
function SizeSelect({
  attribute,
  values,
  value,
  emptyLabel,
  disabled = false,
  onChange,
}: {
  attribute: AttributeFacet
  values: AttributeFacet['values']
  value: string
  emptyLabel: string
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const id = useId()
  // Lo elegido siempre se puede leer, aunque llegue por un enlace con una medida que no hay.
  const orphan = value !== '' && !values.some((item) => item.code === value)
  return (
    <TextField
      select
      fullWidth
      size="small"
      id={id}
      label={attribute.name}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      slotProps={{ select: { native: true }, inputLabel: { shrink: true } }}
      sx={{ '& .MuiInputBase-root': { bgcolor: 'var(--card)' } }}
    >
      <option value="">{emptyLabel}</option>
      {orphan ? (
        <option value={value}>{attribute.values.find((item) => item.code === value)?.name ?? value}</option>
      ) : null}
      {sortSizeValues(values).map((item) => (
        <option key={item.code} value={item.code}>
          {item.name}
        </option>
      ))}
    </TextField>
  )
}
