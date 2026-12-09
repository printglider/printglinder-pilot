# Contrato de la API (`packages/api-contract`)

Bloque 7: el contrato HTTP entre la API y sus dos frontends, el checkout y el admin. Lo usan tres sitios:
- **la API:** valida con él los bodies y construye con sus tipos las respuestas;
- **los frontends:** importan de él los tipos, y los esquemas cuando quieren validar un formulario con las mismas reglas;
- **`openapi.json`:** se genera a partir de él.

```
packages/api-contract/
├── src/
│   ├── common.ts             piezas compartidas: fechas, ids, dinero, estados (enums cerrados)
│   ├── errors.ts             la forma única de los errores (ApiError)
│   ├── checkout.ts           lo que envía y recibe el checkout
│   ├── admin.ts              lo que envía y recibe el admin (los bodies que antes estaban en la API)
│   ├── routes.ts             la tabla de rutas: método, ruta, acceso, body, respuesta y códigos de error por status
│   ├── openapi.ts            construye el documento OpenAPI 3.1 a partir de la tabla
│   └── generate-openapi.ts   escribe openapi.json
└── openapi.json              generado: no se edita a mano
```

**Para cambiar un endpoint:**
1. Cambia el esquema y su entrada en `routes.ts`.
2. Cambia el controller o el presenter de la API. TypeScript señala lo que no encaja.
3. Ejecuta `pnpm --filter @selfprint/api-contract gen:openapi`.
4. Ejecuta `pnpm -r test`. Una respuesta que no cumpla el contrato da 500 `CONTRACT_VIOLATION` en el e2e que la provoque.

**Para el vibe coder**, desde el checkout o el admin:

```ts
import type { OrderResponse, BodyOf, SuccessOf, ErrorCodeOf } from '@selfprint/api-contract';

type Pay = BodyOf<'payOrder'>;            // { sourceToken: string }
type Paid = SuccessOf<'payOrder'>;        // PayResponse
type PayError = ErrorCodeOf<'payOrder'>;  // 'PAYMENT_DECLINED' | 'QUOTE_EXPIRED' | … : un switch exhaustivo
```

Un `import type` no añade nada al bundle. Para validar un formulario con las reglas de la API, se importa el esquema: `PriceListBody.safeParse(form)`.

### D-121 · `@selfprint/api-contract`: el contrato HTTP en Zod, con una tabla de rutas
- **Qué:**
  - un paquete con los esquemas Zod de cada **petición**, cada **respuesta** y cada **error** de las 27 rutas del checkout y del admin;
  - `routes`, una tabla con lo siguiente de cada ruta: método, ruta, acceso, parámetros, cabeceras, body, respuesta de éxito y códigos de error por status;
  - tipos inferidos (`OrderResponse`, `PrinterCreateBody`…) y tres ayudas para los frontends: `BodyOf`, `SuccessOf` y `ErrorCodeOf`;
  - los bodies que estaban en la API se mueven aquí: los de `admin-setup.schemas.ts`, el de subir el archivo, el de las opciones, el del pago y la cabecera `Idempotency-Key`;
  - enums cerrados donde antes había `string`: estado del pedido, `stage`, `rejectReason`, y los estados del pago, la impresora, el conector y los trabajos.
- **Dónde:** `packages/api-contract/src/`. Usa sintaxis borrable e imports con `.ts` (D-046). Depende de `zod` 4.6.7, la misma versión que el resto del repo, y de `@selfprint/domain`, del que toma los enums y los límites (`SHOP_SETTING_BOUNDS`).
- **Reglas del cable**, iguales en todas las rutas:
  - fechas como cadena ISO 8601 en UTC;
  - dinero en centavos enteros (`…Cents`);
  - ids UUID;
  - objetos **estrictos**: un campo que el contrato no lista es una violación.
- **Por qué:**
  - el contrato eran tipos `*Response` sueltos en cada controller, y el admin devolvía tal cual los tipos de los casos de uso, con `Date`. Un cambio interno cambiaba el contrato sin que nadie lo decidiera (lo que D-053 quería evitar);
  - los frontends no tenían de dónde importar los tipos.
