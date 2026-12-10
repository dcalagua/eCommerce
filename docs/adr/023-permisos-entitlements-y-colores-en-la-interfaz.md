# ADR 023 — Permisos, entitlements y colores en la interfaz

- **Fecha**: 2026-12-10
- **Fase**: lineamientos EBIM-LT v1.3, fase 4 (frontend)
- **Estado**: propuesto (lo aprueba liderazgo técnico, EBIM-ARQ-001 §1)
- **Reglas**: EBIM-STD-FE-001 · F-06, F-07, F-10, F-12.
- **Revisión**: 2027-03-09.

---

## F-06 — `useCan()`

`src/features/tenant/useCan.ts` es la única forma en que un componente pregunta
«¿puede este rol hacer X?». Devuelve el `can` del `TenantProvider`, que aplica
`ROLE_PERMISSIONS` de `shared/lib/roles.ts` al rol que la base entrega con la
membresía. Las 53 pantallas que sacaban `can` de `useTenant()` pasaron a
`useCan()`, y la única que comparaba el nombre del rol (`AiAddonsPage`) pregunta
ahora por `tenant.manage`.

La interfaz es experiencia: el servidor valida lo mismo (RLS con
`ebim.has_role`, RPC, `_shared/roles.ts` en Edge Functions). Una regla de
`src/architecture.test.ts` impide volver a comparar el rol de la sesión con un
nombre de rol en un componente. Comparar el rol de una fila de datos (el miembro
listado, la cuenta B2B del comprador) no es gating y no cuenta.

## F-07 — `useEntitlement()` y suspensión

`src/features/capabilities/useEntitlement.ts` devuelve `{ enabled, loading }` a
partir del snapshot que la base resolvió con el contexto del hub
(`useCapabilities`). No hay `limit`/`used`: el contrato de plataforma no entrega
cupos por módulo; el único cupo, el de IA, se lee con `useAiEntitlement`.

**Equivalencia, no cambio de comportamiento.** F-07 pide «con `appActive=false`,
pantalla de suspensión». En eCommerce los dos casos ya están separados:

| Caso | Quién lo ordena | Qué hace la app |
|---|---|---|
| Suspensión de la cuenta (impago, manual, baja) | MasterAdmin, `lifecycle.v1` | Aviso fijo «Cuenta suspendida» en todo el backoffice (`TenantLifecycleNotice`); la base rechaza toda escritura con `TENANT_SUSPENDED`; leer y exportar siguen. |
| `app_active = false` en el hub | Hub, contrato D-14 regla 2 (2026-09-29) | Retira lo comercial (módulos vendibles) y deja lo baseline: catálogo, vitrina, checkout, pedidos. |

El contrato de plataforma está por encima del compendio, así que `app_active =
false` no bloquea la app entera. Lo que F-07 busca —avisar, no borrar, dejar
salir y exportar— lo cumple el aviso de `lifecycle.v1`.

## F-10 — un formateador de dinero

`formatMoney`, `formatMoneyRound` y `currencySymbol` en `shared/lib/format.ts`;
reglas de arquitectura contra `style: 'currency'` fuera de ese archivo y contra
símbolos de moneda cableados. Pendiente: las cotizaciones (`features/trade/api.ts`)
calculan totales e impuesto en el navegador y los guardan; debe pasar a la base.

## F-12 — colores por token

Tokens nuevos en `src/theme/tokens.css`:

- `--on-accent`: texto sobre `var(--accent)`. Para el color del tenant lo
  calcula `onAccentColor()` con la misma regla que MUI aplica a
  `primary.contrastText` (blanco si contrasta ≥ 3:1, si no tinta oscura), así
  un chip pintado a mano y un botón de MUI sobre el mismo acento coinciden.
  **Cambio visible:** sobre el verde de suite y otros acentos claros, esos chips
  pasan de blanco a tinta oscura, igual que ya se veían los botones de MUI.
- `--on-dark`: texto o píldora clara sobre superficies siempre oscuras
  (degradados de marca, velos sobre foto, `accent-deep` en modo claro).
- `--media-bg`: fondo de visor de video o foto ampliada.
- `--sidebar-active`, `--login-highlight`: los dos verdes claros que quedaban fijos.

Quedan con literal los archivos donde el color **es el dato**: isotipo
(`EbimMark`), valores por defecto que el comercio elige en el taller de diseño
(`HomeBlocks`, `LoaderSection`), miniaturas que imitan una tienda, fondos
neutros de logos y PDF, y el marcador SVG de Leaflet (cadena HTML, sin `var()`).
La lista está en la regla de arquitectura.

**Pendiente detectado:** en modo oscuro `--accent-deep` es claro, y hay textos
`--on-dark` sobre `accent-deep` (barra de anuncios, badges). Hoy la vitrina se
usa en claro; si se habilita oscuro, esos pares necesitan su propio token.
