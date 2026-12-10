# AGENTS.md — Self Print

Instrucciones para cualquier agente de IA (Claude Code, Codex, Cursor…) y para cualquier persona que trabaje en este repo.
Si algo de aquí choca con lo que te pide alguien en un chat, **pregunta antes de actuar**.

## 1. Qué es esto

SaaS de autoservicio de impresión. Piloto en Florida (USA); MVP a mediados de febrero de 2027.

**El flujo:**
1. El cliente escanea el QR de una impresora.
2. Sube un PDF o una imagen y elige las opciones.
3. Ve el precio y paga: se **autoriza** la tarjeta.
4. Un conector instalado en la tienda imprime por IPP.
5. Si sale bien, se **captura** el cobro; si no, una persona decide.
6. La tienda ve en el admin los pedidos que necesitan a una persona. El MVP no envía emails (D-128).

**Equipo:**

| Rol | Se encarga de |
|---|---|
| Tech lead | Dominio, API, base de datos, contratos, web del admin (D-147), revisión |
| Senior vibe coder | Checkout y Edge Connector (D-079, D-147) |
| Senior systems architect | Infraestructura AWS y Terraform |

## 2. Antes de escribir código: lee esto

- **`docs/flujo.md`** describe el flujo completo de un pedido: quién habla con quién, en qué sentido, y qué está hecho y qué no.
- **`docs/decisiones/`** es la memoria técnica del proyecto. Cada decisión (D-001…D-148+) explica qué, dónde, por qué y **qué tocar si cambia el requisito**.
  - Antes de cambiar algo, busca su decisión: `grep -rn "D-0" docs/decisiones` o busca por nombre de archivo.
  - Empieza por `README.md`, que tiene el índice, y luego el archivo del área que vas a tocar.
- **`packages/edge-protocol/PROTOCOL.md`** describe cómo hablan la API y el conector de la tienda.
- Las tablas **"Pendientes"** del final de cada archivo de decisiones son decisiones **abiertas**. **No las decidas tú**: si tu tarea depende de una, para y pregunta al tech lead.

## 3. Mapa del repo (monorepo pnpm)

```
apps/
  api/              NestJS 12. Módulos en src/modules/<nombre>/{application,infrastructure,http}; agents = gateway del conector; payments = pagos; sweeps = barridos periódicos; admin = API del panel de la tienda
  checkout/         (por crear) Next.js: lo que ve el cliente. Público, sin cuenta. Vercel.
  admin/            Next.js: panel de las tiendas (el de la plataforma, más adelante). Con login. Vercel. D-135 a D-146
  edge-connector/   (por definir) El programa de la tienda que imprime por IPP (D-002, D-079). Hoy está en un repo aparte del vibe coder: falta decidir si se queda allí o viene aquí, y confirmar el lenguaje (Go según D-002). Ver Pendientes de proyecto.md.
  doc-worker/       Revisa y sanea los archivos subidos (qpdf, pdf-lib, poppler). Sin compilar: type stripping.
packages/
  api-contract/     Contrato HTTP API <-> checkout y admin (Zod + openapi.json generado). D-121.
  domain/           Reglas de negocio puras: dinero, estados, precios, comisión. Sin I/O.
  db/               Esquema Prisma, migraciones SQL, RLS, cliente y withTenant().
  edge-protocol/    Contrato WebSocket API <-> conector (Zod + JSON Schema para Go).
  qr-token/         Firma y verificación de los QR.
  storage/          S3: configuración, rutas de los archivos y URLs firmadas (API y worker).
docs/decisiones/    Registro de decisiones (obligatorio, ver §8).
docs/flujo.md       Flujo completo de un pedido, paso a paso.
docs/entorno-local.md   Guía para levantar todo en tu máquina y probar el conector (D-148).
docker/, docker-compose.yml   Backend local completo: Postgres, S3 (RustFS), API, doc-worker (D-072).
```

## 4. Comandos

Requisitos: Node ≥ 22.18, pnpm 12 y Docker Desktop (solo para arrancar el sistema, no para los tests). La guía paso a paso, con problemas frecuentes, está en `docs/entorno-local.md`.

```powershell
pnpm install                                   # también genera el cliente de Prisma (postinstall)
pnpm -r test                                   # todos los tests (no necesitan Docker)
pnpm -r typecheck                              # tipos de todo el monorepo
```

