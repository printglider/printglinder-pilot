# App `@selfprint/api` (NestJS)

## Mapa del código

```
apps/api/
├── src/
│   ├── main.ts                       arranque: crea la app, aplica configureApp, escucha en PORT
│   ├── bootstrap.ts                  configuración HTTP global (filtros, CORS desde el contrato) compartida con los tests
│   ├── app.module.ts                 módulo raíz: importa infraestructura y módulos de negocio
│   ├── health.controller.ts          GET /health
│   ├── config/                       variables de entorno validadas (ENV)
│   ├── common/http/                  piezas HTTP transversales (ApiErrorFilter, DomainErrorFilter; D-123)
│   ├── infrastructure/
│   │   ├── database/                 Prisma + TenantDb (acceso por tienda)
│   │   ├── security/                 keyring del QR
│   │   └── storage/                  S3 (ObjectStorage de @selfprint/storage), D-080
│   ├── infrastructure/clock/         reloj inyectable (CLOCK)
│   ├── common/http/zod-body.pipe.ts  validación de bodies con Zod
│   └── modules/
│       ├── checkout/                 un módulo de negocio = una carpeta
│       │   ├── checkout.module.ts
│       │   ├── application/          casos de uso + puertos (interfaces)
│       │   ├── infrastructure/       adaptadores (implementación con Prisma)
│       │   └── http/                 controllers y forma de la respuesta
│       └── orders/                   crear pedido, subir archivo, ver pedido, presupuestar
│           ├── application/          CreateOrder, GetOrder, AuthorizeOrderAccess, QuoteOrder,
│           │                         RequestDocumentUpload, CompleteDocumentUpload,
│           │                         token de acceso, código corto, puertos (repositorios, impuesto, almacenamiento)
│           ├── infrastructure/       PrismaOrderRepository, PrismaDocumentRepository, S3DocumentStorage,
│           │                         PlaceholderTaxResolver
│           └── http/                 OrdersController, OrderAccessGuard, OrderPresenter (construye OrderResponse de @selfprint/api-contract)
├── test/                             tests end-to-end (HTTP real + Postgres real)
└── scripts/                          seed-dev, init-env, init-storage (solo local)
```

### D-046 · Los paquetes se ejecutan como TypeScript; la API se compila con SWC
- **Qué:**
  - los paquetes (`domain`, `db`, `qr-token`, `edge-protocol`) no se compilan: Node 22 los ejecuta quitándoles los tipos (*type stripping*). Por eso usan solo sintaxis "borrable", con `erasableSyntaxOnly` activado en `tsconfig.base.json`;
  - la API sí se compila, con **SWC**, a JavaScript ESM en `dist/`;
  - en la API, los imports relativos llevan `.js` (`./app.module.js`) aunque el archivo sea `.ts`: es la convención de ESM con TypeScript.
- **Dónde:** `tsconfig.base.json`, `apps/api/.swcrc`, `apps/api/package.json` (`build`), `apps/api/vitest.config.ts`.
- **Por qué:**
  - Nest necesita *decorator metadata* para su inyección de dependencias: lee el tipo de cada parámetro del constructor. esbuild (el de `tsx` y el de Vitest por defecto) no lo genera; SWC y `tsc` sí;
  - compilar cada paquete por separado añade pasos de build y cosas que se desincronizan en un monorepo pequeño.
- **Objetivo:** cero pasos de build para los paquetes y un build rapidísimo para la API.
- **Alternativas descartadas:**
  - **Nest CLI con webpack:** lento y con mucha configuración en un monorepo ESM;
  - **`tsx`:** sin metadata, obliga a poner `@Inject()` en cada parámetro;
  - **compilar todos los paquetes a `dist`:** más robusto si algún día se publican en npm, pero innecesario hoy.
- **Consecuencia ya aplicada:** `DomainError` dejó de usar `constructor(readonly code)` (sintaxis no borrable) y declara el campo explícitamente.
- **Si cambia el requisito:** si un paquete necesita sintaxis no borrable (`enum`, `namespace`, parameter properties), hay que darle un build propio. Mejor evitarla.
- **Concepto:**
  - *type stripping*: Node borra las anotaciones de tipo y ejecuta lo que queda, sin compilar;
  - *decorator metadata*: información de tipos que el compilador guarda para que el framework sepa qué inyectar.

### D-047 · Tres roles de base de datos
- **Qué:** cada rol tiene un uso distinto:

  | Rol | Uso | ¿Le afecta RLS? |
  |---|---|---|
  | `selfprint_owner` | Dueño del esquema; ejecuta migraciones | Sí (`FORCE`) |
  | `selfprint_app` | La API en requests de una tienda | Sí |
  | `selfprint_system` | Trabajo entre tiendas: webhooks, conectores, workers, admin, seeds | No (`BYPASSRLS`) |

