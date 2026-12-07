// @vitest-environment node
/** Marketing: consentimiento real, segmentos, envío único, baja inmediata y aislamiento. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { TENANT_A, TENANT_B, asRole, claimsFor, createTestDatabase, expectFailure, type JwtClaims } from './harness.ts'

type Row = Record<string, unknown>
const LECTOR = '0e310000-0000-4000-8000-0000000f0009'
let db: PGlite
let store = ''

const svc = (q: string, p: unknown[] = []) => asRole(db, 'service_role', null, async () => (await db.query<Row>(q, p)).rows)
const as = (c: JwtClaims, q: string, p: unknown[] = []) =>
  asRole(db, 'authenticated', c, async () => (await db.query<Row>(q, p)).rows)
const anon = (q: string, p: unknown[] = []) => asRole(db, 'anon', null, async () => (await db.query<Row>(q, p)).rows)
const owner = (t: typeof TENANT_A) =>
  claimsFor(t, { sub: t.ownerId, email: t.adminEmail, companies: [{ id: t.companyId, role: 'owner' }] })
const lector = () =>
  claimsFor(TENANT_A, { sub: LECTOR, email: 'lector@a.com', companies: [{ id: TENANT_A.companyId, role: 'orders' }] })

const suscribir = (email: string, slug = TENANT_A.storeSlug) =>
  anon(`select public.newsletter_subscribe($1, $2, 'v1') as ok`, [slug, email])
const correos = (kind: string, email: string) =>
  svc(`select id, params, status, next_attempt_at from public.notification_emails where kind = $1 and to_address = $2`, [kind, email])
async function alta(email: string) {
  await suscribir(email)
  const [mail] = await correos('marketing.confirm', email)
  const token = (mail!.params as Row).confirm_token
  expect(await anon(`select public.newsletter_confirm($1) as ok`, [token])).toEqual([{ ok: true }])
  return token as string
}
const campana = async (segment = 'all') =>
  (
    await as(
      owner(TENANT_A),
      `insert into public.marketing_campaigns (organization_id, company_id, store_id, subject, title, message, action_label, segment)
       values ($1, $2, $3, 'Oferta de llantas', 'Cambia tus llantas', 'Solo esta semana en tienda.', 'Ver ofertas', $4) returning id`,
      [TENANT_A.organizationId, TENANT_A.companyId, store, segment],
    )
  )[0]!.id as string
const enviar = async (id: string, c = owner(TENANT_A)) =>
  (await as(c, `select public.marketing_campaign_send($1) as n`, [id]))[0]!.n

beforeAll(async () => {
  db = await createTestDatabase()
  for (const t of [TENANT_A, TENANT_B]) {
    await svc(`select public.bootstrap_tenant($1, $2, $3, $3, $4, $5, $6, 'Tienda', 'PEN')`, [
      t.organizationId, t.companyId, t.slug, t.adminEmail, t.ownerId, t.storeSlug,
    ])
    await svc(`update public.stores set status = 'active' where slug = $1`, [t.storeSlug])
  }
  store = (await svc(`select id from public.stores where slug = $1`, [TENANT_A.storeSlug]))[0]!.id as string
  await svc(
    `insert into public.tenant_members (organization_id, company_id, user_id, email, role, status)
     values ($1, $2, $3, 'lector@a.com', 'orders', 'active')`,
    [TENANT_A.organizationId, TENANT_A.companyId, LECTOR],
  )
}, 180_000)
afterAll(async () => {
  await db?.close()
})

describe('suscribirse', () => {
  it('nace apagado', async () => {
    expect(await expectFailure(() => suscribir('ana@x.com'))).toMatch(/SUSCRIPCION_NO_DISPONIBLE/)
    await as(owner(TENANT_A), `select public.marketing_configure($1, true, '', '')`, [store])
  })

  it('escribir un correo no suscribe: hay que confirmarlo, y el enlace vale una vez', async () => {
    await suscribir('ANA@x.com ')
    expect(await svc(`select status from public.marketing_contacts where email = 'ana@x.com'`)).toEqual([{ status: 'pending' }])
    // Insistir no bombardea el buzón.
    await suscribir('ana@x.com')
    const mails = await correos('marketing.confirm', 'ana@x.com')
    expect(mails).toHaveLength(1)
    const token = (mails[0]!.params as Row).confirm_token
    expect(await anon(`select public.newsletter_confirm($1) as ok`, [token])).toEqual([{ ok: true }])
    expect(await anon(`select public.newsletter_confirm($1) as ok`, [token])).toEqual([{ ok: false }])
    expect(await svc(`select status from public.marketing_contacts where email = 'ana@x.com'`)).toEqual([{ status: 'subscribed' }])
    // Responde igual a quien ya está: no revela quién está suscrito.
    expect(await suscribir('ana@x.com')).toEqual([{ ok: true }])
  })

  it('rechaza correos inválidos y los de la suite', async () => {
    for (const email of ['x', 'a@b', 'alguien@ebim.pe']) {
      expect(await expectFailure(() => suscribir(email))).toMatch(/CORREO_NO_VALIDO/)
    }
  })

  it('al enviarse el correo, el secreto sale de la cola', async () => {
    const [mail] = await correos('marketing.confirm', 'ana@x.com')
    await svc(`update public.notification_emails set status = 'sent' where id = $1`, [mail!.id])
    expect((await correos('marketing.confirm', 'ana@x.com'))[0]!.params).not.toHaveProperty('confirm_token')
  })

  it('tiene techo por tienda', async () => {
    await svc(
      `insert into public.public_rate_events (organization_id, company_id, store_id, surface)
       select $1, $2, $3, 'newsletter.subscribe' from generate_series(1, 120)`,
      [TENANT_A.organizationId, TENANT_A.companyId, store],
    )
    expect(await expectFailure(() => suscribir('otra@x.com'))).toMatch(/DEMASIADAS_SOLICITUDES/)
    await svc(`delete from public.public_rate_events`)
  })
})

describe('campañas', () => {
  it('solo a suscritos, una sola vez, y escalonado', async () => {
    await suscribir('sinconfirmar@x.com')
    const id = await campana()
    expect(await enviar(id)).toBe(1)
    expect(await correos('marketing.campaign', 'ana@x.com')).toHaveLength(1)
    expect(await correos('marketing.campaign', 'sinconfirmar@x.com')).toHaveLength(0)
    expect(await expectFailure(() => enviar(id))).toMatch(/CAMPANA_YA_ENVIADA/)
    // Lo enviado ya no se edita ni se borra.
    expect(await as(owner(TENANT_A), `update public.marketing_campaigns set subject = 'otro asunto' where id = $1 returning id`, [id])).toEqual([])
    expect(await as(owner(TENANT_A), `delete from public.marketing_campaigns where id = $1 returning id`, [id])).toEqual([])
  })

  it('los segmentos miran lo que se compró', async () => {
    await alta('beto@x.com')
    const canal = (await svc(`select id from public.channels where store_id = $1 and is_default`, [store]))[0]!.id
    const pedido = (numero: string, dias: number, estado = 'paid') =>
      svc(
        `insert into public.orders (organization_id, company_id, store_id, order_number, status, currency, subtotal,
           tax_total, grand_total, customer_email, channel_id, created_at)
         values ($1, $2, $3, $4, $5, 'PEN', 100, 18, 118, 'Beto@x.com', $6, now() - make_interval(days => $7))`,
        [TENANT_A.organizationId, TENANT_A.companyId, store, numero, estado, canal, dias],
      )
    const segmentos = async () =>
      ((await as(owner(TENANT_A), `select public.marketing_overview($1) as r`, [store]))[0]!.r as Row).segments
    await pedido('M-0', 1, 'cancelled')
    expect(await segmentos()).toMatchObject({ all: 2, customers: 0, never_bought: 2, inactive_90: 0 })
    await pedido('M-1', 120)
    expect(await segmentos()).toMatchObject({ customers: 1, never_bought: 1, inactive_90: 1, frequent: 0 })
    await pedido('M-2', 2)
    await pedido('M-3', 1)
    expect(await segmentos()).toMatchObject({ customers: 1, inactive_90: 0, frequent: 1 })
    expect(await expectFailure(async () => enviar(await campana('inactive_90')))).toMatch(/SEGMENTO_VACIO/)
  })

  it('la baja surte efecto en el acto, también sobre lo que está en cola', async () => {
    expect(await enviar(await campana())).toBe(2)
    const token = ((await correos('marketing.campaign', 'beto@x.com'))[0]!.params as Row).unsubscribe_token
    expect(await anon(`select public.newsletter_unsubscribe($1) as ok`, [token])).toEqual([{ ok: true }])
    expect((await correos('marketing.campaign', 'beto@x.com')).every((m) => m.status === 'expired')).toBe(true)
    expect((await correos('marketing.campaign', 'ana@x.com')).every((m) => m.status === 'pending')).toBe(true)
    expect(await enviar(await campana())).toBe(1)
    expect(await anon(`select public.newsletter_unsubscribe($1) as ok`, ['f'.repeat(64)])).toEqual([{ ok: false }])
  })

  it('detener una campaña frena lo que aún no salió', async () => {
    const id = await campana()
    await enviar(id)
    expect(await as(owner(TENANT_A), `select public.marketing_campaign_cancel($1) as n`, [id])).toEqual([{ n: 1 }])
  })

  it('el botón no puede llevar fuera de la tienda', async () => {
    for (const path of ['https://malo.com', '//malo.com', 'javascript:alert(1)']) {
      expect(
        await expectFailure(() =>
          as(
            owner(TENANT_A),
            `insert into public.marketing_campaigns (organization_id, company_id, store_id, subject, title, message, action_label, action_path)
             values ($1, $2, $3, 'Asunto', 'Título', 'Mensaje de prueba', 'Ver', $4)`,
            [TENANT_A.organizationId, TENANT_A.companyId, store, path],
          ),
        ),
      ).toMatch(/marketing_campaigns_path/)
    }
  })
})

describe('aislamiento', () => {
  it('otro negocio no ve, no envía y no configura', async () => {
    const id = await campana()
    for (const table of ['marketing_contacts', 'marketing_campaigns', 'marketing_deliveries']) {
      expect(await as(owner(TENANT_B), `select id from public.${table}`)).toEqual([])
      expect(await expectFailure(() => anon(`select id from public.${table}`))).toMatch(/permission denied/)
    }
    expect(await expectFailure(() => enviar(id, owner(TENANT_B)))).toMatch(/SIN_PERMISO/)
    expect(await expectFailure(() => as(owner(TENANT_B), `select public.marketing_overview($1)`, [store]))).toMatch(/SIN_PERMISO/)
    expect(await expectFailure(() => as(owner(TENANT_B), `select public.marketing_configure($1, true, '', '')`, [store]))).toMatch(/SIN_PERMISO/)
    expect(
      await expectFailure(() =>
        as(
          owner(TENANT_B),
          `insert into public.marketing_campaigns (organization_id, company_id, store_id, subject, title, message, action_label)
           values ($1, $2, $3, 'Asunto', 'Título', 'Mensaje de prueba', 'Ver')`,
          [TENANT_A.organizationId, TENANT_A.companyId, store],
        ),
      ),
    ).toMatch(/row-level security/)
  })

  it('dentro del negocio, solo quien administra', async () => {
    expect(await as(lector(), `select id from public.marketing_contacts`)).toEqual([])
    const id = await campana()
    expect(await expectFailure(() => enviar(id, lector()))).toMatch(/SIN_PERMISO/)
  })

  it('nadie del panel da de alta suscriptores ni marca una campaña como enviada', async () => {
    expect(
      await expectFailure(() =>
        as(owner(TENANT_A), `insert into public.marketing_contacts (organization_id, company_id, store_id, email, source, consent_version, status)
          values ($1, $2, $3, 'colado@x.com', 'newsletter', 'v1', 'subscribed')`, [TENANT_A.organizationId, TENANT_A.companyId, store]),
      ),
    ).toMatch(/permission denied/)
    expect(
      await expectFailure(() => as(owner(TENANT_A), `update public.marketing_campaigns set status = 'sent'`)),
    ).toMatch(/permission denied/)
  })
})

describe('medición', () => {
  it('la vitrina recibe los ids; un id con forma rara no entra', async () => {
    await as(owner(TENANT_A), `select public.marketing_configure($1, true, '123456789', 'g-abc123')`, [store])
    expect(await anon(`select public.store_marketing_for_slug($1) as r`, [TENANT_A.storeSlug])).toEqual([
      { r: { newsletter: true, meta_pixel_id: '123456789', ga_measurement_id: 'G-ABC123' } },
    ])
    expect(
      await expectFailure(() => as(owner(TENANT_A), `select public.marketing_configure($1, true, '1"><script>', '')`, [store])),
    ).toMatch(/store_settings_meta_pixel/)
  })
})
