import { Box } from '@mui/material'
import type { ReactNode } from 'react'
import { paymentBrands, type PaymentMethodLike } from './paymentBrands'

/** Los apilados o cuadrados: a la altura de los demás, su letra no se lee. */
const ALTOS = new Set(['yape', 'plin', 'amex', 'diners'])

/**
 * Los logos de un medio de pago, o `fallback` si no nombra ninguna marca.
 *
 * Cada logo es transparente y va sobre una placa blanca: los colores de una
 * marca no se tocan, y un azul de banco no se lee sobre el modo oscuro.
 */
export function PaymentLogos({
  method,
  height = 22,
  decorative = false,
  fallback = null,
}: {
  method: PaymentMethodLike
  height?: number
  /** El nombre del medio ya está escrito al lado. */
  decorative?: boolean
  fallback?: ReactNode
}) {
  const marcas = paymentBrands(method)
  if (marcas.length === 0) return <>{fallback}</>
  return (
    <>
      {marcas.map((marca) => (
        <Box
          key={marca.id}
          component="span"
          data-payment-logo={marca.id}
          sx={{
            display: 'inline-grid',
            placeItems: 'center',
            flexShrink: 0,
            height: height + 12,
            px: 0.6,
            borderRadius: '6px',
            bgcolor: '#fff',
          }}
        >
          <Box
            component="img"
            src={marca.src}
            alt={decorative ? '' : marca.label}
            sx={{ display: 'block', height: ALTOS.has(marca.id) ? height + 6 : height * 0.85, width: 'auto', maxWidth: height * 3.2, objectFit: 'contain' }}
          />
        </Box>
      ))}
    </>
  )
}