- **Dónde:** `docker/postgres/init.sql` (local). En producción los creará Terraform con los mismos nombres.
- **Por qué:** si la API se conectara como dueño o superusuario, RLS no protegería nada. El test e2e lo demostró (D-056).
- **Objetivo:** mínimo privilegio. Cada proceso tiene solo los permisos que necesita.
- **Si cambia el requisito:** un proceso nuevo que trabaje entre tiendas usa `SYSTEM_DATABASE_URL`, y lo decide la revisión de código, no la comodidad.
- **Concepto:** *principle of least privilege*.

### D-048 · NestJS 12.6.3 con Express
- **Qué:** `@nestjs/*` fijados en 12.6.3 (la última estable) y la plataforma Express.
- **Por qué:** Express es la plataforma por defecto, con más ejemplos y middlewares.
- **Alternativa descartada:** Fastify. Más rápido, pero con este volumen el cuello de botella será la base de datos y la impresora, no el servidor HTTP.
- **Si cambia el requisito:** cambiar a Fastify solo afecta a `main.ts` y a los tipos `Response` del filtro.

### D-049 · Estructura por módulo: `application` / `infrastructure` / `http`
- **Qué:** cada módulo de negocio tiene tres capas:
  - **application:** casos de uso (`GetCheckoutPrinter`) y puertos (`PrinterCatalog`, una interfaz);
  - **infrastructure:** adaptadores que implementan los puertos (`PrismaPrinterCatalog`);
  - **http:** controllers y forma de la respuesta.

  El `*.module.ts` conecta el puerto con su adaptador: `{ provide: PRINTER_CATALOG, useClass: PrismaPrinterCatalog }`.
- **Dónde:** `apps/api/src/modules/checkout/`.
- **Por qué:**
  - el caso de uso contiene la lógica (verificar QR, comprobar versión, decidir si acepta pedidos) y no sabe nada de Prisma ni de HTTP;
  - el controller solo traduce entre HTTP y el caso de uso.
- **Objetivo:**
  - probar el caso de uso con un catálogo falso en memoria;
  - cambiar Prisma por otra cosa tocando solo `infrastructure/`.
- **Alternativa descartada:** el clásico `checkout.service.ts`, que llama a Prisma y lanza `NotFoundException`. Mezcla las tres capas.
- **Regla de dependencias:** `http → application ← infrastructure`; `application` no importa ni de `http` ni de `infrastructure`.
- **Concepto:** *clean architecture / hexagonal*. La dependencia apunta hacia la lógica de negocio, nunca hacia fuera. Los puertos se inyectan con un `Symbol` como token porque las interfaces de TypeScript no existen en tiempo de ejecución.

### D-050 · Variables de entorno validadas con Zod al arrancar
- **Qué:** `loadEnv()` valida `process.env` y se expone con el token `ENV`. Si falta o está mal una variable, la app no arranca. El mensaje de error lista nombres, nunca valores.
- **Dónde:** `src/config/env.ts`, `src/config/config.module.ts`.
- **Por qué:** un `DATABASE_URL` mal puesto debe fallar en el despliegue, no en la primera request de un cliente.
- **Objetivo:** fallar rápido; tipos para cada variable; los tests sustituyen `ENV` sin tocar `process.env`.
- **Alternativa descartada:** `@nestjs/config`. Añade capas (`ConfigService.get('X')` sin tipos fuertes) para lo que resuelven 30 líneas.
- **Si cambia el requisito:** una variable nueva se añade a `EnvSchema` y a `.env.example`.

### D-051 · `TenantDb`: la única puerta a los datos de una tienda
- **Qué:** `TenantDb.run(tenantId, tx => ...)` abre una transacción con `app.tenant_id` fijado (`withTenant` de `@selfprint/db`). No existe a propósito ningún método para consultar sin tienda.
- **Dónde:** `src/infrastructure/database/database.module.ts`; `packages/db/src/client.ts`.
- **Por qué:** RLS solo funciona si **todas** las consultas fijan la tienda. Con un único camino, olvidarlo es imposible.
- **Objetivo:** que hacer lo correcto sea lo único posible.
- **Si cambia el requisito:** para el trabajo entre tiendas (webhooks, conectores) se creará un `SystemDb` aparte, con su propia conexión `SYSTEM_DATABASE_URL`, usado solo donde se justifique. **Hecho en D-090** para los conectores; ampliado en D-101 y D-103 (outbox y webhooks de pago).
- **Concepto:** *pit of success*: diseñar la API interna para que el uso correcto sea el más fácil.

