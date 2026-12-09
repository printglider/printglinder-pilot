# Flujo completo de un pedido

Quién habla con quién, en qué orden y en qué sentido. Es la referencia para el checkout, el admin y el conector.
Cada paso indica si **ya existe** en el código o **está por hacer**.

Piezas:
- **Checkout:** web Next.js en Vercel; en local, `localhost:3001`.
- **Admin:** web Next.js en Vercel; en local, `localhost:3002`.
- **API:** NestJS en AWS; en local, `localhost:3000`. Incluye el gateway WebSocket del conector.
- **doc-worker:** proceso aparte que valida y sanea los archivos.
- **S3:** dos buckets, `quarantine` y `clean`. En local es RustFS en `localhost:9000`.
- **Proveedor de pago:** Square o Stripe. En local, un proveedor falso dentro de la API.
- **Conector:** programa instalado en la tienda; habla con la impresora por IPP.

## 1. Escaneo y página de la impresora

| # | Sentido | Qué | Estado |
|---|---|---|---|
| 1 | Móvil → Checkout | El QR contiene `https://<checkout>/q/<token>`. No apunta a la API | Hecho (el seed imprime la URL) |
| 2 | Checkout → API | `GET /q/:token`. La API comprueba la firma del QR **sin tocar la base de datos**; después lee la tienda, la impresora, los precios y los límites. `acceptingOrders` solo es `true` si la impresora está vinculada a un dispositivo y `ONLINE` (D-131) | Hecho |

## 2. Pedido y archivo

| # | Sentido | Qué | Estado |
|---|---|---|---|
| 3 | Checkout → API | `POST /q/:token/orders`. Devuelve `orderId`, `shortCode` y `accessToken` (**una sola vez**). A partir de aquí: `Authorization: Bearer <accessToken>` | Hecho |
| 4 | Checkout → API | Pide permiso para subir. La API responde con una **URL prefirmada POST** para `quarantine`, que fija el tamaño máximo, el tipo de archivo y la ruta exacta (`POST /orders/:id/document`) | Hecho (D-081) |
| 5 | Navegador → S3 | Sube el archivo **directamente**. No pasa ni por Vercel ni por la API | Hecho (lo hace el checkout) |
| 6 | Checkout → API | "Subida terminada" (`POST /orders/:id/document/complete`). La API comprueba en S3 que el archivo existe y el pedido pasa a `PROCESSING`, lo que lo pone en la cola del worker | Hecho (D-081, D-083) |
| 7 | doc-worker ↔ S3 | Descarga de `quarantine`, detecta el tipo real por los primeros bytes, comprueba límites, **regenera el PDF** (sin JavaScript, adjuntos ni formularios), cuenta las páginas y genera miniaturas. Escribe en `clean`. El pedido pasa a `READY` o `REJECTED` | Hecho (D-084, D-085) |
| 8 | Checkout → API | `GET /orders/:id` cada 1–2 s, solo mientras `document.stage` sea `PROCESSING` (hasta `READY` o `REJECTED`). Muestra las miniaturas con las URLs firmadas de `document.previews` | Hecho (D-086, D-126) |

Por qué el worker y no el navegador ni la API:
- **El número de páginas lo decide el worker.** El precio depende de él, y el navegador no es de fiar.
- **El riesgo es el archivo en sí:** un PDF con scripts, un archivo que finge ser otra cosa, una bomba de descompresión o un exploit contra el lector de PDF. El worker corre aislado, con límites de CPU, memoria y tiempo, y sin más red que S3.
- **La vista previa es del PDF saneado**, que es exactamente lo que se imprime.
- **Un archivo rechazado no se reintenta en el mismo pedido.** `REJECTED` es un estado final. El checkout muestra el motivo (`document.rejectReason`) y crea otro pedido con el mismo QR.

## 3. Precio y pago

