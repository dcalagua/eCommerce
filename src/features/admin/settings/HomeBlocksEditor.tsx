import AddRoundedIcon from '@mui/icons-material/AddRounded'
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded'
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded'
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded'
import CategoryRoundedIcon from '@mui/icons-material/CategoryRounded'
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded'
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded'
import DragIndicatorRoundedIcon from '@mui/icons-material/DragIndicatorRounded'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import ImageRoundedIcon from '@mui/icons-material/ImageRounded'
import Inventory2RoundedIcon from '@mui/icons-material/Inventory2Rounded'
import LoyaltyRoundedIcon from '@mui/icons-material/LoyaltyRounded'
import MovieRoundedIcon from '@mui/icons-material/MovieRounded'
import StraightenRoundedIcon from '@mui/icons-material/StraightenRounded'
import TextFieldsRoundedIcon from '@mui/icons-material/TextFieldsRounded'
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded'
import ViewCarouselRoundedIcon from '@mui/icons-material/ViewCarouselRounded'
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined'
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined'
import {
  Box,
  Button,
  Checkbox,
  Collapse,
  FormControlLabel,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  type SvgIconProps,
} from '@mui/material'
import { useRef, useState, type ComponentType } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { usePublicCategories, useSignedStoreAssets } from '@/features/storefront/hooks'
import { HOME_VIDEO_RULES } from '@/features/storefront/homeVideos'
import {
  BLOCK_BACKGROUNDS,
  BLOCK_DEFAULTS,
  BLOCK_LIMITS,
  BLOCK_SOURCES,
  HOME_BLOCK_TYPES,
  isBlockHref,
  type BlockImage,
  type BlockSettings,
  type HomeBlock,
  type HomeBlockType,
} from '@/features/storefront/theme/blocks'
import { useI18n } from '@/shared/i18n/i18n-context'
import type { MessageKey } from '@/shared/i18n/messages'
import { Field } from '@/shared/ui/Field'
import { SelectField } from '@/shared/ui/SelectField'
import { useFeedback } from '@/shared/ui/feedback-context'
import { R, TS } from '@/theme/tokens'
import { uploadStoreVideo } from './homeVideosAdmin'
import { StoreAssetField } from './StoreAssetField'
import type { StoreFormValues } from './types'

/**
 * El armador de la portada personalizada: una lista de bloques que se agregan,
 * ordenan, repiten y ajustan. Todo vive en el formulario (`home_layout.blocks`),
 * así que la vista previa lo enseña al instante y nada se publica sin guardar.
 */
const ICONO: Record<HomeBlockType, ComponentType<SvgIconProps>> = {
  banner: ViewCarouselRoundedIcon,
  campaigns: CampaignRoundedIcon,
  categories: CategoryRoundedIcon,
  products: Inventory2RoundedIcon,
  brands: LoyaltyRoundedIcon,
  text: TextFieldsRoundedIcon,
  image: ImageRoundedIcon,
  video: MovieRoundedIcon,
  benefits: VerifiedRoundedIcon,
  sizes: StraightenRoundedIcon,
}

const clave = (resto: string) => `settings.blocks.${resto}` as MessageKey
const nuevoId = () => crypto.randomUUID().slice(0, 8)

/** El arranque rápido: una portada completa para ir cambiando. */
const EJEMPLO: readonly HomeBlockType[] = ['banner', 'categories', 'products', 'brands', 'benefits']

/** Qué ajustes ofrece cada bloque, además del fondo, el aire y el ancho. */
const AJUSTES: Record<HomeBlockType, ReadonlyArray<keyof BlockSettings>> = {
  banner: ['title', 'text', 'button', 'href', 'image', 'size', 'align'],
  campaigns: [],
  categories: ['title', 'layout', 'limit'],
  products: ['title', 'source', 'layout', 'columns', 'limit'],
  brands: ['title', 'layout', 'limit'],
  text: ['title', 'text', 'button', 'href', 'size', 'align'],
  image: ['title', 'images', 'columns', 'size'],
  video: ['title', 'video', 'size'],
  benefits: [],
  sizes: [],
}

