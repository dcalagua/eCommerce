import { RowActions } from '@/shared/ui/RowActions'
import DeleteRoundedIcon from '@mui/icons-material/DeleteRounded'
import EditRoundedIcon from '@mui/icons-material/EditRounded'
import { FilterBar } from '@/shared/ui/FilterBar'
import { TablePager } from '@/shared/ui/TablePager'
import { StatusChip } from '@/shared/ui/StatusChip'
import Inventory2RoundedIcon from '@mui/icons-material/Inventory2Rounded'
import StorefrontRoundedIcon from '@mui/icons-material/StorefrontRounded'
import AddPhotoAlternateRoundedIcon from '@mui/icons-material/AddPhotoAlternateRounded'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import FactCheckRoundedIcon from '@mui/icons-material/FactCheckRounded'
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded'
import FileUploadRoundedIcon from '@mui/icons-material/FileUploadRounded'
import {
  Box,
  Button,
  Card,
  Chip,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableSortLabel,
  Tabs,
  Typography,
  MenuItem,
  LinearProgress,
  ListItemIcon,
  ListItemText,
  Menu,
} from '@mui/material'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTenant } from '@/features/tenant/tenant-context'
import { useCan } from '@/features/tenant/useCan'
import { useDebouncedValue } from '@/shared/lib/useDebouncedValue'
import { useI18n } from '@/shared/i18n/i18n-context'
import type { MessageKey } from '@/shared/i18n/messages'
import { ConfirmDeleteDialog } from '@/shared/ui/ConfirmDeleteDialog'
import { PageHeader } from '@/shared/ui/PageHeader'
import { SearchField } from '@/shared/ui/SearchField'
import { TableSkeleton } from '@/shared/ui/TableSkeleton'
import { useFeedback } from '@/shared/ui/feedback-context'
import { EmptyState, ErrorState } from '@/shared/ui/states'
import {
  DEFAULT_PRODUCT_SORT,
  PRODUCTS_PAGE_SIZE,
  type ProductSort,
  type ProductSortColumn,
  type ProductStatusFilter,
} from './api/products'
import { CatalogError } from './api/errors'
import { fetchProductMaster } from './api/products'
import { ProductDrawer } from './ProductDrawer'
import { downloadWorkbook } from '@/shared/lib/excel'
import { productsBook } from './exportExcel'
import { categoryDescendants, categoryTree } from './types'
import type { ProductKind, ProductMaster, ProductStatus } from './types'
import { CategoryPicker } from './CategoryPicker'
import { BulkImagesAction } from './bulkImages/BulkImagesAction'
import { BulkCopyAction } from './BulkCopyAction'
import { CatalogCleanupAction } from './CatalogCleanupAction'
import { CatalogImportAction } from './import/CatalogImportAction'
import { useCategories } from './useCategories'
import { useBrands } from './pim/hooks'
import { useDeleteProduct, useProductUsage, useProducts } from './useProducts'
import { Field } from '@/shared/ui/Field'
import { SelectField } from '@/shared/ui/SelectField'
import { useStockFigures, useStoreInventoryMode } from '@/features/inventory/hooks'
import { StockFigure } from './StockFigure'

const STATUS_LABEL: Record<ProductStatus, MessageKey> = {
  draft: 'catalog.status.draft',
  published: 'catalog.status.published',
  archived: 'catalog.status.archived',
}

const STATUS_COLOR: Record<ProductStatus, 'default' | 'success' | 'warning'> = {
  draft: 'warning',
  published: 'success',
  archived: 'default',
}

const KIND_LABEL: Record<ProductKind, MessageKey> = {
  simple: 'catalog.kind.simple',
  variant: 'catalog.kind.variant',
  bundle: 'catalog.kind.bundle',
}

const TABS: Array<{ value: ProductStatusFilter; label: MessageKey }> = [
  { value: 'all', label: 'common.all' },
  { value: 'draft', label: 'catalog.status.draft' },
  { value: 'published', label: 'catalog.status.published' },
  { value: 'archived', label: 'catalog.status.archived' },
]

function errorKeyOf(error: unknown): MessageKey {
  return error instanceof CatalogError ? error.key : 'catalog.error.generic'
}