- **Objetivo:** una sola fuente de verdad para la API, los frontends y el OpenAPI.
- **Alternativas descartadas:**
  - **tipos de TypeScript sin Zod:** no validan en tiempo de ejecución ni generan un OpenAPI;
  - **un OpenAPI escrito a mano como fuente:** es otra fuente que se desincroniza, por lo mismo que se descartó AsyncAPI para el conector (D-019);
  - **`@nestjs/swagger` con DTOs decorados:** duplica la validación con Zod (D-067) y deja el contrato dentro de la API, donde los frontends no pueden importarlo.
- **Si cambia el requisito:** un endpoint nuevo necesita sus esquemas, su entrada en `routes.ts`, un controller tipado y `gen:openapi`. Si falta la entrada, falla el test de cobertura (D-124).
- **Concepto:** *contract-first*. El contrato es un artefacto versionado que ambos lados importan, no una conversación.

### D-122 · Las respuestas se construyen con los tipos del contrato
- **Qué:**
  - cada controller declara `Promise<XResponse>`, con el tipo del contrato;
  - un presenter en `http/` construye cada respuesta como un objeto literal nuevo. Son `admin-presenters.ts`, `OrderPresenter` y `toResponse` del checkout. Cada `Date` pasa a cadena ISO;
  - para que los tipos encajen:
    - `PayOrderResult.orderStatus` y `PayContext.order.status` pasan de `string` a `OrderStatus`;
    - `documents.reject_reason` es texto en la base de datos. Se estrecha con `isDocumentRejectReason`, nuevo en `@selfprint/domain`. Un valor desconocido, que sería un fallo del doc-worker, se muestra como `PROCESSING_FAILED`, el motivo que ya significa "que lo mire una persona".
- **Dónde:** `apps/api/src/modules/*/http/`, `payments/application/pay-order.use-case.ts`, `payment.repository.port.ts`, `packages/domain/src/documents/upload-policy.ts`.
- **Por qué un objeto literal y no solo la anotación de tipo:** TypeScript compara por estructura. Si se devuelve un objeto que ya existe, un campo de más pasa sin error. En un literal nuevo, TypeScript rechaza cualquier campo que el tipo no tenga (*excess property check*).
- **Objetivo:** que la API no compile si lo que devuelve no es el contrato.
- **Los casos de uso no importan el contrato** (D-049): `application/` no sabe nada de HTTP, y la traducción ocurre en `http/`.
- **Alternativa descartada:** un serializador genérico que convierta todas las fechas. Es más corto, pero un campo nuevo de un caso de uso llegaría al cliente sin que nadie lo decidiera.
- **Si cambia el requisito:** un campo nuevo en una respuesta se añade al contrato, al presenter (TypeScript lo exige) y a `openapi.json`.
- **Concepto:** *DTO mapping* en la frontera. El modelo interno y el contrato público evolucionan por separado.

### D-123 · Errores: una sola forma, siempre con `code`, y los códigos de cada ruta en el contrato
- **Qué:**
  - todo error es `ApiError = { code, message?, issues?, declineCode? }`;
  - cada ruta lista sus códigos por status. Los de su guard se añaden solos según el acceso (`ACCESS_ERRORS`): 401 y 404 del token del pedido; 401 y 403 del login; 404 `TENANT_NOT_FOUND`; 403 `OWNER_ONLY`;
  - `ApiErrorFilter` es un filtro global `@Catch()`, registrado antes que `DomainErrorFilter` para que este siga ganando con los errores de dominio:
    - una `HttpException` con `code` deja solo los campos del contrato. Quita `statusCode` y `error`, que repiten el status HTTP. Eso afecta, por ejemplo, al 404 de `GET /q/:token`;
    - una `HttpException` sin `code` es una de Nest: un UUID mal formado en la ruta, o una ruta inexistente. Recibe un código según su status: 400 `VALIDATION_FAILED`, 404 `NOT_FOUND`, 413 `PAYLOAD_TOO_LARGE`, y `HTTP_<status>` en cualquier otro caso;
    - un error del *body parser* de Express (JSON mal formado, body demasiado grande) no es una `HttpException`: es un objeto de `http-errors` con `statusCode` y `expose: true`. Recibe el código de su status, igual que el caso anterior. Sin esto, el `@Catch()` lo habría convertido en 500, cuando el filtro por defecto de Nest respondía 400;
    - cualquier otra excepción es un fallo: 500 `INTERNAL_ERROR`, con el detalle en el log y nunca en la respuesta.
  - **errores genéricos** (`GENERIC_ERROR_CODES`): pueden llegar en cualquier llamada, porque se responden antes de que actúe la ruta o porque son un fallo. Son 400 `VALIDATION_FAILED` (JSON mal formado), 404 `NOT_FOUND` (ruta inexistente), 413 `PAYLOAD_TOO_LARGE` y 500 `INTERNAL_ERROR`. La descripción de `openapi.json` los nombra.