| # | Sentido | Qué | Estado |
|---|---|---|---|
| 9 | Checkout → API | `PUT /orders/:id/options`. Precio con autoridad, congelado 15 min. Antes, el checkout puede mostrar una vista previa con `quote()` de `@selfprint/domain` | Hecho |
| 10 | Checkout → Proveedor | El SDK del proveedor convierte la tarjeta en un token en el navegador. **La tarjeta nunca llega a la API**. En local, con el proveedor falso, el token es `fake-ok`, `fake-declined`… | Del checkout. Proveedor real (Square o Stripe) sin elegir (D-099) |
| 11 | Checkout → API | `POST /orders/:id/payment` con `{ sourceToken }` y la cabecera `Idempotency-Key` (una por intento; la misma para reintentar) | Hecho (D-100, D-104) |
| 12 | API → Proveedor | **Autoriza** el cargo sin capturarlo y, en la misma transacción que lo registra, encola el pedido. Responde 202, 422 (rechazada), 503 (sin respuesta: reintentar con la misma clave) o 409 | Hecho con el proveedor falso (D-099, D-102) |
| 13 | Proveedor → API | **Webhook** `POST /webhooks/payments/:provider`, firmado: confirmación asíncrona; manda sobre lo que diga el navegador y resuelve los pagos `PENDING`. Si no llega, un barrido pregunta al proveedor a los 2 min (D-107) | Hecho con el proveedor falso (D-103, D-107) |

## 4. Impresión

| # | Sentido | Qué | Estado |
|---|---|---|---|
| 14 | — | **Pagar = imprimir**: al autorizarse el pago, el pedido va a la impresora sin más pasos | Hecho (D-093, D-102) |
| 15 | API | En la transacción del pago autorizado: pedido → `QUEUED`, se crea el `PrintJob` (`DISPATCHED`) y el evento del historial. Si el pedido cambió mientras se autorizaba, no se encola y la autorización se anula | Hecho (D-102) |
| 16 | API → Conector | `job.dispatch` por WebSocket con una URL prefirmada de descarga, el `sha256` y las opciones | Hecho (D-096). Si el conector no está conectado, el trabajo espera en la base de datos |
| 17 | Conector → S3 | Descarga con esa URL (el conector **no tiene credenciales de AWS**) y comprueba el `sha256` | Contrato hecho |
| 18 | Conector → Impresora | IPP Print-Job | Del conector |
| 19 | Conector → API | `job.accepted`, `job.progress` y al final `job.completed`, `job.failed` o `job.rejected`. El pedido pasa a `PRINTING`, `COMPLETED`, `PARTIAL` o `NEEDS_ATTENTION` | Hecho (D-097) |

## 5. Cierre

| # | Sentido | Qué | Estado |
|---|---|---|---|
| 20 | API → Proveedor | Completo: **captura**. Cancelado, caducado o rechazado: **anula**. Parcial o resultado desconocido: el dinero queda retenido y decide una persona de la tienda desde el admin (D-113). La orden se guarda en la outbox con el cambio del pedido y la ejecuta el relay, con reintentos | Hecho con el proveedor falso (D-101) |
| 21 | — | Avisar del resultado | Sin emails (D-128). La tienda lo ve en el admin (D-114) y en el informe de cada hora del log (D-108). El cliente ve el código corto al pagar; si se quiere un recibo, lo puede mandar el proveedor de pago |
| 22 | API → Checkout | Estado final del pedido | Fuera del MVP (D-126): tras el 202 del pago, el checkout muestra el código corto y no consulta más. Si se quiere, `GET /orders/:id` ya lo da |

## 6. Comunicaciones permanentes

| Sentido | Qué | Estado |
|---|---|---|
| Conector → API | `POST /agent/v1/pair`, una vez, con el código de 8 caracteres del admin (en local, lo muestra `docker compose logs setup`) | Hecho (D-091) |
| Conector → API | `heartbeat`. Con 3 seguidos perdidos, la impresora pasa a `OFFLINE` y el checkout deja de aceptar pedidos | Hecho (D-092) |
| API → Conector | `config.sync`: impresoras y su configuración, tras cada `hello` y cada vez que el admin cambia una de sus impresoras | Hecho (D-096, D-117) |
| API → Conector | Cierre `4401` al revocarlo o al darle un código nuevo desde el admin: debe emparejarse otra vez | Hecho (D-118) |
| Admin → API | Buscar impresoras: `POST …/agents/:agentId/discovery` → 202 (solo `OWNER`, conector conectado); después `GET …/agents/:agentId/discovery` cada 2 s mientras esté `PENDING` | Hecho: API en el bloque 8 (D-132), pantalla en el bloque 9 (D-144) |
| API → Conector | `printers.discover`: al instante, en el `tick` o en el `hello` si el conector estaba en otra instancia o desconectado; caduca a los 60 s | Hecho en la API (D-129, D-133). Falta el lado del conector (Go) |
| Conector → API | `printers.discovered`: lo que ve en la LAN por DNS-SD y por los sondeos, en 30 s como mucho. Se guarda la primera respuesta | Hecho en la API (D-129, D-133). Falta el lado del conector (Go) |
| Admin → API | Vincular: `PATCH …/printers/:id { agentId, ippUri, deviceUuid }` con lo elegido de la lista. El conector recibe `config.sync` con `deviceUuid` y, antes de cada trabajo, comprueba que la dirección sigue siendo esa impresora (`DEVICE_MISMATCH`) | Hecho en la API (D-130, D-134). Falta la comprobación en el conector |
| Admin ↔ API | Login, tiendas del usuario, lo que necesita a una persona, detalle del pedido y resolver `NEEDS_ATTENTION`/`PARTIAL` (cobrar, anular, reimprimir) | Hecho, 6a (D-111 a D-114). Login falso en local; Clerk antes de producción |
| Admin ↔ API | Tienda, ubicaciones, impresoras, precios, QR, emparejar y revocar conectores, con permisos por rol | Hecho, 6b (D-115 a D-120). El alta de tiendas la hace la plataforma (D-116) |