**Backend completo en Docker** (lo que necesitas para desarrollar checkout, admin o conector; D-072):
```powershell
node apps/api/scripts/init-env.ts              # una vez: crea apps/api/.env con tu clave QR
docker compose up -d --build --wait            # Postgres, S3, migraciones + datos de ejemplo, API, doc-worker
docker compose logs setup                      # muestra la URL del QR y el código para emparejar el conector
```

**Admin** (con el backend de Docker en marcha; D-135):
```powershell
pnpm --filter @selfprint/admin dev             # http://localhost:3002; entra con el id dev_owner (OWNER de la tienda de ejemplo)
```
Sin `.env` usa la API local y el login falso; las variables están en `apps/admin/.env.example`.
Después de un `git pull`, repite `docker compose up -d --build --wait`. Para empezar de cero: `docker compose down -v`.

| Pieza | URL local |
|---|---|
| API | http://localhost:3000 (`/health` para comprobar que vive) |
| Checkout | http://localhost:3001 (fuera de Docker, `next dev`) |
| Admin | http://localhost:3002 (fuera de Docker, `pnpm --filter @selfprint/admin dev`) |
| S3 (RustFS) | http://localhost:9000 · consola web http://localhost:9001/rustfs/console/ (usuario `selfprint`, clave `selfprint-dev-secret`) |
| Postgres | localhost:5432 |

Los puertos son fijos porque CORS solo admite esos orígenes (D-076, D-077).

Los tests que necesitan qpdf y poppler se saltan en Windows. Para ejecutarlos: `docker compose run --rm --no-deps doc-worker pnpm --filter @selfprint/doc-worker test`.

**API en tu máquina** (para desarrollar la propia API): ver "Cómo trabajar en local" en `docs/decisiones/api.md`.

**Antes de cada commit:** `pnpm -r test` y `pnpm -r typecheck` deben pasar.

## 5. Reglas que no se rompen

Cada regla tiene su decisión en `docs/decisiones/` con el porqué.

### Dinero y negocio
- **Dinero siempre en centavos enteros** (`Cents`) y porcentajes en basis points (`Bps`, 500 = 5 %). Nunca `float` para dinero (D-007, D-008).
- **El precio con autoridad lo calcula el servidor.** El frontend puede usar `quote()` de `@selfprint/domain` para una vista previa instantánea, pero lo que se cobra es lo que devuelve `PUT /orders/:id/options` (D-031).
- **La comisión de la plataforma nunca se muestra al cliente** (D-066).
- **Nunca reimprimir automáticamente.** Ante la duda, el pedido pasa a `NEEDS_ATTENTION` y decide una persona (D-010, D-022).
- **Los estados cambian solo según las tablas de transición** de `packages/domain` (D-009). Un estado nuevo se añade ahí primero, y su test lo exige.
- **Pagar = imprimir** (D-093, D-102): al autorizarse el pago, el pedido va a la impresora sin otro botón, en la misma transacción.
- **El dinero se mueve solo por la outbox** (D-101): un cambio de estado del pedido que deba capturar o anular llama a `enqueueSettlement(tx, …)` dentro de su transacción. Nunca se llama al proveedor de pago desde ahí.

### Datos y seguridad
- **Todo acceso a datos de una tienda pasa por `TenantDb.run(tenantId, …)`** (D-051). Nunca crees un cliente de Prisma suelto en un módulo.
- **`SystemDb` (sin RLS) solo para buscar por un valor único antes de saber la tienda** (D-090): hoy, la clave o el código de un conector, el pago de un webhook y los comandos de la outbox (D-101, D-103). También el usuario del admin y sus membresías, por id único (D-112), y los barridos (D-110), pero **solo para leer** por estado y antigüedad: cada cambio va después por `TenantDb`. Un uso nuevo se justifica en `docs/decisiones`.
- **Trabajo periódico = `PeriodicTask` dentro de la API** (D-110): debe poder ejecutarse a la vez en varias instancias (updates condicionales o `SKIP LOCKED`). Nada de colas ni crons externos sin una decisión nueva.
- **La API nunca se conecta como dueño de la base de datos ni como superusuario**, porque se saltaría RLS (D-047, D-056).
- **Una tabla nueva con `tenant_id` debe añadirse a las políticas RLS** en una migración nueva (D-027).
- **Las migraciones ya aplicadas no se editan:** cada cambio es una migración nueva (`pnpm --filter @selfprint/db migrate:dev --name <nombre>`).
- **No edites código generado:** `packages/db/src/generated/`, `packages/edge-protocol/json-schema/` y `packages/api-contract/openapi.json` se regeneran. El último, con `pnpm --filter @selfprint/api-contract gen:openapi`; un test falla si no está al día (D-125).
- **Secretos solo en AWS / `.env` local.** Nunca en el código, en git, ni en variables de un frontend. Los frontends solo conocen la URL pública de la API (D-070).
- **Errores que no revelan nada:** "no existe" y "no tienes acceso" devuelven el mismo 404 (D-053, D-061).