const DISPOSICIONES: Partial<Record<HomeBlockType, readonly string[]>> = {
  categories: ['circles', 'tiles', 'mosaic', 'icons', 'pills'],
  products: ['grid', 'rail'],
  brands: ['rail', 'grid'],
}

export function HomeBlocksEditor({
  form,
  busy = false,
  organizationId,
  storeId,
  onEnfocar,
}: {
  form: UseFormReturn<StoreFormValues>
  busy?: boolean
  organizationId: string | null
  storeId: string | null
  onEnfocar?: (id: string | null, nombre: string) => void
}) {
  const { t } = useI18n()
  const guardado = form.watch('home_layout')
  const bloques = guardado.blocks ?? []
  const [abierto, setAbierto] = useState<string | null>(null)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const origen = useRef<number | null>(null)
  const [encima, setEncima] = useState<number | null>(null)
  const lleno = bloques.length >= BLOCK_LIMITS.blocks

  const guardar = (siguiente: readonly HomeBlock[]) =>
    form.setValue('home_layout', { ...guardado, version: 3, custom: true, blocks: siguiente }, { shouldDirty: true })

  const nuevo = (type: HomeBlockType): HomeBlock => ({
    id: nuevoId(),
    type,
    enabled: true,
    settings: {
      ...BLOCK_DEFAULTS[type],
      // Un banner recién puesto ya se ve: con texto que se cambia encima.
      ...(type === 'banner' ? { title: t('settings.blocks.sample.title'), text: t('settings.blocks.sample.text') } : {}),
      ...(type === 'text' ? { title: t('settings.blocks.sample.heading'), text: t('settings.blocks.sample.paragraph') } : {}),
    },
  })

  function agregar(type: HomeBlockType) {
    setMenu(null)
    const bloque = nuevo(type)
    guardar([...bloques, bloque])
    setAbierto(bloque.id)
    onEnfocar?.(bloque.id, t(clave(`type.${type}`)))
  }

  function mover(desde: number, hasta: number) {
    if (desde === hasta || hasta < 0 || hasta >= bloques.length) return
    const orden = [...bloques]
    const [movido] = orden.splice(desde, 1)
    if (!movido) return
    orden.splice(hasta, 0, movido)
    guardar(orden)
  }

  function duplicar(indice: number) {
    const original = bloques[indice]
    if (!original || lleno) return
    const copia = { ...original, id: nuevoId() }
    guardar([...bloques.slice(0, indice + 1), copia, ...bloques.slice(indice + 1)])
    setAbierto(copia.id)
  }

  const cambiar = (id: string, parche: Partial<HomeBlock>) =>
    guardar(bloques.map((b) => (b.id === id ? { ...b, ...parche } : b)))

  return (
    <Stack spacing={1.5}>
      <Typography sx={{ fontSize: TS.label, color: 'var(--muted)' }}>{t('settings.blocks.help')}</Typography>

      {bloques.length === 0 ? (
        <Stack
          sx={{
            alignItems: 'center',
            gap: 1.5,
            p: 3,
            textAlign: 'center',
            border: '2px dashed var(--border)',
            borderRadius: `${R.lg}px`,
          }}
        >
          <Typography sx={{ fontWeight: 700 }}>{t('settings.blocks.emptyTitle')}</Typography>
          <Typography sx={{ fontSize: TS.label, color: 'var(--muted)' }}>{t('settings.blocks.emptyBody')}</Typography>
          <Button type="button" size="small" disabled={busy} onClick={() => guardar(EJEMPLO.map(nuevo))}>
            {t('settings.blocks.example')}
          </Button>
        </Stack>
      ) : (
        <Stack component="ol" sx={{ listStyle: 'none', m: 0, p: 0, gap: 0.75 }}>
          {bloques.map((bloque, indice) => {
            const Icono = ICONO[bloque.type]
            const tipo = t(clave(`type.${bloque.type}`))
            const nombre = bloque.settings.title ? `${tipo}: ${bloque.settings.title}` : tipo
            // Para los botones: dos bloques iguales se distinguen por su puesto.
            const rotulo = `${nombre} (${indice + 1})`
            const desplegado = abierto === bloque.id
            return (
              <Box
                key={bloque.id}
                component="li"
                data-block-row={bloque.type}
                // Solo se arrastra plegado: abierto, arrastrar es seleccionar texto.
                draggable={!busy && !desplegado}
                onDragStart={(e) => {
                  origen.current = indice
                  e.dataTransfer?.setData('text/plain', bloque.id)
                }}
                onDragOver={(e) => {
                  if (origen.current === null) return
                  e.preventDefault()
                  setEncima(indice)
                }}
                onDragLeave={() => setEncima((i) => (i === indice ? null : i))}
                onDrop={(e) => {
                  e.preventDefault()
                  if (origen.current !== null) mover(origen.current, indice)
                  origen.current = null
                  setEncima(null)
                }}
                onDragEnd={() => {
                  origen.current = null
                  setEncima(null)
                }}
                onMouseEnter={() => onEnfocar?.(bloque.id, tipo)}
                onMouseLeave={() => onEnfocar?.(null, '')}
                sx={{
                  borderRadius: `${R.md}px`,
                  border: '1px solid',
                  borderColor: desplegado || encima === indice ? 'var(--accent)' : 'var(--border)',
                  bgcolor: bloque.enabled ? 'var(--card)' : 'var(--neutral-soft)',
                }}
              >
                <Stack direction="row" sx={{ alignItems: 'center', gap: 0.5, px: 0.75, py: 0.5 }}>
                  <Box aria-hidden title={t('settings.design.home.drag')} sx={{ display: 'flex', color: 'var(--muted)', cursor: busy ? 'default' : 'grab' }}>
                    <DragIndicatorRoundedIcon fontSize="small" />
                  </Box>
                  <Box
                    component="button"
                    type="button"
                    aria-expanded={desplegado}
                    aria-label={`${t('settings.blocks.edit')}: ${rotulo}`}
                    onClick={() => setAbierto(desplegado ? null : bloque.id)}
                    sx={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 1,
                      py: 0.75,
                      px: 0.5,
                      border: 0,
                      background: 'none',
                      font: 'inherit',
                      textAlign: 'left',
                      color: bloque.enabled ? 'var(--text)' : 'var(--muted)',
                      cursor: 'pointer',
                      '&:focus-visible': { outline: '2px solid var(--accent-deep)', borderRadius: 1 },
                    }}
                  >
                    <Icono fontSize="small" aria-hidden sx={{ color: 'var(--accent-deep)' }} />
                    <Typography noWrap sx={{ flex: 1, minWidth: 0, fontSize: TS.body, fontWeight: 700 }}>
                      {nombre}
                    </Typography>
                    <ExpandMoreRoundedIcon aria-hidden fontSize="small" sx={{ transform: desplegado ? 'rotate(180deg)' : 'none' }} />
                  </Box>
                  <Checkbox
                    size="small"
                    checked={bloque.enabled}
                    disabled={busy}
                    onChange={(e) => cambiar(bloque.id, { enabled: e.target.checked })}
                    icon={<VisibilityOffOutlinedIcon fontSize="small" />}
                    checkedIcon={<VisibilityOutlinedIcon fontSize="small" />}
                    inputProps={{ 'aria-label': `${t('settings.design.home.enabled')}: ${rotulo}` }}
                    sx={{ p: 0.5, color: 'var(--muted)', '&.Mui-checked': { color: 'var(--accent-deep)' } }}
                  />
                </Stack>

                <Collapse in={desplegado} unmountOnExit>
                  <Stack spacing={2} sx={{ p: 2, borderTop: '1px solid var(--border)' }}>
                    <Stack direction="row" sx={{ gap: 0.5, flexWrap: 'wrap' }}>
                      <IconButton
                        type="button"
                        size="small"
                        disabled={busy || indice === 0}
                        aria-label={`${t('settings.design.home.up')}: ${rotulo}`}
                        onClick={() => mover(indice, indice - 1)}
                      >
                        <ArrowUpwardRoundedIcon fontSize="small" />
                      </IconButton>
                      <IconButton
                        type="button"
                        size="small"
                        disabled={busy || indice === bloques.length - 1}
                        aria-label={`${t('settings.design.home.down')}: ${rotulo}`}
                        onClick={() => mover(indice, indice + 1)}
                      >
                        <ArrowDownwardRoundedIcon fontSize="small" />
                      </IconButton>
                      <Button type="button" size="small" color="inherit" disabled={busy || lleno} startIcon={<ContentCopyRoundedIcon />} aria-label={`${t('settings.blocks.duplicate')}: ${rotulo}`} onClick={() => duplicar(indice)}>
                        {t('settings.blocks.duplicate')}
                      </Button>
                      <Button
                        type="button"
                        size="small"
                        color="error"
                        disabled={busy}
                        startIcon={<DeleteOutlineRoundedIcon />}
                        aria-label={`${t('common.delete')}: ${rotulo}`}
                        onClick={() => {
                          guardar(bloques.filter((b) => b.id !== bloque.id))
                          setAbierto(null)
                          onEnfocar?.(null, '')
                        }}
                      >
                        {t('common.delete')}
                      </Button>
                    </Stack>
                    <AjustesDelBloque
                      bloque={bloque}
                      busy={busy}
                      organizationId={organizationId}
                      storeId={storeId}
                      onChange={(settings) => cambiar(bloque.id, { settings })}
                    />
                  </Stack>
                </Collapse>
              </Box>
            )
          })}
        </Stack>
      )}

      <Button
        type="button"
        variant="contained"
        disabled={busy || lleno}
        startIcon={<AddRoundedIcon />}
        aria-haspopup="menu"
        aria-expanded={Boolean(menu)}
        onClick={(e) => setMenu(e.currentTarget)}
      >
        {t('settings.blocks.add')}
      </Button>
      <Menu anchorEl={menu} open={Boolean(menu)} onClose={() => setMenu(null)} slotProps={{ paper: { sx: { width: 340, maxWidth: '90vw' } } }}>
        {HOME_BLOCK_TYPES.map((type) => {
          const Icono = ICONO[type]
          return (
            <MenuItem key={type} onClick={() => agregar(type)} sx={{ whiteSpace: 'normal', alignItems: 'flex-start' }}>
              <ListItemIcon sx={{ pt: 0.5 }}>
                <Icono fontSize="small" sx={{ color: 'var(--accent-deep)' }} />
              </ListItemIcon>
              <ListItemText primary={t(clave(`type.${type}`))} secondary={t(clave(`typeHelp.${type}`))} />
            </MenuItem>
          )
        })}
      </Menu>
    </Stack>
  )
}

