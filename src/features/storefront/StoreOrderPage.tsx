import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded'
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded'
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded'
import { Box, Button, Card, Chip, Divider, GlobalStyles, Stack, Typography } from '@mui/material'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { PaymentLogos } from '@/shared/ui/PaymentLogos'
import { useI18n } from '@/shared/i18n/i18n-context'
import type { MessageKey } from '@/shared/i18n/messages'
import { formatMoney } from '@/shared/lib/format'
import { useDocumentMeta } from '@/shared/seo/useDocumentMeta'
import { R, TS } from '@/theme/tokens'
import { OrderReturnsSection } from './returns/OrderReturnsSection'
import { fetchOrderByToken } from './api'
import { addLinesToCart } from './cart/addLinesToCart'
import { useCart } from './cart/cart-context'
import { OrderTimeline } from './components/OrderTimeline'
import { pedidoTerminado } from './components/orderSteps'
import { orderResultSchema, type OrderResult } from './checkout'
import { useStorefront } from './hooks'
import { usePaymentMethods } from './payment'
import { privateMeta } from './seo'

/** Cada cuánto se vuelve a mirar un pedido en curso con la página abierta. */
const ORDER_REFRESH_MS = 30_000

/**
 * Confirmación del pedido.
 *
 * Los importes que se muestran son los que devolvió el SERVIDOR, no los que el
 * carrito calculó: si la base recalculó algo (precio cambiado, impuesto de la
 * tienda), lo que el comprador lee aquí es lo que realmente se registró.
 *
 * El pedido SÍ se puede volver a consultar (P11). La confirmación lleva en la
 * URL un token de 256 bits, así que recargar, guardar el enlace o abrirlo en
 * otro dispositivo funciona. `orders` sigue cerrada a `anon`: quien responde es
 * `order_by_token`, que exige tienda activa + número + token.
 *
 * El estado del router pinta al instante justo después de comprar, pero el
 * estado del pedido (pago, envío, entrega) sale SIEMPRE del servidor y se
 * refresca mientras el pedido siga en curso: lo mueve la tienda, no el
 * comprador.
 */
/** «Botica Miraflores (Av. Larco 1200, Miraflores)»: el punto y dónde está. */
function lugarDeRecojo(punto: { name: string; address: Record<string, unknown> }): string {
  const texto = (clave: string) => {
    const valor = punto.address[clave]
    return typeof valor === 'string' ? valor.trim() : ''
  }
  const donde = [texto('address'), texto('district') || texto('city')].filter(Boolean).join(', ')
  return donde ? `${punto.name} (${donde})` : punto.name
}

