import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  adjustInventory,
  commitReservation,
  deleteWarehouse,
  fetchAlerts,
  fetchAvailability,
  fetchLevels,
  fetchMovements,
  fetchReservations,
  fetchStockLevel,
  fetchStockVariants,
  fetchStoreServesFromWarehouses,
  fetchStoreWarehouses,
  fetchWarehouses,
  linkStoreWarehouse,
  releaseReservation,
  saveWarehouse,
  searchStockProducts,
  seedInventory,
  setInventoryPolicy,
  transferInventory,
  unlinkStoreWarehouse,
  type StockProduct,
  type StockVariant,
  type StoreWarehouseLink,
} from './api'
import type {
  AvailabilityRow,
  StoreInventoryMode,
  InventoryAlert,
  InventoryMovement,
  LevelRow,
  Reservation,
  Warehouse,
} from './types'

/**
 * Estado del inventario en el cliente.
 *
 * Toda escritura invalida además el catálogo público: cambiar una existencia
 * cambia el semáforo que la vitrina enseña, y una tarjeta que siga diciendo
 * «disponible» después de un ajuste se lee como «no se guardó». Es la misma
 * razón por la que el motor de precios invalida `storefront`.
 */
export const INVENTORY_KEY = ['inventory'] as const

export const warehousesKey = () => [...INVENTORY_KEY, 'warehouses'] as const
export const storeWarehousesKey = (storeId: string | null) =>
  [...INVENTORY_KEY, 'store-warehouses', storeId] as const
export const levelsKey = (storeId: string | null, warehouseId: string | null, term: string) =>
  [...INVENTORY_KEY, 'levels', storeId, warehouseId, term] as const
export const movementsKey = (storeId: string | null, warehouseId: string | null) =>
  [...INVENTORY_KEY, 'movements', storeId, warehouseId] as const
export const reservationsKey = (storeId: string | null) =>
  [...INVENTORY_KEY, 'reservations', storeId] as const
export const stockFiguresKey = (storeId: string | null, refs: readonly string[]) =>
  [...INVENTORY_KEY, 'stock-figures', storeId, refs] as const
export const storeInventoryModeKey = (storeId: string | null, companyId: string | null) =>
  [...INVENTORY_KEY, 'store-mode', storeId, companyId] as const
export const alertsKey = (storeId: string | null) => [...INVENTORY_KEY, 'alerts', storeId] as const
export const stockSearchKey = (storeId: string | null, term: string) =>
  [...INVENTORY_KEY, 'product-search', storeId, term] as const
export const stockVariantsKey = (productId: string | null) =>
  [...INVENTORY_KEY, 'variants', productId] as const

function useInvalidateInventory() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: INVENTORY_KEY })
    void queryClient.invalidateQueries({ queryKey: ['storefront'] })
  }
}

export function useWarehouses(enabled = true) {
  return useQuery<Warehouse[]>({
    queryKey: warehousesKey(),
    queryFn: fetchWarehouses,
    enabled,
  })
}

export function useStoreWarehouses(storeId: string | null) {
  return useQuery<StoreWarehouseLink[]>({
    queryKey: storeWarehousesKey(storeId),
    queryFn: () => fetchStoreWarehouses(storeId),
    enabled: Boolean(storeId),
  })
}

export function useLevels(storeId: string | null, warehouseId: string | null, term: string) {
  return useQuery<LevelRow[]>({
    queryKey: levelsKey(storeId, warehouseId, term),
    queryFn: () => fetchLevels({ storeId, warehouseId, term }),
    enabled: Boolean(storeId),
  })
}

export function useMovements(storeId: string | null, warehouseId: string | null, enabled = true) {
  return useQuery<InventoryMovement[]>({
    queryKey: movementsKey(storeId, warehouseId),
    queryFn: () => fetchMovements({ storeId, warehouseId }),
    enabled: Boolean(storeId) && enabled,
  })
}

export function useReservations(storeId: string | null, enabled = true) {
  return useQuery<Reservation[]>({
    queryKey: reservationsKey(storeId),
    queryFn: () => fetchReservations(storeId),
    enabled: Boolean(storeId) && enabled,
  })
}

export function useInventoryAlerts(storeId: string | null, enabled = true) {
  return useQuery<InventoryAlert[]>({
    queryKey: alertsKey(storeId),
    queryFn: () => fetchAlerts(storeId),
    enabled: Boolean(storeId) && enabled,
  })
}

export function useStockProductSearch(storeId: string | null, term: string, enabled = true) {
  return useQuery<StockProduct[]>({
    queryKey: stockSearchKey(storeId, term),
    queryFn: () => searchStockProducts({ storeId, term }),
    enabled: Boolean(storeId) && enabled,
  })
}