### Código
- **Identificadores y comentarios en inglés; documentación de decisiones en español.**
- **TypeScript estricto** (D-003). Nada de `any` ni `@ts-ignore` sin una línea que explique por qué.
- **Paquetes (`packages/*`):** solo sintaxis "borrable", sin `enum`, `namespace` ni `constructor(private x)`, porque Node los ejecuta quitando los tipos (D-046). Los imports relativos llevan `.ts`.
- **API (`apps/api`):** los imports relativos llevan `.js` aunque el archivo sea `.ts` (ESM, D-046). Las clases que se inyectan se importan como valor, no con `import type`, o Nest no sabrá inyectarlas.
- **Estructura de un módulo de la API** (D-049):
  - `application/`: casos de uso y puertos (interfaces + token `Symbol`). No importa nada de Prisma ni de HTTP;
  - `infrastructure/`: implementaciones de los puertos (Prisma, proveedores externos);
  - `http/`: controllers, guards y presenters. Cada respuesta se construye como un objeto literal nuevo con el tipo de `@selfprint/api-contract`, que es el contrato público (D-122).
- **Validación de entrada con Zod** (`ZodBody` + `z.strictObject`) (D-067). Los esquemas de los bodies del checkout y del admin están en `@selfprint/api-contract` (D-121).
- **Códigos HTTP** (D-067): 400 formato · 401 falta la credencial · 404 no existe o sin acceso · 409 estado o concurrencia · 422 regla de negocio. Siempre con un `code` estable en el body, con la forma `ApiError`. Cada ruta lista sus códigos por status en `routes.ts` del contrato (D-123).
- **Un endpoint nuevo del checkout o del admin** se añade primero al contrato (`packages/api-contract/src/routes.ts`), y después al controller. Luego se regenera `openapi.json` (D-121, D-125).
- **La hora se obtiene de `CLOCK`**, nunca de `new Date()` en lógica de negocio (D-064).
- **Dependencias:** versión exacta y estable, nunca `latest` ni una RC. Si un paquete necesita scripts de instalación, se aprueba explícitamente con `pnpm approve-builds <paquete>` (D-045).

### Tests
- **Toda regla nueva lleva su test.** Si es lógica pura, va como test unitario junto al archivo (`x.ts` + `x.test.ts`).
- **Un endpoint nuevo lleva un test e2e** en `apps/api/test/`, usando `createTestApp` y `startTestDatabase` (Postgres real con PGlite, sin Docker) (D-056, D-068). Cada archivo e2e usa su propio puerto.
- **En los e2e, cada respuesta se valida contra el contrato** (D-124). Una que no cumpla da 500 `CONTRACT_VIOLATION` y el test falla. Una ruta sin entrada en el contrato hace fallar `test/contract.e2e.test.ts`.
- **Un test de seguridad hay que verlo fallar una vez** para saber que prueba algo.

## 6. Frontends (checkout y admin)

El admin ya existe (`apps/admin`, `docs/decisiones/admin-web.md`); el checkout aún no. Para los dos (el flujo completo, paso a paso, está en `docs/flujo.md`):
- **Ubicación:** `apps/checkout` y `apps/admin`, dos apps Next.js separadas (D-069).
- **Tipos de la API:** vienen de `@selfprint/api-contract` (D-121, `docs/decisiones/api-contract.md`). Contiene los esquemas Zod de cada petición, respuesta y error, y `routes`, la tabla de las rutas. Con `import type`, nada pesa en el bundle:
  - `OrderResponse`, `CheckoutPrinterResponse`, `PrinterResponse`…, y `BodyOf<'payOrder'>`, `SuccessOf<'payOrder'>` y `ErrorCodeOf<'payOrder'>` por ruta;
  - para validar un formulario con las mismas reglas que la API, se importa el esquema: `PriceListBody.safeParse(form)`;
  - `packages/api-contract/openapi.json` (OpenAPI 3.1, generado) sirve para un visor o para un cliente generado. El admin usa los tipos del paquete con un `fetch` tipado por `routes` (`apps/admin/src/lib/api/client.ts`, D-136); el checkout puede reutilizar ese enfoque o elegir otro (Pendientes de `api-contract.md`).
