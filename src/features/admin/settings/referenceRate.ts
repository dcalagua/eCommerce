import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { tryGetSupabaseClient } from '@/shared/lib/supabase'

/** El tipo de cambio de la tienda. El tenant lo pone la base, nunca el navegador. */
const key = (storeId: string | null) => ['admin', 'reference-rate', storeId] as const

export function useStoreReferenceRate(storeId: string | null) {
  return useQuery({
    queryKey: key(storeId),
    enabled: Boolean(storeId),
    queryFn: async (): Promise<number | null> => {
      const client = tryGetSupabaseClient()
      if (!client || !storeId) throw new Error('SIN_BACKEND')
      const { data, error } = await client
        .from('store_reference_rates')
        .select('rate')
        .eq('store_id', storeId)
        .maybeSingle()
      if (error) throw error
      const fila = data as { rate?: unknown } | null
      return fila ? Number(fila.rate) : null
    },
  })
}

export function useSaveReferenceRate(storeId: string | null) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (rate: number | null) => {
      const client = tryGetSupabaseClient()
      if (!client || !storeId) throw new Error('SIN_BACKEND')
      const { error } = await client.rpc('set_reference_rate', { p_store_id: storeId, p_rate: rate })
      if (error) throw error
    },
    // Mueve precios en todo el panel y en la vitrina: se vuelve a leer todo.
    onSuccess: () => void queryClient.invalidateQueries(),
  })
}
