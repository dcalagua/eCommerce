import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { tryGetStorefrontClient } from '@/shared/lib/supabase'

/** Versión del texto que se acepta (`store.newsletter.consent`): cámbiala si cambia el texto. */
const CONSENT_VERSION = '2026-12-07'

const marketingSchema = z
  .object({
    newsletter: z.boolean(),
    meta_pixel_id: z.string().nullable(),
    ga_measurement_id: z.string().nullable(),
  })
  .nullable()

function client() {
  const supabase = tryGetStorefrontClient()
  if (!supabase) throw new Error('CONFIG_INCOMPLETA')
  return supabase
}

/** Si falla o la tienda no usa nada de esto, la vitrina es la de siempre. */
export function useStoreMarketing(storeSlug: string) {
  return useQuery({
    queryKey: ['storefront', 'marketing', storeSlug],
    retry: false,
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await client().rpc('store_marketing_for_slug', { p_store_slug: storeSlug })
      if (error) throw error
      return marketingSchema.parse(data ?? null)
    },
  })
}

export async function subscribeNewsletter(input: {
  storeSlug: string
  email: string
  source: 'newsletter' | 'checkout'
}): Promise<void> {
  const { error } = await client().rpc('newsletter_subscribe', {
    p_store_slug: input.storeSlug,
    p_email: input.email.trim(),
    p_consent_version: CONSENT_VERSION,
    p_source: input.source,
  })
  if (error) throw error
}

export type NewsletterAction = 'confirm' | 'unsubscribe'

export async function answerNewsletter(action: NewsletterAction, token: string): Promise<boolean> {
  const { data, error } = await client().rpc(action === 'confirm' ? 'newsletter_confirm' : 'newsletter_unsubscribe', {
    p_token: token,
  })
  if (error) throw error
  return data === true
}
