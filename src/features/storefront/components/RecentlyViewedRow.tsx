import { Box, Button } from '@mui/material'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useI18n } from '@/shared/i18n/i18n-context'
import { TS } from '@/theme/tokens'
import { fetchPublicProductsByIds } from '../api'
import { useSignedThumbnails } from '../hooks'
import { forgetViewed, readRecent } from '../recentlyViewed'
import { ProductRow } from './ProductRow'

/** «Lo último que viste». Sin historial no ocupa nada. */
export function RecentlyViewedRow({
  storeId,
  storeSlug,
  excludeId,
}: {
  storeId: string
  storeSlug: string
  /** El producto que se está mirando: no se recomienda a sí mismo. */
  excludeId?: string
}) {
  const { t } = useI18n()
  const [cleared, setCleared] = useState(false)
  const ids = cleared ? [] : readRecent(storeId).filter((id) => id !== excludeId)
  const query = useQuery({
    queryKey: ['storefront', 'recent', storeId, ids] as const,
    enabled: ids.length > 0,
    retry: false,
    queryFn: () => fetchPublicProductsByIds(storeId, ids),
  })
  const products = ids.length > 0 ? (query.data ?? []) : []
  const thumbnails = useSignedThumbnails(products.map((product) => product.primary_image_path))
  if (products.length === 0) return null
  return (
    <Box data-recently-viewed>
      <ProductRow
        title={t('store.recent.title')}
        products={products}
        storeSlug={storeSlug}
        thumbnails={thumbnails}
        seeAllHref={`/s/${storeSlug}?ver=todo`}
        fixedColumns={{ xs: 2, sm: 3, lg: 5 }}
      />
      <Button
        size="small"
        sx={{ mt: 1, fontSize: TS.label, color: 'var(--muted)' }}
        onClick={() => {
          forgetViewed(storeId)
          setCleared(true)
        }}
      >
        {t('store.recent.clear')}
      </Button>
    </Box>
  )
}
