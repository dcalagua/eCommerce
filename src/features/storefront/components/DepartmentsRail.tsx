import { Box } from '@mui/material'
import { Link } from 'react-router-dom'
import { useI18n } from '@/shared/i18n/i18n-context'
import { iconoDe } from '../categoryIcon'
import { AutoRail } from './AutoRail'
import { BrandLogo } from './BrandLogo'
import { ScrollRow } from './ScrollRow'

export interface RailCategory {
  readonly slug: string
  readonly name: string
  readonly imageUrl: string | null
}

export interface RailBrand {
  readonly code: string
  readonly name: string
  readonly logoUrl?: string | null
}

/**
 * Tema «Departamentos» · El carrusel sobre los resultados del catálogo.
 *
 * Si la familia elegida se abre en otras, son esas; cuando ya no hay más que
 * abrir, son sus marcas, que filtran los resultados sin salir de la lista.
 */
export function DepartmentsRail({
  storeSlug,
  categories,
  brands,
  selectedBrands,
  onBrand,
  auto = false,
}: {
  storeSlug: string
  categories: readonly RailCategory[]
  brands: readonly RailBrand[]
  selectedBrands: readonly string[]
  onBrand: (code: string) => void
  /** Carrusel automático (bloque de marcas). En el catálogo son filtros: quietas. */
  auto?: boolean
}) {
  const { t } = useI18n()

  if (categories.length > 1) {
    return (
      <Box className="sf-dep-rail" data-dep-rail="categories">
        <ScrollRow component="nav" ariaLabel={t('store.categories.shopBy')} gap={2}>
          {categories.map((c) => {
            const Icono = iconoDe(c.name)
            return (
              <Link key={c.slug} to={`/s/${storeSlug}?c=${encodeURIComponent(c.slug)}`} className="sf-dep-chip">
                <span className="sf-dep-chip-disc" aria-hidden>
                  {c.imageUrl ? <img src={c.imageUrl} alt="" loading="lazy" /> : <Icono />}
                </span>
                {c.name}
              </Link>
            )
          })}
        </ScrollRow>
      </Box>
    )
  }

  if (brands.length < 2) return null
  const botones = brands.map((b) => (
    <button
      key={b.code}
      type="button"
      className="sf-dep-brand"
      aria-pressed={selectedBrands.includes(b.code)}
      aria-label={b.name}
      title={b.name}
      onClick={() => onBrand(b.code)}
    >
      {b.logoUrl ? (
        <BrandLogo name={b.name} url={b.logoUrl} size={44} ancho={104} marco="limpio" />
      ) : (
        <span className="sf-dep-brand-name">{b.name}</span>
      )}
    </button>
  ))
  return (
    <Box className="sf-dep-rail" data-dep-rail="brands" role="group" aria-label={t('store.nav.brands')}>
      {auto ? <AutoRail>{botones}</AutoRail> : <ScrollRow gap={1.5}>{botones}</ScrollRow>}
    </Box>
  )
}