/** Los campos de UN bloque: los suyos y, al final, los de todos. */
function AjustesDelBloque({
  bloque,
  busy,
  organizationId,
  storeId,
  onChange,
}: {
  bloque: HomeBlock
  busy: boolean
  organizationId: string | null
  storeId: string | null
  onChange: (settings: BlockSettings) => void
}) {
  const { t } = useI18n()
  const s = bloque.settings
  const tiene = (campo: keyof BlockSettings) => AJUSTES[bloque.type].includes(campo)
  const poner = (parche: { [K in keyof BlockSettings]?: BlockSettings[K] | undefined }) =>
    onChange(
      Object.fromEntries(Object.entries({ ...s, ...parche }).filter(([, v]) => v !== undefined)) as BlockSettings,
    )
  const categorias = usePublicCategories(tiene('source') ? storeId : null).data ?? []
  const firmadas = useSignedStoreAssets([s.image ?? null])

  return (
    <>
      {tiene('source') ? (
        <SelectField
          size="small"
          label={t('settings.blocks.source')}
          disabled={busy}
          value={s.source === 'category' ? `c:${s.category ?? ''}` : (s.source ?? 'recent')}
          onChange={(e) =>
            e.target.value.startsWith('c:')
              ? poner({ source: 'category', category: e.target.value.slice(2) })
              : poner({ source: e.target.value as NonNullable<BlockSettings['source']>, category: undefined })
          }
        >
          {BLOCK_SOURCES.filter((f) => f !== 'category').map((f) => (
            <MenuItem key={f} value={f}>
              {t(clave(`source.${f}`))}
            </MenuItem>
          ))}
          {categorias.map((c) => (
            <MenuItem key={c.category_id} value={`c:${c.slug}`}>
              {t('settings.blocks.source.category').replace('{name}', c.name)}
            </MenuItem>
          ))}
        </SelectField>
      ) : null}

      {tiene('title') ? (
        <Field
          size="small"
          label={t('settings.blocks.title')}
          maxLength={BLOCK_LIMITS.title}
          disabled={busy}
          value={s.title ?? ''}
          onChange={(e) => poner({ title: e.target.value || undefined })}
        />
      ) : null}
      {tiene('text') ? (
        <Field
          size="small"
          multiline
          minRows={2}
          label={t('settings.blocks.text')}
          maxLength={BLOCK_LIMITS.text}
          disabled={busy}
          value={s.text ?? ''}
          onChange={(e) => poner({ text: e.target.value || undefined })}
        />
      ) : null}
      {tiene('button') ? (
        <Field
          size="small"
          label={t('settings.blocks.button')}
          maxLength={BLOCK_LIMITS.button}
          disabled={busy}
          value={s.button ?? ''}
          onChange={(e) => poner({ button: e.target.value || undefined })}
        />
      ) : null}
      {tiene('href') ? (
        <CampoEnlace value={s.href} busy={busy} storeId={storeId} onChange={(href) => poner({ href })} />
      ) : null}

      {tiene('image') && organizationId && storeId ? (
        <StoreAssetField
          kind="content"
          label={t('settings.blocks.image')}
          help={t('settings.blocks.imageHelp')}
          value={s.image ?? null}
          previewUrl={s.image ? (firmadas[s.image] ?? null) : null}
          disabled={busy}
          organizationId={organizationId}
          storeId={storeId}
          ratio="16 / 7"
          onChange={(image) => poner({ image: image ?? undefined })}
        />
      ) : null}
      {tiene('images') && organizationId && storeId ? (
        <CampoImagenes
          value={s.images ?? []}
          busy={busy}
          organizationId={organizationId}
          storeId={storeId}
          onChange={(images) => poner({ images: images.length > 0 ? images : undefined })}
        />
      ) : null}
      {tiene('video') && organizationId && storeId ? (
        <CampoVideo
          value={s.video ?? null}
          busy={busy}
          organizationId={organizationId}
          storeId={storeId}
          onChange={(video) => poner({ video: video ?? undefined })}
        />
      ) : null}

      {tiene('layout') ? (
        <SelectField
          size="small"
          label={t('settings.blocks.layout')}
          disabled={busy}
          value={s.layout ?? DISPOSICIONES[bloque.type]?.[0] ?? ''}
          onChange={(e) => poner({ layout: e.target.value as NonNullable<BlockSettings['layout']> })}
        >
          {(DISPOSICIONES[bloque.type] ?? []).map((l) => (
            <MenuItem key={l} value={l}>
              {t(clave(`layout.${l}`))}
            </MenuItem>
          ))}
        </SelectField>
      ) : null}
      {tiene('columns') ? (
        <Opciones
          label={t('settings.blocks.columns')}
          value={String(s.columns ?? 4)}
          busy={busy}
          options={(bloque.type === 'image' ? [1, 2, 3, 4] : [2, 3, 4, 5, 6]).map((n) => [String(n), String(n)])}
          onChange={(v) => poner({ columns: Number(v) })}
        />
      ) : null}
      {tiene('limit') ? (
        <Field
          rule="integer"
          size="small"
          type="number"
          label={t('settings.blocks.limit')}
          disabled={busy}
          value={s.limit ?? ''}
          onChange={(e) => {
            const n = Number.parseInt(e.target.value, 10)
            poner({ limit: Number.isInteger(n) ? Math.min(Math.max(n, 1), BLOCK_LIMITS.items) : undefined })
          }}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: 1, max: BLOCK_LIMITS.items } }}
        />
      ) : null}
      {tiene('size') ? (
        <Opciones
          label={t(bloque.type === 'image' ? 'settings.blocks.shape' : 'settings.blocks.size')}
          value={s.size ?? 'm'}
          busy={busy}
          options={(['s', 'm', 'l'] as const).map((v) => [v, t(clave(`${bloque.type === 'image' ? 'shape' : 'size'}.${v}`))])}
          onChange={(v) => poner({ size: v as NonNullable<BlockSettings['size']> })}
        />
      ) : null}
      {tiene('align') ? (
        <Opciones
          label={t('settings.blocks.align')}
          value={s.align ?? (bloque.type === 'text' ? 'center' : 'left')}
          busy={busy}
          options={(['left', 'center', 'right'] as const).map((v) => [v, t(clave(`align.${v}`))])}
          onChange={(v) => poner({ align: v as NonNullable<BlockSettings['align']> })}
        />
      ) : null}

      {/* Lo que tienen todos: fondo, color del texto, espacio y ancho. */}
      <SelectField
        size="small"
        label={t('settings.blocks.background')}
        disabled={busy}
        value={s.background?.startsWith('#') ? 'color' : (s.background ?? 'none')}
        onChange={(e) => poner({ background: e.target.value === 'color' ? '#f4f5f7' : e.target.value })}
      >
        {[...BLOCK_BACKGROUNDS, 'color'].map((b) => (
          <MenuItem key={b} value={b}>
            {t(clave(`background.${b}`))}
          </MenuItem>
        ))}
      </SelectField>
      <Stack direction="row" sx={{ gap: 2, flexWrap: 'wrap', alignItems: 'center' }}>
        {s.background?.startsWith('#') ? (
          <CampoColor label={t('settings.blocks.backgroundColor')} value={s.background} busy={busy} onChange={(background) => poner({ background })} />
        ) : null}
        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={Boolean(s.ink)}
              disabled={busy}
              onChange={(e) => poner({ ink: e.target.checked ? '#14171c' : undefined })}
            />
          }
          label={t('settings.blocks.customInk')}
          slotProps={{ typography: { sx: { fontSize: TS.label } } }}
        />
        {s.ink ? <CampoColor label={t('settings.blocks.ink')} value={s.ink} busy={busy} onChange={(ink) => poner({ ink })} /> : null}
      </Stack>
      <Opciones
        label={t('settings.blocks.space')}
        value={s.space ?? 'm'}
        busy={busy}
        options={(['none', 's', 'm', 'l'] as const).map((v) => [v, t(clave(`space.${v}`))])}
        onChange={(v) => poner({ space: v as NonNullable<BlockSettings['space']> })}
      />
      <FormControlLabel
        control={<Switch size="small" checked={Boolean(s.wide)} disabled={busy} onChange={(e) => poner({ wide: e.target.checked })} />}
        label={t('settings.blocks.wide')}
        slotProps={{ typography: { sx: { fontSize: TS.label } } }}
      />
    </>
  )
}