- **Dónde:** `packages/api-contract/src/errors.ts` y `routes.ts`; `apps/api/src/common/http/api-error.filter.ts` y `bootstrap.ts`.
- **Por qué:** los errores propios de Nest salían sin `code`, con la forma `{ statusCode, message, error }`. Eso incumplía la regla de AGENTS.md §5, y el frontend no podía decidir por `code`.
- **Objetivo:** que el frontend pueda hacer siempre `switch (error.code)`. Con `ErrorCodeOf<'ruta'>`, el switch es exhaustivo.
- **Reglas:**
  - `message` es para el log y para quien desarrolla. **Nunca se muestra al usuario**;
  - los errores genéricos no aparecen en la lista de cada ruta, así que el frontend necesita siempre un caso por defecto. `ErrorCodeOf` sí los incluye;
  - `INVALID_MONEY` e `INVALID_BPS` significan datos corruptos (D-054) y no están en ninguna ruta. Si un test los provoca, falla.
- **Alternativas descartadas:**
  - **RFC 9457 (`application/problem+json`):** es el estándar, pero el proyecto ya decide por `code` (D-052, D-067), y cambiar la forma rompería todos los tests sin aportar nada al MVP;
  - **una unión discriminada por `code`**, con `declineCode` solo en `PAYMENT_DECLINED`: más precisa, pero complica los tipos y el OpenAPI por dos campos opcionales.
- **Si cambia el requisito:** un código nuevo se añade a su ruta en `routes.ts`, y después se regenera `openapi.json`. Si se olvida, el e2e que lo provoque falla con `CONTRACT_VIOLATION` (D-124).
- **Concepto:** el **contrato de errores** es tan público como el de éxito. Lo que el cliente puede hacer depende de distinguir "corrige el formulario", "algo cambió, recarga" y "no es culpa tuya".

### D-124 · La API no puede separarse del contrato: cada e2e lo comprueba, y CORS sale de él
- **Qué:**
  - **cada respuesta de cada e2e se valida.** `createTestApp` instala `installContractCheck`, que envuelve `res.json`, busca la ruta (`req.route.path`) en la tabla y valida el status y el cuerpo con `contractProblems`, errores incluidos. Si no ha actuado ninguna ruta (`req.route` vacío: ruta inexistente, JSON mal formado), `unroutedProblems` solo admite un error genérico con su status (D-123). Si no cumple, la respuesta pasa a ser 500 `CONTRACT_VIOLATION`, con la lista de problemas en el cuerpo y en la consola, y el test falla;
  - **misma lista de rutas.** `test/contract.e2e.test.ts` compara las rutas que registra Express con las de la tabla. Solo quedan fuera, con su motivo, las que tienen otro contrato (`OUTSIDE_THE_CONTRACT`): `/health`, `/agent/v1/pair` (`edge-protocol`) y los webhooks del proveedor de pago. El mismo archivo prueba los errores que ningún otro test alcanza: ruta inexistente, UUID y JSON mal formados, y un error inesperado que no revela nada;
  - **CORS sale de la tabla.** Los métodos permitidos (`CORS_METHODS`) se calculan a partir de `routes`.
