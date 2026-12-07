import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import type { MessageKey } from '@/shared/i18n/messages'
import { downloadWorkbook, excelDate, type Translate } from '@/shared/lib/excel'
import { buildTextSearchFilter } from '@/shared/lib/search'
import { getSupabaseClient } from '@/shared/lib/supabase'

/** Segmentos fijos; los de categoría (`category:<uuid>`) salen de la tienda. */
export const SEGMENTS = ['all', 'customers', 'never_bought', 'frequent', 'inactive_90', 'abandoned_cart'] as const

const campaignSchema = z.object({
  id: z.string(),
  subject: z.string(),
  title: z.string(),
  message: z.string(),
  action_label: z.string(),
  action_path: z.string(),
  segment: z.string(),
  status: z.enum(['draft', 'sent', 'cancelled']),
  recipients: z.number(),
  sent_at: z.string().nullable(),
  created_at: z.string(),
  delivered: z.number(),
  queued: z.number(),
})
export type Campaign = z.infer<typeof campaignSchema>

const overviewSchema = z.object({
  settings: z.object({
    newsletter_enabled: z.boolean(),
    meta_pixel_id: z.string().nullable(),
    ga_measurement_id: z.string().nullable(),
  }),
  contacts: z.object({ subscribed: z.number(), pending: z.number(), unsubscribed: z.number() }),
  segments: z.record(z.number()),
  categories: z.record(z.string()),
  campaigns: campaignSchema.array(),
})
export type MarketingOverview = z.infer<typeof overviewSchema>

const key = (storeId: string | null) => ['marketing', storeId] as const

export function marketingErrorKey(error: unknown): MessageKey {
  const { code, message } = (error ?? {}) as { code?: string; message?: string }
  if (message?.includes('SEGMENTO_VACIO')) return 'marketing.errorEmpty'
  return code === '23514' ? 'marketing.errorFields' : 'marketing.error'
}

export function useMarketing(storeId: string | null) {
  return useQuery({
    queryKey: key(storeId),
    enabled: Boolean(storeId),
    queryFn: async () => {
      const { data, error } = await getSupabaseClient().rpc('marketing_overview', { p_store_id: storeId })
      if (error) throw error
      return overviewSchema.parse(data)
    },
  })
}

export interface CampaignInput {
  readonly subject: string
  readonly title: string
  readonly message: string
  readonly action_label: string
  readonly action_path: string
  readonly segment: string
}

export interface MarketingScope {
  readonly organizationId: string
  readonly companyId: string
  readonly storeId: string
}

function useRefreshing<I, O>(storeId: string | null, mutationFn: (input: I) => Promise<O>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: key(storeId) }),
  })
}

export function useSaveCampaign(scope: MarketingScope | null) {
  return useRefreshing(scope?.storeId ?? null, async (input: { id: string | null; values: CampaignInput }) => {
    if (!scope) throw new Error('SIN_TIENDA')
    const table = getSupabaseClient().from('marketing_campaigns')
    const { error } = input.id
      ? await table.update(input.values).eq('id', input.id)
      : await table.insert({
          ...input.values,
          organization_id: scope.organizationId,
          company_id: scope.companyId,
          store_id: scope.storeId,
        })
    if (error) throw error
  })
}

export function useDeleteCampaign(storeId: string | null) {
  return useRefreshing(storeId, async (id: string) => {
    const { error } = await getSupabaseClient().from('marketing_campaigns').delete().eq('id', id)
    if (error) throw error
  })
}

function useCampaignRpc(storeId: string | null, name: 'marketing_campaign_send' | 'marketing_campaign_cancel') {
  return useRefreshing(storeId, async (id: string) => {
    const { data, error } = await getSupabaseClient().rpc(name, { p_campaign_id: id })
    if (error) throw error
    return z.number().parse(data)
  })
}
export const useSendCampaign = (storeId: string | null) => useCampaignRpc(storeId, 'marketing_campaign_send')
export const useStopCampaign = (storeId: string | null) => useCampaignRpc(storeId, 'marketing_campaign_cancel')

export function useConfigureMarketing(storeId: string | null) {
  return useRefreshing(storeId, async (input: { newsletter: boolean; meta: string; ga: string }) => {
    const { error } = await getSupabaseClient().rpc('marketing_configure', {
      p_store_id: storeId,
      p_newsletter: input.newsletter,
      p_meta_pixel_id: input.meta,
      p_ga_measurement_id: input.ga,
    })
    if (error) throw error
  })
}

// ---------------------------------------------------------------------------
// Suscriptores
// ---------------------------------------------------------------------------

const contactSchema = z.object({
  id: z.string(),
  email: z.string(),
  status: z.enum(['pending', 'subscribed', 'unsubscribed']),
  created_at: z.string(),
})
export type Contact = z.infer<typeof contactSchema>

async function fetchContacts(storeId: string, search: string, from: number, size: number) {
  let query = getSupabaseClient()
    .from('marketing_contacts')
    .select('id, email, status, created_at', { count: 'exact' })
    .eq('store_id', storeId)
  const filter = buildTextSearchFilter(search, ['email'])
  if (filter) query = query.or(filter)
  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .order('id')
    .range(from, from + size - 1)
  if (error) throw error
  return { rows: contactSchema.array().parse(data ?? []), total: count ?? 0 }
}

export function useContacts(storeId: string | null, search: string, page: number, size: number) {
  return useQuery({
    queryKey: ['marketing', storeId, 'contacts', search, page] as const,
    enabled: Boolean(storeId),
    queryFn: () => fetchContacts(storeId ?? '', search, page * size, size),
  })
}

export async function exportContacts(storeId: string, search: string, t: Translate): Promise<void> {
  const rows: Contact[] = []
  for (let total = 1; rows.length < total; ) {
    const page = await fetchContacts(storeId, search, rows.length, 1000)
    rows.push(...page.rows)
    total = page.rows.length === 0 ? 0 : page.total
  }
  const column = (header: string, format: 'text' | 'datetime', width: number) => ({
    header,
    description: header,
    format,
    width,
  })
  await downloadWorkbook(
    {
      fileName: 'suscriptores',
      guide: { title: t('marketing.tab.contacts'), paragraphs: [t('marketing.subtitle')] },
      sheets: [
        {
          name: t('marketing.tab.contacts'),
          columns: [
            column(t('marketing.contacts.email'), 'text', 34),
            column(t('common.status'), 'text', 16),
            column(t('marketing.contacts.date'), 'datetime', 20),
          ],
          rows: rows.map((row) => [row.email, t(`marketing.contacts.${row.status}`), excelDate(row.created_at)]),
        },
      ],
    },
    t,
  )
}
