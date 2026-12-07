import { Button, Stack } from '@mui/material'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useI18n } from '@/shared/i18n/i18n-context'
import { PRODUCTS_TABLE } from '@/shared/lib/db-schema'
import { Field } from '@/shared/ui/Field'
import { useFeedback } from '@/shared/ui/feedback-context'
import { catalogClient } from '../api/client'
import { catalogErrorFromDb } from '../api/errors'

/**
 * El peso de envío del producto: sin él no se puede cotizar por kilo. Vacío es
 * «no declarado», que no es lo mismo que cero.
 */
export function ProductWeightPanel({ productId, canWrite }: { productId: string; canWrite: boolean }) {
  const { t } = useI18n()
  const { notify } = useFeedback()
  const queryClient = useQueryClient()
  const key = ['catalog', 'product-weight', productId]
  const [value, setValue] = useState('')

  const current = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await catalogClient()
        .from(PRODUCTS_TABLE)
        .select('shipping_weight')
        .eq('id', productId)
        .maybeSingle()
      if (error) throw catalogErrorFromDb(error)
      const weight = (data as { shipping_weight?: string | number | null } | null)?.shipping_weight
      return weight === null || weight === undefined ? '' : String(weight)
    },
  })
  useEffect(() => {
    if (current.data !== undefined) setValue(current.data)
  }, [current.data])

  const save = useMutation({
    mutationFn: async (raw: string) => {
      const { error } = await catalogClient()
        .from(PRODUCTS_TABLE)
        .update({ shipping_weight: raw === '' ? null : raw })
        .eq('id', productId)
      if (error) throw catalogErrorFromDb(error)
    },
    onSuccess: () => {
      notify(t('catalog.weight.saved'), 'success')
      void queryClient.invalidateQueries({ queryKey: key })
    },
    onError: () => notify(t('catalog.weight.error'), 'error'),
  })

  const clean = value.trim()
  return (
    <Stack direction="row" sx={{ gap: 1, alignItems: 'flex-start', mb: 3 }}>
      <Field
        size="small"
        rule="money"
        label={t('catalog.weight.label')}
        helperText={t('catalog.weight.help')}
        value={value}
        disabled={!canWrite || !current.isSuccess}
        onChange={(event) => setValue(event.target.value)}
        sx={{ flex: 1 }}
      />
      <Button
        variant="contained"
        disabled={!canWrite || !current.isSuccess || clean === current.data || save.isPending}
        onClick={() => save.mutate(clean)}
      >
        {t('common.save')}
      </Button>
    </Stack>
  )
}
