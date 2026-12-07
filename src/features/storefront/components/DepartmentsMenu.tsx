import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded'
import CloseRoundedIcon from '@mui/icons-material/CloseRounded'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import { Box, Divider, Drawer, IconButton, Stack, Typography } from '@mui/material'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useI18n } from '@/shared/i18n/i18n-context'
import { iconoDe } from '../categoryIcon'
import { useIsBusinessBuyer } from '../commerce/businessBuyer'
import { fuenteDeCampana } from './departmentsMedia'
import { usePublicCategories, useSignedStoreAssets, useStoreNavigation } from '../hooks'

/**
 * Tema «Departamentos» · El menú ☰.
 *
 * Reúne lo que en otros temas ocupa dos filas de la cabecera: las familias (con
 * sus hijas desplegables), las ofertas, las marcas y las páginas de la tienda.
 */
export function DepartmentsMenu({
  open,
  onClose,
  storeSlug,
  storeId,
}: {
  open: boolean
  onClose: () => void
  storeSlug: string
  storeId: string
}) {
  const { t } = useI18n()
  const { data: categorias } = usePublicCategories(storeId)
  const { data: paginas } = useStoreNavigation(storeSlug)
  const fotos = useSignedStoreAssets((categorias ?? []).map((c) => c.image_url))
  const esEmpresa = useIsBusinessBuyer()
  const [abierta, setAbierta] = useState<string | null>(null)

  const base = `/s/${storeSlug}`
  const familia = (slug: string) => `${base}?c=${encodeURIComponent(slug)}`
  const hijasDe = (id: string | null) => (categorias ?? []).filter((c) => c.parent_id === id)
  const atajos = [
    { to: `${base}?ver=todo&oferta=1`, label: t('store.nav.offers') },
    { to: `${base}?ver=todo#marcas`, label: t('store.nav.brands') },
    ...(esEmpresa ? [{ to: `${base}/pedido-rapido`, label: t('store.quickOrder.open') }] : []),
    { to: `${base}/account#pedidos`, label: t('store.hdr.myOrder') },
    ...(paginas ?? [])
      .filter((p) => p.kind !== 'legal')
      .map((p) => ({ to: `${base}/p/${p.slug}`, label: p.title })),
  ]

  return (
    <Drawer
      anchor="left"
      open={open}
      onClose={onClose}
      slotProps={{
        paper: {
          role: 'dialog',
          'aria-label': t('store.departments.menu'),
          sx: { width: { xs: '88vw', sm: 380 }, bgcolor: 'var(--card)', color: 'var(--text)' },
        },
      }}
    >
      <Stack direction="row" className="sf-dep-menu-head">
        <Typography component="h2" sx={{ flex: 1, fontSize: 18, fontWeight: 800 }}>
          {t('store.nav.allCategories')}
        </Typography>
        <IconButton onClick={onClose} aria-label={t('store.departments.close')} sx={{ color: 'inherit' }}>
          <CloseRoundedIcon />
        </IconButton>
      </Stack>

      <Box component="nav" aria-label={t('store.categories.title')} sx={{ py: 1 }}>
        {hijasDe(null).map((c) => {
          const Icono = iconoDe(c.name)
          const hijas = hijasDe(c.category_id)
          const activa = abierta === c.category_id
          const foto = fuenteDeCampana(c.image_url, fotos)
          const dentro = (
            <>
              {foto ? (
                <img src={foto} alt="" />
              ) : (
                <Icono aria-hidden sx={{ fontSize: 22, color: 'var(--accent-deep)' }} />
              )}
              <span>{c.name}</span>
            </>
          )
          if (hijas.length === 0) {
            return (
              <Link key={c.category_id} to={familia(c.slug)} onClick={onClose} className="sf-dep-menu-row">
                {dentro}
                <ChevronRightRoundedIcon aria-hidden className="sf-dep-menu-go" />
              </Link>
            )
          }
          return (
            <Box key={c.category_id}>
              <button
                type="button"
                className="sf-dep-menu-row"
                aria-expanded={activa}
                onClick={() => setAbierta(activa ? null : c.category_id)}
              >
                {dentro}
                <ExpandMoreRoundedIcon
                  aria-hidden
                  className="sf-dep-menu-go"
                  sx={{ transform: activa ? 'rotate(180deg)' : 'none' }}
                />
              </button>
              {activa ? (
                <Box className="sf-dep-menu-sub">
                  <Link to={familia(c.slug)} onClick={onClose}>
                    {t('store.categories.seeWhole')}
                  </Link>
                  {hijas.map((h) => (
                    <Link key={h.category_id} to={familia(h.slug)} onClick={onClose}>
                      {h.name}
                    </Link>
                  ))}
                </Box>
              ) : null}
            </Box>
          )
        })}
      </Box>

      <Divider sx={{ borderColor: 'var(--border)' }} />
      <Box component="nav" aria-label={t('store.hdr.links')} sx={{ py: 1 }}>
        {atajos.map((a) => (
          <Link key={a.to} to={a.to} onClick={onClose} className="sf-dep-menu-row" data-plain>
            <span>{a.label}</span>
          </Link>
        ))}
      </Box>
    </Drawer>
  )
}
