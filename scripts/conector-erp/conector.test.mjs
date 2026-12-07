// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { decimal, decode, idempotencyKey, ordersToCsv, parseCsv, toProduct } from './lib.mjs'

describe('lectura del CSV del ERP', () => {
  it('separador, comillas, BOM y cabeceras con tilde', () => {
    const rows = parseCsv('SKU;Descripción;Peso kg\r\nA1;"Llanta ""X""; radial";9,5\r\n\r\nA2;;\r\n')
    expect(rows).toEqual([
      { line: 2, sku: 'A1', descripcion: 'Llanta "X"; radial', peso_kg: '9,5' },
      { line: 3, sku: 'A2', descripcion: '', peso_kg: '' },
    ])
    expect(decode(Buffer.from('﻿ñ'))).toBe('ñ')
    expect(decode(Buffer.from([0xf1]))).toBe('ñ')
  })

  it('números a la peruana y a la europea; lo dudoso es error', () => {
    expect(decimal('1.234,50', 2, 'precio')).toBe('1234.50')
    expect(decimal('1,234.50', 2, 'precio')).toBe('1234.50')
    expect(decimal('99,9', 2, 'precio')).toBe('99.9')
    expect(() => decimal('1,234', 2, 'precio')).toThrow(/Línea 2/)
    expect(() => decimal('-5', 2, 'precio')).toThrow()
  })

  it('una columna vacía no se manda: no borra lo que ya hay', () => {
    expect(toProduct({ line: 2, sku: 'A1', nombre: '', precio: '10', attr_aro: '15' }, 'jch')).toEqual({
      sku: 'A1',
      attributes: { aro: '15' },
      publications: [{ store: 'jch', price: '10.00' }],
    })
    expect(() => toProduct({ line: 7, sku: '' }, 'jch')).toThrow('Línea 7')
  })

  it('la clave es la misma al reintentar y otra en el siguiente archivo', () => {
    expect(idempotencyKey('stock.csv', 1, 0, [5])).toBe(idempotencyKey('stock.csv', 1, 0, [5]))
    expect(idempotencyKey('stock.csv', 1, 0, [5])).not.toBe(idempotencyKey('stock.csv', 2, 0, [5]))
  })

  it('un nombre de cliente no se ejecuta como fórmula en Excel', () => {
    const csv = ordersToCsv([{ number: 'P1', customer: { name: '=HYPERLINK("x")' }, items: [{ sku: 'A' }] }])
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`)
  })
})

describe('el conector entero contra una API simulada', () => {
  const calls = []
  let server
  let url = ''
  beforeAll(async () => {
    server = createServer((request, response) => {
      let raw = ''
      request.on('data', (part) => (raw += part))
      request.on('end', () => {
        const body = raw ? JSON.parse(raw) : null
        calls.push({ url: request.url, key: request.headers['idempotency-key'], body })
        let status = 200
        let answer = { applied: true, items: [] }
        if (request.url.includes('/oauth/token')) answer = { access_token: 't' }
        else if (request.url.startsWith('/v1/orders')) {
          answer = { data: [{ number: 'P1', items: [{ sku: 'A1', quantity: 4 }] }], next_cursor: null, server_time: '2026-12-07T00:00:00Z' }
        } else if (request.url.includes('/stock')) {
          status = 422
          answer = { rows: [{ row: 1, status: 'error', reason: 'SKU_NO_ENCONTRADO' }] }
        }
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(JSON.stringify(answer))
      })
    })
    await new Promise((done) => server.listen(0, '127.0.0.1', done))
    url = `http://127.0.0.1:${server.address().port}`
  })
  afterAll(() => server.close())

  it('simula, carga, aparta lo malo y baja los pedidos', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'conector-'))
    await mkdir(join(dir, 'entrada'))
    const rows = Array.from({ length: 501 }, (_, i) => `A${i};Llanta ${i};100`).join('\n')
    await writeFile(join(dir, 'entrada', 'productos.csv'), `sku;nombre;precio\n${rows}\n`)
    await writeFile(join(dir, 'entrada', 'stock.csv'), 'sku;almacen;stock\nNOEXISTE;LIMA;5\n')
    const code = await new Promise((done) =>
      execFile(
        process.execPath,
        [resolve('scripts/conector-erp/conector.mjs'), '--carpeta', dir],
        { env: { ...process.env, ECOMMERCE_API_URL: url, ECOMMERCE_CLIENT_ID: 'c', ECOMMERCE_CLIENT_SECRET: 's', ECOMMERCE_STORE: 'jch' } },
        (error) => done(error?.code ?? 0),
      ),
    )
    expect(code).toBe(1)
    const products = calls.filter((call) => call.url.includes('products:batch'))
    expect(products.map((call) => [call.url.includes('dry_run'), call.body.products.length])).toEqual([
      [true, 500], [true, 1], [false, 500], [false, 1],
    ])
    expect(new Set(products.map((call) => call.key)).size).toBe(4)
    // El lote de stock se rechazó al simular: no se llegó a escribir.
    expect(calls.filter((call) => call.url.includes('stock')).map((call) => call.url)).toEqual(['/v1/stock:batch?dry_run=true'])
    expect(await readdir(join(dir, 'entrada'))).toEqual([])
    expect((await readdir(join(dir, 'errores'))).some((name) => name.endsWith('stock.csv'))).toBe(true)
    const [orders] = await readdir(join(dir, 'salida'))
    expect(await readFile(join(dir, 'salida', orders), 'utf8')).toContain('P1;')
    expect(JSON.parse(await readFile(join(dir, 'estado.json'), 'utf8'))).toEqual({ updated_since: '2026-12-07T00:00:00Z' })
  }, 30_000)
})
