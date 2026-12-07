import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { z } from 'zod'
import { tryGetStorefrontClient } from '@/shared/lib/supabase'
import { setMoneyView } from './displayMoney'

/**
 * Los productos en dólares y el cobro en soles (2026-12-07). El tipo de cambio lo
 * escribe el comercio (`store_reference_rates`).
 */
const rateSchema = z.object({ currency: z.string().length(3), rate: z.coerce.number().positive() })
export type ReferenceRate = z.infer<typeof rateSchema>

function useRateQuery(storeSlug: string) {
  return useQuery({
    queryKey: ['storefront', 'reference-rate', storeSlug] as const,
    enabled: storeSlug !== '',
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: async (): Promise<ReferenceRate | null> => {
      const client = tryGetStorefrontClient()
      if (!client) return null
      const { data, error } = await client.rpc('store_reference_rate', { p_store_slug: storeSlug })
      // Sin el tipo de cambio se compra igual: se ven los soles.
      if (error) return null
      const leido = rateSchema.safeParse(data)
      return leido.success ? leido.data : null
    },
  })
}

/** La tienda sale de la URL: fuera de una vitrina (panel, vista previa) no hay. */
export function useReferenceRate(): ReferenceRate | null {
  const { storeSlug = '' } = useParams<{ storeSlug: string }>()
  return useRateQuery(storeSlug).data ?? null
}

const clave = (storeSlug: string) => `ecommerce.moneda.${storeSlug}`

function leerMoneda(storeSlug: string): string | null {
  try {
    return localStorage.getItem(clave(storeSlug))
  } catch {
    return null
  }
}

/**
 * La moneda en que se mira la tienda. De entrada, la de referencia; el comprador
 * la cambia con el botón de la cabecera y su navegador lo recuerda.
 *
 * `real` (el pago): siempre la moneda en que se cobra.
 */
export function useMoneyView(storeSlug: string, currency: string | undefined, real: boolean) {
  const query = useRateQuery(storeSlug)
  const referencia = query.data && query.data.currency !== currency ? query.data : null
  const [elegida, setElegida] = useState(() => leerMoneda(storeSlug))
  const enReferencia = referencia !== null && elegida !== currency

  // Antes de que se pinten los hijos: un efecto llegaría tarde.
  const vista =
    referencia && currency && enReferencia && !real
      ? { from: currency, to: referencia.currency, rate: referencia.rate }
      : null
  setMoneyView(vista)
  useEffect(() => {
    setMoneyView(vista)
    return () => setMoneyView(null)
  })

  return {
    pending: query.isPending && query.isFetching,
    /** Lo que se está viendo; cambia de valor al cambiar de moneda. */
    current: enReferencia && referencia ? referencia.currency : (currency ?? ''),
    /** La otra moneda, o `null` si la tienda no tiene dos (o está cobrando). */
    other: referencia && currency && !real ? (enReferencia ? currency : referencia.currency) : null,
    toggle: () => {
      if (!referencia || !currency) return
      const siguiente = enReferencia ? currency : referencia.currency
      try {
        localStorage.setItem(clave(storeSlug), siguiente)
      } catch {
        // Sin almacenamiento, vale para esta visita.
      }
      setElegida(siguiente)
    },
  }
}
