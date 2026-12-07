import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { tryGetStorefrontClient } from '@/shared/lib/supabase'
import type { AttributeFacet } from '@/domain'
import type { AttributeSelection, SizeAttributes } from './sizeFinder'

/**
 * «¿Qué llanta lleva mi auto?» (2026-12-07): marca → modelo → año y medida.
 *
 * La medida la declaró el comercio (`vehicle_fitments`); aquí solo se traduce a
 * los atributos del catálogo, que es lo que el buscador ya sabe filtrar.
 */
const fitmentSchema = z.object({
  version: z.string(),
  year_from: z.number(),
  year_to: z.number(),
  width: z.string(),
  profile: z.string(),
  rim: z.string(),
  verified: z.boolean(),
})
export type Fitment = z.infer<typeof fitmentSchema>

const answerSchema = z.object({
  makes: z.array(z.string()).default([]),
  models: z.array(z.string()).default([]),
  fitments: z.array(fitmentSchema).default([]),
})

/** Sin marca trae las marcas; con marca, sus modelos; con modelo, sus medidas. */
export function useVehicleFitments(storeSlug: string, make = '', model = '', enabled = true) {
  return useQuery({
    queryKey: ['storefront', 'vehicles', storeSlug, make, model] as const,
    staleTime: 10 * 60 * 1000,
    retry: false,
    enabled: enabled && storeSlug !== '',
    queryFn: async () => {
      const client = tryGetStorefrontClient()
      if (!client) return answerSchema.parse({})
      const { data, error } = await client.rpc('vehicle_fitments_for_slug', {
        p_store_slug: storeSlug,
        p_make: make || null,
        p_model: model || null,
      })
      if (error) throw new Error('VEHICLES_FAILED')
      return answerSchema.parse(data ?? {})
    },
  })
}

/** Los años que cubren estas filas, del más nuevo al más viejo. */
export function yearsOf(fitments: readonly Fitment[]): number[] {
  const years = new Set<number>()
  for (const f of fitments) for (let y = f.year_from; y <= f.year_to; y++) years.add(y)
  return [...years].sort((a, b) => b - a)
}

export const sizeLabel = (f: Pick<Fitment, 'width' | 'profile' | 'rim'>): string =>
  `${f.width}${f.profile ? `/${f.profile}` : ''} R${f.rim}`

/** Las medidas distintas de un año: dos versiones con la misma llanta son una opción. */
export function sizesForYear(fitments: readonly Fitment[], year: number): Fitment[] {
  const bySize = new Map<string, Fitment>()
  for (const f of fitments) {
    if (year < f.year_from || year > f.year_to) continue
    const previous = bySize.get(sizeLabel(f))
    bySize.set(
      sizeLabel(f),
      previous
        ? {
            ...previous,
            version: [...new Set([previous.version, f.version].filter(Boolean))].join(', '),
            verified: previous.verified && f.verified,
          }
        : f,
    )
  }
  return [...bySize.values()]
}

const clean = (value: string) => value.trim().toUpperCase().replace(/^R/, '')

function sameSize(a: string, b: string): boolean {
  const x = clean(a)
  const y = clean(b)
  return x !== '' && y !== '' && (x === y || Number(x) === Number(y))
}

/**
 * La medida como filtro del catálogo, o `null` si la tienda no tiene ninguna
 * llanta con ese ancho, perfil o aro. No se busca «lo más parecido».
 */
export function fitmentSelection(attributes: SizeAttributes, f: Fitment): AttributeSelection | null {
  const code = (facet: AttributeFacet, value: string) =>
    facet.values.find((item) => sameSize(item.name, value))?.code
  const width = code(attributes.width, f.width)
  const rim = code(attributes.rim, f.rim)
  if (!width || !rim) return null
  if (!f.profile) return { [attributes.width.code]: [width], [attributes.rim.code]: [rim] }
  if (!attributes.profile) return null
  const profile = code(attributes.profile, f.profile)
  if (!profile) return null
  return {
    [attributes.width.code]: [width],
    [attributes.profile.code]: [profile],
    [attributes.rim.code]: [rim],
  }
}
