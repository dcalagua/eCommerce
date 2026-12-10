# ADR 022 — Tablas de negocio en `public` y funciones internas en `ebim`

- **Fecha**: 2026-12-10
- **Fase**: lineamientos EBIM-LT v1.3, fase 3 (excepciones documentadas)
- **Estado**: propuesto (lo aprueba liderazgo técnico, EBIM-ARQ-001 §1)
- **Regla de la que se desvía**: EBIM-STD-DB-001 · D-08 (recomendado: tablas de negocio en un esquema
  propio de la app, funciones internas en `private`, `public` no como cajón de todo). Una
  recomendación admite desvío con la razón escrita; esta es esa razón.
- **Revisión**: 2027-03-09.

---

## Contexto

Conteo en las migraciones (2026-12-10):

| Esquema | Tablas | Funciones | Expuesto por la API |
|---|---|---|---|
| `public` | 184 | 469 | Sí (`[api] schemas = ["public"]`) |
| `ebim` | 3 | 553 | No |
| `platform_entitlements`, `platform_lifecycle`, `platform_provisioning`, `platform_usage` | 16 | 30 | No |

- `ebim` ya cumple el papel de `private`: guardas de RLS, ayudantes `SECURITY DEFINER`, triggers
  (`ebim.set_updated_at()`) y funciones de servidor. No está en la lista de esquemas de la API.
- Los contratos con la plataforma (entitlements, ciclo de vida, aprovisionamiento, uso) ya viven en
  esquemas propios y cerrados.
- En `public` quedan las tablas de negocio y las RPC que el frontend llama: se exponen porque el
  frontend las usa por PostgREST con RLS.

## Decisión

1. **Las tablas de negocio siguen en `public`.** Moverlas a un esquema `app` exige reescribir 184
   tablas, cientos de políticas y funciones, los tipos generados y todas las llamadas del frontend,
   y obliga a una migración expandir-contraer en QAS (D-16). El beneficio, no exponer de más, ya lo
   da RLS forzada y default deny en toda tabla (verificado por `schema-invariants.test.ts`).
2. **`ebim` es el esquema privado de eCommerce.** Las funciones internas nuevas van ahí, no en
   `public`. En `public` solo van las RPC que el frontend o PostgREST necesitan llamar.
3. **Los módulos de plataforma nuevos** siguen el patrón actual: esquema propio y cerrado.
4. **No se crea un esquema `private`** con ese nombre: duplicaría el papel de `ebim`.

## Alternativas descartadas

- **Mover todo a `app` de una vez.** Costo alto y riesgo de corte en QAS sin ganancia de seguridad
  medible.
- **Mover tabla por tabla al tocarlas.** Dejaría el modelo repartido entre dos esquemas durante años.
