import { Alert, Box, Button, Container, Paper, Stack, TextField, Typography } from '@mui/material'
import { useMutation } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { useI18n } from '@/shared/i18n/i18n-context'
import { TS } from '@/theme/tokens'
import { setStorefrontEventListener } from '../analytics'
import { subscribeNewsletter, useStoreMarketing } from '../newsletter'
import {
  isMeasurablePath,
  pixelEvent,
  readCookieChoice,
  resumePixels,
  saveCookieChoice,
  suspendPixels,
  type CookieChoice,
} from '../pixels'

/**
 * Boletín y aviso de cookies, sobre el pie. Una tienda sin boletín ni píxeles no
 * ve nada de esto. Los píxeles solo se encienden si la persona acepta.
 */
export function StoreMarketing({
  storeId,
  storeSlug,
  inCheckout,
}: {
  storeId: string
  storeSlug: string
  inCheckout: boolean
}) {
  const { t } = useI18n()
  const { pathname } = useLocation()
  const { data } = useStoreMarketing(storeSlug)
  const [choice, setChoice] = useState<CookieChoice>(() => readCookieChoice(storeId))
  const [reopened, setReopened] = useState(false)

  const meta = data?.meta_pixel_id ?? null
  const ga = data?.ga_measurement_id ?? null
  // La vista previa del taller de diseño va en un iframe: no son visitas.
  const usesPixels = Boolean(meta ?? ga) && window.self === window.top

  useEffect(() => {
    if (!usesPixels || choice !== 'accepted' || !isMeasurablePath(pathname)) {
      suspendPixels()
      return
    }
    resumePixels({ meta, ga }, pathname)
  }, [usesPixels, choice, pathname, meta, ga])

  useEffect(() => {
    setStorefrontEventListener((event) => {
      if (event.type === 'search') pixelEvent({ type: 'search' })
      else if (event.product_id) {
        pixelEvent({ type: event.type, productId: event.product_id, quantity: event.quantity })
      }
    })
    return () => {
      setStorefrontEventListener(null)
      suspendPixels()
    }
  }, [])

  const decide = (next: 'accepted' | 'rejected') => {
    saveCookieChoice(storeId, next)
    setChoice(next)
    setReopened(false)
  }

  // En el pago no se tapa nada: ahí se está cerrando la venta.
  if (inCheckout || (!data?.newsletter && !usesPixels)) return null
  const asking = usesPixels && (choice === null || reopened)

  return (
    <>
      <Container maxWidth={false} sx={{ maxWidth: 'var(--sf-content-w)', mx: 'auto', pt: 3 }}>
        {data?.newsletter ? <NewsletterForm storeSlug={storeSlug} /> : null}
        {usesPixels && !asking ? (
          <Button size="small" onClick={() => setReopened(true)} sx={{ color: 'var(--muted)', mt: 1 }}>
            {t('store.cookies.change')}
          </Button>
        ) : null}
      </Container>
      {asking ? (
        <Paper
          role="region"
          aria-label={t('store.cookies.title')}
          elevation={6}
          sx={{
            position: 'fixed',
            zIndex: 5,
            left: { xs: 12, md: 24 },
            right: { xs: 12, md: 'auto' },
            bottom: { xs: 'calc(12px + var(--sf-bottom-bar, 0px) + env(safe-area-inset-bottom, 0px))', md: 24 },
            maxWidth: { md: 440 },
            p: 2,
            bgcolor: 'var(--card)',
            color: 'var(--text)',
          }}
        >
          <Typography sx={{ fontSize: TS.body, mb: 1.5 }}>{t('store.cookies.body')}</Typography>
          {/* Los dos con el mismo peso: rechazar no puede costar más que aceptar. */}
          <Stack direction="row" sx={{ gap: 1 }}>
            <Button variant="outlined" fullWidth onClick={() => decide('rejected')}>
              {t('store.cookies.reject')}
            </Button>
            <Button variant="outlined" fullWidth onClick={() => decide('accepted')}>
              {t('store.cookies.accept')}
            </Button>
          </Stack>
        </Paper>
      ) : null}
    </>
  )
}

function NewsletterForm({ storeSlug }: { storeSlug: string }) {
  const { t } = useI18n()
  const [email, setEmail] = useState('')
  const subscribe = useMutation({
    mutationFn: () => subscribeNewsletter({ storeSlug, email, source: 'newsletter' }),
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!subscribe.isPending) subscribe.mutate()
  }

  return (
    <Box
      component="section"
      aria-labelledby="sf-newsletter"
      sx={{
        borderTop: '1px solid var(--sf-line)',
        pt: 3,
        display: 'grid',
        gap: 2,
        gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
      }}
    >
      <Box>
        <Typography id="sf-newsletter" component="h2" sx={{ fontSize: TS.bodyStrong, fontWeight: 800 }}>
          {t('store.newsletter.title')}
        </Typography>
        <Typography sx={{ fontSize: TS.label, color: 'var(--muted)', mt: 0.5 }}>{t('store.newsletter.consent')}</Typography>
      </Box>
      <Box>
        {subscribe.isSuccess ? (
          <Alert severity="success">{t('store.newsletter.sent')}</Alert>
        ) : (
          <Stack component="form" onSubmit={submit} direction={{ xs: 'column', sm: 'row' }} sx={{ gap: 1 }}>
            <TextField
              type="email"
              required
              fullWidth
              size="small"
              autoComplete="email"
              label={t('store.newsletter.email')}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              inputProps={{ maxLength: 254 }}
            />
            <Button type="submit" variant="contained" disabled={subscribe.isPending} sx={{ flexShrink: 0 }}>
              {t('store.newsletter.submit')}
            </Button>
          </Stack>
        )}
        {subscribe.isError ? (
          <Alert severity="error" sx={{ mt: 1 }}>
            {t('store.newsletter.error')}
          </Alert>
        ) : null}
      </Box>
    </Box>
  )
}
