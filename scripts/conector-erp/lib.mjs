/** Conector de escritorio ERP ↔ eCommerce: lo puro (CSV, lotes, filas). Sin dependencias. */
import { createHash } from 'node:crypto'

/** UTF-8, o Windows-1252 si el ERP exporta en ANSI. */
export function decode(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^﻿/, '')
  } catch {
    return new TextDecoder('windows-1252').decode(buffer)
  }
}

/** CSV con comillas; el separador (`;`, `,` o tabulador) se deduce de la cabecera. */
export function parseCsv(text) {
  const head = text.split(/\r?\n/, 1)[0] ?? ''
  const sep = [';', '\t', ','].sort((a, b) => head.split(b).length - head.split(a).length)[0]
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    row.push(cell)
    if (row.some((value) => value.trim() !== '')) rows.push(row)
    row = []
    cell = ''
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n') endRow()
    else if (c !== '\r') cell += c
  }
  if (cell !== '' || row.length > 0) endRow()
  if (quoted) throw new Error('El CSV tiene una comilla sin cerrar')
  const [header = [], ...body] = rows
  const keys = header.map((h) => h.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, '_'))
  return body.map((cells, i) => ({
    line: i + 2,
    ...Object.fromEntries(keys.map((key, j) => [key, (cells[j] ?? '').trim()])),
  }))
}

/** `1.234,50`, `1,234.50` o `1234.5` → `1234.50`. Ambiguo o no numérico: error, no adivinanza. */
export function decimal(value, line, field) {
  const raw = value.replace(/\s/g, '')
  let clean = raw
  if (raw.includes(',') && raw.includes('.')) {
    clean = raw.lastIndexOf(',') > raw.lastIndexOf('.') ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '')
  } else if (/^\d+,\d{1,2}$/.test(raw)) clean = raw.replace(',', '.')
  if (!/^\d{1,12}(\.\d{1,4})?$/.test(clean)) throw new Error(`Línea ${line}: «${field}» no es un número: ${value}`)
  return clean
}

function need(row, field) {
  if (!row[field]) throw new Error(`Línea ${row.line}: falta «${field}»`)
  return row[field]
}

/**
 * Una fila del CSV → una fila de la API. Las columnas vacías NO se mandan: en la
 * API lo omitido no se toca. Las `attr_<código>` viajan como atributos.
 */
export function toProduct(row, store) {
  const out = { sku: need(row, 'sku') }
  if (row.nombre) out.name = row.nombre
  if (row.descripcion) out.description = row.descripcion
  if (row.marca) out.brand_code = row.marca
  if (row.familia) out.family_code = row.familia
  if (row.peso_kg) out.shipping_weight = Number(decimal(row.peso_kg, row.line, 'peso_kg'))
  if (row.stock) out.stock = Number(decimal(row.stock, row.line, 'stock'))
  const attributes = Object.entries(row)
    .filter(([key, value]) => key.startsWith('attr_') && value)
    .map(([key, value]) => [key.slice(5), value])
  if (attributes.length > 0) out.attributes = Object.fromEntries(attributes)
  const publication = { store }
  if (row.precio) publication.price = Number(decimal(row.precio, row.line, 'precio')).toFixed(2)
  if (row.categoria) publication.category_slug = row.categoria
  if (row.publicado) publication.status = /^(si|sí|s|1|x|true)$/i.test(row.publicado) ? 'published' : 'draft'
  if (Object.keys(publication).length > 1) out.publications = [publication]
  return out
}

export const toStock = (row) => ({
  sku: need(row, 'sku'),
  warehouse: need(row, 'almacen'),
  on_hand: Number(decimal(need(row, 'stock'), row.line, 'stock')),
})

export const toPrice = (row) => ({
  sku: need(row, 'sku'),
  price: Number(decimal(need(row, 'precio'), row.line, 'precio')).toFixed(2),
  ...(row.cantidad_minima ? { min_quantity: Number(decimal(row.cantidad_minima, row.line, 'cantidad_minima')) } : {}),
})

export function chunks(list, size) {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))
}

/**
 * Estable al reintentar el MISMO archivo, distinta en el siguiente: si el stock
 * vuelve a un valor anterior, la API no puede tomarlo por una repetición.
 */
export const idempotencyKey = (file, mtimeMs, index, body) =>
  `${createHash('sha256').update(`${file}|${mtimeMs}|${index}|${JSON.stringify(body)}`).digest('hex').slice(0, 40)}`

/** Una celda de salida. Lo que Excel leería como fórmula se neutraliza. */
function cell(value) {
  let text = value === null || value === undefined ? '' : String(value)
  if (/^[=+\-@\t]/.test(text) && Number.isNaN(Number(text))) text = `'${text}`
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const ORDER_COLUMNS = [
  'pedido', 'estado', 'pago', 'fecha', 'cliente', 'documento', 'correo', 'telefono', 'direccion', 'distrito',
  'agencia', 'comprobante', 'moneda', 'sku', 'producto', 'cantidad', 'precio_unitario', 'total_linea', 'envio', 'total',
]

/** Un renglón por línea de pedido: es lo que un ERP importa sin más. */
export function ordersToCsv(orders) {
  const lines = orders.flatMap((o) =>
    (o.items ?? []).map((item) => [
      o.number, o.status, o.payment_status, o.placed_at ?? o.created_at, o.billing_address?.legal_name || o.customer?.name,
      o.billing_address?.tax_id || o.customer?.tax_id, o.customer?.email, o.customer?.phone, o.shipping_address?.address,
      o.shipping_address?.city, o.shipping_address?.agency, o.billing_address?.document_type, o.currency, item.sku,
      item.name, item.quantity, item.unit_price, item.line_total, o.shipping_total, o.total,
    ]),
  )
  return '﻿' + [ORDER_COLUMNS, ...lines].map((line) => line.map(cell).join(';')).join('\r\n') + '\r\n'
}