### D-052 · `DomainErrorFilter`: códigos de dominio → HTTP
- **Qué:** captura `DomainError` y responde `{ code, message }` con un status según el código: 422 para reglas de negocio, 409 para transiciones de estado inválidas.
- **Dónde:** `src/common/http/domain-error.filter.ts`, registrado en `bootstrap.ts`.
- **Por qué:** el dominio no conoce HTTP (D-006) y alguien tiene que traducir.
- **Objetivo:** el frontend decide por `code`, no por el texto.
- **Si cambia el requisito:** un código nuevo en `DomainErrorCode` obliga a añadirlo aquí; TypeScript lo exige porque el mapa es `Record<DomainErrorCode, ...>`.
- **Concepto:** *exception filter*, la frontera donde los errores internos se convierten en respuestas públicas.
- **Ampliada por D-123:** `ApiErrorFilter` da también un `code` a los errores que no son de dominio (los de Nest, el JSON mal formado y los fallos), y la lista de códigos de cada ruta está en `@selfprint/api-contract`.

### D-053 · `GET /q/:token`: entrada del cliente
- **Qué:** verifica el QR, busca la impresora **dentro de la tienda que dice el token** y responde con impresora, tienda, precios y límites. Reglas:
  - token falso o impresora inexistente → 404 `QR_INVALID`, con la misma respuesta en ambos casos para no revelar qué impresoras existen;
  - pegatina antigua (versión distinta) → 404 `QR_REVOKED`;
  - impresora desactivada o tienda no activa → 404 `PRINTER_UNAVAILABLE`;
  - impresora `OFFLINE` o en `ERROR` → 200 con `acceptingOrders: false`. El cliente ve la tienda y un aviso, y no puede pagar;
  - `Cache-Control: no-store`: ni el navegador ni una CDN guardan precios ni estado.
- **Dónde:** `src/modules/checkout/**`.
- **Por qué:** es la primera pantalla del flujo y la puerta más expuesta: cualquiera puede llamarla.
- **Alternativa descartada:** responder 503 si la impresora está offline. El cliente vería un error en lugar de "esta impresora no está disponible ahora".
- **Si cambia el requisito:** el tipo `CheckoutPrinterResponse` es el contrato con el frontend. Cambiarlo es cambiar la API pública.
- **Ampliada por D-121 y D-122:** `CheckoutPrinterResponse` y los demás tipos de respuesta viven ahora en `@selfprint/api-contract`, y el controller los construye con un objeto literal.
- **Concepto:** no confundir el modelo interno con el contrato público. Por eso el use case devuelve un tipo y el controller lo transforma en otro.

### D-054 · Los datos de la base de datos se revalidan al entrar al dominio
- **Qué:** al construir la `PriceList`, cada precio pasa por `cents()`.
- **Por qué:** la base de datos acepta cualquier `int`, incluidos negativos. Un dato corrupto debe fallar con un error claro, no producir un cobro raro.
- **Concepto:** *parse, don't validate*. Los datos se convierten a tipos de dominio en la frontera.

### D-055 · `/health` no consulta la base de datos
- **Qué:** responde `{status: "ok"}` si el proceso está vivo.
- **Por qué:** el balanceador de AWS reinicia los contenedores que fallan el health check. Si consultara la base de datos, una caída de RDS haría que ECS reiniciara todas las APIs en bucle sin arreglar nada.
- **Si cambia el requisito:** si se necesita saber si la API está lista para recibir tráfico (*readiness*), se crea un endpoint aparte que sí compruebe la base de datos.
- **Concepto:** *liveness* frente a *readiness*.

### D-056 · Tests e2e con Postgres real (PGlite por TCP)
- **Qué:** `test/support/test-database.ts`:
  - arranca PGlite, aplica las migraciones y lo expone por un puerto TCP con `pglite-socket`;
  - la API se conecta con el mismo driver que en producción;
  - las peticiones se hacen con `supertest` contra la app completa.
- **Detalle importante:**
  - PGlite tiene una sola sesión, ignora el usuario de la conexión y sirve como superusuario, que se salta RLS;
  - **el primer intento del test de RLS falló por eso**: la tienda A leía la impresora de la tienda B;
  - la solución en el test es hacer `SET ROLE app_user` en la sesión tras cargar los datos;
  - en producción lo resuelve D-047.
