# Previsión semanal de ventas (piloto)

Estima cuántas unidades venderá cada producto en los próximos 7 días y las compara con la existencia.
Se ve en **Planificación → Previsión**. Estado: **demo en QAS** con una
tienda de datos sintéticos (`prevision-demo`); ninguna tienda con ventas propias la usa.

## Veredicto (2026-12-07): recopilar más datos

La fuente del piloto es la **referencia** (promedio de 4 semanas). El candidato todavía no se ha medido con ventas
reales, y el proceso no permite promoverlo con datos sintéticos.

## Demo en QAS (desde 2026-12-07)

- Tienda **Demo Previsión (datos sintéticos)**, `prevision-demo`, en borrador, con organización propia. Entra
  `owner@prevision.demo`; la contraseña no está en el repositorio.
- 308 pedidos sintéticos. Se cargan sin disparadores dentro de una transacción para que no salgan avisos, correos ni
  eventos al ERP. Comprobado: los contadores de QAS no cambiaron.
- **La previsión vence a los 7 días.** Antes de cada demo, desde la raíz y con `.env`:

```bash
npm run -s prevision -- generar --tienda prevision-demo --qas              # simulación
npm run -s prevision -- generar --tienda prevision-demo --qas --escribir
```

Las ventas sintéticas terminan el 7 de diciembre de 2026. Si pasan más de una o dos semanas, la estimación cae sola
y habrá que cargar una muestra nueva (borrando antes la anterior: sus identificadores son fijos).

`--qas` solo acepta `prevision-demo`; con cualquier otra tienda el proceso se niega.

### Velocidad

`20261207220000_demand_forecasts_rls_rapida.sql` está aplicada en QAS desde el 2026-12-07: leer previsiones ya no
comprueba el permiso de escritura en cada fila. Los permisos no cambian. En QAS, con la tienda demo, la consulta
principal bajó de 319 a 52 ms. Con más productos solo se ha medido en local, con 4 semanas guardadas: 300 productos, de
6,6 s a 0,08 s; 1.000, de 20 s a 0,09 s; 3.000, de 68 s a 0,13 s.

## Medición en QAS: miquimica (2026-12-07, solo lectura)

**No se puede evaluar: 0 de 448 productos cumplen las reglas y no hay ningún corte que medir.** Hay 74 pedidos desde el
10 de julio (72 sin cancelar, ninguno después del 23 de noviembre). Al menos 41 de esos 72 llevan correo de demo o
prueba. El producto simple con más movimiento tiene 10 pedidos. No se bajaron los umbrales para forzar un resultado.

## Resultado del backtesting — DATOS SINTÉTICOS

16 cortes semanales, 31 productos, 393 casos. Solo prueba que el flujo funciona: la muestra la generamos nosotros,
con tendencias y quiebres que favorecen a un modelo que los corrige.

| | Error medio | Error / venta | Sesgo |
|---|---|---|---|
| `weekly_avg4_v1` (referencia) | 5,33 u | 20,6 % | −6,7 % |
| `weekly_holt_v1` (candidato) | 4,67 u | 18,1 % | −0,3 % |

El candidato gana 14 de 16 cortes. Quedan fuera 103 casos con días sin existencia: ahí la venta no mide la demanda.
Como suelen ser semanas fuertes, el sesgo medido puede salir algo distinto del real.

| Alertas de quiebre | Detectados | Falsas | Perdidos | Aviso |
|---|---|---|---|---|
| Referencia, a 7 días | 69 de 90 | 34 | 21 | 2,0 días |
| Candidato, a 7 días | 78 de 90 | 39 | 12 | 2,3 días |
| Inventario (< 14 días), a 7 días | 90 de 90 | 149 | 0 | 2,6 días |
| Inventario (< 14 días), a 14 días | 137 de 163 | 89 | 26 | 4,8 días |

La previsión da menos falsas alertas, pero deja escapar quiebres que la regla de Inventario sí ve. **Es un
complemento, no un reemplazo.** Por eso la pantalla enseña también la cobertura actual.

## Cómo se decide