## 7. Trabajos en segundo plano

| Trabajo | Cuándo | Paso |
|---|---|---|
| `process-document` (doc-worker) | Al terminar la subida | 6–7 |
| Publicador del outbox general | Tras cada cambio de estado que deba avisar a alguien | Fase 2 (D-105). Sin emails (D-128), hoy no tendría a quién avisar |
| `dispatch-job` | Pago autorizado | 16. Hecho: lo entrega el gateway (D-096), sin cola |
| `SettlementRelay`: captura y anulación | Cada 5 s, lo que haya en la outbox; reintentos con espera creciente | 20. Hecho (D-101) |
| Barridos periódicos | Cada minuto: pagos `PENDING` sin resolver (D-107) y pedidos abandonados 24 h → `CANCELLED`/`EXPIRED` (D-106). Cada hora: informe de lo que necesita a una persona (D-108) y limpieza de `webhook_events` (D-109). Conectores sin heartbeat: D-092 | Hecho (D-110): `PeriodicTask` dentro de la API |

**pg-boss** (una cola sobre el mismo Postgres) queda para la fase 2 (D-105).

## 8. Orden de construcción

1. **Entorno Docker** para el equipo (D-072): hecho.
2. **Subida de archivos y doc-worker**: hecho (D-080 a D-088).
3. **Gateway del conector**: hecho (D-090 a D-098). La impresora simulada y el conector quedan para el vibe coder.
4. **Pagos**: hecho con el proveedor falso (D-099 a D-104). Falta el proveedor real (Square o Stripe).
5. **Barridos periódicos**: hecho (D-105 a D-110). La outbox general y pg-boss pasan a la fase 2; los emails salen del plan (D-128).
6. API del admin: hecho.
   - **6a** (D-111 a D-114): login detrás de una interfaz, acceso por tienda, lo que necesita a una persona y resolverlo.
   - **6b** (D-115 a D-120): roles, tienda, ubicaciones, impresoras, precios, QR y conectores.
7. **Contrato de la API** para los frontends: hecho (D-121 a D-127). `@selfprint/api-contract` y `openapi.json`.
8. **Búsqueda de impresoras desde el admin**, lado servidor: hecho (D-129 a D-134). Protocolo, base de datos, API y gateway. La búsqueda en Go dentro del conector sigue siendo del vibe coder; la pantalla es parte del punto 9.
9. **Web del admin (`apps/admin`)**: hecho (D-135 a D-146, `decisiones/admin-web.md`). Lo que necesita a una persona, pedidos y su resolución, tienda y ubicaciones, impresoras, precios, QR y conectores, con la pantalla de "Buscar impresoras" (D-144). Login falso en local; Clerk, antes de producción. Falta probar la búsqueda con el conector real de Go.

## Pendientes de este flujo

| Tema | Quién decide |
|---|---|
| ~~¿Recibo por email al cliente?~~ Decidido: el MVP no envía emails; si se quiere un recibo, lo puede mandar el proveedor de pago (D-128) | — |
| ~~Polling o SSE para el estado del pedido en el checkout~~ Decidido: consultas solo mientras se revisa el archivo; nada tras el pago (D-126) | — |
