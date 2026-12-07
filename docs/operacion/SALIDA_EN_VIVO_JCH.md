# Salida en vivo de JCH Llantas

En QAS ya están la base (paso 1) y las funciones (paso 2.1) desde el 2026-12-07. Lo demás está pendiente.
En otro ambiente el orden importa: la base va antes que la aplicación.

## 1. Base de datos

Aplicar en orden, comparando antes las funciones compartidas con las del ambiente:

| Migración | Qué trae |
|---|---|
| `20261207110000_delivery_districts` | Envío por distrito, días hábiles y agencia |
| `20261207125000_vehicle_fitments` | Buscador por vehículo |
| `20261207130000_delivery_photo` | Foto de entrega |
| `20261207140000_catalog_search_scale` | Buscador para 10 000 productos |
| `20261207150000_marketing` | Boletín, campañas y píxeles |
| `20261207160000_store_domain` | Dominio propio |
| `20261207170000_manual_tracking` | Guía de courier escrita a mano |

## 2. Funciones y aplicación

1. Desplegar `checkout` y `create-order` (agencia) y `notifications-dispatch` (correos de marketing).
2. Desplegar la aplicación. Para usar píxeles, compilar con `VITE_STOREFRONT_PIXELS=true`.

## 3. Datos de la demo

1. Importar `jch/vehiculos-demo.xlsx` en **Catálogo avanzado → Vehículos**. Las medidas no están comprobadas:
   JCH debe revisarlas antes de abrir al público.
2. Ejecutar `jch/reparto-demo.sql`. Las tarifas son de ejemplo.
3. Poner el peso de cada llanta, o el costo por kilo saldrá en cero.

## 4. Dominio propio

1. En Amplify, agregar el dominio y crear en el DNS los registros que indique.
2. Escribir el dominio en **Tiendas**.
3. Comprobar que el dominio es de JCH. Solo entonces, desde el servidor, poner `custom_domain_status = 'verified'`
   y `custom_domain_verified_at = now()` en `store_settings`. El comercio no puede hacerlo.
4. Agregar el dominio a las URL permitidas de Supabase Auth.

Los enlaces de los correos siguen usando la dirección general de la plataforma.

## 5. Firewall y bots

Activar AWS WAF en la aplicación de Amplify, con las reglas administradas comunes y la de IP de mala reputación,
y un límite por IP. Empezar contando sin bloquear durante dos días y revisar antes de bloquear. Tiene costo mensual.
WAF protege la web, no la API de Supabase: esa la cuidan los límites por tienda que ya tiene la base.

## 6. Pagos

1. Probar una compra completa con las llaves de prueba de Culqi.
2. Cargar las llaves reales en **Pagos** y hacer una compra pequeña con su devolución.

## 7. Integración con su sistema

Seguir `scripts/conector-erp/LEEME.md`. JCH debe decir qué archivos puede exportar su sistema.

## Lo que falta de terceros

| Qué | Quién |
|---|---|
| Llaves de Culqi, tarifas de envío y pesos | JCH |
| Acceso al dominio y a las cuentas de Meta y Google | JCH |
| Qué exporta su sistema | JCH |
| Qué courier usarán | JCH |
| Canal de WhatsApp (mensaje `ecommerce-002`) | Plataforma EBIM |