/**
 * Listado de productos MAESTROS de la sociedad activa (ADR 018).
 *
 * Una fila por producto aunque se venda en varias tiendas. No hay columna de
 * precio: el precio es de cada publicación (y de cada lista), y un importe único
 * aquí afirmaría algo que deja de ser cierto en cuanto dos tiendas difieren. Lo
 * que se ve es EN CUÁNTAS tiendas se vende; cada tienda se administra en la
 * pestaña «Tiendas» del cajón. El estado es agregado: «Publicado» = se vende en
 * al menos una tienda.
 *
 * Categoría es de la tienda activa: filtra los maestros publicados en ella bajo
 * esa rama.
 *
 * ## La excepción a la regla del buscador único
 *
 * La regla de suite es «un buscador general + tabs de estado, sin paneles de
 * filtros multi-campo» (contrato §8), y esta pantalla la incumple a propósito
 * y por encargo del operador: categoría, marca y stock mínimo son
 * DESPLEGABLES, no texto.
 *
 * El motivo de la regla es que seis cajas obligan a adivinar cuál rellenar
 * antes de saber si lo que buscas existe. Aquí ese motivo no aplica: las dos
 * primeras son listas cerradas —se elige de lo que hay, no se teclea a
 * ciegas— y el catálogo es la pantalla donde de verdad se cruzan dos
 * criterios («qué de esta marca me queda por debajo de diez»). Ninguna otra
 * pantalla hereda esta excepción.
 *
 * Nada consulta hasta pulsar **Filtrar**: con tres filtros que se combinan, lo
 * que se espera es elegir los tres y buscar una vez, no tres búsquedas
 * mientras se elige.
 *
 * La pantalla no toca Supabase: todo pasa por los hooks de
 * `useProducts`/`useCategories`/`useBrands`.
 */

/**
 * Lo que acota la tabla. Todo texto, que es lo que devuelven los controles; la
 * conversión a número vive en un solo sitio, al construir la consulta.
 */
interface Filtros {
  search: string
  categoryId: string
  brandId: string
  minStock: string
  /** Vacío = todas las tiendas de la sociedad. */
  storeId: string
}

const SIN_FILTROS: Filtros = { search: '', categoryId: '', brandId: '', minStock: '', storeId: '' }

/** El formulario de filtros, para que el botón de fuera pueda enviarlo. */
const FORM_FILTROS = 'filtros-productos'