export function useStockVariants(productId: string | null) {
  return useQuery<StockVariant[]>({
    queryKey: stockVariantsKey(productId),
    queryFn: () => fetchStockVariants(productId),
    enabled: Boolean(productId),
  })
}

export function useSaveWarehouse() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: saveWarehouse, onSuccess: invalidate })
}

export function useDeleteWarehouse() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: deleteWarehouse, onSuccess: invalidate })
}

export function useLinkStoreWarehouse() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: linkStoreWarehouse, onSuccess: invalidate })
}

export function useUnlinkStoreWarehouse() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: unlinkStoreWarehouse, onSuccess: invalidate })
}

export function useAdjustInventory() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: adjustInventory, onSuccess: invalidate })
}

export function useStockLevel(warehouseId: string | null, productId: string | null, variantId: string | null) {
  return useQuery({
    queryKey: [...INVENTORY_KEY, 'level', warehouseId, productId, variantId] as const,
    queryFn: () => fetchStockLevel(warehouseId!, productId!, variantId),
    enabled: Boolean(warehouseId && productId),
  })
}

export function useTransferInventory() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: transferInventory, onSuccess: invalidate })
}

export function useSetInventoryPolicy() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: setInventoryPolicy, onSuccess: invalidate })
}

export function useSeedInventory() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: seedInventory, onSuccess: invalidate })
}

export function useReleaseReservation() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: releaseReservation, onSuccess: invalidate })
}

export function useCommitReservation() {
  const invalidate = useInvalidateInventory()
  return useMutation({ mutationFn: commitReservation, onSuccess: invalidate })
}

// ---------------------------------------------------------------------------
// Cifra de stock para el backoffice (2026-11-28)
// ---------------------------------------------------------------------------

/** Referencia que se pregunta: un producto (simple o kit) o una variante. */
export interface StockRef {
  readonly productId: string
  readonly variantId?: string | null
}

export const stockRefKey = (productId: string, variantId?: string | null): string =>
  `${productId}:${variantId ?? ''}`

/**
 * Disponible POR TIENDA tal como lo calcula la base (`ebim.atp`, vía
 * `inventory_availability`): los almacenes que abastecen la tienda, menos lo
 * comprometido y el colchón; un kit, lo que dejan armar sus componentes con el
 * factor de su unidad. Es la MISMA cuenta que decide «hay / no hay» en la
 * vitrina y la que aparta el checkout.
 *
 * Sustituye a `products.stock` / `product_variants.stock` en el backoffice: esas
 * columnas solo son la verdad cuando la tienda no lleva almacenes (modo
 * catálogo), y entonces `ebim.atp` devuelve exactamente su valor.
 */
export function useStockFigures(storeId: string | null, refs: readonly StockRef[]) {
  const keys = [...new Set(refs.map((ref) => stockRefKey(ref.productId, ref.variantId)))].sort()
  const query = useQuery({
    queryKey: stockFiguresKey(storeId, keys),
    queryFn: () =>
      fetchAvailability({
        storeId: storeId as string,
        items: keys.map((key) => {
          const [productId, variantId] = key.split(':')
          return { product_id: productId as string, variant_id: variantId || null }
        }),
      }),
    enabled: Boolean(storeId) && keys.length > 0,
  })

  const byRef = new Map<string, AvailabilityRow>()
  for (const row of query.data ?? []) byRef.set(stockRefKey(row.product_id, row.variant_id), row)

  return {
    ...query,
    /** La fila de una referencia, o `undefined` mientras carga o si falló. */
    figure: (productId: string, variantId?: string | null) => byRef.get(stockRefKey(productId, variantId)),
  }
}

/**
 * ¿Vende la tienda contra almacenes? (2026-11-29). Se decide por la TIENDA, con
 * la regla de `ebim.serving_warehouses`, y no por la respuesta de
 * `useStockFigures`: una página solo de maestros de variantes, un listado vacío
 * o el instante en que una consulta carga no traen filas y harían creer que la
 * tienda está en modo catálogo.
 *
 * `loading` mientras no se sabe (y si falló): quien lo usa NO debe suponer
 * catálogo, porque eso reabre el stock legacy justo donde no es la verdad.
 */
export function useStoreInventoryMode(storeId: string | null, companyId: string | null): StoreInventoryMode {
  const query = useQuery({
    queryKey: storeInventoryModeKey(storeId, companyId),
    queryFn: () => fetchStoreServesFromWarehouses(storeId as string, companyId as string),
    enabled: Boolean(storeId) && Boolean(companyId),
  })
  if (query.data === undefined) return 'loading'
  return query.data ? 'warehouse' : 'catalog'
}
