# ADR 024 — Deuda gradual: trinquetes en lugar de reescrituras

- **Fecha**: 2026-12-10
- **Fase**: lineamientos EBIM-LT v1.3, fase 5 (deuda gradual)
- **Estado**: propuesto (lo aprueba liderazgo técnico, EBIM-ARQ-001 §1)
- **Reglas**: EBIM-STD-FE-001 · F-03, F-10, F-11; EBIM-STD-DB-001 · D-02, D-03; stack objetivo de EBIM-ARQ-001.
- **Revisión**: 2027-03-09.

---

## Decisión

La deuda que el compendio señala en eCommerce no se paga con una reescritura:
se **congela** con un chequeo automático que impide empeorarla y se paga al
tocar cada área. Cada trinquete vive en CI.

## F-03 / F-11 — tamaño de archivos

- Límite: componentes `.tsx` 800 líneas, módulos `.ts` 400. Exentos: los
  diccionarios de i18n y los tipos generados.
- Los 52 que hoy los pasan están en `src/size-baseline.json` con su tamaño.
  `src/architecture.test.ts` falla si entra uno nuevo por encima, si uno de la
  lista crece más de 50 líneas (margen para arreglos; una función nueva obliga a
  partir) o si la lista guarda uno que ya cumple.
- Tras partir un archivo: `node scripts/size-baseline.mjs`. El script nunca sube
  un número ya registrado.
- Primer pago: `features/trade/api.ts` (447 → 383) salió de la lista.

## D-02 / D-03 — tenencia en migraciones nuevas

`npm run check:migrations` corre también `scripts/check-migration-tenancy.mjs`.
Desde la versión `20261211000000`:

- toda tabla con `company_id` declara una clave única con `id` y `company_id`
  (convención del repo: `unique (id, organization_id, company_id)`);
- toda referencia a otra tabla de negocio incluye `company_id`
  (`foreign key (x_id, organization_id, company_id) references t (id, organization_id, company_id)`);
- todo índice sobre una tabla de negocio empieza por `company_id` u `organization_id`.

Las migraciones anteriores no se tocan (D-16). Pasado sobre el último mes, el
chequeo habría marcado 27 casos reales (tablas hoja sin la clave única,
referencias simples a `stores`/`store_products`, índices por `order_id`). Si una
tabla nueva necesita referenciar a un padre que aún no tiene la clave única, se
agrega en la misma migración: así se paga «al tocar».

## F-10 — totales de cotización en la base

Migración `20261210190000_compute_quote_totals_in_db.sql`: la base rellena el
total de línea y su impuesto cuando no vienen, mantiene la cabecera igual a la
suma de líneas en la misma transacción, y expone `quote_item_add` (el tenant
sale de la cotización) y `quote_item_reprice`. El backoffice dejó de calcular y
guardar totales. **El frontend depende de la migración**: hay que aplicarla en
QAS antes de que ese frontend se use contra QAS.

## Stack objetivo — React 19, MUI 9, Vite 8, React Router 7

Es un proyecto aparte, no un commit de `dev`.

### Sondeo medido (2026-12-10, worktree desechable)

Versiones: React 19.3, MUI 9.6, React Router 7.18, Vite 8.4, `@vitejs/plugin-react` 6.3,
Vitest 5.1, `react-leaflet` 5.0.

- **Node**: la pila nueva exige Node ≥ 22.13 (`eslint-visitor-keys` 5); `.nvmrc`/`engines` dicen
  22.12 y el repo tiene `engine-strict`. Primer paso: subir Node en `.nvmrc`, CI y Amplify.
- **Build**: verde sin tocar código (2,8 s con Vite 8 frente a ~44 s con Vite 6).
- **Typecheck**: 211 errores en 90 archivos. 78 son «No overload matches this call» y 118 de
  asignación de props: casi todos `inputProps`/`InputProps`/`SelectProps`, que MUI 9 eliminó a
  favor de `slotProps`. Es trabajo mecánico. Además, 2 imports de `vitest/environments`
  (Vitest 5) y un tipo de `Autocomplete`.
- No se corrieron las pruebas ni el lint: son el paso siguiente del proyecto.

### Plan de subida

1. Node 22.13+ en `.nvmrc`, `engines`, CI y Amplify. Rama propia desde `dev`, sin mezclar con funcionalidad.
2. En este orden, cada paso con typecheck, lint, pruebas y build verdes antes del siguiente:
   Vite 8 + `@vitejs/plugin-react` + Vitest → React 19 + tipos + Testing Library →
   React Router 7 (los future flags de v6 ya avisan en las pruebas) → MUI 9 + iconos → `react-leaflet` 5.
3. E2E de los flujos críticos (login, catálogo, checkout, pedido) en QAS antes de unir.