- **Objetivo:** probar de punta a punta, RLS incluido, sin Docker y en unos 10 s.
- **Lección:** un test de seguridad debe poder fallar. Si nunca se ha visto fallar, no sabes si prueba algo.

### D-057 · `seed-dev`: datos locales idempotentes
- **Qué:** `pnpm --filter @selfprint/api seed:dev` crea una tienda, una ubicación, una impresora y precios con ids fijos (`upsert`), e imprime la URL del QR.
- **Dónde:** `apps/api/scripts/seed-dev.ts`.
- **Por qué:** cada desarrollador necesita datos para probar, y ejecutar el seed dos veces no debe duplicarlos.
- **Seguridad:** usa el rol `system` y se niega a ejecutarse con `NODE_ENV=production`.

### D-058 · Ajustes en `@selfprint/db` para la API
- **Qué:**
  - el generador de Prisma emite ESM con imports `.ts`, que Node carga igual que el resto (D-046);
  - `createDbClient` crea el cliente con el adaptador `@prisma/adapter-pg`, obligatorio en Prisma 7;
  - se exporta `MIGRATIONS_DIR` para aplicar las migraciones en tests;
  - `prisma.config.ts` solo usa la URL local por defecto fuera de producción; en producción, sin `DATABASE_URL`, falla.
- **Dónde:** `packages/db/prisma/schema.prisma` (generator), `packages/db/src/client.ts`, `src/index.ts`, `prisma.config.ts`.

## Módulo de pedidos

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `POST /q/:token/orders` | Cliente (QR) | Crea un pedido `DRAFT` y devuelve `orderId`, `shortCode` y `accessToken` (una sola vez) |
| `GET /orders/:id` | Cliente (`Bearer <accessToken>`) | Estado, archivo, opciones y presupuesto |
| `POST /orders/:id/document` | Cliente (`Bearer`) | Pide un formulario prefirmado para subir el archivo directamente a S3; repetible mientras el pedido sea `DRAFT` (D-081) |
| `POST /orders/:id/document/complete` | Cliente (`Bearer`) | Confirma la subida: `DRAFT` → `PROCESSING` y el doc-worker lo recoge. Idempotente (D-081) |
| `PUT /orders/:id/options` | Cliente (`Bearer <accessToken>`) | Fija opciones y congela el precio (`QUOTED`); repetible mientras no se pague |

### D-061 · Token de acceso al pedido para clientes sin cuenta
- **Qué:** al crear el pedido se devuelve **una sola vez** un token de 64 caracteres con tres partes: `orderId` (16 bytes), `tenantId` (16 bytes) y un secreto aleatorio (16 bytes). En la base de datos solo se guarda su SHA-256. Se envía como `Authorization: Bearer <token>`.
- **Dónde:** `orders/application/order-access-token.ts`, `AuthorizeOrderAccess` en `get-order.use-case.ts`, `orders/http/order-access.guard.ts`.
- **Por qué:**
  - el cliente no tiene cuenta (escanea y paga), pero solo quien creó el pedido debe poder verlo y pagarlo;
  - los ids dentro del token permiten abrir el ámbito RLS de la tienda correcta sin usar el rol de sistema. Igual que con el QR (D-041).
- **Cómo se valida:**
  1. se leen los ids del token;
  2. el `orderId` debe coincidir con el de la URL;
  3. se busca el hash dentro de esa tienda;
  4. se compara en tiempo constante.

  Los ids **no se creen** hasta que el hash coincide. Si alguien cambia el `tenantId` del token, no encontrará un hash que coincida.
- **Respuestas:** sin cabecera → 401 `ORDER_TOKEN_REQUIRED`. Token incorrecto o pedido inexistente → el mismo 404 `ORDER_NOT_FOUND`, para no revelar qué pedidos existen.
- **Alternativas descartadas:**
  - **token firmado con HMAC (como el QR):** no se podría revocar sin guardar estado; con el hash en la base de datos basta con borrarlo;
  - **cuenta o login del cliente:** fricción absurda para imprimir 3 páginas;
  - **id del pedido en la URL como única protección:** los UUID v7 empiezan por la fecha y no deben tratarse como secretos.
- **Si cambia el requisito:** para enviar al cliente un enlace de seguimiento por email, se pone el token en el fragmento de la URL (`/o/<id>#<token>`): el fragmento nunca viaja al servidor ni queda en logs.
- **Concepto:** *bearer token*: quien lo tiene, tiene el acceso. Por eso solo se muestra una vez y se guarda hasheado.