- **Subida de archivos** (D-081, D-082, D-086), siempre del navegador **directamente a S3**, nunca a través de Vercel (D-070):
  1. `<input type="file" accept="application/pdf,image/jpeg,image/png">`. Con ese `accept`, Safari en iPhone convierte las fotos HEIC a JPEG;
  2. `POST /orders/:id/document` con `{ filename, contentType, sizeBytes }`. Devuelve `{ url, fields, expiresAt, maxBytes }`;
  3. `FormData` con **todos** los `fields` primero y el archivo al final, en el campo `file`; `fetch(url, { method: 'POST', body })` **sin** cabecera Authorization. S3 responde 204. Si el archivo pasa de `maxBytes`, S3 lo rechaza: compruébalo antes en el navegador;
  4. `POST /orders/:id/document/complete` → 202;
  5. `GET /orders/:id` cada 1–2 s mientras `document.stage` sea `PROCESSING`. Al llegar a `CLEAN`, el pedido está `READY`: muestra `document.previews` (URLs que caducan; cada `GET` trae URLs nuevas) y `document.pageCount`. Si es `REJECTED`, muestra el motivo según `document.rejectReason` (`DOCUMENT_REJECT_REASONS` en `@selfprint/domain`) y, para otro archivo, crea **otro pedido** con el mismo QR. Solo se consulta mientras se revisa el archivo (D-126);
  - en local, S3 es RustFS en `localhost:9000` (D-073).
- **Después de pagar** (D-126): tras el 202 de `POST /orders/:id/payment`, una pantalla final con el `shortCode` y **ninguna consulta más**. Ni polling ni SSE para "imprimiendo" o "terminado": el cliente recoge en el mostrador, y si algo sale mal decide la tienda desde el admin.
- **CORS:** la API solo acepta llamadas de navegador desde `localhost:3001` (checkout) y `localhost:3002` (admin) en local (D-076). Si usas otro puerto, el navegador bloqueará las llamadas. Los métodos permitidos salen de la tabla del contrato (`GET`, `POST`, `PUT`, `PATCH`) (D-124).
- **Autenticación:**
  - checkout: el token del pedido va en `Authorization: Bearer <accessToken>`; se recibe **una sola vez** al crear el pedido (D-061). Se guarda en `sessionStorage` con una clave por pedido (por ejemplo `selfprint:order:<orderId>`): una recarga sigue donde estaba y al cerrar la pestaña desaparece (D-127). Nunca en `localStorage` ni en la URL;
  - admin: `Authorization: Bearer <token del login>`. En producción, Clerk (D-111), que se conecta antes del primer despliegue (`docs/antes-de-produccion.md`); en local, `fake-admin:<auth_provider_id>`. Sin cookies entre dominios. En el admin, todo pasa por `src/lib/auth` (D-137).
- **Decisión por `code`, nunca por el texto:** todo error es `ApiError = { code, message?, issues?, declineCode? }` (D-123). La interfaz decide según `code` (`QR_REVOKED`, `PRINTER_NOT_ACCEPTING_ORDERS`, `CONCURRENT_UPDATE`…), con un `switch` sobre `ErrorCodeOf<'ruta'>` y siempre un caso por defecto para los genéricos (`NOT_FOUND`, `VALIDATION_FAILED`, `PAYLOAD_TOO_LARGE`, `INTERNAL_ERROR`). `message` nunca se muestra al usuario.
- **El checkout es para móviles con 4G en una tienda:** ligero, sin librerías pesadas y accesible.

Endpoints disponibles hoy:

| Método y ruta | Uso |
|---|---|
| `GET /q/:token` | Página de la impresora: tienda, estado, precios, límites |
| `POST /q/:token/orders` | Crea el pedido; devuelve `orderId`, `shortCode`, `accessToken` |
| `GET /orders/:id` | Estado del pedido (Bearer) |
| `POST /orders/:id/document` | Formulario prefirmado para subir el archivo a S3 (Bearer) |
| `POST /orders/:id/document/complete` | Confirma la subida; el worker empieza a revisarlo (Bearer) |
| `PUT /orders/:id/options` | Elige opciones y obtiene el precio congelado (Bearer) |
| `POST /orders/:id/payment` | Paga (Bearer + cabecera `Idempotency-Key`, una por intento). Body `{ sourceToken }`. 202: pagado y en cola para imprimir; 422: tarjeta rechazada; 503: sin respuesta del proveedor, reintentar con la **misma** clave (D-100, D-104). En local, proveedor falso: `fake-ok`, `fake-declined`, `fake-insufficient-funds`, `fake-unavailable` (D-099). Tras el 202, pantalla final con el código corto, sin más consultas (D-126) |

Para el admin (`docs/decisiones/admin.md`), con `Authorization: Bearer fake-admin:<auth_provider_id>` en local (D-111). En local, `fake-admin:dev_owner` es el `OWNER` de la tienda de ejemplo. `…` abrevia `/admin/tenants/:tenantId`. Las rutas marcadas con **O** son solo para `OWNER`; un `STAFF` recibe 403 `OWNER_ONLY` (D-115):

| Método y ruta | Uso |
|---|---|
| `GET /admin/me` | La persona y sus tiendas con su rol |
| `GET …/attention` | Lo que necesita a una persona en esa tienda (D-114) |
| `GET …/orders/:orderId` | Pedido, pago, intentos de impresión e historial |
| `POST …/orders/:orderId/resolution` | `{ action: CAPTURE | VOID | REPRINT }` (D-113) |
| `GET …` · `PATCH …` (O) | La tienda; solo se cambian `name` y `notificationEmail` (D-116) |
| `GET …/locations` · `POST …/locations` (O) · `PATCH …/locations/:id` (O) | Ubicaciones (D-116) |
| `GET …/printers` · `GET …/printers/:id` | Impresoras con estado, conector y precios |
| `POST …/printers` (O) · `PATCH …/printers/:id` (O) | Crear y cambiar; reenvía `config.sync` al conector (D-117). Sin DELETE: `enabled: false`. `ippUri` es opcional: sin ella (o sin conector) la impresora tiene `linked: false` y no acepta pedidos (D-131). Vincular es este `PATCH` (D-134) |
| `PUT …/printers/:id/prices` (O) | `{ minimumOrderCents, prices: [{ paperSize, colorMode, perImpressionCents }] }`, la lista entera. Límites en `SHOP_SETTING_BOUNDS` de `@selfprint/domain` (D-120) |
| `GET …/printers/:id/qr` | `{ printerId, qrVersion, token, url }`: el admin dibuja el QR con `url` (D-119) |
| `POST …/printers/:id/qr/reissue` (O) | QR nuevo; las pegatinas anteriores dan `QR_REVOKED` (D-119) |
| `POST …/printers/:id/test-page` | `{ paperSize, colorMode }` → 202 `{ orderId, shortCode }`: página de prueba gratis por el conector; pide lo mismo que un pedido (D-149) |
| `GET …/agents` | Conectores, su `status` (`WAITING_FOR_PAIRING`, `PAIRING_EXPIRED`, `PAIRED`, `REVOKED`) y `online` (D-132) |
| `POST …/agents` (O) | `{ locationId, name }` → `{ agentId, pairingCode, expiresAt }`. El código se muestra **una vez** (D-118) |
| `POST …/agents/:id/pairing-code` (O) | Código nuevo (cambio de PC): la instalación actual deja de valer al instante (D-118) |
| `POST …/agents/:id/revoke` (O) | Revocación definitiva: sus impresoras quedan sin conector y sus trabajos abiertos van a `NEEDS_ATTENTION` (D-118) |
| `POST …/agents/:id/discovery` (O) | `{ probe? }` → 202 con la búsqueda de impresoras en la LAN de ese conector. Si ya hay una en curso, devuelve esa (D-132) |
| `GET …/agents/:id/discovery` | La última búsqueda: `status` `PENDING`, `DONE` o `EXPIRED`, con `printers[]` y `unreachable[]` (D-132) |

