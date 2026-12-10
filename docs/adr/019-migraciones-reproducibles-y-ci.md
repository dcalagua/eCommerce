# ADR 019 — Migraciones reproducibles desde cero y CI mínimo

- **Fecha**: 2026-12-10
- **Fase**: lineamientos EBIM-LT v1.3, fase 2 (compuertas de calidad)
- **Estado**: aceptado (pendiente de aprobación de liderazgo técnico, como pide EBIM-ARQ-001 §1)
- **Contexto normativo**: EBIM-ARQ-001 · T-10 (CI mínimo); EBIM-STD-DB-001 · D-15 (nombres de
  migración), D-16 (no editar una migración aplicada); EBIM-STD-FE-001 · F-02 (tipos generados y
  verificados en CI).

---

## Contexto

Para que CI compruebe que `src/shared/lib/database.types.ts` está al día, hay que construir la base
desde las migraciones del repo (`supabase db start`). Al intentarlo, el 2026-12-10, **las migraciones
no se podían aplicar desde cero**, y por lo tanto tampoco se podía crear ningún ambiente nuevo
(DEV, DEMO, PRD) desde el repo:

1. `20260827090600_storage_buckets.sql` ejecuta `alter table storage.objects enable row level
   security`. En las imágenes actuales de Postgres de Supabase (15.8.x) el rol que aplica las
   migraciones ya no es dueño de `storage.objects` y la sentencia falla con `42501 must be owner`.
   La tabla trae RLS activada de fábrica, así que la sentencia nunca hizo nada útil.
2. Dos migraciones compartían la versión `20261118120000` (`credit_followups` y
   `mis_cupones_consumidor`). La CLI registra cada versión en `supabase_migrations.schema_migrations`
   con clave primaria, y la segunda falla con `23505 duplicate key`.

Corregidos esos dos puntos, las 319 migraciones y el seed se aplican sin errores (medido en local
con la CLI 2.115.0).

Dato de QAS (consulta de solo lectura, 2026-12-10): `schema_migrations` registra **233** versiones,
la última `20261116110000`. Todo lo posterior se aplicó con SQL directo, sin registro. Ninguna de
las dos `20261118120000` figura en el historial de QAS.

## Decisiones

1. **Excepción a D-16 en `20260827090600_storage_buckets.sql`.** La sentencia pasa a un bloque
   condicional que solo activa RLS si faltara. En QAS no cambia nada (la migración está registrada y
   la CLI no compara contenido); en una base nueva deja de fallar. Es la única edición, y está
   comentada en el propio archivo.
2. **Excepción a D-15 (no renombrar): `20261118120000_mis_cupones_consumidor.sql` pasa a
   `20261118120001_…`.** Conserva el orden de aplicación (iba segunda por orden alfabético). D-15
   prohíbe renombrar para no romper el historial; aquí no hay historial que romper, porque QAS nunca
   registró esa versión.
3. **`20260902240000_catalog_discounted_filter.sql` (hora 24) se queda como está.** Sí está
   registrada en QAS y no impide aplicar nada. Es la única excepción nominal de
   `scripts/check-migration-names.mjs`.
4. **CLI de Supabase fijada para generar tipos** (`SUPABASE_CLI_VERSION` en
   `scripts/gen-db-types.mjs`, hoy 3.6.0) y archivo guardado con formato estable (impreso por el
   compilador de TypeScript, una propiedad por línea). Cada versión de la CLI escribe distinto; sin
   esto, el chequeo de CI dependería de la máquina. La comparación (`npm run db:types -- --check`)
   ignora formato, comentarios y `__InternalSupabase`, que depende de la versión de PostgREST.
5. **Los tipos se generan desde las migraciones del repo, no desde QAS.** QAS lleva cambios
   aplicados fuera del historial; el repo es la fuente de verdad. El archivo regenerado agrega las
   tablas creadas desde la última regeneración (2026-11-19), por ejemplo `ai_action_proposals`.

## Alternativas descartadas

- **Dejar las migraciones como están y que CI genere tipos contra QAS.** Exige un secreto de QAS en
  GitHub y no detecta que un ambiente nuevo no se puede construir.
- **Comparar el texto exacto de los tipos.** Falla con cualquier cambio de versión de la CLI aunque el
  esquema sea idéntico.

## Pendiente

- Registrar en QAS las 86 migraciones aplicadas sin historial (`supabase migration repair`). Es una
  escritura en QAS: requiere orden del operador.
- Revisar esta decisión en la revisión trimestral de los lineamientos (marzo de 2027).
