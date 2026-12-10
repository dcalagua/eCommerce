# ADR 020 — Flujo de trabajo en `dev` y un solo ambiente (QAS)

- **Fecha**: 2026-12-10
- **Fase**: lineamientos EBIM-LT v1.3, fase 3 (excepciones documentadas)
- **Estado**: propuesto (lo aprueba liderazgo técnico, EBIM-ARQ-001 §1)
- **Reglas que exceptúa**: EBIM-ARQ-001 · T-09 (una rama por cambio, PR siempre) y T-11 (cuatro
  ambientes con nombre fijo; nunca `link` contra Supabase remoto desde una máquina).
- **Revisión**: 2027-03-09, o antes si se crea la base DEV.

---

## Contexto

Así se trabaja hoy, por decisión del operador (`CLAUDE.md` del repo):

- **Ramas.** Todo se commitea en `dev`, en local. Se sube a `origin/dev` solo con orden explícita del
  operador, y `dev` pasa a `qas` también solo con su orden. No hay ramas `feature/*` ni PR.
- **Ambientes.** Existe un único proyecto Supabase (`ehxlxbhtlmfgneiagdcj`, que la CLI etiqueta
  «production») y hace de QAS. Amplify publica la rama `qas` en el sitio de QAS. No hay DEV, DEMO ni
  PRD.
- **Máquina local.** El `.env` local apunta a ese proyecto, y la CLI está enlazada a él
  (`supabase/.temp/project-ref`): aplicar una migración «en desarrollo» es aplicarla en QAS.

Las dos reglas buscan lo mismo: que nada llegue a un ambiente compartido sin revisión y sin CI, y que
un error en una máquina no toque datos de otros.

## Decisión

Se mantiene el flujo actual como **excepción temporal**, con estas compensaciones:

1. **Ninguna escritura en QAS sin orden explícita del operador**, caso por caso (migraciones,
   despliegues de funciones, secretos, push a `dev` o `qas`). Una orden no se extiende a la siguiente.
2. **CI en cada push a `dev`, `qas` y `main`** (`.github/workflows/ci.yml`, ADR 019). Sustituye
   parcialmente a la revisión por PR: el código que llega a `origin` pasa las mismas compuertas que
   exige T-10.
3. **Lecturas de QAS en modo solo lectura** (`supabase db query --read-only`) cuando basta con leer.
4. **Nada de `supabase db reset` ni `db push` contra QAS** desde una máquina: las migraciones se aplican
   una por una, con orden, y se verifica el resultado.
5. **Commits convencionales en español** (`feat:`, `fix:`, `docs:`…), como pide T-09.

## Plan de salida

La excepción se cierra en este orden:

1. **Base DEV propia.** Ya es posible: desde el ADR 019, las migraciones se aplican en limpio. Al
   crearla, el `.env` local deja de apuntar a QAS.
2. **Historial de QAS al día** (`supabase migration repair` de las 86 migraciones aplicadas sin
   registro), para que `db push` sea seguro desde CI.
3. **Ramas `feature/*` con PR hacia `dev`** y aplicación de migraciones a QAS desde CI, no desde una
   máquina.
4. DEMO y PRD cuando exista el primer cliente en producción.

## Alternativas descartadas

- **Adoptar ahora ramas y PR sin base DEV.** El PR no protege nada si la migración ya se aplicó en QAS
  para poder probarla.
- **Crear DEV antes de tener migraciones reproducibles.** No era posible hasta el ADR 019.
