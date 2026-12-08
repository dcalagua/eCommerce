/**
 * Muestra SINTÉTICA para probar el flujo. No describe a ningún cliente.
 *
 * Determinista (misma semilla y mismo día ⇒ mismos datos). Devuelve SQL para una
 * tienda que ya existe; lo usan la demo (`npm run prevision -- muestra`) y los tests.
 *
 * Qué trae, y por qué:
 *  · 30 SKU de rotación frecuente y 40 semanas, con nivel, tendencia, día de la
 *    semana y cambios de nivel: hay algo que prever y algo que se puede fallar;
 *  · reposición con retraso ⇒ quiebres reales, con libro de existencias que cuadra;
 *  · ventas por caja (factor 6), pedidos cancelados días después;
 *  · un SKU nuevo, uno sin existencia registrada, uno que casi no rota y un kit
 *    con su componente: los casos que el piloto debe dejar fuera o no afirmar.
 */

const SEMANAS = 40

function azar(semilla: number): () => number {
  let s = semilla >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const uuid = (grupo: number, n: number) =>
  `5e000000-0000-4000-8${grupo.toString(16).padStart(3, '0')}-${n.toString(16).padStart(12, '0')}`

export interface Destino { organizationId: string; companyId: string; storeId: string }

export function sqlMuestra(destino: Destino, hoy: string, semilla = 20261207): string {
  const rnd = azar(semilla)
  const poisson = (media: number): number => {
    const tope = Math.exp(-media)
    let k = 0
    for (let p = rnd(); p > tope; p *= rnd()) k++
    return k
  }
  const inicio = Date.parse(`${hoy}T00:00:00Z`) / 86_400_000 - SEMANAS * 7
  const total = SEMANAS * 7
  const cuando = (dia: number, hora: string) =>
    `${new Date((inicio + dia) * 86_400_000).toISOString().slice(0, 10)}T${hora}Z`

  const productos: unknown[] = []
  const niveles: unknown[] = []
  const movimientos: unknown[] = []
  /** por día: líneas [producto, sku, cantidad de venta, factor] */
  const porDia: [string, string, number, number][][] = Array.from({ length: total }, () => [])

  const alta = (n: number, sku: string, name: string, kind = 'simple') => {
    const id = uuid(1, n)
    productos.push({ id, sku, name, kind })
    return id
  }

  for (let n = 1; n <= 33; n++) {
    const nuevo = n === 31
    const sinNivel = n === 32
    const lento = n === 33
    const sku = `SINT-${String(n).padStart(3, '0')}`
    const id = alta(n, sku, `Producto sintético ${String(n).padStart(2, '0')}`)
    const base = lento ? 0.04 : 0.8 + rnd() * 7
    const tendencia = (rnd() - 0.45) * 0.9
    const salto = rnd() < 0.3 ? { dia: Math.floor(total * (0.5 + rnd() * 0.4)), factor: 0.5 + rnd() * 1.3 } : null
    const caja = n % 7 === 0
    // Cada SKU repone distinto: unos con holgura y otros siempre tarde.
    const cobertura = 14 + Math.floor(rnd() * 18)
    const demora = 4 + Math.floor(rnd() * 8)

    const nivel = uuid(2, n)
    let saldo = Math.ceil(base * cobertura)
    let llega = -1
    if (!sinNivel) movimientos.push([nivel, id, 'receipt', saldo, saldo, cuando(0, '06:00:00')])

    for (let d = nuevo ? total - 21 : 0; d < total; d++) {
      if (d === llega) {
        const entra = Math.ceil(base * cobertura)
        saldo += entra
        llega = -1
        movimientos.push([nivel, id, 'receipt', entra, saldo, cuando(d, '07:00:00')])
      }
      const semana = [1.0, 1.1, 1.1, 1.2, 1.3, 0.9, 0.4][d % 7]!
      const media =
        base * semana * (1 + (tendencia * d) / total) * (salto && d >= salto.dia ? salto.factor : 1)
      let pide = poisson(media)
      if (!sinNivel) pide = Math.min(pide, saldo)
      const cajas = caja && pide >= 6 ? Math.floor(pide / 6) : 0
      if (cajas) porDia[d]!.push([id, sku, cajas, 6])
      else if (pide) porDia[d]!.push([id, sku, pide, 1])
      const unidades = cajas ? cajas * 6 : pide
      if (unidades && !sinNivel) {
        saldo -= unidades
        movimientos.push([nivel, id, 'issue', -unidades, saldo, cuando(d, '20:00:00')])
      }
      if (llega < 0 && saldo < base * 7) llega = d + demora
    }
    if (!sinNivel) niveles.push([nivel, id, saldo])
  }

  const componente = alta(40, 'SINT-COMP', 'Componente sintético de kit')
  const kit = alta(41, 'SINT-KIT', 'Kit sintético', 'bundle')
  for (let d = 0; d < total; d += 2) porDia[d]!.push([componente, 'SINT-COMP', 2, 1], [kit, 'SINT-KIT', 1, 1])

  const pedidos: unknown[] = []
  const lineas: unknown[] = []
  let num = 0
  const pedido = (dia: number, hora: string, cancelado: number | null, items: [string, string, number, number][]) => {
    num++
    const total = items.reduce((s, it) => s + it[2] * it[3] * 10, 0)
    pedidos.push([uuid(3, num), `SINT-${num}`, cuando(dia, hora), cancelado === null ? null : cuando(cancelado, '15:00:00'), total])
    for (const it of items) lineas.push([uuid(3, num), ...it])
  }
  porDia.forEach((items, d) => {
    if (items.length) pedido(d, '15:00:00', null, items)
    // Pedido que se cancela a los tres días: no es venta, pero el lunes lo parecía.
    if (d % 10 === 4 && items[0]) pedido(d, '16:00:00', Math.min(d + 3, total - 1), [items[0]])
  })

  const j = (x: unknown) => `$j$${JSON.stringify(x)}$j$::jsonb`
  const { organizationId: org, companyId: com, storeId: sto } = destino
  const almacen = uuid(4, 1)
  return `
-- DATOS SINTÉTICOS generados por scripts/prevision/muestra.ts. Solo para una tienda de demostración.
begin;
insert into public.warehouses (id, organization_id, company_id, code, name, is_default)
values ('${almacen}', '${org}', '${com}', 'SINT', 'Almacén sintético',
        not exists (select 1 from public.warehouses w where w.organization_id = '${org}' and w.company_id = '${com}' and w.is_default));
insert into public.store_warehouses (organization_id, company_id, store_id, warehouse_id)
values ('${org}', '${com}', '${sto}', '${almacen}');

insert into public.products (id, organization_id, company_id, store_id, sku, slug, name, price, currency, stock, status, published_at, kind)
select (x->>'id')::uuid, '${org}', '${com}', '${sto}', x->>'sku', lower(x->>'sku'), x->>'name', 10, 'PEN', 0, 'published', now(), (x->>'kind')::public.product_kind
from jsonb_array_elements(${j(productos)}) x;
insert into public.bundle_items (organization_id, company_id, store_id, bundle_product_id, component_product_id, quantity)
values ('${org}', '${com}', '${sto}', '${kit}', '${componente}', 2);

insert into public.inventory_levels (id, organization_id, company_id, warehouse_id, store_id, product_id, on_hand_qty)
select (x->>0)::uuid, '${org}', '${com}', '${almacen}', '${sto}', (x->>1)::uuid, (x->>2)::numeric
from jsonb_array_elements(${j(niveles)}) x;
insert into public.inventory_movements (organization_id, company_id, warehouse_id, store_id, product_id, level_id, kind, quantity, on_hand_after, reason, occurred_at)
select '${org}', '${com}', '${almacen}', '${sto}', (x->>1)::uuid, (x->>0)::uuid, (x->>2)::public.movement_kind, (x->>3)::numeric, (x->>4)::numeric, 'Dato sintético', (x->>5)::timestamptz
from jsonb_array_elements(${j(movimientos)}) x;

-- Pedidos de mentira: sin disparadores no hay eventos a integraciones, avisos ni
-- correos. Los ejes que ellos calcularían van escritos. Solo en esta transacción.
set local session_replication_role = replica;
insert into public.orders (id, organization_id, company_id, store_id, order_number, status, payment_status, fulfillment_status, currency, subtotal, tax_total, grand_total, customer_email, channel_id, placed_at, created_at, paid_at, fulfilled_at, cancelled_at)
select (x->>0)::uuid, '${org}', '${com}', '${sto}', x->>1, (case when x->>3 is null then 'fulfilled' else 'cancelled' end)::public.order_status,
       (case when x->>3 is null then 'paid' else 'voided' end)::public.payment_status,
       (case when x->>3 is null then 'fulfilled' else 'cancelled' end)::public.fulfillment_status,
       'PEN', (x->>4)::numeric, 0, (x->>4)::numeric, 'sintetico@example.test',
       (select c.id from public.channels c where c.store_id = '${sto}' and c.is_default),
       (x->>2)::timestamptz, (x->>2)::timestamptz,
       case when x->>3 is null then (x->>2)::timestamptz end, case when x->>3 is null then (x->>2)::timestamptz end, (x->>3)::timestamptz
from jsonb_array_elements(${j(pedidos)}) x;
insert into public.order_items (organization_id, company_id, store_id, order_id, product_id, sku, name, quantity, uom_factor, uom_code, unit_price)
select '${org}', '${com}', '${sto}', (x->>0)::uuid, (x->>1)::uuid, x->>2, 'Producto sintético', (x->>3)::int, (x->>4)::numeric,
       case when (x->>4)::numeric > 1 then 'CAJA' end, 10 * (x->>4)::numeric
from jsonb_array_elements(${j(lineas)}) x;
set local session_replication_role = origin;
commit;
`
}