### D-062 · Código corto de 6 caracteres sin ambigüedades
- **Qué:** 6 caracteres de un alfabeto de 27 que excluye `0 O 1 I L 5 S 8 B`. Es único por tienda (`UNIQUE (tenant_id, short_code)`); si choca, se reintenta hasta 5 veces con otro código.
- **Dónde:** `orders/application/short-code.ts`, bucle en `CreateOrder`, detección del choque (`P2002`) en `PrismaOrderRepository.create`.
- **Por qué:** el cliente lo dice en voz alta al empleado y aparece en el panel de la impresora. `8`/`B` o `5`/`S` se confunden.
- **Objetivo:** identificar el pedido en el mostrador sin errores; unos 387 millones de combinaciones por tienda.
- **Nota:** el test encontró que la primera versión del alfabeto incluía un `8`, aunque el comentario decía que no. Por eso cada regla tiene su test.
- **Concepto:** generar a ciegas y dejar que la base de datos detecte el duplicado (*optimistic insert*) es más simple y seguro que consultar "¿existe?" y luego insertar, porque entre las dos operaciones otro proceso podría colarse.

### D-063 · Impuesto provisional y validez del presupuesto
- **Qué:**
  - `PlaceholderTaxResolver` aplica el mismo % a todos los condados, leído de `SALES_TAX_BPS`. En desarrollo vale 0 por defecto; **en producción la API no arranca si no se define**;
  - el presupuesto caduca a los `QUOTE_TTL_MINUTES` minutos (15 por defecto).
- **Dónde:** `orders/infrastructure/placeholder-tax.resolver.ts`, `orders/application/tax.port.ts`, `config/env.ts`.
- **Por qué:** la regla real de Florida (tramos + recargo del condado) está pendiente (D-016), pero el flujo no puede esperar. El puerto `TaxPolicyResolver.forCounty()` ya recibe el condado.
- **Objetivo:** avanzar sin riesgo de salir a producción con 0 % sin darnos cuenta.
- **Si cambia el requisito:** cuando exista la regla real, se crea `FloridaTaxResolver` y se cambia **una línea** en `orders.module.ts` (`useClass`).
- **Concepto:** el puerto permite cambiar una implementación provisional por la real sin tocar el caso de uso.

### D-064 · Reloj inyectable
- **Qué:** `CLOCK` con `now()`. El código de negocio no llama a `new Date()` directamente.
- **Dónde:** `infrastructure/clock/clock.module.ts`; lo usa `QuoteOrder`.
- **Por qué:** la caducidad del presupuesto depende de la hora. Sin poder fijarla, el test no puede comprobar `expiresAt` exacto.
- **Objetivo:** tests deterministas: el test e2e fija la hora en 15:00 y espera 15:15.
- **Concepto:** el tiempo es una dependencia más, como la base de datos.

### D-065 · El id del pedido lo genera la aplicación (UUID v7)
- **Qué:** `newId()` en `@selfprint/db` genera un UUID v7 antes del `INSERT`. **Complementa D-029**: Prisma sigue generándolo cuando no se pasa uno.
- **Por qué:** el token de acceso contiene el `orderId`, así que hay que conocerlo antes de insertar para guardar su hash en el mismo `INSERT`.
- **Alternativa descartada:** insertar, leer el id y hacer un `UPDATE` con el hash. Son dos escrituras y hay un instante en que el pedido existe sin protección.

### D-066 · Guardar el presupuesto: bloqueo optimista + historial en la misma transacción
- **Qué:** `saveQuote` hace `UPDATE ... WHERE id = ? AND version = ? AND status = ?`. Si no afecta a ninguna fila, devuelve `false` y la API responde 409 `CONCURRENT_UPDATE`. En la misma transacción se inserta el evento en `order_events`, con las opciones y el total.
- **Dónde:** `PrismaOrderRepository.saveQuote`, `QuoteOrder`.
- **Por qué:** entre leer el pedido y guardar el presupuesto puede llegar otra petición (doble clic, dos pestañas o, más adelante, el pago).
- **Objetivo:** nunca guardar un presupuesto sobre un pedido que ya cambió, y nunca tener un cambio de estado sin su evento.
- **Además:** la comisión (`fee_bps`, `platform_fee_cents`) se congela con el presupuesto, pero **no se devuelve al cliente**. El contrato de respuesta (`OrderResponse`) no la incluye.
- **Concepto:** *optimistic concurrency* (D-032) aplicado. Un test unitario con un repositorio falso comprueba el caso del conflicto sin base de datos.