export function StoreOrderPage() {
  const { t, locale } = useI18n()
  const { store, storeSlug } = useStorefront()
  const { orderNumber } = useParams<{ orderNumber: string }>()
  const location = useLocation()

  const [search] = useSearchParams()
  const token = search.get('t') ?? ''

  // Carrito, checkout, cuenta y seguimiento NO se indexan (P15-SaaS). No es
  // pudor: son estado de una sesión, no contenido, y el seguimiento además
  // lleva el token del pedido en la URL. `robots.txt` pide que no se rastreen;
  // esto impide que se indexen si alguien las enlaza desde fuera.
  useDocumentMeta(
    privateMeta(
      { store, storeSlug, locale, pathname: `/s/${storeSlug}` },
      `${t('store.order.title')} ${orderNumber ?? ''}`.trim(),
      `/order/${orderNumber ?? ''}`,
    ),
  )

  const parsed = orderResultSchema.safeParse(
    (location.state as { order?: unknown } | null)?.order,
  )
  const fromState: OrderResult | null = parsed.success ? parsed.data : null

  /**
   * El medio con el que se acaba de pagar (P09-SaaS).
   *
   * Se resuelve contra la lista real de la tienda y no contra un texto que
   * viajara en el estado: lo unico que se arrastra desde el checkout es el
   * CODIGO, y el nombre y las instrucciones salen de la misma vista publica que
   * pinto el selector. Asi no hay dos versiones del mismo texto viviendo en
   * sitios distintos.
   */
  const codigoPago = (location.state as { paymentMethodCode?: unknown } | null)?.paymentMethodCode
  const metodosPago = usePaymentMethods(store.store_id)
  const medioElegido =
    typeof codigoPago === 'string' && codigoPago
      ? ((metodosPago.data ?? []).find((metodo) => metodo.code === codigoPago) ?? null)
      : null

  // Se consulta SIEMPRE que haya token, también recién comprado. Antes, con
  // estado de navegación no se consultaba nunca, y como el navegador conserva
  // ese estado al recargar, la pantalla se quedaba en «Pago: en curso» aunque
  // la tienda ya hubiera cobrado y entregado (EC-20261113-00044, 2026-11-13).
  // El estado de navegación sigue sirviendo para pintar al instante y para lo
  // que el enlace no trae (ids para repetir, cupones de esa compra).
  const tracked = useQuery({
    queryKey: ['tracked-order', storeSlug, orderNumber, token],
    queryFn: () =>
      fetchOrderByToken({
        storeSlug: storeSlug as string,
        orderNumber: orderNumber as string,
        token,
      }),
    enabled: Boolean(storeSlug && orderNumber && token),
    retry: false,
    // El pedido lo mueve la TIENDA (cobro, despacho, entrega): mientras siga en
    // curso se vuelve a mirar al volver a la pestaña y cada 30 s. Terminado
    // —entregado y pagado, cancelado o reembolsado— ya no cambia.
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (pedidoTerminado(query.state.data) ? false : ORDER_REFRESH_MS),
  })

  const order: OrderResult | null = fromState
    ? // Lo que pinta el paso y el chip es el estado VIGENTE del servidor; el
      // resto (importes, líneas, cupones) es el de la compra y no cambia.
      { ...fromState, status: tracked.data?.status ?? fromState.status }
    : (tracked.data
      ? {
          // El pedido recuperado no trae `order_id` ni los ids de producto: la
          // función los recorta a propósito. Se rellenan con lo que la pantalla
          // necesita y nada más.
          order_id: '',
          order_number: tracked.data.order_number,
          status: tracked.data.status,
          currency: tracked.data.currency,
          subtotal: tracked.data.subtotal,
          tax_total: tracked.data.tax_total,
          discount_total: tracked.data.discount_total,
          shipping_total: tracked.data.shipping_total,
          grand_total: tracked.data.grand_total,
          items: tracked.data.items.map((item) => ({
            product_id: '',
            sku: item.sku,
            name: item.name,
            unit_price: item.unit_price,
            quantity: item.quantity,
          })),
          // El enlace permanente devuelve el descuento del pedido y la
          // etiqueta de cada campaña por línea, pero no el desglose de la
          // respuesta del checkout —que incluye los cupones tecleados—: eso es
          // de ESA compra, no del pedido, y no se guarda.
          promotions: [],
          coupons: [],
          // Recuperar un pedido por su enlace no es un reintento del checkout:
          // no hubo intento y no hubo repetición. `false` es el dato correcto.
          replay: false,
        }
      : null)

  /**
   * ¿Está pagado?
   *
   * Sale del PEDIDO y no de haber elegido tarjeta: elegirla no es haberla
   * cobrado —el banco puede decir que no— y confundir las dos cosas es cómo una
   * pantalla acaba dando por buena una compra que no lo está.
   *
   * Lo que NO se puede dar por hecho es que solo haya un vocabulario. Aquí se
   * juntan dos, y por eso esto estaba mal: el seguimiento devuelve el estado del
   * PEDIDO (`paid`) y la respuesta del checkout devuelve el del INTENTO de cobro
   * (`captured`). Comparando solo con `paid`, un pedido recién cobrado con
   * tarjeta se anunciaba como «Pendiente de pago» —y al recargar cambiaba a
   * «Pagado», porque entonces ya no había estado de navegación—. Verificado
   * contra la base: el pedido estaba cobrado; lo que mentía era el chip.
   *
   * Lo que sigue fuera de la lista es `authorized`: es dinero retenido y aún sin
   * cobrar, y llamarle «pagado» adelanta un hecho que todavía puede no ocurrir.
   */
  const PAGADO = ['paid', 'captured']
  // El del pedido MANDA sobre el del intento: es el que sobrevive a la recarga y
  // el que sigue siendo cierto si el cobro se revierte después.
  const estadoPago = tracked.data?.payment_status ?? fromState?.payment_status ?? null
  const yaPagado = estadoPago !== null && PAGADO.includes(estadoPago)
  const estadoAprobacion = tracked.data?.approval_status ?? fromState?.approval_status ?? null

  /**
   * 2026-11-17 · El medio de pago: el del PEDIDO (sobrevive a la recarga y al
   * enlace) y, recién comprado, el que viene del checkout. Contra entrega
   * (`cash`) cambia lo que se dice: no hay un pago pendiente que hacer ahora,
   * se paga al recibir.
   */
  const medio = tracked.data?.payment_method ?? medioElegido
  const contraEntrega = medio?.kind === 'cash' && !yaPagado
  const estadoEnvio = tracked.data?.fulfillment_status ?? null

  /**
   * 2026-11-17 · Recojo en tienda. Todas las entregas del pedido son `pickup`:
   * entonces no se «coordina la entrega» ni va «en camino»; se prepara, queda
   * listo en un punto con nombre y dirección, y se recoge.
   */
  const entregas = tracked.data?.deliveries ?? []
  const recojo = entregas.length > 0 && entregas.every((entrega) => entrega.strategy === 'pickup')
  const listoParaRecoger = recojo && entregas.some((entrega) => entrega.state === 'ready')
  const recogido = recojo && (estadoEnvio === 'fulfilled' || order?.status === 'fulfilled')
  const punto = recojo ? (entregas[0]?.pickup_point ?? null) : null
  const lugar = punto ? lugarDeRecojo(punto) : ''
  const montoTotal = order ? formatMoney(Number(order.grand_total), order.currency, locale) : ''

  /** Lo que se le dice al comprador bajo el título: QUÉ pasa ahora y qué hará él. */
  const mensaje = (() => {
    if (recojo) {
      if (recogido) return t('store.order.bodyPickedUp')
      if (listoParaRecoger) return t('store.order.bodyReadyPickup').replace('{place}', lugar)
      if (contraEntrega) return t('store.order.bodyCashOnPickup').replace('{amount}', montoTotal).replace('{place}', lugar)
      if (yaPagado) return t('store.order.bodyPaidPickup').replace('{place}', lugar)
      return t('store.order.bodyPickup').replace('{place}', lugar)
    }
    if (yaPagado) return t('store.order.bodyPaid')
    if (contraEntrega) return t('store.order.bodyCashOnDelivery').replace('{amount}', montoTotal)
    return t('store.order.body')
  })()

  /**
   * Resumen v2 · Repetir el pedido.
   *
   * Solo con los ids de producto, que trae la respuesta del checkout y no el
   * enlace permanente (lo recorta a propósito). `addLinesToCart` vuelve a leer
   * cada producto del catálogo: se repite QUÉ y CUÁNTO, nunca un precio.
   */
  const cartApi = useCart()
  const repetibles = (order?.items ?? []).filter((item) => item.product_id)
  const [repitiendo, setRepitiendo] = useState(false)
  const [repetido, setRepetido] = useState<{ added: number; skipped: number } | null>(null)
  const repetir = async () => {
    setRepitiendo(true)
    try {
      const resultado = await addLinesToCart(
        cartApi,
        store.store_id,
        repetibles.map((item) => ({ product_id: item.product_id, quantity: item.quantity })),
      )
      setRepetido(resultado)
      if (resultado.added > 0) cartApi.openCart()
    } finally {
      setRepitiendo(false)
    }
  }

  return (
    <Stack sx={{ gap: 2, maxWidth: 720, mx: 'auto' }}>
      {/* «Descargar PDF» es imprimir: el navegador guarda en PDF sin una
          librería ni un servicio. Al imprimir solo queda el pedido. */}
      <GlobalStyles
        styles={{
          '@media print': {
            '.sf-header, footer, .MuiFab-root, [data-no-print]': { display: 'none !important' },
            body: { background: '#fff !important' },
          },
        }}
      />
      <Card sx={{ p: { xs: 2.5, md: 4 }, textAlign: 'center' }}>
        <Box
          sx={{
            width: 52,
            height: 52,
            mx: 'auto',
            mb: 1.5,
            display: 'grid',
            placeItems: 'center',
            borderRadius: `${R.md}px`,
            bgcolor: 'var(--accent-soft)',
            color: 'var(--accent-deep)',
          }}
          aria-hidden
        >
          <CheckCircleRoundedIcon />
        </Box>

        <Typography component="h1" sx={{ fontSize: { xs: 20, md: 24 }, fontWeight: 800 }}>
          {t('store.order.title')}
        </Typography>
        <Typography sx={{ color: 'var(--muted)', mt: 0.75 }}>
          {mensaje}
        </Typography>

        <Typography sx={{ mt: 2, fontSize: TS.label, color: 'var(--muted)', fontWeight: 700 }}>
          {t('store.order.number')}
        </Typography>
        <Typography sx={{ fontSize: 20, fontWeight: 800, letterSpacing: 0.5 }}>
          {order?.order_number ?? orderNumber}
        </Typography>
        {/* N05 · La orden de compra con la que se firmó, si la hubo. */}
        {order?.purchase_order_number && (
          <Typography sx={{ fontSize: TS.body, color: 'var(--muted)', mt: 0.5 }}>
            {t('store.checkout.purchaseOrder')}: <strong>{order.purchase_order_number}</strong>
          </Typography>
        )}

        {/* El sello dice lo que dice la FILA, no lo que solía pasar.

            Estaba escrito a fuego en «pendiente de pago», y durante mucho tiempo
            fue verdad: sin pasarela, ningún pedido salía del checkout cobrado.
            Desde que una tarjeta puede capturar en el acto, ese texto fijo
            convierte una compra pagada en una que parece deber dinero — y eso no
            se descubre revisando código, se descubre delante de un cliente. */}
        <Chip
          label={
            yaPagado
              ? t('store.order.paid')
              : contraEntrega
                ? t(recojo ? 'store.order.payOnPickup' : 'store.order.payOnDelivery')
                : t('store.order.pending')
          }
          size="small"
          sx={{
            mt: 1.5,
            bgcolor: yaPagado ? 'var(--accent-soft)' : 'var(--amber-soft)',
            color: yaPagado ? 'var(--accent-deep)' : 'var(--text)',
            fontWeight: 700,
          }}
        />

        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          data-no-print
          sx={{ gap: 1, justifyContent: 'center', mt: 2.5 }}
        >
          <Button variant="outlined" startIcon={<PictureAsPdfRoundedIcon />} onClick={() => window.print()}>
            {t('store.order.download')}
          </Button>
          {repetibles.length > 0 && (
            <Button
              variant="outlined"
              startIcon={<ReplayRoundedIcon />}
              disabled={repitiendo}
              onClick={() => void repetir()}
            >
              {t('store.order.repeat')}
            </Button>
          )}
        </Stack>
        {repetido ? (
          <Typography data-no-print aria-live="polite" sx={{ fontSize: TS.label, color: 'var(--muted)', mt: 1 }}>
            {t('store.order.repeated')
              .replace('{added}', String(repetido.added))
              .replace('{skipped}', String(repetido.skipped))}
          </Typography>
        ) : null}
      </Card>

      {/* Dónde está el pedido: registrado, aprobación (si la hay), pago,
          envío y entrega, cada uno con su estado dicho en texto. */}
      {order && (
        <Card sx={{ p: { xs: 2, md: 3 } }}>
          <Typography component="h2" sx={{ fontSize: TS.cardTitle, fontWeight: 800, mb: 2 }}>
            {t('store.order.timeline')}
          </Typography>
          <OrderTimeline
            status={order.status}
            paid={yaPagado}
            approvalStatus={estadoAprobacion}
            fulfillmentStatus={estadoEnvio}
            payOnDelivery={contraEntrega}
            pickup={recojo}
            pickupReady={listoParaRecoger}
          />
        </Card>
      )}

      {order && (
        <Card sx={{ p: { xs: 2, md: 3 } }}>
          <Typography component="h2" sx={{ fontSize: TS.cardTitle, fontWeight: 800, mb: 1.5 }}>
            {t('store.order.detail')}
          </Typography>

          <Stack component="ul" sx={{ listStyle: 'none', m: 0, p: 0, gap: 0.75 }}>
            {order.items.map((item, index) => (
              <Stack
                component="li"
                key={`${item.sku}-${index}`}
                direction="row"
                sx={{ justifyContent: 'space-between', gap: 1 }}
              >
                <Typography sx={{ fontSize: TS.body, color: 'var(--muted)', fontWeight: 600 }}>
                  {item.quantity} × {item.name}
                </Typography>
                <Typography sx={{ fontSize: TS.body, fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {formatMoney(Number(item.unit_price) * item.quantity, order.currency, locale)}
                </Typography>
              </Stack>
            ))}
          </Stack>

          <Divider sx={{ my: 1.5 }} />

          <Amount label={t('store.cart.subtotal')} value={order.subtotal} currency={order.currency} />
          {/* P10 · el descuento solo se pinta si lo hubo. Una línea de «−0,00»
              en cada pedido es ruido; su ausencia cuando sí hubo rebaja es un
              total que el comprador no puede cuadrar. */}
          {Number(order.discount_total) > 0 && (
            <Amount
              label={t('store.order.discount')}
              value={`-${order.discount_total}`}
              currency={order.currency}
            />
          )}
          <Amount label={t('store.order.tax')} value={order.tax_total} currency={order.currency} />
          {/* P12 · el transporte, SEPARADO. Un total mayor que la suma de las
              lineas y ninguna linea que lo explique es una llamada al comercio. */}
          {Number(order.shipping_total) > 0 && (
            <Amount
              label={t('store.delivery.shipping')}
              value={order.shipping_total}
              currency={order.currency}
            />
          )}
          <Divider sx={{ my: 1 }} />
          <Amount
            label={t('common.total')}
            value={order.grand_total}
            currency={order.currency}
            strong
          />
        </Card>
      )}

      {/* 2026-11-11 · Devolver desde el propio pedido: solo con el token, que
          es la autorización, y solo si ya se entregó. */}
      {order && token && storeSlug && orderNumber && (
        <OrderReturnsSection storeSlug={storeSlug} orderNumber={orderNumber} token={token} />
      )}

      {/* P09 · con que se paga, y que hay que hacer para pagarlo.

          Las instrucciones son lo UNICO accionable de una confirmacion cuando
          el medio es transferencia o Yape: sin ellas el comprador tiene un
          numero de pedido y ninguna forma de completarlo. Por eso se repiten
          aqui aunque ya salieran en el checkout — este es el sitio al que se
          vuelve. */}
      {medio && (
        <Card sx={{ p: { xs: 2, md: 3 } }}>
          <Typography component="h2" sx={{ fontSize: TS.cardTitle, fontWeight: 800, mb: 1 }}>
            {t('store.order.payment')}
          </Typography>
          <Stack aria-hidden direction="row" sx={{ flexWrap: 'wrap', gap: 0.5, mb: 0.75, '&:empty': { display: 'none' } }}>
            <PaymentLogos method={medio} height={24} decorative />
          </Stack>
          <Typography sx={{ fontSize: TS.body, fontWeight: 700 }}>
            {medio.display_name}
          </Typography>
          {medio.instructions && (
            <Box
              sx={{
                mt: 1,
                fontSize: TS.body,
                color: 'var(--muted)',
                whiteSpace: 'pre-wrap',
              }}
            >
              {medio.instructions}
            </Box>
          )}
        </Card>
      )}

      {/* P12 · en que va cada entrega. Solo aparece por el enlace permanente:
          justo despues de comprar todavia no hay nada que seguir, y el estado
          de navegacion no lo trae. */}
      {(tracked.data?.deliveries ?? []).length > 0 && (
        <Card sx={{ p: { xs: 2, md: 3 } }}>
          <Typography component="h2" sx={{ fontSize: TS.cardTitle, fontWeight: 800, mb: 1.5 }}>
            {t('store.delivery.title')}
          </Typography>
          <Stack sx={{ gap: 1.5 }}>
            {(tracked.data?.deliveries ?? []).map((entry) => (
              <Stack key={entry.sequence} sx={{ gap: 0.25 }}>
                <Typography sx={{ fontSize: TS.body, fontWeight: 700 }}>
                  {entry.method_name}
                </Typography>
                <Typography sx={{ fontSize: TS.label, color: 'var(--muted)' }}>
                  {t(`fulfillment.state.${entry.state}` as MessageKey)}
                  {entry.promised_from
                    ? ` · ${t('store.delivery.promised')} ${entry.promised_from} – ${entry.promised_to}`
                    : ''}
                </Typography>
                {entry.pickup_point && (
                  <Typography sx={{ fontSize: TS.label, color: 'var(--muted)' }}>
                    {t('store.delivery.pickupPoint')}: {entry.pickup_point.name}
                    {typeof entry.pickup_point.address.address === 'string'
                      ? ` · ${entry.pickup_point.address.address}`
                      : ''}
                  </Typography>
                )}
                {entry.tracking_number && (
                  <Typography sx={{ fontSize: TS.label, fontWeight: 700 }}>
                    {t('fulfillment.field.tracking')}: {entry.tracking_number}
                  </Typography>
                )}
              </Stack>
            ))}
          </Stack>
        </Card>
      )}

      <Card sx={{ p: { xs: 2, md: 3 } }}>
        <Typography sx={{ fontSize: TS.body, color: 'var(--muted)' }}>
          {t('store.order.contactNote')}{' '}
          {store.support_email && (
            <Box component="span" sx={{ color: 'var(--accent-deep)', fontWeight: 700 }}>
              {store.support_email}
            </Box>
          )}
        </Typography>
        <Button component={Link} to={`/s/${storeSlug}`} variant="contained" sx={{ mt: 2 }}>
          {t('store.cart.continue')}
        </Button>
      </Card>
    </Stack>
  )
}

function Amount({
  label,
  value,
  currency,
  strong = false,
}: {
  label: string
  value: string
  currency: string
  strong?: boolean
}) {
  const { locale } = useI18n()
  return (
    <Stack direction="row" sx={{ justifyContent: 'space-between', py: 0.25 }}>
      <Typography sx={{ fontWeight: strong ? 800 : 600, color: strong ? 'var(--text)' : 'var(--muted)' }}>
        {label}
      </Typography>
      <Typography sx={{ fontWeight: strong ? 800 : 700, fontSize: strong ? 16 : undefined }}>
        {formatMoney(Number(value), currency, locale)}
      </Typography>
    </Stack>
  )
}
