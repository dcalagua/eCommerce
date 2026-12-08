# Previsión semanal programada en Render

Cada lunes a las 2:00 a. m. de Perú, un Cron Job calcula la venta de los próximos 7 días y la guarda para
**Planificación → Previsión**. Qué calcula y con qué reglas: [PREVISION_SEMANAL.md](PREVISION_SEMANAL.md).

**Estado (2026-12-08): conectado a QAS en simulación** con `prevision-demo`. Pasos 1 a 4 hechos; probado desde un equipo
local, sin cambiar previsiones. Render sin crear: **el cron no está activo.**

## Cómo funciona

```
Render (jobs/prevision, Python)  ──clave de UNA tienda──►  Edge Function weekly-forecast  ──►  Postgres
```

- El proceso **no tiene acceso a la base ni `service_role`**. Su clave solo permite cinco acciones: comprobar, abrir,
  leer las ventas, guardar y anotar un fallo. La tienda y la sociedad salen de la clave; si el cuerpo las nombra, se rechaza.
- No se usó un usuario de Postgres propio: en Supabase cualquier usuario hereda acceso a la cola de peticiones internas
  (`net`), que no se puede quitar.
- Sin dependencias: solo Python 3.13.

## Comandos

Desde `jobs/prevision`:

```bash
python ejecutar.py --simular     # calcula y registra; no cambia ninguna previsión
python ejecutar.py --publicar    # además la guarda
python -m unittest discover -s tests -t .
```

Salida: `0` bien · `1` falló · `2` falta configuración. Publicar exige **las dos cosas**: `--publicar` y que la tienda
esté en modo `publish` en la base.

## Configuración en Render

| | |
|---|---|
| Tipo | Cron Job, Python |
| Root Directory | `jobs/prevision` |
| Branch | `qas` |
| Schedule | `0 7 * * 1` (UTC) |
| Build Command | `python -m unittest discover -s tests -t .` |
| Start Command | `python ejecutar.py --simular` al conectar; `python ejecutar.py --publicar` al activar |

Es lo mismo que trae `jobs/prevision/render.yaml`. Ese archivo no está en la raíz a propósito, para que Render no lo
encuentre solo. **Crear el servicio activa el horario.**

| Variable | Qué es | ¿Secreta? |
|---|---|---|
| `PYTHON_VERSION` | `3.13.0` | No |
| `PREVISION_URL` | `https://<proyecto>.supabase.co/functions/v1/weekly-forecast` | No |
| `PREVISION_TIENDA` | El slug de la tienda. Si la clave es de otra, el proceso se niega | No |
| `PREVISION_CLAVE` | Clave de la tienda; la genera `clave.py` | **Sí** |

## Conectarlo a QAS (cada paso necesita autorización)

1. **Base.** `node scripts/aplicar-migracion.mjs supabase/migrations/20261208100000_weekly_forecast_job.sql`
2. **Edge Function.** `npx supabase functions deploy weekly-forecast --project-ref <proyecto>`
3. **Clave.** `python jobs/prevision/clave.py --tienda prevision-demo` muestra la clave una vez y el SQL que la registra.
   El SQL se ejecuta en QAS y deja la tienda en modo `simulate`. La clave vigente está en el `.env` local del operador
   (`PREVISION_CLAVE`), que git ignora; de ahí se copia a Render.
4. **Prueba desde tu equipo**, con las tres variables puestas: `python ejecutar.py --simular`.
5. **Código.** Pasar `dev` a `qas`.
6. **Render.** Crear el Cron Job con la tabla de arriba y `--simular`. Pulsar **Trigger Run** y revisar el registro.
7. **Activar.** En la base, `update public.weekly_forecast_jobs set mode = 'publish' where store_id = …;`, y en Render
   cambiar el Start Command a `--publicar`.

Las ventas de `prevision-demo` terminan el 7 de diciembre de 2026. Desde el 22 de diciembre el proceso fallará con
`VENTAS_DESACTUALIZADAS`, a propósito, hasta cargar una muestra nueva.

**Parar:** `update public.weekly_forecast_jobs set mode = 'off' …` corta el acceso al instante, sin tocar Render.
**Renovar la clave:** repetir el paso 3. La anterior deja de valer y la tienda vuelve a `simulate`.

## Qué método se usa

Cada corrida compara los dos métodos en las últimas 16 semanas. Publica el candidato solo si gana según las reglas **y**
la tienda está marcada con ventas reales (`data_origin = 'real'`, lo pone el operador; nace en `synthetic`). Si no,
publica el promedio de 4 semanas. La base rechaza el candidato con datos sintéticos aunque el proceso lo pidiera.

El método queda en `demand_forecasts.model_code` de cada cifra: `weekly_avg4_v1` o `weekly_holt_v1`.

## Registro de cada ejecución

**En Render**, un renglón JSON por paso: `inicio`, `calculo`, `reintento`, `fin` o `fallo`. **En la base**, una fila:

```sql
select started_at, mode, status, model_code, products, result, evaluation, error_code, error_message
  from public.weekly_forecast_runs
 order by started_at desc limit 10;
```

| `status` | Significa |
|---|---|
| `published` | Guardada. `result` dice cuántas filas son nuevas, cambiaron o siguen igual |
| `simulated` | Calculada sin guardar |
| `skipped` | Ya había una más reciente de la misma semana |
| `failed` | Falló; `error_code` dice por qué |
| `running` | En curso. Si pasa de una hora, la siguiente corrida la marca `ABANDONADA` |

Los fallos anteriores a abrir la ejecución (clave inválida, sin conexión, publicación no autorizada) solo salen en Render.

## Reintentos y fallos

- **No duplica.** Repetir la corrida actualiza las mismas filas. Si cambia el método en la misma semana, reemplaza.
- **No borra lo bueno.** Se guarda todo o nada; ante cualquier fallo, la previsión anterior sigue igual.
- **Se niega a publicar** sin productos que prever, o si la última venta tiene más de 14 días: el promedio caería a cero.
- Los cortes de red y errores del servidor se reintentan 4 veces. Un rechazo, no. Para repetir: **Trigger Run**.

## Comprobar el resultado en Planificación

1. Entrar como dueño de la tienda y abrir **Planificación → Previsión**.
2. «Próximos 7 días» debe empezar el lunes de la corrida.
3. Debajo aparecen el método («Promedio de 4 semanas») y «Calculado el…», con la hora de la corrida.
4. La suma de las pestañas puede ser mayor que `products`: la pantalla añade productos vendidos sin previsión.

## Al cambiar una regla del cálculo

El cálculo está en `jobs/prevision/motor.py` (proceso) y `scripts/prevision/nucleo.ts` (análisis). Se cambian los dos y
se actualiza la prueba que los mantiene iguales:

```bash
ACTUALIZAR_PARIDAD=1 npx vitest run scripts/prevision/paridad.test.ts
```