### D-067 · Validación de entrada y convención de códigos HTTP
- **Qué:** `ZodBody` valida los bodies con `z.strictObject`, así que un campo de más también se rechaza. Convención de status:

  | Status | Cuándo | Ejemplo de `code` |
  |---|---|---|
  | 400 | Petición mal formada | `VALIDATION_FAILED` |
  | 401 | Falta la credencial | `ORDER_TOKEN_REQUIRED` |
  | 404 | No existe o no tienes acceso (indistinguible) | `ORDER_NOT_FOUND`, `QR_INVALID` |
  | 409 | Estado incompatible o conflicto de concurrencia | `INVALID_ORDER_TRANSITION`, `CONCURRENT_UPDATE`, `PRINTER_NOT_ACCEPTING_ORDERS` |
  | 422 | Bien formada, pero viola una regla de negocio | `PRICE_NOT_CONFIGURED`, `INVALID_PRINT_OPTIONS` |

- **Dónde:** `common/http/zod-body.pipe.ts`, `orders/http/orders.controller.ts`, `common/http/domain-error.filter.ts`.
- **Por qué:** el frontend necesita distinguir "corrige el formulario" (400, 422) de "recarga, algo cambió" (409).
- **Alternativa descartada:** `class-validator` con DTOs decorados. Es la opción típica de Nest, pero duplicaría la validación que ya hacemos con Zod en otros sitios.
- **Concepto:** que el campo `price: 0` en el body dé 400 evita el error clásico de aceptar campos que el cliente no debería poder enviar (*mass assignment*).
- **Ampliada por D-121 y D-123:** los esquemas de los bodies viven en `@selfprint/api-contract`, junto con los códigos de error que puede dar cada ruta, por status.

### D-068 · Utilidades de test compartidas
- **Qué:**
  - `test/support/test-app.ts` (`createTestApp`) arranca el `AppModule` real con configuración de test, reloj opcional y firma de QR;
  - `asSuperuser()` ejecuta SQL saltándose RLS a mitad de un test, por ejemplo para simular el worker de documentos, que aún no existe.
- **Objetivo:** que cada nuevo test e2e sea corto y que todos prueben la misma aplicación que producción.

### D-081 · Subida en tres pasos: formulario prefirmado, subida directa y confirmación
- **Qué:**
  1. `POST /orders/:id/document` con `{ filename, contentType, sizeBytes }`. Valida el tipo y el tamaño (D-082) y guarda la intención en `documents` (`scan_status = PENDING`, `uploaded_at = NULL`). Devuelve `{ url, fields, expiresAt, maxBytes }`;
  2. el navegador envía un formulario multipart a `url`: primero todos los `fields` y al final el archivo, en el campo `file`. Va **directo a S3**, al bucket de cuarentena;
  3. `POST /orders/:id/document/complete`. La API comprueba en S3 que el objeto existe y anota su tamaño **real**. Después, en una transacción:
     - `uploaded_at = now()`;
     - el pedido pasa de `DRAFT` a `PROCESSING`;
     - se escribe el evento en `order_events`.
- **Dónde:**
  - `orders/application/`: `document-upload.use-cases.ts`, `document.repository.port.ts`, `document-storage.port.ts`;
  - `orders/infrastructure/`: `prisma-document.repository.ts`, `s3-document-storage.ts`;
  - `orders/http/orders.controller.ts`;
  - tests en `test/documents.e2e.test.ts`.
- **Por qué:**
  - **URL prefirmada POST y no PUT:** la política firmada fija la **ruta exacta**, el **Content-Type** y el **tamaño máximo**, y S3 rechaza lo que no cumpla. Está comprobado con RustFS (D-073). Una URL PUT no puede limitar el tamaño;
  - **directo a S3:** el archivo no pasa por Vercel ni por la API (D-070). La API no carga megas en memoria y no hay límites de tamaño de body con los que pelear;
  - **confirmación explícita:** la API no se fía de que el navegador diga que ha subido el archivo; lo comprueba en S3. Y guarda el tamaño real, no el declarado;
  - **la ruta la decide el servidor** (`tenants/<t>/orders/<o>/original`, D-080). El nombre que manda el cliente solo se guarda para mostrarlo, sin rutas ni caracteres de control (`cleanFilename`). El test detectó un fallo real con las rutas de Windows (`C:\fakepath\...`).
- **Reglas:**
  - pedir otro formulario mientras el pedido es `DRAFT` reemplaza al anterior: el cliente ha cambiado de archivo;
  - confirmar dos veces no es un error, porque puede ser un reintento en una red móvil mala. La segunda vez también responde 202;
  - a partir de `PROCESSING`, otro archivo es **otro pedido**, porque `REJECTED` es un estado final (D-009). El checkout vuelve a llamar a `POST /q/:token/orders` con el mismo QR.
