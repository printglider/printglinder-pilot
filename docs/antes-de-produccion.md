# Antes de producción

Lo que hay que hacer antes del primer despliegue real en AWS. La API **se niega a arrancar** en producción con cualquiera de los proveedores falsos (`env.ts`), así que los dos primeros puntos son obligatorios.

Al desplegar, revisar esta lista junto con los Pendientes de cada archivo de `docs/decisiones/`.

## Bloquean el arranque

| Qué | Dónde | Decisión |
|---|---|---|
| **Login del admin con Clerk:** adaptador de `AdminIdentityVerifier` que verifique el JWT de Clerk; `ADMIN_AUTH_PROVIDER=clerk`; claves en Secrets Manager. En la web, `ClerkAuthProvider` y `<SignIn />` en `src/lib/auth` y `NEXT_PUBLIC_ADMIN_AUTH_PROVIDER=clerk` | `modules/admin`, `apps/admin` | D-111, D-137 |
| **Proveedor de pago real (Square o Stripe):** adaptador de `PaymentGateway` con `authorize`, `capture`, `void`, `lookup` y `parseWebhook`; OAuth de cada tienda | `modules/payments` | D-099, D-107 |
| `SALES_TAX_BPS` fijado a propósito (y la regla fiscal real de Florida) | `config/env.ts` | D-063 |
| `AGENT_WS_URL` con `wss://` | `config/env.ts` | D-091 |
| `CHECKOUT_BASE_URL` con el dominio definitivo del checkout y `https://`: va dentro de cada QR impreso | `config/env.ts` | D-119 |
## Infraestructura (arquitecto)

| Qué | Decisión |
|---|---|
| Imágenes Docker de producción de la API y del worker (sin dependencias de desarrollo, usuario sin privilegios) | D-075, D-087 |
| Roles de base de datos: `selfprint_app` (con RLS) y `selfprint_system` (BYPASSRLS), con su propia URL cada uno | D-090 |
| ALB con WebSocket y *idle timeout* mayor que el heartbeat | `gateway-conector.md` |
| Rol IAM del worker (leer `quarantine`, escribir `clean`) y sin salida a internet | `doc-worker.md` |
| Rol IAM de la API: escribir en `clean` solo en `tenants/*/orders/*/document.pdf`, para la página de prueba | D-149 |
| Alarma de CloudWatch sobre el `warn` "needs a person" del informe horario | D-108 |
| Buckets S3 con lifecycle y CORS del dominio real | D-074 |

## Seguridad y operación

| Qué | Decisión |
|---|---|
| Límite de intentos en `/q/:token` y `/agent/v1/pair` | `api.md`, `gateway-conector.md` |
| Logs estructurados con request id | `api.md` |
| Crear la tienda piloto y su `OWNER` con un script de plataforma: el admin no crea tiendas | D-116 |
| Invitar a los empleados de la tienda piloto (usuarios y membresías) | D-112 |
| CI en GitHub Actions antes del primer despliegue | `proyecto.md` |
| Admin en Vercel: `NEXT_PUBLIC_API_URL` de cada entorno, su dominio en el CORS de la API, CSP completa y `Strict-Transport-Security` | D-070, D-145 |