export function ProductsPage() {
  const { t } = useI18n()
  const { notify } = useFeedback()
  const { activeStore, activeCompanyId, stores, tenant, status: tenantStatus } = useTenant()
  const can = useCan()
  const canWrite = can('catalog.write')

  const [status, setStatus] = useState<ProductStatusFilter>('all')
  const [page, setPage] = useState(0)
  const [sort, setSort] = useState<ProductSort>(DEFAULT_PRODUCT_SORT)

  /**
   * Lo que se escribe y lo que se consulta son dos cosas distintas.
   *
   * El listado pagina en el servidor, así que mientras el término entraba
   * directo en la consulta cada tecla era un viaje de ida y vuelta a PostgREST:
   * escribir «acondicionador» eran catorce peticiones y la tabla se quedaba
   * enseñando la respuesta de la letra anterior. Con un botón de por medio no
   * sale ni una hasta que alguien lo pide, que además es lo que se espera
   * cuando hay tres filtros que se combinan: se eligen los tres y se busca una
   * vez, no tres veces mientras se elige.
   */
  const [borrador, setBorrador] = useState<Filtros>(SIN_FILTROS)
  const [aplicados, setAplicados] = useState<Filtros>(SIN_FILTROS)
  const [masAncla, setMasAncla] = useState<HTMLElement | null>(null)
  const masAbierto = masAncla !== null
  const cerrarMas = () => setMasAncla(null)
  const [dialogo, setDialogo] = useState<'import' | 'images' | 'cleanup' | null>(null)
  const abrirDialogo = (d: 'import' | 'images' | 'cleanup') => {
    cerrarMas()
    setDialogo(d)
  }
  const [drawer, setDrawer] = useState<{ open: boolean; product: ProductMaster | null }>({
    open: false,
    product: null,
  })
  const [deleteTarget, setDeleteTarget] = useState<ProductMaster | null>(null)

  /**
   * `?producto=<id>` abre la ficha de ese producto (2026-11-22).
   *
   * Los análisis de IA y los avisos señalan un producto concreto; llevar al
   * listado y que la persona lo busque era perderla por el camino. Se carga por
   * id —puede no estar en la página en curso— y RLS decide si se ve: de otro
   * tenant o borrado, no se abre nada y se avisa.
   */
  const [params, setParams] = useSearchParams()
  const productoPedido = params.get('producto')
  useEffect(() => {
    if (!productoPedido) return
    let vigente = true
    fetchProductMaster(productoPedido)
      .then((product) => {
        if (!vigente) return
        if (product) setDrawer({ open: true, product })
        else notify(t('catalog.linkNotFound'), 'warning')
      })
      .catch(() => {
        if (vigente) notify(t('catalog.linkNotFound'), 'warning')
      })
    return () => {
      vigente = false
    }
    // Solo cuando cambia el enlace: `notify` y `t` no son motivo para reabrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productoPedido])
  const cerrarFicha = () => {
    setDrawer({ open: false, product: null })
    if (productoPedido) {
      const siguiente = new URLSearchParams(params)
      siguiente.delete('producto')
      setParams(siguiente, { replace: true })
    }
  }

  const storeId = activeStore?.id ?? null

  function cambiar(campo: keyof Filtros, valor: string) {
    setBorrador((actual) => ({ ...actual, [campo]: valor }))
  }

  function aplicar() {
    setAplicados(borrador)
    setPage(0)
  }

  // El TEXTO se aplica solo, tras una pausa al teclear: en el resto del
  // backoffice el buscador filtra mientras se escribe, y aquí parecía roto
  // hasta pulsar «Filtrar». La pausa mantiene lo que buscaba el botón —no una
  // petición por tecla—; categoría, marca y stock siguen esperando al botón.
  const terminoEscrito = useDebouncedValue(borrador.search, 400)
  useEffect(() => {
    setAplicados((actual) => (actual.search === terminoEscrito ? actual : { ...actual, search: terminoEscrito }))
    setPage(0)
  }, [terminoEscrito])

  function limpiar() {
    setBorrador(SIN_FILTROS)
    setAplicados(SIN_FILTROS)
    setPage(0)
  }

  const categories = useCategories(storeId)
  const brands = useBrands()

  // El mismo árbol que usa el cajón de producto: agrupado por su raíz, con la
  // ruta y buscable. Una lista plana de cuarenta nombres alfabéticos deja
  // «Cuidado de la piel» y «Cuidado del cabello» a diez filas de distancia y
  // sin decir de quién cuelgan.
  const arbolCategorias = useMemo(() => categoryTree(categories.data ?? []), [categories.data])

  /**
   * La familia entera, no solo la categoría marcada.
   *
   * Los productos cuelgan de las hojas —«Antiinfecciosos», «Hematológicos»— y
   * casi nunca de la raíz, así que filtrar por «Medicamentos» con una igualdad
   * devolvía casi nada. Se ordena para que la clave de la consulta sea la misma
   * ante la misma elección y no se pierda la caché por el orden del conjunto.
   */
  const familiaElegida = useMemo(() => {
    if (!aplicados.categoryId) return null
    return [...categoryDescendants(categories.data ?? [], aplicados.categoryId)].sort()
  }, [aplicados.categoryId, categories.data])

  const hayFiltros = Object.values(aplicados).some(Boolean)
  const sinAplicar = JSON.stringify(borrador) !== JSON.stringify(aplicados)

  // Cambiar de pestaña o de tienda vuelve a la primera página: quedarse en la
  // página 4 de un resultado que ahora tiene una sola es una tabla vacía que se
  // lee como "no hay nada". Los filtros no hacen falta aquí — `aplicar` y
  // `limpiar` ya la reinician, que es cuando de verdad cambia el resultado.
  useEffect(() => {
    setPage(0)
  }, [status, storeId, activeCompanyId])

  /**
   * Pulsar una columna la ordena; volver a pulsarla la invierte.
   *
   * Y devuelve a la primera página, porque el orden cambia QUÉ hay en cada
   * página: quedarse en la cuatro después de reordenar enseña un tramo del
   * medio de una lista que ya no es la misma, y eso no se lee bien de ninguna
   * manera.
   */
  function ordenarPor(column: ProductSortColumn) {
    setSort((actual) =>
      actual.column === column
        ? { column, direction: actual.direction === 'asc' ? 'desc' : 'asc' }
        : { column, direction: 'asc' },
    )
    setPage(0)
  }

  // 2026-11-29 · La tienda cuya disponibilidad se enseña: la del filtro o, sin
  // filtro, la activa. El listado y el cajón usan ESTA, no cada uno la suya.
  const stockStoreId = aplicados.storeId || storeId
  const stockStoreName =
    stores.find((store) => store.id === stockStoreId)?.name ?? activeStore?.name ?? ''
  // El modo se decide por la TIENDA (regla de `ebim.serving_warehouses`), no por
  // las filas que vuelvan. Solo en modo catálogo `products.stock` es la verdad;
  // con almacenes —y mientras no se sabe— ni se ordena ni se filtra por él, y un
  // orden o un mínimo que hubiera quedado aplicado NO viaja a la consulta.
  const inventoryMode = useStoreInventoryMode(stockStoreId, activeCompanyId ?? null)
  const legacyStock = inventoryMode === 'catalog'
  const sortEfectivo: ProductSort = legacyStock || sort.column !== 'stock' ? sort : DEFAULT_PRODUCT_SORT

  const products = useProducts({
    companyId: activeCompanyId ?? null,
    search: aplicados.search,
    status,
    page,
    sort: sortEfectivo,
    categoryIds: familiaElegida,
    brandId: aplicados.brandId || null,
    storeId: aplicados.storeId || null,
    // Vacío no es cero: dejar el campo en blanco significa «no me importa el
    // stock», y un cero significaría «solo los que tienen cero o más», que es
    // todo el catálogo dicho de una forma rara.
    minStock: !legacyStock || aplicados.minStock === '' ? null : Number(aplicados.minStock),
  })
  /**
   * Trabajando, pero con datos en pantalla.
   *
   * `isPending` es «todavía no hay nada que enseñar» —la primera carga— y
   * `isFetching` es «hay algo, y estoy trayendo lo siguiente». Distinguirlas es
   * lo que permite no tirar la tabla cada vez que alguien filtra.
   */
  const refrescando = products.isFetching && !products.isPending

  const removeProduct = useDeleteProduct()
  // Mismo criterio que Categorías: no se pide el uso de lo que se está borrando.
  const borrandoEste =
    Boolean(deleteTarget) && removeProduct.variables === deleteTarget?.id && !removeProduct.isError
  const usage = useProductUsage(borrandoEste ? null : (deleteTarget?.id ?? null))

  // 2026-11-28 · La columna Stock es el DISPONIBLE de `stockStoreId` (`ebim.atp`).
  // Simples y kits; el maestro de variantes no lleva existencia propia y su
  // cifra está por variante, en el cajón.
  const stock = useStockFigures(
    stockStoreId,
    (products.data?.rows ?? [])
      .filter((row) => row.kind !== 'variant')
      .map((row) => ({ productId: row.id })),
  )
  // Mientras el espacio de trabajo se resuelve NO se dice "no tienes tiendas":
  // sería afirmar algo que todavía no se sabe (mismo criterio que la sesión).
  if (tenantStatus === 'loading') {
    return (
      <>
        <PageHeader icon={<Inventory2RoundedIcon />} title={t('admin.products.title')} />
        <Card>
          <TableSkeleton columns={6} />
        </Card>
      </>
    )
  }

  if (!storeId || !activeCompanyId || !tenant) {
    return (
      <>
        <PageHeader icon={<Inventory2RoundedIcon />} title={t('admin.products.title')} />
        <Card>
          <EmptyState
            title={t('admin.store.none')}
            description={t('admin.store.noneBody')}
            icon={<StorefrontRoundedIcon fontSize="small" />}
          />
        </Card>
      </>
    )
  }

  async function onDelete() {
    if (!deleteTarget) return
    try {
      await removeProduct.mutateAsync(deleteTarget.id)
      notify(t('catalog.toast.deleted'))
      setDeleteTarget(null)
    } catch (error) {
      notify(t(errorKeyOf(error)), 'error')
    }
  }

  const list = products.data?.rows ?? []
  const total = products.data?.total ?? 0
  const isEmpty = !products.isPending && !products.isError && list.length === 0

  return (
    <>
      <PageHeader
        icon={<Inventory2RoundedIcon />}
        title={t('admin.products.title')}
        // La tienda activa NO acota esta pantalla (ADR 018): enseñar su nombre
        // aquí hacía leer la lista como «los productos de Bata Store» cuando
        // son los de toda la sociedad. Se dice de quién es el catálogo.
        subtitle={tenant?.name ? `${tenant.name} · ${t('catalog.products.subtitle')}` : t('catalog.products.subtitle')}
        actions={
          <>
            {/* Lo de todos los días a la vista; lo ocasional, en «Más acciones». */}
            <Button
              variant="outlined"
              endIcon={<ExpandMoreRoundedIcon />}
              aria-haspopup="menu"
              aria-expanded={masAbierto ? 'true' : undefined}
              aria-controls={masAbierto ? 'products-more-menu' : undefined}
              onClick={(e) => setMasAncla(e.currentTarget)}
            >
              {t('catalog.products.more')}
            </Button>
            <Menu
              id="products-more-menu"
              anchorEl={masAncla}
              open={masAbierto}
              onClose={cerrarMas}
              anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
              transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            >
              <MenuItem
                disabled={list.length === 0}
                onClick={() => {
                  cerrarMas()
                  void downloadWorkbook(productsBook(list, t), t).catch(() => notify(t('excel.error.download'), 'error'))
                }}
              >
                <ListItemIcon>
                  <FileDownloadRoundedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>{t('common.export')}</ListItemText>
              </MenuItem>
              {canWrite && (
                <MenuItem onClick={() => abrirDialogo('import')}>
                  <ListItemIcon>
                    <FileUploadRoundedIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText>{t('catalogImport.action')}</ListItemText>
                </MenuItem>
              )}
              {canWrite && (
                <MenuItem onClick={() => abrirDialogo('images')}>
                  <ListItemIcon>
                    <AddPhotoAlternateRoundedIcon fontSize="small" />
                  </ListItemIcon>
                  <ListItemText>{t('bulkImages.action')}</ListItemText>
                </MenuItem>
              )}
              <MenuItem disabled={!storeId} onClick={() => abrirDialogo('cleanup')}>
                <ListItemIcon>
                  <FactCheckRoundedIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>{t('catalogCleanup.action')}</ListItemText>
              </MenuItem>
            </Menu>
            {/* Los diálogos del menú viven fuera de él: un menú abierto
                captura el teclado y se comería lo que se escribe dentro. */}
            {canWrite && (
              <CatalogImportAction
                kind="products"
                storeId={activeStore?.id ?? null}
                open={dialogo === 'import'}
                onClose={() => setDialogo(null)}
              />
            )}
            {canWrite && (
              <BulkImagesAction
                scope={{ organizationId: tenant.organization_id, companyId: activeCompanyId, storeId }}
                open={dialogo === 'images'}
                onClose={() => setDialogo(null)}
              />
            )}
            <CatalogCleanupAction
              storeId={storeId}
              onSearch={(texto) => {
                setStatus('all')
                setPage(0)
                setBorrador((actual) => ({ ...actual, search: texto }))
              }}
              open={dialogo === 'cleanup'}
              onClose={() => setDialogo(null)}
            />
            {canWrite && (
              <BulkCopyAction
                companyId={activeCompanyId}
                storeId={storeId}
                scope={{ organizationId: tenant.organization_id, companyId: activeCompanyId, storeId }}
              />
            )}
            {canWrite && (
              <Button
                variant="contained"
                onClick={() => setDrawer({ open: true, product: null })}
              >
                {t('catalog.products.new')}
              </Button>
            )}
          </>
        }
      />

      <Stack spacing={2}>
        <Tabs
          value={status}
          onChange={(_, next: ProductStatusFilter) => setStatus(next)}
          centered
          aria-label={t('common.status')}
          sx={{
            borderBottom: '1px solid var(--border)',
            '& .MuiTab-root': { fontWeight: 700, textTransform: 'none', minHeight: 44 },
          }}
        >
          {TABS.map((tab) => (
            <Tab key={tab.value} value={tab.value} label={t(tab.label)} />
          ))}
        </Tabs>

        {/* Un formulario de verdad: pulsar Intro en cualquiera de los campos
            filtra, que es lo que hace todo el mundo antes de buscar el botón.
            El botón vive fuera del formulario —la barra ancla las acciones a la
            derecha— y lo envía por `form`, que para eso existe el atributo. */}
        <FilterBar
          actions={
            <>
              <Button
                type="submit"
                form={FORM_FILTROS}
                variant="contained"
                size="small"
                disabled={!sinAplicar && !hayFiltros}
              >
                {t('common.filters.apply')}
              </Button>
              {(hayFiltros || sinAplicar) && (
                <Button size="small" onClick={limpiar}>
                  {t('common.filters.reset')}
                </Button>
              )}
            </>
          }
        >
          <Box
            component="form"
            id={FORM_FILTROS}
            onSubmit={(event) => {
              event.preventDefault()
              aplicar()
            }}
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1.25,
              flexWrap: 'wrap',
              rowGap: 1.25,
            }}
          >
            <Box sx={{ minWidth: { xs: '100%', sm: 260 } }}>
              <SearchField
                value={borrador.search}
                onChange={(next) => cambiar('search', next)}
                placeholder={t('admin.products.search')}
              />
            </Box>

            <Box sx={{ minWidth: { xs: '100%', sm: 260 } }}>
              <CategoryPicker
                label={t('catalog.field.category')}
                nodes={arbolCategorias}
                value={borrador.categoryId}
                onChange={(next) => cambiar('categoryId', next)}
                noneLabel={t('catalog.products.filter.allCategories')}
                size="small"
              />
            </Box>

            <SelectField
              size="small"
              label={t('catalog.field.brand')}
              value={borrador.brandId}
              onChange={(event) => cambiar('brandId', event.target.value)}
              sx={{ minWidth: 170 }}
            >
              <MenuItem value="">{t('catalog.products.filter.allBrands')}</MenuItem>
              {(brands.data ?? []).map((brand) => (
                <MenuItem key={brand.id} value={brand.id}>
                  {brand.name}
                </MenuItem>
              ))}
            </SelectField>

            {/* La lista es el maestro de la SOCIEDAD y se queda así: este
                filtro solo responde «de todo esto, qué se vende en tal
                tienda». Con una sola tienda no se enseña, porque entonces
                elegir no cambia nada. */}
            {stores.length > 1 && (
              <SelectField
                size="small"
                label={t('catalog.products.filter.store')}
                value={borrador.storeId}
                onChange={(event) => cambiar('storeId', event.target.value)}
                sx={{ minWidth: 190 }}
              >
                <MenuItem value="">{t('catalog.products.filter.allStores')}</MenuItem>
                {stores.map((store) => (
                  <MenuItem key={store.id} value={store.id}>
                    {store.name}
                  </MenuItem>
                ))}
              </SelectField>
            )}

            {legacyStock && (
              <Field
                size="small"
                type="number"
                rule="integer"
                label={t('catalog.products.filter.minStock')}
                value={borrador.minStock}
                onChange={(event) => cambiar('minStock', event.target.value)}
                inputProps={{ min: 0, step: 1 }}
                sx={{ width: 130 }}
              />
            )}
          </Box>
        </FilterBar>

        {inventoryMode === 'warehouse' && (
          <Typography sx={{ color: 'var(--muted)', fontSize: 13 }}>
            {t('catalog.products.stockByWarehouse').replace('{store}', stockStoreName)}
          </Typography>
        )}

        {/* El esqueleto es solo para la PRIMERA carga.
            Al filtrar o al refrescar, la tabla se queda con lo que había y se
            atenúa mientras llega lo nuevo: sustituirla por un esqueleto en cada
            búsqueda hace que la página salte de alto y que se pierda de vista
            la fila que uno estaba mirando. Lo que sí hace falta es que se NOTE
            que está trabajando, y eso lo dice la barra de arriba. */}
        <Card sx={{ position: 'relative', overflow: 'hidden' }}>
          {refrescando && (
            <LinearProgress
              aria-label={t('common.loading')}
              sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, zIndex: 1 }}
            />
          )}

          {products.isPending && <TableSkeleton columns={6} />}

          {products.isError && (
            <ErrorState error={products.error} onRetry={() => void products.refetch()} />
          )}

          {isEmpty && (
            <EmptyState
              title={hayFiltros ? t('catalog.products.emptySearch') : t('admin.products.empty')}
              icon={<Inventory2RoundedIcon fontSize="small" />}
              action={
                canWrite && !hayFiltros ? (
                  <Button variant="contained" onClick={() => setDrawer({ open: true, product: null })}>
                    {t('catalog.products.new')}
                  </Button>
                ) : undefined
              }
            />
          )}

          {!products.isPending && !products.isError && list.length > 0 && (
            <Box
              sx={{
                transition: 'opacity .15s ease',
                '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
                ...(refrescando
                  ? // Atenuada y sin recibir pulsaciones: lo que se ve es la
                    // respuesta ANTERIOR, y dejar pulsar «archivar» sobre una
                    // fila que está a punto de cambiar de sitio es como se
                    // archiva el producto equivocado.
                    { opacity: 0.55, pointerEvents: 'none' }
                  : {}),
              }}
            >
            <Table size="small">
              <TableHead>
                <TableRow>
                  <Ordenable columna="sku" sort={sortEfectivo} onSort={ordenarPor}>
                    {t('catalog.field.sku')}
                  </Ordenable>
                  <Ordenable columna="name" sort={sortEfectivo} onSort={ordenarPor}>
                    {t('catalog.field.name')}
                  </Ordenable>
                  <Ordenable columna="brand_name" sort={sortEfectivo} onSort={ordenarPor}>
                    {t('catalog.field.brand')}
                  </Ordenable>
                  <Ordenable columna="published_count" sort={sortEfectivo} onSort={ordenarPor}>
                    {t('catalog.products.column.stores')}
                  </Ordenable>
                  {legacyStock ? (
                    <Ordenable columna="stock" sort={sortEfectivo} onSort={ordenarPor} align="right">
                      {t('catalog.field.stock')}
                    </Ordenable>
                  ) : (
                    <TableCell align="right">{t('catalog.field.stock')}</TableCell>
                  )}
                  <Ordenable columna="publication_state" sort={sortEfectivo} onSort={ordenarPor}>
                    {t('common.status')}
                  </Ordenable>
                  <TableCell align="right">{t('common.actions')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {list.map((product) => (
                  <TableRow key={product.id} hover>
                    <TableCell sx={{ fontWeight: 700 }}>{product.sku}</TableCell>
                    <TableCell>
                      {product.name}
                      {/* El tipo solo se anuncia cuando NO es simple: una
                          etiqueta en cada fila de un catálogo que casi todo es
                          simple deja de leerse a la tercera pantalla. */}
                      {product.kind !== 'simple' && (
                        <Chip
                          size="small"
                          variant="outlined"
                          sx={{ ml: 1 }}
                          label={t(KIND_LABEL[product.kind])}
                        />
                      )}
                    </TableCell>
                    <TableCell sx={{ color: 'var(--muted)' }}>
                      {product.brand_name ?? t('common.none')}
                    </TableCell>
                    <TableCell>
                      <StoresSummary product={product} />
                    </TableCell>
                    <TableCell align="right" className="tnum">
                      {/* Un maestro de variantes no lleva existencia propia: su
                          cifra está por variante, en el cajón. Simples y kits
                          enseñan el disponible de la tienda (`ebim.atp`). */}
                      {product.kind === 'variant' ? (
                        '—'
                      ) : (
                        <StockFigure
                          row={stock.figure(product.id)}
                          pending={stock.isPending && stock.fetchStatus !== 'idle'}
                          failed={stock.isError}
                        />
                      )}
                    </TableCell>
                    <TableCell>
                      <StatusChip
                        tone={STATUS_COLOR[product.publication_state]}
                        label={t(STATUS_LABEL[product.publication_state])}
                      />
                    </TableCell>
                    {/* Publicar, despublicar y archivar ya no están en la fila:
                        son de UNA tienda, y en un listado de maestros «Publicar»
                        no diría dónde. Se hacen en la pestaña «Tiendas». */}
                    <TableCell align="right">
                      <RowActions
                        actions={[
                          {
                            id: 'edit',
                            icon: <EditRoundedIcon fontSize="small" />,
                            label: `${t('common.edit')}: ${product.name}`,
                            tone: 'neutral',
                            onClick: () => setDrawer({ open: true, product }),
                          },
                          {
                            id: 'delete',
                            icon: <DeleteRoundedIcon fontSize="small" />,
                            label: `${t('common.delete')}: ${product.name}`,
                            tone: 'danger',
                            disabled: !canWrite,
                            onClick: () => setDeleteTarget(product),
                          },
                        ]}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </Box>
          )}

          {!products.isError && total > 0 && (
            <TablePager
              page={page}
              pageSize={PRODUCTS_PAGE_SIZE}
              total={total}
              onPageChange={setPage}
            />
          )}
        </Card>
      </Stack>



      <ProductDrawer
        open={drawer.open}
        product={drawer.product}
        categories={categories.data ?? []}
        // Provisional: el cajón carga el catálogo completo al abrir kit o
        // relacionados; esto solo cubre el instante hasta que llega.
        products={list}
        organizationId={tenant.organization_id}
        companyId={activeCompanyId}
        storeId={storeId}
        storeName={activeStore?.name ?? ''}
        stockStoreId={stockStoreId ?? undefined}
        stockStoreName={stockStoreName}
        currency={activeStore?.currency ?? 'PEN'}
        canWrite={canWrite}
        onClose={cerrarFicha}
      />

      <ConfirmDeleteDialog
        open={Boolean(deleteTarget)}
        title={t('catalog.delete.title')}
        entityName={deleteTarget?.name ?? ''}
        isLoadingUsage={usage.isPending && Boolean(deleteTarget)}
        usageError={usage.isError ? t(errorKeyOf(usage.error)) : null}
        usage={[
          { label: t('catalog.delete.usage.orderLines'), count: usage.data?.order_lines ?? 0 },
          { label: t('catalog.delete.usage.images'), count: usage.data?.images ?? 0 },
          { label: t('catalog.delete.usage.variants'), count: usage.data?.variants ?? 0 },
          { label: t('catalog.delete.usage.bundles'), count: usage.data?.bundles ?? 0 },
          { label: t('catalog.delete.usage.publications'), count: usage.data?.publications ?? 0 },
        ]}
        // La alternativa segura ya no es «archivar» —eso es de cada tienda—:
        // es abrir el producto y quitarlo o archivarlo en sus tiendas. El
        // servidor niega el borrado mientras siga publicado en alguna.
        safeActionLabel={t('catalog.delete.manageStores')}
        safeActionHint={t('catalog.delete.storesHint')}
        onSafeAction={() => {
          if (!deleteTarget) return
          setDrawer({ open: true, product: deleteTarget })
          setDeleteTarget(null)
        }}
        onDelete={() => void onDelete()}
        onClose={() => setDeleteTarget(null)}
        isBusy={removeProduct.isPending}
        // `delete_product_master` rechaza cualquier producto con fila en
        // `store_products` (también en borrador): no se ofrece un botón que falla.
        blocked={(usage.data?.publications ?? 0) > 0}
      />
    </>
  )
}

/**
 * En cuántas tiendas se vende, dicho con palabras y con sus nombres: «2 tiendas
 * activas» y debajo cuáles. Un maestro sin publicar lo dice también, porque es
 * justo el que hay que ir a publicar.
 */
function StoresSummary({ product }: { product: ProductMaster }) {
  const { t } = useI18n()
  if (product.publication_count === 0) {
    return <Typography sx={{ fontSize: 13, color: 'var(--muted)' }}>{t('catalog.products.stores.none')}</Typography>
  }
  const count = product.published_count
  const label =
    count === 0
      ? t('catalog.products.stores.noneActive').replace('{n}', String(product.publication_count))
      : count === 1
        ? t('catalog.products.stores.one')
        : t('catalog.products.stores.many').replace('{n}', String(count))
  return (
    <Box>
      <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{label}</Typography>
      {product.published_store_names.length > 0 && (
        <Typography sx={{ fontSize: 12, color: 'var(--muted)' }}>
          {product.published_store_names.join(' · ')}
        </Typography>
      )}
    </Box>
  )
}

/**
 * Una cabecera de columna que ordena la tabla.
 *
 * `TableSortLabel` y no un botón cualquiera porque trae lo que hace falta para
 * que esto no sea solo un adorno: la flecha aparece únicamente en la columna
 * activa, y `aria-sort` sobre la celda es lo que hace que un lector de pantalla
 * anuncie por dónde está ordenada la tabla — sin eso, quien no ve la flecha no
 * tiene forma de saberlo.
 */
function Ordenable({
  columna,
  sort,
  onSort,
  align,
  children,
}: {
  columna: ProductSortColumn
  sort: ProductSort
  onSort: (columna: ProductSortColumn) => void
  align?: 'right'
  children: ReactNode
}) {
  const activa = sort.column === columna

  return (
    <TableCell
      {...(align ? { align } : {})}
      sortDirection={activa ? sort.direction : false}
      aria-sort={activa ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <TableSortLabel
        active={activa}
        direction={activa ? sort.direction : 'asc'}
        onClick={() => onSort(columna)}
      >
        {children}
      </TableSortLabel>
    </TableCell>
  )
}