**Buscar y vincular impresoras** (API del bloque 8; D-131, D-132, D-134). La pantalla está en la página de cada conector del admin (`apps/admin/src/features/connectors`, D-144). La tienda crea "Impresora 1" sin dirección (`linked: false`, no acepta pedidos) y después:
1. En la lista de conectores, el botón "Buscar impresoras" solo se activa si `online` es `true`.
2. `POST …/agents/:id/discovery`, con `{ probe: ["192.168.1.20"] }` opcional para redes donde no funciona la búsqueda automática (hasta 10 IP, nombres de host o URI `ipp://`). 202 con la búsqueda.
3. `GET …/agents/:id/discovery` cada 2 s mientras `status` sea `PENDING` (tarda hasta 30 s). Con `EXPIRED`, ofrece buscar otra vez.
4. Con `DONE`, una fila por cada elemento de `printers`: `name`, `makeAndModel`, `host`, `state`, `color` y `duplex` (pueden ser `null`). Es texto que viene de la red de la tienda: muéstralo como texto, nunca como HTML. `unreachable` lista los sondeos que no respondieron.
5. Si `linkedPrinter` no es `null`, esa fila ya es de la impresora `linkedPrinter.name`. Si no, el botón "Vincular a…" hace `PATCH …/printers/:id` con `{ agentId, ippUri: printer.uri, deviceUuid: printer.deviceUuid }`. La impresora queda `OFFLINE` (`statusReasons: ['link-changed']`) hasta el siguiente heartbeat del conector.
6. Desvincular: `PATCH …/printers/:id` con `{ ippUri: null }`.
- Errores por `code`: `AGENT_OFFLINE` (el PC de la tienda está apagado o sin internet), `AGENT_REVOKED`, `DISCOVERY_NOT_FOUND` (todavía no hay búsqueda: muestra el botón), `DEVICE_ALREADY_LINKED` (esa impresora ya está vinculada a otra) y `PRINTER_HAS_OPEN_JOBS` (tiene trabajos sin terminar).

Antes del primer despliegue real: `docs/antes-de-produccion.md`.

Para el conector (`packages/edge-protocol/PROTOCOL.md`, §7 para local): `POST /agent/v1/pair` y el WebSocket `/agent/v1`. Está por definir si el conector vive en este repo o en uno propio. Mientras esté aparte, se clona este repo al lado del suyo: el protocolo se lee aquí, sin modificarlo, y el backend local se levanta desde aquí. Cómo emparejarlo, vincular una impresora y mandarle trabajos sin checkout (`apps/api/scripts/dev-order.ts`): `docs/entorno-local.md` §4.

## 7. Git

- **Rama por tarea** desde `main`: `feat/<algo>`, `fix/<algo>`, `docs/<algo>`. No hagas commit directo en `main`.
- **Commits pequeños**, con un mensaje en inglés que diga qué y por qué. El código y sus entradas en `docs/decisiones/` van en el **mismo commit**.
- **Nunca subas** `.env`, `dist/` ni código generado; `.gitignore` ya los excluye.

## 8. Registro de decisiones (obligatorio)

Toda decisión estructural o funcional que tomes al escribir código se documenta en `docs/decisiones/<área>.md`: índices, entidades, middlewares, guards, mappers, servicios, colas, reglas de negocio, validaciones, contratos, dependencias nuevas, configuración, y también decisiones de UI que afecten al flujo o a los datos.

Plantilla (detalle en `docs/decisiones/README.md`):

```markdown
### D-000 · Título corto
- **Qué:** lo que se creó o cambió.
- **Dónde:** rutas de archivo.
- **Por qué:** el problema o requisito.
- **Objetivo:** lo que se consigue.
- **Alternativa descartada:** qué otra opción había y por qué no.
- **Si cambia el requisito:** qué tocar y qué tests romperán.
- **Concepto:** la idea general detrás, para aprender.
```

- La numeración es **global** y correlativa: mira el último número usado (`grep -rhoE "D-[0-9]{3}" docs/decisiones | sort | tail -1`).
- Para un área nueva (por ejemplo `checkout-web.md`), crea el archivo y añádelo a la tabla del `README.md`.
- Las entradas **nunca se borran**: si una se revierte, se marca `Reemplazada por D-xxx`.
- Lo que depende del negocio o de otra persona va a "Pendientes", con quién decide.

## 9. Cuando dudes

1. Busca en `docs/decisiones/`.
2. Si la respuesta está en "Pendientes", o no está, **pregunta al tech lead** antes de decidir.
3. Si una regla de este archivo te impide hacer lo que te piden, dilo explícitamente en lugar de saltártela.
