# ADR 021 — Pruebas de base de datos con Vitest + PGlite en lugar de pgTAP

- **Fecha**: 2026-12-10
- **Fase**: lineamientos EBIM-LT v1.3, fase 3 (excepciones documentadas)
- **Estado**: propuesto (lo aprueba liderazgo técnico, EBIM-ARQ-001 §1)
- **Regla que exceptúa**: EBIM-STD-DB-001 · D-22 (pgTAP con dos tenants, corrido con
  `supabase test db`). D-23 (chequeo de catálogo) se cumple con la misma herramienta.
- **Revisión**: 2027-03-09.

---

## Contexto

D-22 pide que cada tabla nueva traiga una prueba pgTAP donde el usuario de la compañía A no ve, no
inserta y no actualiza filas de la compañía B, y que se corra con `supabase test db` en CI.

eCommerce prueba lo mismo con otra herramienta desde el principio:

- `supabase/tests/harness.ts` crea una base **PGlite** (0.5.8, Postgres 18 en proceso), recrea los roles de
  Supabase (`anon`, `authenticated`, `service_role` con `bypassrls`), `auth.uid()` y `auth.jwt()`
  leyendo `request.jwt.claims`, y aplica **todas** las migraciones del repo en orden.
- `asRole()` y `takeOverSessionAs()` ejecutan las consultas como un rol y con unos claims concretos:
  el mismo mecanismo que usa PostgREST, así que las políticas RLS se evalúan de verdad.
- Hay 218 archivos de prueba en `supabase/tests`; una búsqueda por texto encuentra casos de aislamiento entre tenants en unos 109 (cifra aproximada).
- `schema-invariants.test.ts` ya hace el chequeo de catálogo de D-23: falla si alguna tabla de
  `public` no tiene RLS activada **y forzada**, o si no tiene políticas.
- Existen 3 pruebas pgTAP (`supabase/tests/database/*.test.sql`) de los esquemas de plataforma.

## Decisión

1. **Se mantiene Vitest + PGlite** como herramienta de pruebas de base de eCommerce. Cubre lo que
   pide D-22 (A no ve, no inserta y no actualiza en B) y corre en CI sin Docker ni base remota, en el
   mismo `npm test` que el resto.
2. **La regla de D-22 se aplica igual, con esta herramienta**: toda tabla nueva trae su prueba de
   aislamiento con dos sociedades en `supabase/tests/`, en la misma entrega.
3. **Las 3 pruebas pgTAP existentes se conservan**; no se escriben nuevas. Hoy no corren en CI:
   sumarlas al job `tipos-bd` (`supabase test db`) queda pendiente, tras comprobar que pasan.
4. **D-23 queda cubierto** por `schema-invariants.test.ts` y no se duplica en SQL.

## Riesgos y cómo se cubren

- **PGlite no es el Postgres de Supabase**: versión distinta (18 frente a 15) y sin los esquemas
  reales de `auth` y `storage` (el harness los simula). **Compensación**: desde el ADR 019, el CI
  aplica también todas las migraciones sobre el Postgres real de Supabase (`supabase db start`, job
  `tipos-bd`); lo que PGlite acepte y Supabase no, falla ahí.
- **Duración**: la suite completa tarda unos 15 minutos en una máquina de desarrollo.

## Alternativas descartadas

- **Reescribir las pruebas de aislamiento en pgTAP.** Duplicaría cientos de casos que ya existen, sin
  ganar cobertura, y obligaría a correr Docker en cada prueba local.
