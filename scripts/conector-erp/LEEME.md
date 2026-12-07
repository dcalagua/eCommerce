# Conector ERP ↔ tienda

Lleva productos, stock y precios del sistema del comercio a su tienda, y trae los pedidos.
Corre en una PC del comercio y solo hace conexiones de salida: no hay que abrir nada a internet.

## Instalar

1. Instala Node 20 o superior y copia esta carpeta, por ejemplo en `C:\conector`.
2. En el panel de la tienda, **Integraciones**, crea una credencial de API.
3. Define estas variables de entorno de Windows:

| Variable | Valor |
|---|---|
| `ECOMMERCE_API_URL` | Dirección de la API que muestra el panel |
| `ECOMMERCE_CLIENT_ID` | Identificador de la credencial |
| `ECOMMERCE_CLIENT_SECRET` | Secreto de la credencial. No lo guardes en un archivo |
| `ECOMMERCE_STORE` | Código de la tienda, por ejemplo `jch-llantas` |

## Archivos que lee, en `entrada`

| Archivo | Columnas obligatorias | Columnas opcionales |
|---|---|---|
| `productos*.csv` | `sku` | `nombre`, `descripcion`, `marca`, `familia`, `peso_kg`, `stock`, `precio`, `categoria`, `publicado`, `attr_<código>` |
| `stock*.csv` | `sku`, `almacen`, `stock` | |
| `precios-<lista>*.csv` | `sku`, `precio` | `cantidad_minima` |

Una celda vacía no cambia nada en la tienda. Los pedidos nuevos aparecen en `salida`.

## Usar

```
node conector.mjs --simular --carpeta C:\conector
node conector.mjs --carpeta C:\conector
```

El primer comando revisa los archivos sin enviar nada. Cuando salga bien, programa el segundo en el
Programador de tareas de Windows, por ejemplo cada 15 minutos.