- **Dónde:** `apps/api/test/support/contract-check.ts` y `test-app.ts`, `apps/api/test/contract.e2e.test.ts`, `contractProblems` y `unroutedProblems` en `packages/api-contract/src/routes.ts` y `CORS_METHODS` en `apps/api/src/bootstrap.ts`.
- **Fallo que arregla:** CORS solo admitía `GET`, `POST`, `PUT` y `DELETE`. El admin no habría podido cambiar la tienda, las ubicaciones ni las impresoras desde el navegador, porque usan `PATCH` (bloque 6b). Ningún test lo vio porque supertest no hace la petición previa de CORS (*preflight*), y el navegador sí. Ahora un test la hace con `PATCH`. Con la lista anterior, ese test falla.
- **Por qué:** los tipos (D-122) no ven ni el status, ni los errores, ni una ruta nueva sin contrato.
- **Objetivo:** que los e2e que ya existen comprueben el contrato sin reescribirlos.
- **Solo en los tests:** en producción, validar cada respuesta costaría CPU, y un campo de más tumbaría la petición de un cliente real en lugar de un test.
- **Visto fallar** (AGENTS.md §5), con un campo de más, `platformFeeCents`, en la cotización de `OrderPresenter`:
  - `pnpm typecheck` de la API falla (D-122);
  - en `orders.e2e` y `payments.e2e`, 14 de 19 tests fallan con `CONTRACT_VIOLATION: quote: Unrecognized key: "platformFeeCents"`. Sin el campo, pasan.
- **Alternativas descartadas:**
  - **un interceptor de Nest:** no ve las respuestas de error, porque los filtros actúan después;
  - **`Schema.parse(res.body)` en cada test:** cientos de líneas, y fácil de olvidar en el test siguiente.
- **Si cambia el requisito:** una ruta que no sea de los frontends (otro webhook, por ejemplo) va en `OUTSIDE_THE_CONTRACT` con su motivo.
- **Concepto:** *contract testing*. Entre equipos y repositorios se usa Pact (*consumer-driven contracts*). En un monorepo basta con validar contra el esquema compartido.

### D-125 · OpenAPI 3.1 generado desde Zod, sin dependencias nuevas
- **Qué:**
  - `buildOpenApiDocument()` usa `z.toJSONSchema`, que trae Zod 4.6.7. Su dialecto, JSON Schema draft 2020-12, es el de OpenAPI 3.1;
  - los esquemas con `.meta({ id })` son los componentes con nombre, y se referencian con `$ref`. Por ejemplo `OrderResponse`, `PrinterCreateBody`, `OrderStatus` o `IsoDateTime`;
  - los bodies se escriben en modo `input`: un campo con valor por defecto es opcional. El resto, en modo `output`;
  - el error de cada status es `ApiError` (`allOf`) con `code` limitado a los códigos de esa ruta;
  - `security`: `orderToken` en el checkout y `adminToken` en el admin;
  - `openapi.json` se sube a git, como el JSON Schema del conector (D-019).
- **Dónde:** `packages/api-contract/src/openapi.ts`, `openapi-file.ts`, `generate-openapi.ts` y `openapi.json`. Se regenera con `pnpm --filter @selfprint/api-contract gen:openapi`.
- **Tests:** `openapi.test.ts` falla en estos casos:
  - el archivo de git no es el que genera el código;
  - un `$ref` no apunta a ningún componente;
  - un parámetro de la ruta no está declarado;
  - un componente que no es un body cambia entre `input` y `output`. Entonces un `$ref` significaría dos cosas distintas.
- **Por qué:** el plan del proyecto prevé un cliente generado desde OpenAPI, y un OpenAPI se puede leer en cualquier visor.
- **Alternativas descartadas:**
  - **`@asteasolutions/zod-to-openapi` o `zod-openapi`:** añaden una dependencia y su propia forma de registrar esquemas para algo que Zod 4 ya hace;
  - **`@nestjs/swagger`:** ver D-121.
- **Cómo lo usa el frontend:** hay dos opciones, y elige el vibe coder (Pendientes):
  1. importar los tipos del paquete, sin generar nada, porque está en el mismo monorepo;
  2. generar un cliente con `openapi-typescript` + `openapi-fetch` a partir de `openapi.json`.
- **Ojo:** los `id` viven en el registro global de Zod, y dos esquemas con el mismo `id` hacen fallar la carga del paquete.
- **Si cambia el requisito:** servir el documento desde la API (`GET /openapi.json`) es una ruta más. Hoy no hace falta, porque los frontends están en el repo.
- **Concepto:** OpenAPI 3.1 es JSON Schema 2020-12 más las operaciones HTTP, así que generarlo es casi gratis.
- **Ampliada por D-136:** el admin usa la opción 1, los tipos del paquete con un `fetch` tipado por `routes`. El checkout aún puede elegir.