- **Errores:**

  | Código | HTTP | Cuándo |
  |---|---|---|
  | `UPLOAD_NOT_REQUESTED` | 409 | Se confirma sin haber pedido formulario |
  | `UPLOAD_NOT_FOUND` | 409 | S3 no tiene el archivo |
  | `INVALID_ORDER_TRANSITION` | 409 | El pedido ya no es `DRAFT` |
  | `UNSUPPORTED_FILE_TYPE`, `FILE_TOO_LARGE` | 422 | Tipo o tamaño no permitidos |
- **Alternativa descartada:**
  - **subir a la API (multipart) y que ella suba a S3:** el doble de tráfico y memoria ocupada en la API. Además, en Vercel no se puede;
  - **eventos de S3 en lugar de la confirmación:** en AWS funcionan, pero en local no, y añaden infraestructura (SQS o EventBridge). Se pueden añadir después **además** de la confirmación, para cubrir el caso de que el navegador se cierre justo después de subir.
- **Si cambia el requisito:** permitir varios archivos por pedido obligaría a quitar el `UNIQUE (order_id)` de `documents`, cambiar las claves (D-080) y sumar las páginas en el presupuesto.
- **Concepto:** *presigned POST policy*. El servidor firma **qué** se puede subir, y el almacenamiento lo hace cumplir sin que el servidor vea el archivo.

### D-082 · Qué se puede subir: PDF, JPEG y PNG, hasta 25 MiB
- **Qué:**
  - en `@selfprint/domain`: `UPLOAD_CONTENT_TYPES`, `assertUploadAllowed` y la lista de motivos de rechazo `DOCUMENT_REJECT_REASONS`, que usan el worker y el checkout;
  - el límite se configura con `MAX_UPLOAD_BYTES` (25 MiB por defecto) y es el mismo en la API, en la política de S3 y en el worker.
- **Dónde:** `packages/domain/src/documents/upload-policy.ts` (con su test), `apps/api/src/config/env.ts` y `DomainErrorFilter` (los dos códigos nuevos devuelven 422).
- **Por qué:**
  - son los formatos que recibe una tienda de impresión en el 99 % de los casos;
  - **no** se aceptan:
    - SVG, que puede llevar scripts;
    - documentos de Office (docx, xlsx): habría que convertirlos con LibreOffice, que es pesado y tiene historial de fallos de seguridad;
    - HEIC: Safari en iPhone convierte las fotos a JPEG si el `<input accept>` no incluye HEIC;
  - en 25 MiB cabe un PDF escaneado largo. Un archivo mayor, subido desde un móvil con 4G, casi siempre es un error.
- **Ojo:** el tipo declarado es solo una primera criba. El tipo **real** lo decide el doc-worker por los primeros bytes del archivo (D-084).
- **Si cambia el requisito:** un tipo nuevo se añade a `UPLOAD_CONTENT_TYPES` (y a su test), y el worker debe saber convertirlo a PDF.

### D-086 · Vistas previas: miniaturas PNG con URL firmada en cada respuesta
- **Qué:**
  - el doc-worker guarda en el bucket limpio una PNG de cada una de las primeras `PREVIEW_PAGES` páginas (10 por defecto), con el lado largo a 400 px, y anota cuántas hay en `documents.preview_count`;
  - cada respuesta que incluye el pedido trae `document.previews: [{ page, url }]`, con URLs firmadas que caducan a los `PREVIEW_URL_TTL_SECONDS` (10 min).
- **Dónde:** `orders/http/order-presenter.ts` (firma al responder), `S3DocumentStorage.previewUrls`, `apps/doc-worker/src/tools.ts` (`renderPreviews`).
- **Por qué:**
  - **miniaturas y no el PDF entero:** en un móvil con 4G son unos KB por página frente a varios megas, y no hay que cargar pdf.js (D-069: checkout ligero);
  - **del archivo saneado:** se ve exactamente lo que se va a imprimir;
  - **se firma en cada respuesta:** firmar es un cálculo local (D-078) y no cuesta nada. Si una URL caduca, se arregla con el siguiente `GET`, que el checkout ya hace al consultar el estado;
  - **el presentador vive en `http/`:** las URLs son un detalle de la respuesta, no del caso de uso. Así `GetOrder`, `QuoteOrder` y `CompleteDocumentUpload` devuelven la misma forma sin repetir código.
- **Respuesta:** `document` pasa a ser `{ filename, stage, pageCount, rejectReason, previews }`, donde `stage` es `AWAITING_UPLOAD`, `PROCESSING`, `CLEAN` o `REJECTED`.
- **Si cambia el requisito:**
  - más páginas de vista previa: subir `PREVIEW_PAGES` en el worker;
  - ver el documento completo: habría que dar una URL firmada del PDF limpio y que el checkout use pdf.js.

