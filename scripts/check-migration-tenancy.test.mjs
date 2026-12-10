// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { checkAll, checkTenancy, createdTables, CUTOFF } from './check-migration-tenancy.mjs'

const PADRE = `create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  company_id uuid not null,
  unique (company_id, id)
);`
const tenant = new Set(['quotes'])

describe('check-migration-tenancy (D-02/D-03)', () => {
  it('lee el cuerpo de cada create table, con paréntesis anidados', () => {
    const [t] = createdTables(PADRE)
    expect(t?.name).toBe('quotes')
    expect(t?.body).toContain('unique (company_id, id)')
  })

  it('acepta una tabla hija bien hecha', () => {
    const sql = `create table quote_lines (
      id uuid primary key default gen_random_uuid(),
      company_id uuid not null,
      quote_id uuid not null,
      unique (company_id, id),
      foreign key (company_id, quote_id) references public.quotes (company_id, id) on delete cascade
    );
    create index quote_lines_quote_idx on public.quote_lines (company_id, quote_id);`
    expect(checkTenancy('x.sql', sql, tenant)).toEqual([])
  })

  it('exige unique (company_id, id), también si llega por alter table', () => {
    const sin = `create table t (id uuid primary key, company_id uuid not null);`
    expect(checkTenancy('x.sql', sin, tenant)[0]).toContain('no declara unique')
    const conAlter = `${sin}\nalter table public.t add constraint t_cid unique (company_id, id);`
    expect(checkTenancy('x.sql', conAlter, tenant)).toEqual([])
  })

  it('acepta la convención del repo: (id, organization_id, company_id)', () => {
    const sql = `create table l (
      id uuid primary key, organization_id uuid not null, company_id uuid not null, quote_id uuid not null,
      constraint l_tenant_key unique (id, organization_id, company_id),
      constraint l_quote_fk foreign key (quote_id, organization_id, company_id)
        references public.quotes (id, organization_id, company_id) on delete cascade
    );`
    expect(checkTenancy('x.sql', sql, tenant)).toEqual([])
  })

  it('rechaza una referencia simple a otra tabla de negocio', () => {
    const sql = `create table l (id uuid primary key, company_id uuid not null, quote_id uuid references quotes(id), unique (company_id, id));`
    expect(checkTenancy('x.sql', sql, tenant)).toEqual([expect.stringContaining('referencia quotes sin la compañía')])
  })

  it('una referencia a algo que no es de negocio (auth.users) no cuenta', () => {
    const sql = `create table l (id uuid primary key, company_id uuid not null, created_by uuid references auth.users(id), unique (company_id, id));`
    expect(checkTenancy('x.sql', sql, tenant)).toEqual([])
  })

  it('un índice de negocio empieza por la compañía (D-03)', () => {
    expect(checkTenancy('x.sql', 'create index q_idx on public.quotes (created_at);', tenant)[0]).toContain('D-03')
    expect(checkTenancy('x.sql', 'create index if not exists q_idx on quotes using btree (organization_id, created_at);', tenant)).toEqual([])
  })

  it('no mira migraciones anteriores al corte (D-16: no se editan)', () => {
    const vieja = { name: '20260101000000_create_t.sql', sql: 'create table t (id uuid, company_id uuid);' }
    const nueva = { name: `${CUTOFF.slice(0, 8)}120000_create_u.sql`, sql: 'create table u (id uuid, company_id uuid);' }
    expect(checkAll([vieja])).toEqual([])
    expect(checkAll([vieja, nueva])).toHaveLength(1)
  })
})
