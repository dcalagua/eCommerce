import { Alert, Box, Button, Card, CardContent, Stack, Typography } from '@mui/material'
import { useMutation } from '@tanstack/react-query'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useI18n } from '@/shared/i18n/i18n-context'
import { answerNewsletter, type NewsletterAction } from './newsletter'

/**
 * `/s/:storeSlug/newsletter?action=…&token=…` — confirmar o dejar el boletín.
 * Pide pulsar un botón porque los filtros de correo abren los enlaces solos.
 */
export function StoreNewsletterPage() {
  const { t } = useI18n()
  const { storeSlug } = useParams<{ storeSlug: string }>()
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const action: NewsletterAction = params.get('action') === 'unsubscribe' ? 'unsubscribe' : 'confirm'
  const valid = /^[0-9a-f]{64}$/.test(token)
  const answer = useMutation({ mutationFn: () => answerNewsletter(action, token) })
  const done = answer.isSuccess && answer.data
  const rejected = !valid || (answer.isSuccess && !answer.data)

  return (
    <Box sx={{ maxWidth: 560, mx: 'auto', px: 2, py: { xs: 4, md: 8 } }}>
      <Card variant="outlined" sx={{ borderRadius: 'var(--sf-radius, 12px)' }}>
        <CardContent>
          <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
            <Typography variant="h5" component="h1">
              {t(action === 'confirm' ? 'store.newsletter.confirmTitle' : 'store.newsletter.leaveTitle')}
            </Typography>
            {done && (
              <Alert severity="success">
                {t(action === 'confirm' ? 'store.newsletter.confirmed' : 'store.newsletter.left')}
              </Alert>
            )}
            {rejected && <Alert severity="warning">{t('store.newsletter.invalid')}</Alert>}
            {answer.isError && <Alert severity="error">{t('store.newsletter.error')}</Alert>}
            {valid && !answer.isSuccess && (
              <Button variant="contained" disabled={answer.isPending} onClick={() => answer.mutate()}>
                {t(action === 'confirm' ? 'store.newsletter.confirmAction' : 'store.newsletter.leaveAction')}
              </Button>
            )}
            <Button component={Link} to={`/s/${storeSlug ?? ''}`} variant="text">
              {t('store.newsletter.back')}
            </Button>
          </Stack>
        </CardContent>
      </Card>
    </Box>
  )
}
