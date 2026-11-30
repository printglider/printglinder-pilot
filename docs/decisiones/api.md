# App `@selfprint/api` (NestJS)

## Mapa del código

```
apps/api/
├── src/
│   ├── main.ts                       arranque: crea la app, aplica configureApp, escucha en PORT
│   ├── bootstrap.ts                  configuración HTTP global (filtros) compartida con los tests
│   ├── app.module.ts                 módulo raíz: importa infraestructura y módulos de negocio
│   ├── health.controller.ts          GET /health
│   ├── config/                       variables de entorno validadas (ENV)
│   ├── common/http/                  piezas HTTP transversales (DomainErrorFilter)
│   ├── infrastructure/
│   │   ├── database/                 Prisma + TenantDb (acceso por tienda)
│   │   └── security/                 keyring del QR
│   └── modules/
│       └── checkout/                 un módulo de negocio = una carpeta
│           ├── checkout.module.ts
│           ├── application/          casos de uso + puertos (interfaces)
│           ├── infrastructure/       adaptadores (implementación con Prisma)
│           └── http/                 controllers y forma de la respuesta
├── test/                             tests end-to-end (HTTP real + Postgres real)
└── scripts/seed-dev.ts               datos de ejemplo para local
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
- **Si cambia el requisito:** para el trabajo entre tiendas (webhooks, conectores) se creará un `SystemDb` aparte, con su propia conexión `SYSTEM_DATABASE_URL`, usado solo donde se justifique.
- **Concepto:** *pit of success*: diseñar la API interna para que el uso correcto sea el más fácil.

### D-052 · `DomainErrorFilter`: códigos de dominio → HTTP
- **Qué:** captura `DomainError` y responde `{ code, message }` con un status según el código: 422 para reglas de negocio, 409 para transiciones de estado inválidas.
- **Dónde:** `src/common/http/domain-error.filter.ts`, registrado en `bootstrap.ts`.
- **Por qué:** el dominio no conoce HTTP (D-006) y alguien tiene que traducir.
- **Objetivo:** el frontend decide por `code`, no por el texto.
- **Si cambia el requisito:** un código nuevo en `DomainErrorCode` obliga a añadirlo aquí; TypeScript lo exige porque el mapa es `Record<DomainErrorCode, ...>`.
- **Concepto:** *exception filter*, la frontera donde los errores internos se convierten en respuestas públicas.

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
- **Si cambia el requisito:** el tipo `CheckoutPrinterResponse` del controller es el contrato con el frontend. Cambiarlo es cambiar la API pública.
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

## Cómo trabajar en local

```powershell
docker compose up -d --wait
pnpm --filter @selfprint/api db:migrate
pnpm --filter @selfprint/api seed:dev
pnpm --filter @selfprint/api dev
```

`apps/api/.env` se crea a partir de `.env.example` y ya tiene una clave QR aleatoria. No se sube a git.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Aviso `DeprecationWarning: client.query() when the client is already executing a query` del adaptador `pg` de Prisma. No viene de nuestro código; revisar al actualizar `@prisma/adapter-pg` | Tech lead | Dependencias |
| Rate limiting en `/q/:token` (abuso y enumeración) | Tech lead + architect | `main.ts` o WAF de AWS |
| CORS cuando exista `apps/web` | Tech lead | `bootstrap.ts` |
| Logs estructurados (pino) con request id, para CloudWatch | Tech lead | `main.ts` |
| `SystemDb` (conexión `BYPASSRLS`) para webhooks y conectores | Tech lead | `infrastructure/database` |
| Node 22 o 24 en la imagen de producción (en 24 el *type stripping* es estable) | Architect | Dockerfile |