### D-126 · El checkout no sigue el pedido después de pagar: solo consulta mientras se revisa el archivo
- **Qué:**
  - **decisión del tech lead (8 dic 2026);**
  - `GET /orders/:id` cada 1–2 s, solo mientras `document.stage` sea `PROCESSING` (unos segundos, D-086);
  - tras el 202 de `POST /orders/:id/payment`, el checkout muestra una pantalla final con el código corto y no hace más consultas;
  - ni consultas periódicas (*polling*) ni SSE para "imprimiendo" o "terminado". El paso 22 de `flujo.md` sale del MVP.
- **Cierra** el pendiente "Polling o SSE para el estado del pedido en el checkout" de `flujo.md`.
- **Por qué:**
  - el precio depende del número de páginas, que da el doc-worker. Esa espera es necesaria;
  - después de pagar, el cliente recoge en el mostrador con el código corto. Si algo sale mal, decide una persona de la tienda desde el admin (D-113), no el cliente.
- **Alternativas descartadas:**
  - **SSE:** `EventSource` no envía la cabecera `Authorization`, así que habría que poner el token en la URL (acaba en los logs) o leer el stream con `fetch`. Además necesita *keepalive* por el límite de 60 s del ALB y una forma de avisar a la instancia correcta cuando el worker o el conector cambian el pedido;
  - **consultar hasta un estado final:** más carga, para una pantalla que el MVP no necesita.
- **Si cambia el requisito:** para mostrar "imprimiendo" o "listo", basta con consultar `GET /orders/:id` también tras el pago, mientras `status` sea `QUEUED` o `PRINTING`. La API ya lo da. SSE necesitaría un endpoint nuevo y otra decisión.
- **Concepto:** no construir tiempo real hasta que alguien lo necesite (YAGNI).

### D-127 · El checkout guarda el `accessToken` en `sessionStorage`, con una clave por pedido
- **Qué:**
  - **decisión del tech lead (8 dic 2026);**
  - tras `POST /q/:token/orders`, el checkout guarda el token en `sessionStorage`, con una clave que incluye el `orderId`;
  - una recarga sigue donde estaba, sin subir otra vez el archivo. Pasa, por ejemplo, cuando Safari en iPhone recarga la pestaña al volver del selector de archivos o de otra app;
  - al recargar la pantalla final, un solo `GET` vuelve a mostrar el código corto;
  - al cerrar la pestaña, el token desaparece.
- **Cierra** el pendiente "Dónde guarda el frontend el `accessToken`" de `api.md`.
- **Por qué:** con D-126, el token solo vive entre crear el pedido y pagar, unos minutos. La única pregunta que quedaba era qué pasa al recargar.
- **Alternativas descartadas:**
  - **solo en memoria:** recargar obliga a escanear otra vez y empezar un pedido nuevo; el viejo caduca solo a las 24 h (D-106);
  - **fragmento de la URL** (`/o/<id>#<token>`): queda en el historial, y quien vea o reciba la URL ve el pedido;
  - **`localStorage`:** sobrevive a cerrar el navegador, y en un móvil compartido la siguiente persona ve el pedido.
- **Riesgo:** un XSS en el checkout podría leer `sessionStorage`, igual que leería la memoria durante la sesión. Se mitiga con una CSP estricta y sin scripts de terceros, salvo el SDK del proveedor de pago (vibe coder).
- **No cambia la API.** La descripción de `accessToken` en el contrato lo recuerda.
- **Si cambia el requisito:** un enlace de seguimiento por email llevaría el token en el fragmento de la URL (D-061).
- **Concepto:** un *bearer token* debe vivir lo menos posible y en el sitio más estrecho que cumpla su función.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Cómo consume el checkout el contrato: tipos del paquete directamente o cliente generado (`openapi-typescript` + `openapi-fetch`). El admin ya decidió: tipos del paquete y un `fetch` tipado (D-136) | Vibe coder | `apps/checkout` (D-125) |
| Servir `openapi.json` desde la API o publicar un visor (Swagger UI, Scalar) | Tech lead + vibe coder | `bootstrap.ts` (D-125) |
| Versionar la API (`/v1`) cuando haya clientes fuera de este repo | Tech lead | `routes.ts` y controllers |