### D-076 · CORS con orígenes exactos (`CORS_ORIGINS`)
- **Qué:** `configureApp` activa CORS solo para los orígenes de `CORS_ORIGINS`, una lista separada por comas. Permite los métodos `GET`, `POST`, `PUT` y `DELETE` y las cabeceras `Authorization`, `Content-Type` e `Idempotency-Key`. Nunca envía cookies (`credentials: false`).
- **Dónde:** `apps/api/src/bootstrap.ts`, `apps/api/src/config/env.ts`. Tests en `config/env.test.ts` y `test/checkout.e2e.test.ts`.
- **Por qué:**
  - el checkout (`localhost:3001` o Vercel) y la API (`localhost:3000` o AWS) están en orígenes distintos. Sin CORS, el navegador bloquea las llamadas;
  - la autenticación va por cabecera Bearer (D-061, D-070), así que no hacen falta cookies entre dominios.
- **Objetivo:** que solo nuestros frontends puedan llamar a la API desde un navegador.
- **Validación al arrancar:** cada valor debe ser un origen exacto (`http://localhost:3001`). Se rechazan `*`, una barra final o una ruta. Si la variable falta, la lista queda vacía: ningún navegador de otro origen puede llamar (*fail-closed*).
- **Test de seguridad:** se vio fallar el test "ningún otro origen" con la política abierta (`origin: true`) antes de dejar la definitiva.
- **Alternativa descartada:** `origin: '*'`. Cualquier web podría usar la API desde el navegador de un cliente.
- **Si cambia el requisito:**
  - un frontend nuevo o un dominio nuevo de Vercel se añade a `CORS_ORIGINS` en cada entorno;
  - una cabecera nueva enviada desde el navegador se añade a `allowedHeaders`, o el navegador la bloqueará.
- **Concepto:** CORS no protege la API de servidores ni de `curl`: es el navegador quien lo aplica. Protege a **los usuarios**, impidiendo que una web ajena use su navegador para llamar a nuestra API.

### D-089 · Los archivos e2e de la API se ejecutan uno tras otro
- **Qué:** `fileParallelism: false` en `apps/api/vitest.config.ts`.
- **Por qué:** cada archivo e2e arranca su propio Postgres (PGlite, unos cientos de MB). Con tres archivos más el test de la cola del worker a la vez, un portátil con Docker abierto se quedó sin memoria (`RangeError: Array buffer allocation failed`), con solo 2 GB libres de 10.
- **Coste:** la suite de la API tarda unos segundos más.
- **Si cambia el requisito:** en CI, con más memoria, se puede volver a activar el paralelismo con `--fileParallelism`.

## Cómo trabajar en local

Opción A, todo en Docker (lo más sencillo; ver D-072):

```powershell
node apps/api/scripts/init-env.ts
docker compose up -d --build --wait
docker compose logs setup
```

Opción B, la API en tu máquina, para desarrollarla con depuración. Arranca solo la base de datos y S3:

```powershell
docker compose up -d --wait postgres s3
pnpm --filter @selfprint/api env:init
pnpm --filter @selfprint/api db:migrate
pnpm --filter @selfprint/api seed:dev
pnpm --filter @selfprint/api dev
```

`apps/api/.env` se crea a partir de `.env.example` y ya tiene una clave QR aleatoria. No se sube a git. Con la opción B, los buckets se crean con `docker compose run --rm setup`.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Aviso `DeprecationWarning: client.query() when the client is already executing a query` del adaptador `pg` de Prisma. No viene de nuestro código; revisar al actualizar `@prisma/adapter-pg` | Tech lead | Dependencias |
| Rate limiting en `/q/:token` y `/agent/v1/pair` (abuso y enumeración) | Tech lead + architect | `main.ts` o WAF de AWS |
| Logs estructurados (pino) con request id, para CloudWatch | Tech lead | `main.ts` |
| Node 22 o 24 en la imagen de producción (en 24 el *type stripping* es estable) | Architect | Dockerfile |
| ~~Dónde guarda el frontend el `accessToken` del pedido (memoria, `sessionStorage` o fragmento de URL) y qué pasa si el cliente cierra la pestaña~~ Decidido: `sessionStorage`, con una clave por pedido (D-127) | — | — |
| Regla fiscal real de Florida → sustituir `PlaceholderTaxResolver` | Tech lead + contador | `orders.module.ts` (D-063) |