function Opciones({
  label,
  value,
  options,
  busy,
  onChange,
}: {
  label: string
  value: string
  options: ReadonlyArray<readonly [string, string]>
  busy: boolean
  onChange: (valor: string) => void
}) {
  return (
    <Stack sx={{ gap: 0.5 }}>
      <Typography sx={{ fontSize: TS.label, color: 'var(--muted)' }}>{label}</Typography>
      <ToggleButtonGroup
        exclusive
        size="small"
        fullWidth
        value={value}
        disabled={busy}
        aria-label={label}
        onChange={(_, v: string | null) => v && onChange(v)}
        sx={{ '& .MuiToggleButton-root': { textTransform: 'none', fontWeight: 700, py: 0.5 } }}
      >
        {options.map(([id, texto]) => (
          <ToggleButton key={id} value={id}>
            {texto}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
    </Stack>
  )
}

function CampoColor({ label, value, busy, onChange }: { label: string; value: string; busy: boolean; onChange: (hex: string) => void }) {
  return (
    <Stack component="label" direction="row" sx={{ alignItems: 'center', gap: 1, fontSize: TS.label }}>
      <Box
        component="input"
        type="color"
        value={value}
        disabled={busy}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value)}
        sx={{ width: 40, height: 32, p: 0, border: '1px solid var(--border)', borderRadius: 1, background: 'none', cursor: 'pointer' }}
      />
      {label}
    </Stack>
  )
}

/** A dónde lleva: se elige de una lista; escribir una dirección es la excepción. */
function CampoEnlace({
  value,
  busy,
  storeId,
  onChange,
}: {
  value: string | undefined
  busy: boolean
  storeId: string | null
  onChange: (href: string | undefined) => void
}) {
  const { t } = useI18n()
  const categorias = usePublicCategories(storeId).data ?? []
  const fijos = ['?ver=todo', '?ver=todo&oferta=1', ...categorias.map((c) => `?c=${encodeURIComponent(c.slug)}`)]
  const [propio, setPropio] = useState(value !== undefined && !value.startsWith('?'))
  const otro = propio || (value !== undefined && !fijos.includes(value))

  return (
    <>
      <SelectField
        size="small"
        label={t('settings.blocks.href')}
        disabled={busy}
        value={otro ? 'otro' : (value ?? '')}
        onChange={(e) => {
          const otroDestino = e.target.value === 'otro'
          setPropio(otroDestino)
          onChange(otroDestino ? 'https://' : e.target.value || undefined)
        }}
        slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
      >
        <MenuItem value="">{t('settings.blocks.href.none')}</MenuItem>
        <MenuItem value="?ver=todo">{t('settings.blocks.href.all')}</MenuItem>
        <MenuItem value="?ver=todo&oferta=1">{t('settings.blocks.href.offers')}</MenuItem>
        {categorias.map((c) => (
          <MenuItem key={c.category_id} value={`?c=${encodeURIComponent(c.slug)}`}>
            {t('settings.blocks.source.category').replace('{name}', c.name)}
          </MenuItem>
        ))}
        <MenuItem value="otro">{t('settings.blocks.href.other')}</MenuItem>
      </SelectField>
      {otro ? (
        <Field
          size="small"
          label={t('settings.blocks.href.url')}
          maxLength={BLOCK_LIMITS.href}
          disabled={busy}
          value={value ?? ''}
          error={Boolean(value) && !isBlockHref(value)}
          helperText={Boolean(value) && !isBlockHref(value) ? t('settings.blocks.href.invalid') : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : null}
    </>
  )
}

function CampoImagenes({
  value,
  busy,
  organizationId,
  storeId,
  onChange,
}: {
  value: readonly BlockImage[]
  busy: boolean
  organizationId: string
  storeId: string
  onChange: (images: readonly BlockImage[]) => void
}) {
  const { t } = useI18n()
  const firmadas = useSignedStoreAssets(value.map((i) => i.image))
  const cambiar = (indice: number, parche: { [K in keyof BlockImage]?: BlockImage[K] | undefined }) =>
    onChange(
      value.map((i, n) =>
        n === indice
          ? (Object.fromEntries(Object.entries({ ...i, ...parche }).filter(([, v]) => v !== undefined)) as unknown as BlockImage)
          : i,
      ),
    )
  return (
    <Stack spacing={2}>
      {value.map((imagen, indice) => (
        <Stack key={`${imagen.image}-${indice}`} spacing={1.5} sx={{ p: 1.5, border: '1px solid var(--border)', borderRadius: `${R.md}px` }}>
          <StoreAssetField
            kind="content"
            label={t('settings.blocks.imageN').replace('{n}', String(indice + 1))}
            help={t('settings.blocks.imageHelp')}
            value={imagen.image}
            previewUrl={firmadas[imagen.image] ?? null}
            disabled={busy}
            organizationId={organizationId}
            storeId={storeId}
            ratio="16 / 9"
            onChange={(ruta) => (ruta ? cambiar(indice, { image: ruta }) : onChange(value.filter((_, n) => n !== indice)))}
          />
          <Field
            size="small"
            label={t('settings.blocks.alt')}
            maxLength={BLOCK_LIMITS.title}
            disabled={busy}
            value={imagen.alt ?? ''}
            onChange={(e) => cambiar(indice, { alt: e.target.value || undefined })}
          />
          <CampoEnlace value={imagen.href} busy={busy} storeId={storeId} onChange={(href) => cambiar(indice, { href })} />
        </Stack>
      ))}
      {value.length < BLOCK_LIMITS.images ? (
        <StoreAssetField
          key={value.length}
          kind="content"
          label={t('settings.blocks.addImage')}
          help={t('settings.blocks.imageHelp')}
          value={null}
          previewUrl={null}
          disabled={busy}
          organizationId={organizationId}
          storeId={storeId}
          ratio="16 / 5"
          onChange={(ruta) => ruta && onChange([...value, { image: ruta }])}
        />
      ) : null}
    </Stack>
  )
}

function CampoVideo({
  value,
  busy,
  organizationId,
  storeId,
  onChange,
}: {
  value: string | null
  busy: boolean
  organizationId: string
  storeId: string
  onChange: (ruta: string | null) => void
}) {
  const { t } = useI18n()
  const { notify } = useFeedback()
  const entrada = useRef<HTMLInputElement>(null)
  const [subiendo, setSubiendo] = useState(false)

  async function elegir(file: File | undefined) {
    if (entrada.current) entrada.current.value = ''
    if (!file) return
    const admitido = (HOME_VIDEO_RULES.types as readonly string[]).includes(file.type) && file.size <= HOME_VIDEO_RULES.maxBytes
    if (!admitido) return notify(t('settings.blocks.videoInvalid'), 'error')
    setSubiendo(true)
    try {
      onChange((await uploadStoreVideo({ organizationId, storeId, file })).path)
    } catch {
      notify(t('promotions.video.uploadError'), 'error')
    } finally {
      setSubiendo(false)
    }
  }

  return (
    <Stack sx={{ gap: 1 }}>
      <Typography sx={{ fontSize: TS.label, color: 'var(--muted)' }}>{t('settings.blocks.videoHelp')}</Typography>
      <Stack direction="row" sx={{ gap: 1 }}>
        <Button type="button" variant="outlined" disabled={busy || subiendo} startIcon={<MovieRoundedIcon />} onClick={() => entrada.current?.click()}>
          {subiendo ? t('common.loading') : t(value ? 'settings.blocks.videoReplace' : 'settings.blocks.videoUpload')}
        </Button>
        {value ? (
          <Button type="button" color="inherit" disabled={busy || subiendo} onClick={() => onChange(null)}>
            {t('settings.asset.remove')}
          </Button>
        ) : null}
      </Stack>
      <input
        ref={entrada}
        type="file"
        hidden
        accept={HOME_VIDEO_RULES.types.join(',')}
        aria-label={t('settings.blocks.videoUpload')}
        onChange={(e) => void elegir(e.target.files?.[0])}
      />
    </Stack>
  )
}