El candidato pasa a ser la fuente solo con datos reales y si cumple todo (constantes en `scripts/prevision/nucleo.ts`):
error al menos 5 % menor, gana 2 de cada 3 cortes, sesgo no más de 2 puntos peor, y mínimo 8 cortes y 20 productos.

- **Referencia:** venta de los últimos 28 días entre 4.
- **Candidato:** Holt amortiguado por semanas; ignora o corrige las semanas con quiebre. Los parámetros se eligen en
  cada corte solo con el pasado.
- **LightGBM:** no se incorporó. Sin datos reales no hay volumen que lo justifique y añadiría Python al repositorio.

## Reglas de los datos

- **Unidad base:** `order_items.base_quantity`, que ya trae la conversión. Las devoluciones sí se convierten.
- **Venta:** pedidos no cancelados, como en Inventario. Incluye pendientes y reembolsados; las devoluciones se informan,
  no se restan.
- **Corte:** un pedido cancelado después del corte todavía contaba ese día (`orders.cancelled_at`).
- **Día en UTC**, igual que el Análisis IA. En Lima el «hoy» de la previsión cambia a las 7 p. m.
- **Entran:** productos simples publicados en la tienda, con 8 semanas de historia y venta en 4 de las últimas 8.
- **No entran:** kits, componentes de kit y variantes. Con almacén compartido no se juzga la existencia.
- **Quiebre histórico:** se reconstruye de `inventory_movements` solo si el libro cuadra con la existencia actual.

## Estados en pantalla

- **Por revisar:** lo disponible (menos el colchón) no cubre lo que queda de la semana.
- **Datos insuficientes:** con su motivo (sin historial, sin existencia, existencia caducada, almacén compartido,
  previsión vencida, componente de kit).
- **Alcanza.**

## Reproducir en local

1. Copiar un `config.toml` a una carpeta temporal con `project_id` y puertos propios, y `supabase start`. El hook de
   acceso es `pg-functions://postgres/ebim/demo_access_token_hook`.
2. Aplicar `supabase/migrations/*.sql` con `docker exec -i <contenedor> psql`, omitiendo las líneas
   `alter table storage.objects … row level security`.
3. Crear un usuario por la API de Auth, con `app_metadata` `ebim_demo: true`, `org_id`, `companies`, `active_company` y
   `apps`; llamar a `public.bootstrap_tenant` con su id y activar `ecommerce.planning.demand` en `tenant_entitlements`.
4. Con `PREVISION_SUPABASE_URL` y `PREVISION_SERVICE_KEY` de esa pila (`supabase status -o env`):

```bash
npm run -s prevision -- muestra --tienda <slug> > muestra.sql          # y cargarla con psql
npm run -s prevision -- diagnostico --tienda <slug>
npm run -s prevision -- evaluar --tienda <slug>
npm run -s prevision -- generar --tienda <slug>                        # simulación
npm run -s prevision -- generar --tienda <slug> --escribir
```

5. `VITE_SUPABASE_URL=… VITE_SUPABASE_PUBLISHABLE_KEY=… npx vite --port 5179` y abrir `/app/planning#prevision`.

Sin `--qas`, el proceso **no lee `.env`** y rechaza cualquier servidor que no sea localhost.

## Siguiente paso: medir con datos reales

No requiere aplicar nada en QAS:

1. `npm run -s prevision -- sql --id <uuid de la tienda>` imprime una consulta de **solo lectura** y sin datos personales.
2. Ejecutarla donde se autorice y guardar el JSON.
3. `npm run -s prevision -- evaluar --archivo datos.json --origen real`.

## Pendiente antes de un piloto con ventas reales

- Conseguir ventas reales por producto y día (ERP del cliente o una tienda en producción): miquimica en QAS no sirve.
- Activar la corrida automática de los lunes: está preparada y sin conectar ([PREVISION_RENDER.md](PREVISION_RENDER.md)).
- `demand_forecasts_product_fk` no exige que el producto sea de la misma sociedad. El proceso lo valida, pero un
  administrador que escriba la tabla directamente podría cruzarlo. Es anterior al piloto.
