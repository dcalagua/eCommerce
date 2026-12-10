import AutoAwesomeRoundedIcon from '@mui/icons-material/AutoAwesomeRounded'
import CreditCardRoundedIcon from '@mui/icons-material/CreditCardRounded'
import SupportAgentRoundedIcon from '@mui/icons-material/SupportAgentRounded'
import HourglassTopRoundedIcon from '@mui/icons-material/HourglassTopRounded'
import VideoLibraryRoundedIcon from '@mui/icons-material/VideoLibraryRounded'
import ContactMailRoundedIcon from '@mui/icons-material/ContactMailRounded'
import LockRoundedIcon from '@mui/icons-material/LockRounded'
import DarkModeRoundedIcon from '@mui/icons-material/DarkModeRounded'
import DensityMediumRoundedIcon from '@mui/icons-material/DensityMediumRounded'
import MailOutlineRoundedIcon from '@mui/icons-material/MailOutlineRounded'
import CampaignRoundedIcon from '@mui/icons-material/CampaignRounded'
import PaletteRoundedIcon from '@mui/icons-material/PaletteRounded'
import PhotoLibraryRoundedIcon from '@mui/icons-material/PhotoLibraryRounded'
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded'
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded'
import TuneRoundedIcon from '@mui/icons-material/TuneRounded'
import WorkspacePremiumRoundedIcon from '@mui/icons-material/WorkspacePremiumRounded'
import {
  Alert,
  Box,
  Card,
  CardContent,
  FormControlLabel,
  Grid,
  MenuItem,
  Stack,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { zodResolver } from '@hookform/resolvers/zod'
import { useMemo, type ReactNode } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { CapabilityFeature } from '@/features/capabilities/CapabilityGate'
import { useCapabilities } from '@/features/capabilities/capabilities-context'
import { useTenant } from '@/features/tenant/tenant-context'
import { useCan } from '@/features/tenant/useCan'
import { useI18n } from '@/shared/i18n/i18n-context'
import type { MessageKey } from '@/shared/i18n/messages'
import { PageHeader } from '@/shared/ui/PageHeader'
import { SectionCard } from '@/shared/ui/SectionCard'
import { SectionTabs } from '@/shared/ui/SectionTabs'
import { StatusChip } from '@/shared/ui/StatusChip'
import { GhostButton, PrimaryButton } from '@/shared/ui/buttons'
import GroupRoundedIcon from '@mui/icons-material/GroupRounded'
import { useSessionContext } from '@/features/auth/session-context'
import { MembersSection } from './settings/MembersSection'
import { MailSettingsSection } from '@/features/notifications/MailSettingsSection'
import { EmailTemplatesSection } from '@/features/notifications/EmailTemplatesSection'
import { InvoicingSettingsSection } from '@/features/invoicing/InvoicingSettingsSection'
import { CapabilityGate } from '@/features/capabilities/CapabilityGate'
import ReceiptLongRoundedIcon from '@mui/icons-material/ReceiptLongRounded'
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded'
import { CartRecoverySection } from '@/features/notifications/CartRecoverySection'
import { AiDigestSection } from '@/features/notifications/AiDigestSection'
import RemoveShoppingCartRoundedIcon from '@mui/icons-material/RemoveShoppingCartRounded'
import { StorefrontDesignSection } from './settings/StorefrontDesignSection'
import { TaxesSection } from './settings/TaxesSection'
import { StoreIdentitySection } from './settings/StoreIdentitySection'
import { HelpContactSection } from './settings/HelpContactSection'
import { ReferenceRateSection } from './settings/ReferenceRateSection'
import CurrencyExchangeRoundedIcon from '@mui/icons-material/CurrencyExchangeRounded'
import { InstallmentsSection } from './settings/InstallmentsSection'
import { LoaderSection } from './settings/LoaderSection'
import { HomeVideosSection } from './settings/HomeVideosSection'
import { useFeedback } from '@/shared/ui/feedback-context'
import { EmptyState, ErrorState, LoadingState, UnauthorizedState } from '@/shared/ui/states'
import { resolveStoreFont } from '@/features/storefront/theme/presets'
import { useAppearance } from '@/theme/appearance-context'
import {
  BRAND_FONTS,
  BRAND_RADII,
  brandFontStack,
  COLOR_MODES,
  DENSITIES,
  R,
  type ColorMode,
  type Density,
} from '@/theme/tokens'
import { SettingsError } from './settings/api'
import { zonasCambiadas } from './settings/changes'
import { BrandPreview } from './settings/BrandPreview'
import { StoreAssetField } from './settings/StoreAssetField'
import { storeFormSchema, toForm, type StoreFormValues } from './settings/types'
import {
  useAssetUrls,
  useSaveStoreSettings,
  useStoreSettings,
} from './settings/useStoreSettings'
import { SelectField } from '@/shared/ui/SelectField'
import { Field } from '@/shared/ui/Field'

function errorKeyOf(error: unknown): MessageKey {
  return error instanceof SettingsError ? error.key : 'settings.error.generic'
}

/** El mensaje de zod ES la clave de i18n: nunca se enseña texto en un solo idioma. */
function fieldError(message: string | undefined, t: (key: MessageKey) => string): string | undefined {
  return message ? t(message as MessageKey) : undefined
}

/**
 * La etiqueta flotante va SIEMPRE arriba en este formulario.
 *
 * Los campos se rellenan con `values` de react-hook-form, que escribe en el DOM
 * sin pasar por el `onChange` de React; MUI decide si encoge la etiqueta mirando
 * su propio estado, y con ese camino no se entera de que el campo ya tiene
 * texto. El resultado era la etiqueta a media altura ENCIMA del valor —el
 * «Teléfono» montado sobre el número—. Forzarla arriba lo arregla de raíz y
 * además deja los diez campos con el mismo aspecto estén llenos o vacíos.
 */
const SHRINK = { inputLabel: { shrink: true } }

/** Estados (cargando, sin permiso, error) con la misma caja que el formulario. */
function StateCard({ children }: { children: ReactNode }) {
  return (
    <Card>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

/**
 * Apariencia por usuario: SOLO modo y densidad.
 * No hay selector de paleta — el color es 100% del tenant (contrato §4.4).
 */
function AppearanceSection() {
  const { t } = useI18n()
  const { appearance, setMode, setDensity } = useAppearance()

  return (
    <Stack spacing={2.5}>
      <Alert severity="info" icon={false}>
        {t('admin.settings.appearance.note')}
      </Alert>

      <Grid container spacing={2.5}>
        <Grid item xs={12} md={6}>
          <SectionCard
            icon={<DarkModeRoundedIcon />}
            title={t('admin.settings.appearance.mode')}
            subtitle={t('admin.settings.appearance.modeHelp')}
            padded
          >
            <ToggleButtonGroup
              exclusive
              size="small"
              value={appearance.mode}
              onChange={(_, next: ColorMode | null) => next && setMode(next)}
              aria-label={t('admin.settings.appearance.mode')}
            >
              {COLOR_MODES.map((mode) => (
                <ToggleButton key={mode} value={mode}>
                  {mode === 'light' ? t('common.theme.light') : t('common.theme.dark')}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </SectionCard>
        </Grid>

        <Grid item xs={12} md={6}>
          <SectionCard
            icon={<DensityMediumRoundedIcon />}
            title={t('admin.settings.appearance.density')}
            subtitle={t('admin.settings.appearance.densityHelp')}
            padded
          >
            <ToggleButtonGroup
              exclusive
              size="small"
              value={appearance.density}
              onChange={(_, next: Density | null) => next && setDensity(next)}
              aria-label={t('admin.settings.appearance.density')}
            >
              {DENSITIES.map((density) => (
                <ToggleButton key={density} value={density} sx={{ textTransform: 'none' }}>
                  {t(`appearance.density.${density}` as MessageKey)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </SectionCard>
        </Grid>
      </Grid>
    </Stack>
  )
}

/**
 * Sección que solo el propietario o un administrador pueden tocar. La UI lo
 * oculta y la RLS lo impide: son dos capas del mismo requisito, no una sola
 * repetida (contrato §13, doble enforcement).
 */
function ManagedSection({ children }: { children: ReactNode }) {
  const can = useCan()
  const { t } = useI18n()
  if (!can('store.manage')) {
    return (
      <StateCard>
        <UnauthorizedState description={t('admin.settings.unauthorized')} />
      </StateCard>
    )
  }
  return <>{children}</>
}

/**
 * Personalización de la tienda.
 *
 * Un solo formulario para las dos pestañas de contenido (General y Marca) y una
 * sola barra de Guardar persistente: la regla de suite es tabs centrados +
 * barra sticky, no un botón por pestaña que deje cambios sin guardar al cambiar
 * de sección.
 *
 * Todo lo que se edita aquí lo lee la vitrina de `public_stores`, así que el
 * cambio se ve en `/s/:slug` en cuanto react-query revalida.
 *
 * ## Por qué el formulario está en tarjetas y en rejilla
 *
 * Era una columna de diez campos a todo lo ancho, uno debajo de otro y sin más
 * separación que el aire: para saber qué tenía delante había que leerse las diez
 * etiquetas, y un campo de teléfono de mil cuatrocientos píxeles no ayuda a
 * escribir nueve dígitos. Ahora cada grupo —identidad, contacto, color,
 * imágenes, estilo, correo— es una tarjeta con su rótulo y su icono, y dentro de
 * cada una los campos ocupan el ancho que pide su contenido. La pantalla se
 * recorre saltando de rótulo en rótulo y el ojo sabe siempre en qué bloque está.
 */
export function SettingsPage() {
  const { t } = useI18n()
  const { notify } = useFeedback()
  const { activeStore, activeCompanyId, tenant, status: tenantStatus } = useTenant()
  const can = useCan()
  // Para no ofrecerle a nadie quitarse el acceso a sí mismo: la base lo
  // rechazaría igual, pero un botón que va a fallar es un botón que miente.
  const { session } = useSessionContext()
  const canManage = can('store.manage')
  // Dos ejes distintos: `can` es el ROL y `has` es lo que la sociedad CONTRATÓ.
  // Hacen falta los dos, y la base los vuelve a comprobar por separado.
  const { has } = useCapabilities()
  const canWhiteLabel = has('content.white_label')

  const storeId = activeStore?.id ?? null
  const settings = useStoreSettings(canManage ? storeId : null)
  const save = useSaveStoreSettings()

  // `values` reconstruye el formulario cuando llega la fila de la base. Se
  // memoriza para no rearmar el objeto en cada tecla.
  const values = useMemo(
    () => toForm(activeStore?.name ?? '', settings.data ?? null),
    [activeStore?.name, settings.data],
  )

  const form = useForm<StoreFormValues>({ resolver: zodResolver(storeFormSchema), values })

  const logo = form.watch('logo_url')
  const banner = form.watch('banner_url')
  const favicon = form.watch('favicon_url')
  const assetUrls = useAssetUrls([logo, banner, favicon])

  // Lo que pinta la muestra de marca. Se mira con `watch` para que reaccione a
  // cada tecla: una vista previa que solo se entera al guardar no es una vista
  // previa, es una confirmación.
  const previewName = form.watch('name')
  const previewAccent = form.watch('accent_color')
  const previewRadius = form.watch('ui_radius')
  const previewFont = form.watch('font_family')
  // Resumen v2 · La que propone el tema elegido AHORA en el formulario, para
  // que la muestra y la opción «la del tema» digan la verdad antes de guardar.
  const themeFont = resolveStoreFont(null, form.watch('theme_preset'), form.watch('home_layout'))

  async function onSubmit(values: StoreFormValues) {
    if (!storeId || !activeCompanyId || !tenant) return
    try {
      await save.mutateAsync({
        storeId,
        organizationId: tenant.organization_id,
        companyId: activeCompanyId,
        currentName: activeStore?.name ?? '',
        values,
        canWhiteLabel,
      })
      notify(t('settings.toast.saved'))
      form.reset(values)
    } catch (error) {
      notify(t(errorKeyOf(error)), 'error')
    }
  }

  const busy = save.isPending || form.formState.isSubmitting

  /**
   * Estado previo al formulario, calculado UNA vez.
   *
   * A propósito no es un componente envolvente: un componente definido dentro
   * del render se recrea en cada tecla y React remonta su árbol — el campo
   * perdería el foco a la primera letra.
   */
  const gate: ReactNode | null =
    tenantStatus === 'loading' ? (
      <StateCard>
        <LoadingState />
      </StateCard>
    ) : !storeId ? (
      <StateCard>
        <EmptyState title={t('admin.store.none')} description={t('admin.store.noneBody')} />
      </StateCard>
    ) : settings.isError ? (
      <StateCard>
        <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
      </StateCard>
    ) : settings.isPending ? (
      <StateCard>
        <LoadingState />
      </StateCard>
    ) : null

  return (
    <Box component="form" onSubmit={form.handleSubmit(onSubmit)} noValidate>
      <SectionTabs
        header={(tabs) => (
          <PageHeader
            icon={<SettingsRoundedIcon />}
            title={t('admin.settings.title')}
            subtitle={activeStore?.name}
            center={tabs}
          />
        )}
        ariaLabel={t('admin.settings.title')}
        items={[
          {
            id: 'general',
            label: t('admin.settings.tab.general'),
            content: (
              <ManagedSection>
                {gate ?? (
                  <Stack spacing={2.5}>
                    <SectionCard
                      icon={<StorefrontRoundedIcon />}
                      title={t('settings.section.identity')}
                      subtitle={t('settings.section.identityHelp')}
                      padded
                    >
                      <Grid container spacing={2}>
                        <Grid item xs={12} md={5}>
                          <Field
                            rule="text"
                            fullWidth
                            slotProps={SHRINK}
                            label={t('settings.name')}
                            helperText={
                              fieldError(form.formState.errors.name?.message, t) ??
                              t('settings.nameHelp')
                            }
                            error={Boolean(form.formState.errors.name)}
                            disabled={busy}
                            inputProps={{ maxLength: 200 }}
                            {...form.register('name')}
                          />
                        </Grid>
                        {/* Storefront V3 · P01 · Tres campos donde antes había
                            uno, porque eran tres cosas.

                            `hero_subtitle` hacía de bajada del hero Y de
                            descripción del comercio en el pie. Estrenar campaña
                            cambiaba de paso lo que la tienda decía de sí misma
                            en todas sus páginas; y querer un resumen serio abajo
                            dejaba el hero sin poder hablar de la campaña.

                            Ahora la descripción es estable, la bajada es de
                            campaña, y el kicker es la línea que permite que el
                            hero deje de repetir el nombre de la tienda. */}
                        <Grid item xs={12} md={7}>
                          <Field
                            rule="longText" maxLength={360}
                            fullWidth
                            slotProps={SHRINK}
                            label={t('settings.storeDescription')}
                            helperText={
                              fieldError(form.formState.errors.store_description?.message, t) ??
                              t('settings.storeDescriptionHelp')
                            }
                            error={Boolean(form.formState.errors.store_description)}
                            disabled={busy}
                            multiline
                            minRows={2}
                            inputProps={{ maxLength: 360 }}
                            {...form.register('store_description')}
                          />
                        </Grid>
                        {/* Resumen v2 · El titular de la portada, por fin editable. */}
                        <Grid item xs={12} md={8}>
                          <Field
                            rule="text" maxLength={120}
                            fullWidth
                            slotProps={SHRINK}
                            label={t('settings.heroTitle')}
                            placeholder={form.watch('name')}
                            helperText={
                              fieldError(form.formState.errors.hero_title?.message, t) ??
                              t('settings.heroTitleHelp')
                            }
                            error={Boolean(form.formState.errors.hero_title)}
                            disabled={busy}
                            inputProps={{ maxLength: 120 }}
                            {...form.register('hero_title')}
                          />
                        </Grid>
                        <Grid item xs={12} md={4}>
                          <Field
                            rule="text" maxLength={80}
                            fullWidth
                            slotProps={SHRINK}
                            label={t('settings.heroKicker')}
                            helperText={
                              fieldError(form.formState.errors.hero_kicker?.message, t) ??
                              t('settings.heroKickerHelp')
                            }
                            error={Boolean(form.formState.errors.hero_kicker)}
                            disabled={busy}
                            inputProps={{ maxLength: 80 }}
                            {...form.register('hero_kicker')}
                          />
                        </Grid>
                        <Grid item xs={12} md={8}>
                          <Field
                            rule="longText" maxLength={240}
                            fullWidth
                            slotProps={SHRINK}
                            label={t('settings.heroSubtitle')}
                            helperText={
                              fieldError(form.formState.errors.hero_subtitle?.message, t) ??
                              t('settings.heroSubtitleHelp')
                            }
                            error={Boolean(form.formState.errors.hero_subtitle)}
                            disabled={busy}
                            multiline
                            minRows={2}
                            inputProps={{ maxLength: 240 }}
                            {...form.register('hero_subtitle')}
                          />
                        </Grid>
                      </Grid>
                    </SectionCard>

                    <SectionCard
                      icon={<ContactMailRoundedIcon />}
                      title={t('settings.contact')}
                      subtitle={t('settings.section.contactHelp')}
                      padded
                    >
                      {/* Tres campos en una fila y con el ancho que pide cada
                          uno: un teléfono no necesita el ancho de una dirección,
                          y darle el mismo hace pensar que cabe algo más. */}
                      <Grid container spacing={2}>
                        <Grid item xs={12} md={4}>
                          <Field
                            rule="email" maxLength={320}
                            fullWidth
                            slotProps={SHRINK}
                            label={t('settings.contactEmail')}
                            type="email"
                            helperText={fieldError(form.formState.errors.support_email?.message, t)}
                            error={Boolean(form.formState.errors.support_email)}
                            disabled={busy}
                            inputProps={{ maxLength: 320 }}
                            {...form.register('support_email')}
                          />
                        </Grid>
                        <Grid item xs={12} md={3}>
                          <Field
                            rule="phone" maxLength={40} help={t('field.help.phone')}
                            fullWidth
                            slotProps={SHRINK}
                            label={t('settings.contactPhone')}
                            helperText={fieldError(form.formState.errors.contact_phone?.message, t)}
                            error={Boolean(form.formState.errors.contact_phone)}
                            disabled={busy}
                            inputProps={{ maxLength: 40 }}
                            {...form.register('contact_phone')}
                          />
                        </Grid>
                        <Grid item xs={12} md={5}>
                          <Field
                            rule="text" maxLength={240}
                            fullWidth
                            slotProps={SHRINK}
                            label={t('settings.contactAddress')}
                            helperText={fieldError(form.formState.errors.contact_address?.message, t)}
                            error={Boolean(form.formState.errors.contact_address)}
                            disabled={busy}
                            inputProps={{ maxLength: 240 }}
                            {...form.register('contact_address')}
                          />
                        </Grid>
                      </Grid>
                    </SectionCard>

                    {/* Resumen v2 · Las garantías («Por qué comprarnos») se mudaron al
                        paso 4 de Diseño de tienda, «Confianza y avisos». */}

                    {/* P18 · Quién puede comprar.
                        Va en General y no en Marca porque no es apariencia: es
                        una regla de negocio del comercio, del mismo orden que
                        el impuesto. Y va con su explicación al lado porque
                        encenderla cambia quién puede pagar — no es la clase de
                        interruptor que se descubre por el nombre. */}
                    <SectionCard
                      icon={<LockRoundedIcon />}
                      title={t('settings.section.checkout')}
                      subtitle={t('settings.section.checkoutHelp')}
                      padded
                    >
                      <Controller
                        control={form.control}
                        name="checkout_requires_account"
                        render={({ field }) => (
                          <FormControlLabel
                            control={
                              <Switch
                                checked={field.value}
                                disabled={busy}
                                onChange={(event) => field.onChange(event.target.checked)}
                              />
                            }
                            label={t('settings.checkoutRequiresAccount')}
                          />
                        )}
                      />
                      <Typography sx={{ color: 'var(--muted)', fontSize: 13, mt: 0.5 }}>
                        {t('settings.checkoutRequiresAccountHelp')}
                      </Typography>

                      {/* P19 · La otra regla del mismo orden: no soltar la
                          mercancía sin haber cobrado. Va apagada porque vender a
                          crédito es despachar hoy y cobrar a treinta días, y
                          encenderla para todos habría roto esa operación. */}
                      <Controller
                        control={form.control}
                        name="require_payment_before_dispatch"
                        render={({ field }) => (
                          <FormControlLabel
                            sx={{ mt: 1.5 }}
                            control={
                              <Switch
                                checked={field.value}
                                disabled={busy}
                                onChange={(event) => field.onChange(event.target.checked)}
                              />
                            }
                            label={t('settings.requirePaymentBeforeDispatch')}
                          />
                        )}
                      />
                      <Typography sx={{ color: 'var(--muted)', fontSize: 13, mt: 0.5 }}>
                        {t('settings.requirePaymentBeforeDispatchHelp')}
                      </Typography>

                      {/* 2026-10-02 · Precio publicado = precio final. Sin esto el
                          pago SUMABA el IGV a un precio que el consumidor ya leía
                          como final (S/ 89.90 cobraba S/ 106.08). */}
                      <Controller
                        control={form.control}
                        name="tax_inclusive"
                        render={({ field }) => (
                          <FormControlLabel
                            sx={{ mt: 1.5 }}
                            control={
                              <Switch
                                checked={field.value}
                                disabled={busy}
                                onChange={(event) => field.onChange(event.target.checked)}
                              />
                            }
                            label={t('settings.taxInclusive')}
                          />
                        )}
                      />
                      <Typography sx={{ color: 'var(--muted)', fontSize: 13, mt: 0.5 }}>
                        {t('settings.taxInclusiveHelp')}
                      </Typography>
                    </SectionCard>
                    {/* 2026-10-02 · Atención y datos legales: su propio guardado. */}
                    <SectionCard
                      icon={<SupportAgentRoundedIcon />}
                      title={t('settings.help.title')}
                      subtitle={t('settings.help.subtitle')}
                      padded
                    >
                      <HelpContactSection storeId={storeId} canManage={canManage} />
                    </SectionCard>
                    {/* 2026-10-13 · Cuotas que anuncia la ficha: su propio guardado. */}
                    <SectionCard
                      icon={<CreditCardRoundedIcon />}
                      title={t('settings.installments.title')}
                      subtitle={t('settings.installments.subtitle')}
                      padded
                    >
                      <InstallmentsSection storeId={storeId} canManage={canManage} />
                    </SectionCard>
                    {/* 2026-12-07 · Dólares de referencia: su propio guardado. */}
                    <SectionCard
                      icon={<CurrencyExchangeRoundedIcon />}
                      title={t('settings.referenceRate.title')}
                      subtitle={t('settings.referenceRate.subtitle')}
                      padded
                    >
                      <ReferenceRateSection storeId={storeId} canManage={canManage} />
                    </SectionCard>
                  </Stack>
                )}
              </ManagedSection>
            ),
          },
          {
            id: 'branding',
            label: t('admin.settings.tab.branding'),
            content: (
              <ManagedSection>
                {gate ?? (
                  <Stack spacing={2.5}>
                    <SectionCard
                      icon={<PaletteRoundedIcon />}
                      title={t('settings.accent')}
                      subtitle={t('settings.section.colorHelp')}
                      padded
                    >
                      <Grid container spacing={2.5} sx={{ alignItems: 'flex-start' }}>
                        <Grid item xs={12} md={5}>
                          <Controller
                            control={form.control}
                            name="accent_color"
                            render={({ field, fieldState }) => (
                              <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start' }}>
                                <Box
                                  component="input"
                                  type="color"
                                  aria-label={t('settings.accent')}
                                  value={field.value}
                                  disabled={busy}
                                  onChange={(event) => field.onChange(event.target.value)}
                                  sx={{
                                    width: 52,
                                    height: 40,
                                    p: 0,
                                    flexShrink: 0,
                                    border: '1px solid var(--border)',
                                    borderRadius: `${R.sm}px`,
                                    background: 'none',
                                    cursor: 'pointer',
                                  }}
                                />
                                <Field
                                  rule="hexColor" help={t('help.admin.settings.accentHex')}
                                  fullWidth
                                  size="small"
                                  value={field.value}
                                  onChange={(event) => field.onChange(event.target.value)}
                                  disabled={busy}
                                  error={Boolean(fieldState.error)}
                                  helperText={
                                    fieldError(fieldState.error?.message, t) ??
                                    t('settings.accentHelp')
                                  }
                                  inputProps={{ maxLength: 7, 'aria-label': t('settings.accentHex') }}
                                />
                              </Stack>
                            )}
                          />
                        </Grid>
                        <Grid item xs={12} md={7}>
                          <BrandPreview
                            color={previewAccent}
                            radius={previewRadius}
                            font={previewFont || themeFont}
                            storeName={previewName}
                          />
                        </Grid>
                      </Grid>
                    </SectionCard>

                    <SectionCard
                      icon={<PhotoLibraryRoundedIcon />}
                      title={t('settings.section.images')}
                      subtitle={t('settings.section.imagesHelp')}
                      padded
                    >
                      {/* Los tres huecos en una fila y a la misma altura: son
                          tres piezas de la misma decisión, y apiladas obligaban
                          a hacer scroll para comparar el logo con el favicon. */}
                      <Grid container spacing={2.5} sx={{ alignItems: 'stretch' }}>
                        <Grid item xs={12} sm={6} md={3}>
                          <Controller
                            control={form.control}
                            name="logo_url"
                            render={({ field }) => (
                              <StoreAssetField
                                kind="logo"
                                ratio="1 / 1"
                                label={t('settings.logo')}
                                help={t('settings.logoHelp')}
                                value={field.value}
                                previewUrl={field.value ? (assetUrls[field.value] ?? null) : null}
                                disabled={busy}
                                organizationId={tenant?.organization_id ?? ''}
                                storeId={storeId ?? ''}
                                onChange={field.onChange}
                              />
                            )}
                          />
                        </Grid>
                        <Grid item xs={12} sm={6} md={6}>
                          <Controller
                            control={form.control}
                            name="banner_url"
                            render={({ field }) => (
                              <StoreAssetField
                                kind="banner"
                                ratio="16 / 6"
                                label={t('settings.banner')}
                                help={t('settings.bannerHelp')}
                                value={field.value}
                                previewUrl={field.value ? (assetUrls[field.value] ?? null) : null}
                                disabled={busy}
                                organizationId={tenant?.organization_id ?? ''}
                                storeId={storeId ?? ''}
                                onChange={field.onChange}
                              />
                            )}
                          />
                        </Grid>
                        <Grid item xs={12} sm={6} md={3}>
                          <Controller
                            control={form.control}
                            name="favicon_url"
                            render={({ field }) => (
                              <StoreAssetField
                                kind="favicon"
                                ratio="1 / 1"
                                label={t('settings.favicon')}
                                help={t('settings.faviconHelp')}
                                value={field.value}
                                previewUrl={field.value ? (assetUrls[field.value] ?? null) : null}
                                disabled={busy}
                                organizationId={tenant?.organization_id ?? ''}
                                storeId={storeId ?? ''}
                                onChange={field.onChange}
                              />
                            )}
                          />
                        </Grid>
                      </Grid>
                    </SectionCard>

                    {/* 2026-10-02 · El indicador de carga de la tienda: su propio
                        guardado, como «Datos de atención». */}
                    <SectionCard
                      icon={<HourglassTopRoundedIcon />}
                      title={t('settings.loader.title')}
                      subtitle={t('settings.loader.subtitle')}
                      padded
                    >
                      <LoaderSection
                        storeId={storeId}
                        organizationId={tenant?.organization_id ?? null}
                        canManage={canManage}
                      />
                    </SectionCard>

                    {/* Radio y densidad: tematización, NO addon. El lockup de la
                        suite sigue puesto, así que cobrar por elegir esquinas
                        redondeadas sería vender una casilla en vez de una
                        capacidad. La raya del premium está escrita en la
                        migración 20260828140200. */}
                    <SectionCard
                      icon={<TuneRoundedIcon />}
                      title={t('settings.section.style')}
                      subtitle={t('settings.section.styleHelp')}
                      padded
                    >
                      <Grid container spacing={2}>
                        <Grid item xs={12} md={4}>
                          <Controller
                            control={form.control}
                            name="ui_radius"
                            render={({ field }) => (
                              <SelectField
                                fullWidth
                                slotProps={SHRINK}
                                label={t('settings.radius')}
                                helperText={t('settings.radiusHelp')}
                                value={field.value}
                                disabled={busy}
                                onChange={(event) => field.onChange(event.target.value)}
                              >
                                <MenuItem value="">{t('settings.tokenDefault')}</MenuItem>
                                {BRAND_RADII.map((value) => (
                                  <MenuItem key={value} value={value}>
                                    {t(`settings.radius.${value}` as MessageKey)}
                                  </MenuItem>
                                ))}
                              </SelectField>
                            )}
                          />
                        </Grid>

                        <Grid item xs={12} md={4}>
                          <Controller
                            control={form.control}
                            name="ui_density"
                            render={({ field }) => (
                              <SelectField
                                fullWidth
                                slotProps={SHRINK}
                                label={t('settings.density')}
                                helperText={t('settings.densityHelp')}
                                value={field.value}
                                disabled={busy}
                                onChange={(event) => field.onChange(event.target.value)}
                              >
                                <MenuItem value="">{t('settings.tokenDefault')}</MenuItem>
                                {DENSITIES.map((value) => (
                                  <MenuItem key={value} value={value}>
                                    {t(`appearance.density.${value}` as MessageKey)}
                                  </MenuItem>
                                ))}
                              </SelectField>
                            )}
                          />
                        </Grid>

                        {/* Tipografía: TEMATIZACIÓN desde Resumen v2, como el
                            radio y la densidad. Vacío = la que propone el tema. */}
                        <Grid item xs={12} md={4}>
                          <Controller
                            control={form.control}
                            name="font_family"
                            render={({ field }) => (
                              <SelectField
                                fullWidth
                                slotProps={SHRINK}
                                label={t('settings.font')}
                                helperText={t('settings.fontHelp')}
                                value={field.value}
                                disabled={busy}
                                onChange={(event) => field.onChange(event.target.value)}
                              >
                                <MenuItem value="">
                                  {t('settings.fontThemeDefault').replace(
                                    '{font}',
                                    t(`settings.font.${themeFont}` as MessageKey),
                                  )}
                                </MenuItem>
                                {BRAND_FONTS.map((value) => (
                                  <MenuItem key={value} value={value} sx={{ fontFamily: brandFontStack(value) }}>
                                    {t(`settings.font.${value}` as MessageKey)}
                                  </MenuItem>
                                ))}
                              </SelectField>
                            )}
                          />
                        </Grid>
                      </Grid>
                    </SectionCard>

                    <SectionCard
                      icon={<MailOutlineRoundedIcon />}
                      title={t('settings.section.email')}
                      subtitle={t('settings.section.emailHelp')}
                      padded
                    >
                      <Grid container spacing={2}>
                        <Grid item xs={12} md={4}>
                          <Field
                            rule="text" maxLength={200}
                            fullWidth
                            slotProps={SHRINK}
                            label={t('settings.businessName')}
                            helperText={t('settings.businessNameHelp')}
                            disabled={busy}
                            {...form.register('business_display_name')}
                          />
                        </Grid>

                        {/* Identidad del correo: PREMIUM, igual que la
                            tipografía. */}
                        <CapabilityFeature capability="content.white_label">
                          <Grid item xs={12} md={4}>
                            <Field
                              rule="text" maxLength={120}
                              fullWidth
                              slotProps={SHRINK}
                              label={t('settings.emailFromName')}
                              helperText={t('settings.emailFromNameHelp')}
                              disabled={busy}
                              {...form.register('email_from_name')}
                            />
                          </Grid>
                          <Grid item xs={12} md={4}>
                            <Field
                              rule="email" maxLength={320} help={t('help.admin.settings.emailReplyTo')}
                              fullWidth
                              slotProps={SHRINK}
                              label={t('settings.emailReplyTo')}
                              helperText={
                                fieldError(form.formState.errors.email_reply_to?.message, t) ??
                                t('settings.emailReplyToHelp')
                              }
                              error={Boolean(form.formState.errors.email_reply_to)}
                              disabled={busy}
                              {...form.register('email_reply_to')}
                            />
                          </Grid>
                        </CapabilityFeature>
                      </Grid>
                    </SectionCard>

                    {/* Storefront V3 · P01 · Cabecera y avisos.

                        Va en Marca y no en General porque es el CHROME de la
                        vitrina —lo que se ve arriba— y vive al lado del
                        logotipo, que es justo lo que el lockup decide enseñar o
                        no. La barra de avisos les acompaña porque aparece en esa
                        misma franja de la pantalla. */}
                    <SectionCard
                      icon={<CampaignRoundedIcon />}
                      title={t('settings.identity.title')}
                      subtitle={t('settings.identity.help')}
                      padded
                    >
                      <StoreIdentitySection form={form} busy={busy} />
                    </SectionCard>

                    {/* Marca blanca: addon premium de suite (contrato §4.3). Es
                        el primer módulo vendible con superficie real, y está
                        aquí explicado en vez de escondido: un control que
                        desaparece sin dejar rastro es la forma más rápida de que
                        nadie descubra que existe. */}
                    <CapabilityFeature capability="content.white_label">
                      <SectionCard
                        icon={<WorkspacePremiumRoundedIcon />}
                        title={t('settings.whiteLabel')}
                        subtitle={t('settings.whiteLabelHelp')}
                        tone="warning"
                        padded
                      >
                        <Controller
                          control={form.control}
                          name="white_label"
                          render={({ field }) => (
                            <FormControlLabel
                              control={
                                <Switch
                                  checked={field.value}
                                  disabled={busy}
                                  onChange={(event) => field.onChange(event.target.checked)}
                                />
                              }
                              label={t('settings.whiteLabel')}
                            />
                          )}
                        />
                      </SectionCard>
                    </CapabilityFeature>
                  </Stack>
                )}
              </ManagedSection>
            ),
          },
          {
            id: 'users',
            label: t('admin.settings.tab.users'),
            content: (
              <ManagedSection>
                <Card>
                  <CardContent>
                    <SectionCard
                      icon={<GroupRoundedIcon />}
                      title={t('settings.section.users')}
                      subtitle={t('settings.section.usersHelp')}
                      padded
                    >
                      <MembersSection
                        organizationId={tenant?.organization_id ?? null}
                        companyId={activeCompanyId}
                        canManage={canManage}
                        currentUserId={session?.user?.id ?? null}
                      />
                    </SectionCard>
                  </CardContent>
                </Card>
              </ManagedSection>
            ),
          },
          {
            id: 'correo',
            label: t('admin.settings.tab.mail'),
            content: (
              <ManagedSection>
                <Card>
                  <CardContent>
                    <SectionCard
                      icon={<MailOutlineRoundedIcon />}
                      title={t('mail.title')}
                      subtitle={t('mail.subtitle')}
                      padded
                    >
                      <MailSettingsSection />
                    </SectionCard>
                  </CardContent>
                </Card>
                {/* 2026-11-20 · Textos de los correos al comprador, por tienda. */}
                <Card sx={{ mt: 2.5 }}>
                  <CardContent>
                    <SectionCard
                      icon={<EditNoteRoundedIcon />}
                      title={t('emailTemplates.title')}
                      subtitle={t('emailTemplates.subtitle')}
                      padded
                    >
                      <EmailTemplatesSection
                        storeId={storeId}
                        storeName={activeStore?.name ?? ''}
                        storeSlug={activeStore?.slug ?? ''}
                      />
                    </SectionCard>
                  </CardContent>
                </Card>
                {/* 2026-11-24 · Recordatorio de carrito y resumen diario en la
                    misma fila: los dos son correos automáticos de la misma cola.
                    Desde `lg`; en pantallas angostas, uno debajo del otro. */}
                <Box
                  sx={{
                    mt: 2.5,
                    display: 'grid',
                    gap: 2.5,
                    gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, minmax(0, 1fr))' },
                    alignItems: 'stretch',
                  }}
                >
                  {/* Cierre 8. Va con el correo porque ES correo: sale por la misma
                      cola y sin el envío configurado no sale nada. */}
                  <Card sx={{ height: '100%' }}>
                    <CardContent>
                      <SectionCard
                        icon={<RemoveShoppingCartRoundedIcon />}
                        title={t('cartRecovery.title')}
                        subtitle={t('cartRecovery.subtitle')}
                        padded
                      >
                        <CartRecoverySection storeId={storeId} />
                      </SectionCard>
                    </CardContent>
                  </Card>
                  {/* 2026-11-19 · Resumen diario: también es correo y sale por la
                      misma cola. Cifras de la base, nunca de un modelo. */}
                  <Card sx={{ height: '100%' }}>
                    <CardContent>
                      <SectionCard
                        icon={<AutoAwesomeRoundedIcon />}
                        title={t('aiDigest.title')}
                        subtitle={t('aiDigest.subtitle')}
                        padded
                      >
                        <AiDigestSection storeId={storeId} />
                      </SectionCard>
                    </CardContent>
                  </Card>
                </Box>
              </ManagedSection>
            ),
          },
          // 2026-11-20 · Facturación electrónica (Nubefact). Solo con el addon
          // `invoicing`; la base vuelve a exigir owner/admin al guardar.
          {
            id: 'facturacion',
            label: t('admin.settings.tab.invoicing'),
            content: (
              <ManagedSection>
                <CapabilityGate capability="invoicing">
                  <Card>
                    <CardContent>
                      <SectionCard
                        icon={<ReceiptLongRoundedIcon />}
                        title={t('invoicing.title')}
                        subtitle={t('invoicing.subtitle')}
                        padded
                      >
                        <InvoicingSettingsSection storeId={storeId} />
                      </SectionCard>
                    </CardContent>
                  </Card>
                </CapabilityGate>
              </ManagedSection>
            ),
          },
          {
            id: 'taxes',
            label: t('admin.settings.tab.taxes'),
            content: (
              <ManagedSection>
                <Card>
                  <CardContent>
                    <TaxesSection
                      organizationId={tenant?.organization_id ?? null}
                      companyId={activeCompanyId}
                      canManage={canManage}
                    />
                  </CardContent>
                </Card>
              </ManagedSection>
            ),
          },
          {
            id: 'design',
            label: t('admin.settings.tab.design'),
            content: (
              <ManagedSection>
                {gate ?? (
                  <Stack spacing={2.5}>
                  <Card>
                    <CardContent>
                      {/* Va en su propia pestaña y no dentro de «Marca»: son dos
                          decisiones distintas. La marca es quién eres —logo,
                          color, nombre—; el diseño es cómo se presenta lo que
                          vendes. Mezclarlas obliga a bajar por un color para
                          llegar al orden de la portada. */}
                      <StorefrontDesignSection
                        form={form}
                        busy={busy}
                        storeId={storeId}
                        storeSlug={activeStore?.slug ?? null}
                        organizationId={tenant?.organization_id ?? null}
                      />
                    </CardContent>
                  </Card>
                  {/* 2026-10-04 · Los videos del carrusel de la portada: su propio
                      guardado. La sección se enciende arriba, en «Portada». */}
                  <SectionCard
                    icon={<VideoLibraryRoundedIcon />}
                    title={t('settings.videos.title')}
                    subtitle={t('settings.videos.subtitle')}
                    padded
                  >
                    <HomeVideosSection
                      storeId={storeId}
                      organizationId={tenant?.organization_id ?? null}
                      companyId={activeCompanyId}
                      canManage={canManage}
                    />
                  </SectionCard>
                  </Stack>
                )}
              </ManagedSection>
            ),
          },
          {
            id: 'appearance',
            label: t('admin.settings.tab.appearance'),
            content: <AppearanceSection />,
          },
        ]}
      />

      {/* Barra de guardar persistente. Va en tarjeta y no como una franja del
          fondo: pegada abajo sobre el mismo gris de la página parecía parte del
          lienzo, y lo que hace es esperar una decisión. */}
      <Box
        sx={{
          display: canManage ? 'flex' : 'none',
          position: 'sticky',
          bottom: 16,
          zIndex: 2,
          mt: 3,
          px: 2,
          py: 1.5,
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 1,
          flexWrap: 'wrap',
          rowGap: 1,
          bgcolor: 'var(--card)',
          border: '1px solid var(--border)',
          borderRadius: `${R.lg}px`,
          boxShadow: 'var(--shadow-md)',
        }}
      >
        {form.formState.isDirty && (
          <Stack direction="row" sx={{ mr: 'auto', alignItems: 'center', gap: 1.25, minWidth: 0, flexWrap: 'wrap' }}>
            <StatusChip tone="warning" label={t('settings.unsaved')} />
            {/* Resumen v2 · QUÉ se va a publicar, por zonas, y que la tienda
                cambia al guardar: antes la barra no decía ni lo uno ni lo otro. */}
            <Typography data-testid="cambios" sx={{ fontSize: 12.5, color: 'var(--muted)', minWidth: 0 }}>
              {zonasCambiadas(form.formState.dirtyFields).map((zona) => t(zona)).join(' · ')}
              {' — '}
              {t('settings.changes.publishHint')}
            </Typography>
          </Stack>
        )}
        <GhostButton
          type="button"
          disabled={busy || !form.formState.isDirty}
          onClick={() => form.reset()}
        >
          {t('common.cancel')}
        </GhostButton>
        <PrimaryButton type="submit" disabled={busy || !storeId}>
          {t('common.save')}
        </PrimaryButton>
      </Box>
    </Box>
  )
}
