# API del admin (módulo `admin`)

Bloque 6: lo que usa el panel de la tienda. Los dos bloques están hechos:
- **6a:** el login, el acceso por tienda, lo que necesita a una persona y cómo resolverlo;
- **6b:** los roles, la tienda y sus ubicaciones, las impresoras, los precios, los QR y los conectores.

Bloque 8: buscar impresoras a través de un conector y vincularlas a las impresoras de la tienda (D-131 a D-134; el protocolo en `edge-protocol.md`, D-129 y D-130, y la entrega en `gateway-conector.md`, D-133).

Página de prueba: una página gratis por el conector de una impresora, pedida desde el admin (D-149; la pantalla en `admin-web.md`, D-150).

```
apps/api/src/modules/admin/
├── application/
│   ├── admin-identity.port.ts           quién llama: el proveedor de login detrás de una interfaz (D-111)
│   ├── admin.repository.port.ts         usuarios, membresías, detalle de pedido, resolver
│   ├── resolve-order.use-case.ts        cobrar, anular o reimprimir (D-113)
│   ├── shop-setup.repository.port.ts    tienda, ubicaciones, impresoras, precios, QR y conectores (6b)
│   ├── setup-rules.ts                   reglas puras: dónde puede ir una impresora, a quién reenviar config.sync, estado de un conector, vínculo con el dispositivo (D-131, D-134)
│   ├── manage-printers.use-case.ts      crear, cambiar y vincular impresoras, y avisar al gateway (D-117, D-134)
│   ├── manage-agents.use-case.ts        alta, código nuevo y revocación de conectores (D-118); si están conectados (D-132)
│   ├── discover-printers.use-case.ts    pedir una búsqueda de impresoras y enseñar la última (D-132)
│   ├── printer-qr.use-case.ts           URL del QR y reemisión (D-119)
│   ├── print-test-page.use-case.ts      página de prueba gratis por el conector (D-149)
│   ├── test-page-rules.ts               regla pura: lo que necesita la página de prueba (D-149)
│   ├── test-page-pdf.ts                 el PDF de una página, generado en la API (D-149)
│   └── test-page.port.ts                guardar el PDF y escribir el pedido de prueba (D-149)
├── infrastructure/
│   ├── fake-admin-identity.ts           login falso para desarrollo y tests
│   ├── prisma-admin.repository.ts
│   ├── prisma-shop-setup.repository.ts
│   ├── prisma-test-page.repository.ts   pedido de prueba, documento, trabajo e historial en una transacción (D-149)
│   └── s3-test-page-storage.ts          el PDF de la prueba en el bucket `clean` (D-149)
└── http/
    ├── admin-auth.guard.ts              token → usuario → miembro de la tienda (D-112) → rol (@RequireRole, D-115)
    ├── admin-setup.schemas.ts           adaptador: los cuerpos de 6b vienen de @selfprint/api-contract (D-121); aquí solo se quitan los campos undefined de los PATCH
    ├── admin-presenters.ts              construyen cada respuesta con los tipos del contrato (D-122)
    ├── admin.controller.ts              6a
    ├── admin-shop.controller.ts         tienda y ubicaciones
    ├── admin-printers.controller.ts     impresoras, precios y QR
    └── admin-agents.controller.ts       conectores y búsqueda de impresoras
```

Todas las rutas llevan `Authorization: Bearer <token del login>`. En local, `fake-admin:<auth_provider_id>`. Las de 6b cuelgan de `/admin/tenants/:tenantId`, que en la tabla se abrevia `…`.

| Ruta | Quién | Uso |
|---|---|---|
| `GET /admin/me` | Cualquiera con cuenta | La persona y sus tiendas con su rol, para elegir una |
| `GET …/attention` | Miembro | Lo que necesita a una persona en esa tienda (D-114) |
| `GET …/orders/:orderId` | Miembro | Pedido, pago, intentos de impresión e historial |
| `POST …/orders/:orderId/resolution` | Miembro | `{ action: "CAPTURE" \| "VOID" \| "REPRINT" }` → 202, o 409 si no se puede (D-113) |
| `GET …` · `PATCH …` | Miembro · `OWNER` | La tienda. Solo se cambian `name` y `notificationEmail` (D-116) |
| `GET …/locations` · `POST …/locations` · `PATCH …/locations/:id` | Miembro · `OWNER` · `OWNER` | Ubicaciones (D-116) |
| `GET …/printers` · `GET …/printers/:id` | Miembro | Impresoras, con su estado, conector y precios |
| `POST …/printers` · `PATCH …/printers/:id` | `OWNER` | Crear y cambiar. Reenvía `config.sync` si hace falta (D-117). Vincular a un dispositivo encontrado es este `PATCH` con `{ agentId, ippUri, deviceUuid }` (D-134) |
| `PUT …/printers/:id/prices` | `OWNER` | `{ minimumOrderCents, prices: [{ paperSize, colorMode, perImpressionCents }] }`: sustituye la lista entera (D-120) |
| `GET …/printers/:id/qr` | Miembro | `{ printerId, qrVersion, token, url }` para imprimir la pegatina (D-119) |
| `POST …/printers/:id/qr/reissue` | `OWNER` | QR nuevo: las pegatinas anteriores dejan de valer (D-119) |
| `POST …/printers/:id/test-page` | Miembro | `{ paperSize, colorMode }` → 202 `{ orderId, shortCode }`: una página de prueba gratis por el conector. 409 `PRINTER_NOT_ACCEPTING_ORDERS`, 422 `PRICE_NOT_CONFIGURED` (D-149) |
| `GET …/agents` | Miembro | Conectores, con su estado (`WAITING_FOR_PAIRING`, `PAIRING_EXPIRED`, `PAIRED`, `REVOKED`) y `online` (D-132) |
| `POST …/agents` | `OWNER` | `{ locationId, name }` → 201 `{ agentId, pairingCode, expiresAt }`. El código se muestra **una vez** (D-118) |
| `POST …/agents/:id/pairing-code` | `OWNER` | Código nuevo para el mismo conector: la clave instalada deja de valer al instante (D-118) |
| `POST …/agents/:id/revoke` | `OWNER` | Revocación definitiva (D-118) |
| `POST …/agents/:id/discovery` | `OWNER` | `{ probe? }` → 202 con la búsqueda. Si ya hay una en curso, devuelve esa (D-132) |
| `GET …/agents/:id/discovery` | Miembro | La última búsqueda: `PENDING`, `DONE` (con lo encontrado y `linkedPrinter`) o `EXPIRED` (D-132) |

Errores de 6b: 403 `OWNER_ONLY` (D-115) · 404 cuando el id de la **ruta** no es de la tienda (`PRINTER_NOT_FOUND`, `LOCATION_NOT_FOUND`, `AGENT_NOT_FOUND`) · 422 cuando el **cuerpo** nombra algo que no se puede usar (`LOCATION_NOT_FOUND`, `AGENT_NOT_FOUND`, `AGENT_REVOKED`, `AGENT_IN_OTHER_LOCATION`) · 409 `PRINTER_HAS_OPEN_JOBS`, `AGENT_REVOKED` (código nuevo para uno revocado) y `QR_VERSION_EXHAUSTED`.

Errores del bloque 8: 409 `DEVICE_ALREADY_LINKED` (D-134) · 409 `AGENT_OFFLINE` y `AGENT_REVOKED` al buscar · 404 `DISCOVERY_NOT_FOUND` si el conector nunca buscó (D-132).

### D-111 · Login del admin: Clerk en producción, proveedor falso mientras tanto
- **Qué:** el login va detrás de `AdminIdentityVerifier`. Hoy solo existe `FakeAdminIdentity`: el token `fake-admin:<auth_provider_id>` nombra al usuario sin verificar nada. `ADMIN_AUTH_PROVIDER` solo admite `fake`, y `env.ts` lo **rechaza en producción**, igual que el proveedor de pago falso (D-099).
- **Dónde:** `admin-identity.port.ts`, `fake-admin-identity.ts`, `admin.module.ts` (factory de `ADMIN_IDENTITY`) y `config/env.ts`.
- **Por qué:**
  - **decisión del tech lead (8 dic 2026):** se usará Clerk, pero se conecta antes de desplegar en AWS, no ahora. Así el admin avanza sin esperar a crear la cuenta;
  - **Clerk frente a Better Auth:**
    - el plan gratis de Clerk cubre de sobra el piloto (hoy 50.000 usuarios recurrentes y 100 organizaciones);
    - Clerk manda él los emails de invitación y de recuperar la contraseña. Con Better Auth tendríamos que enviarlos nosotros, y los emails pasaron a la fase 2 (D-105);
  - **una clave en el frontend no sirve:** el JavaScript del navegador es público. No identifica ni a la tienda ni a la persona, y no se puede revocar a un solo empleado.
- **Si cambia el requisito:** conectar Clerk es escribir un adaptador que verifique su JWT y devuelva `authProviderId`, y añadir `clerk` a `ADMIN_AUTH_PROVIDER`. Nada más cambia. Cambiar a Better Auth es lo mismo. Está en `docs/antes-de-produccion.md`.
- **Concepto:** **autenticación** (quién eres, la da el proveedor) frente a **autorización** (qué puedes hacer, es nuestra: D-112).

### D-112 · Acceso por tienda: membresía comprobada en cada petición
- **Qué:** `AdminAuthGuard`:
  1. verifica el token (sin token o no válido: 401);
  2. busca al usuario en `users` por `auth_provider_id` (no existe: 403 `NO_ACCOUNT`, es decir, tiene login pero nadie lo invitó aquí);
  3. en `/admin/tenants/:tenantId/**`, exige que sea miembro de esa tienda. Si no lo es, 404 `TENANT_NOT_FOUND`, la misma respuesta que una tienda que no existe.

  El rol (`OWNER` o `STAFF`) queda en la petición. En 6a los dos roles pueden todo; 6b reservará a `OWNER` los precios y las impresoras.
- **Dónde:** `admin-auth.guard.ts` y `PrismaAdminRepository.findUser/findMemberships/findRole`.
- **Por qué:**
  - la tienda va en la ruta, no en el token: una persona puede trabajar en varias tiendas, y cada petición dice en cuál;
  - con el `tenantId` ya comprobado, todo lo demás va por `TenantDb`, y RLS impide ver otra tienda aunque falle un filtro;
  - el 404 no revela qué tiendas existen.
- **SystemDb:** solo para dos lecturas antes de saber la tienda. Ambas por un id único:
  - el usuario por su `auth_provider_id` (`users` no tiene tienda);
  - las membresías de **ese** usuario (`/admin/me`).
- **Si cambia el requisito:** permisos por rol, con un decorador `@RequireRole('OWNER')` que mire `AdminAccess.role` (hecho en 6b: D-115). Tests: `test/admin.e2e.test.ts` ("login and access").

### D-113 · Resolver pedidos: cobrar, anular o reimprimir
- **Qué:** `POST …/resolution` con una acción:

  | Pedido | `CAPTURE` | `VOID` | `REPRINT` |
  |---|---|---|---|
  | `NEEDS_ATTENTION` | → `COMPLETED` y se cobra | → `CANCELLED` y se libera | → `QUEUED`, trabajo nuevo (intento + 1) |
  | `PARTIAL` | se cobra todo; el pedido sigue `PARTIAL` | se libera; el cliente no paga | 409: `PARTIAL` es final |
  | otro estado | 409 `INVALID_ORDER_STATE` | 409 | 409 |

- **Reglas:**
  - **El dinero va siempre por la outbox**, en la misma transacción que la decisión (D-101). Con la fila del pedido bloqueada, como al pagar.
  - **En `PARTIAL` solo se decide una vez.** Si ya hay un cobro o una anulación en camino, 409 `ALREADY_SETTLING`. Si ya no hay dinero retenido, 409 `NO_AUTHORIZED_PAYMENT`. La decisión queda en el historial como `PARTIAL → PARTIAL` con `reason = RESOLVED_<acción>`.
  - **Reimprimir solo con el dinero retenido.** Si no, se imprimiría gratis: 409 `NO_AUTHORIZED_PAYMENT`. El trabajo nuevo usa el precio congelado del pedido; el plazo de 15 min del precio no aplica, porque el cliente ya pagó. `QueuePlan.from` admite ahora `NEEDS_ATTENTION` además de `QUOTED`, y `DispatchPrintJob.planReprint` lo prepara.
  - **El historial guarda quién decidió:** `actor = user:<id>`.
- **Dónde:** `resolve-order.use-case.ts`, `PrismaAdminRepository.settle/reprint`, `DispatchPrintJob.planReprint` y `queueOrderInTx` (`plan.from`).
- **Por qué:** `NEEDS_ATTENTION` y `PARTIAL` dejan el dinero retenido a propósito (D-101): la máquina no sabe si se imprimió bien. Sin esta pantalla, ese dinero caduca a los 6–7 días.
- **Alternativa descartada:** cobrar solo una parte en `PARTIAL`. Necesita que el proveedor lo permita (Stripe sí; Square cambiando el importe antes de capturar) y una regla de negocio (¿proporcional a las páginas?). Ver Pendientes.
- **Si cambia el requisito:** una acción nueva es una fila más en la tabla de arriba, implementada en `PrismaAdminRepository`. Tests: "resolving orders".
- **Concepto:** **human-in-the-loop**. Lo que el sistema no puede saber (¿salió bien la hoja?) lo decide una persona, pero el sistema garantiza que su decisión se aplique entera o nada.
- **Ampliada por D-118:** revocar un conector manda sus trabajos sin terminar a esta misma pantalla.

### D-114 · Lo que necesita a una persona, por tienda
- **Qué:** `GET …/attention` devuelve el mismo resumen que el informe horario (D-108), solo de esa tienda: recuento e ids por apartado. `AttentionReport.forTenant` lo calcula con `TenantDb` (RLS), más un filtro explícito por tienda para `outbox_events`, que no tiene RLS. No escribe nada en el log.
- **Dónde:** `AttentionReport.forTenant` y `PrismaAttentionRepository.summarize({ tenantId })`.
- **Por qué:** sustituye a los emails en el MVP (D-105). El admin lo muestra al entrar como un contador, y con los ids abre el detalle de cada pedido.
- **Si cambia el requisito:** si el admin necesita más campos en la lista (código corto, importe), añadir un endpoint de listado. Hoy el detalle ya los da. Test: "attention and order detail".

### D-115 · Permisos por rol: `@RequireRole('OWNER')` en el guard
- **Qué:**
  - **decisión del tech lead (8 dic 2026):**
    - `STAFF` lo ve todo: tienda, ubicaciones, impresoras, precios, conectores y el QR, para reimprimir una pegatina perdida. También resuelve pedidos, como en 6a;
    - solo `OWNER` cambia la tienda, las ubicaciones, las impresoras y los precios, reemite un QR y añade, empareja o revoca conectores;
  - una ruta se marca con `@RequireRole('OWNER')`. `AdminAuthGuard` lo lee con `Reflector` después de comprobar la membresía (D-112). Un `STAFF` recibe **403 `OWNER_ONLY`**;
  - el decorador solo admite `'OWNER'`: `STAFF` es el rol más bajo, así que exigirlo no aporta nada. Usarlo en una ruta sin `:tenantId` es un error de programación, y el guard lanza un error.
- **Dónde:** `http/admin-auth.guard.ts` (`RequireRole`) y los tres controllers de 6b.
- **Por qué 403 y no 404:** el 404 de D-112 existe para no revelar qué tiendas hay. Un `STAFF` ya sabe que la tienda existe. Con 403, el admin puede decirle que se lo pida al dueño.
- **Objetivo:** el dinero (precios) y la seguridad (conectores, QR) quedan en manos del dueño. El día a día (ver el estado, resolver pedidos) no lo necesita.
- **Alternativa descartada:** comprobar el rol dentro de cada caso de uso. Se repite en cada método, y un olvido no se ve en el controller.
- **Si cambia el requisito:**
  - para que `STAFF` pueda una acción más, se quita `@RequireRole('OWNER')` de esa ruta. El test "only the OWNER changes…" lista todas las escrituras y romperá: hay que quitarla de allí también;
  - un rol nuevo (por ejemplo `MANAGER`) necesita el enum `MemberRole` (migración), `AdminRole`, y que el decorador acepte una lista o un orden de roles.
- **Probado:** quitando la comprobación del guard, el test "only the OWNER changes…" falla (200 en vez de 403).
- **Concepto:** **RBAC** (*role-based access control*). La autorización se declara en la ruta, a la vista, y la aplica un solo sitio.

### D-116 · La tienda y sus ubicaciones: qué cambia la tienda y qué no; nada se borra
- **Qué:**
  - `PATCH …` solo admite `name` y `notificationEmail`. Plan, comisión, proveedor de pago y estado (`ONBOARDING`, `ACTIVE`, `SUSPENDED`) son de la plataforma: enviarlos da 400, porque el esquema es estricto;
  - las ubicaciones se crean y se cambian. `state` va en dos mayúsculas (`FL`), `zip` es un ZIP de EE. UU. y `timezone` debe ser una zona IANA válida (por defecto `America/New_York`);
  - **no hay DELETE** en 6b: una ubicación tiene impresoras y conectores, y una impresora tiene pedidos (claves foráneas sin cascada). Una impresora se retira con `enabled: false`;
  - **crear una tienda no está aquí** (decisión del tech lead, 8 dic 2026). Para el piloto, la crea la plataforma con un script, y el panel de plataforma llegará con las invitaciones de Clerk (Pendientes).
- **Dónde:** `http/admin-shop.controller.ts`, `http/admin-setup.schemas.ts`, `PrismaShopSetupRepository`.
- **Por qué se valida el estado y el condado:** el impuesto depende de ellos (D-063), y un error al teclearlos cambiaría el precio de todos los pedidos de esa ubicación.
- **Si cambia el requisito:**
  - borrar ubicaciones vacías: un `DELETE` que compruebe que no tiene impresoras ni conectores (409 si los tiene);
  - el alta de tiendas por cuenta propia: `POST /admin/tenants` fuera de `:tenantId`. Necesita `SystemDb` (aún no hay tienda) o una función SQL, y una decisión nueva.
- **Concepto:** **borrado lógico** (`enabled: false`) frente a físico. El historial de pedidos necesita que la impresora siga existiendo.
- **Ampliada por D-121:** los esquemas de estos cuerpos están ahora en `packages/api-contract/src/admin.ts`, para que el admin valide sus formularios con las mismas reglas.

### D-117 · Impresoras: dónde pueden ir y cómo se reenvía `config.sync`
- **Qué:**
  - **dónde puede ir una impresora** (`placementProblem`). Su conector debe ser de la misma tienda (si no, 422 `AGENT_NOT_FOUND`), estar sin revocar (`AGENT_REVOKED`) y estar en la misma ubicación (`AGENT_IN_OTHER_LOCATION`). La ubicación también debe ser de la tienda (`LOCATION_NOT_FOUND`). Sin conector (`agentId: null`) es válida, pero no acepta pedidos;
  - **una impresora nueva nace `OFFLINE`.** El heartbeat de su conector la pone `ONLINE` cuando ya la tiene en su lista (D-092);
  - **`config.sync`** (`agentsToResync`). Si cambia algo que ve el conector (`name`, `vendor`, `ippUri`, `enabled`), se sube `edge_agents.config_version` de su conector. Si la impresora cambia de conector, se sube en el viejo y en el nuevo. Va en la **misma transacción** que el cambio. Los precios y los límites no cuentan: el conector no los ve;
  - **después del commit**, `ManagePrinters` avisa al gateway (`AgentNotifier.configChanged`):
    - si el socket está en esta instancia, la sesión envía `config.sync` al momento;
    - si está en otra, esa instancia lo ve en su `tick` (cada `AGENT_ACK_TIMEOUT_SECONDS`): compara `config_version` con lo último que envió;
  - **un `config.sync` nuevo sustituye al anterior** que siga sin `ack`: el viejo deja de reenviarse. El conector debe ignorar un `configVersion` menor que el que ya tiene (`PROTOCOL.md`);
  - **no se cambia de conector con trabajos abiertos.** Si la impresora tiene trabajos sin terminar en su conector actual, cambiarla de conector da 409 `PRINTER_HAS_OPEN_JOBS`, porque ese conector dejaría de conocerla. Los demás campos sí se pueden cambiar;
  - la fila de la impresora se bloquea (`FOR UPDATE`) mientras se decide, para que dos cambios a la vez no calculen mal a quién reenviar.
- **Dónde:** `setup-rules.ts`, `manage-printers.use-case.ts`, `PrismaShopSetupRepository.createPrinter/updatePrinter`, `AgentSession.syncConfig`, `WsAgentGateway.configChanged/tick`, `PrismaAgentRepository.loadSessionState`.
- **Por qué la versión en la base de datos y no solo el aviso:** con varias instancias de la API, el socket puede estar en otra. Es el mismo patrón que los trabajos (D-096): aviso inmediato si se puede, y la base de datos como red de seguridad.
- **Coste:** una consulta más por conector conectado en cada `tick` (cada 10 s). Nada a la escala del piloto.
- **Alternativa descartada:** `LISTEN/NOTIFY` o Redis para avisar a la instancia correcta, por lo mismo que en D-096.
- **Si cambia el requisito:**
  - un campo nuevo que vea el conector: añadirlo a `PrinterConfig` (contrato), a `loadConfig` y a `agentsToResync`, con su test en `setup-rules.test.ts`;
  - permitir el cambio de conector con trabajos abiertos: esos trabajos tendrían que pasar a `UNKNOWN`, como al revocar (D-118).
- **Tests:** `setup-rules.test.ts` y "printers and config.sync" en `test/admin-setup.e2e.test.ts`.
- **Concepto:** **notificación más reconciliación**. El aviso da rapidez y el sondeo da garantía. Si el aviso se pierde, el sistema llega igual al estado correcto.
- **Ampliada por D-131 y D-134:** `deviceUuid` también cuenta como campo que ve el conector; vincular o desvincular cuenta como cambiar de conector; y desvincular (`ippUri: null`) una impresora con trabajos abiertos también da 409 `PRINTER_HAS_OPEN_JOBS`.

### D-118 · Conectores: alta, código nuevo y revocación (cierre `4401`)
- **Qué:**
  - **alta:** `POST …/agents` crea el conector en una ubicación y devuelve un código de 8 caracteres, válido 15 minutos. Se muestra **una vez**: solo se guarda su hash (D-091);
  - **código nuevo** (`…/pairing-code`), por ejemplo al cambiar el PC. Borra el hash de la clave actual, y la instalación vieja deja de valer **al instante**, no cuando se empareje la nueva. Sus trabajos siguen con el mismo conector: la instalación nueva dice `hello` sin ellos, y la reconciliación de D-097 decide (reenviar los `DISPATCHED`; `UNKNOWN` los aceptados). Un conector revocado no admite código nuevo (409 `AGENT_REVOKED`): hay que crear otro;
  - **revocar** es definitivo y se puede repetir:
    1. en una transacción: `revoked_at` (se conserva si ya estaba), sin código pendiente, y sus impresoras quedan **sin conector y `OFFLINE`** (motivo `agent-revoked`), así que el checkout deja de aceptar pedidos en ellas;
    2. se cierra su socket;
    3. cada trabajo sin terminar pasa a **`UNKNOWN`** (`AGENT_REVOKED`) y su pedido a **`NEEDS_ATTENTION`**, con el dinero retenido. Usa el mismo camino que un `job.failed` con resultado desconocido (`RecordJobEvent`), y el historial nombra a quien revocó (`user:<id>`);
  - **cierre `4401`:** cualquier cosa que invalide la clave cierra el socket con un código nuevo, `4401` ("empareja de nuevo"). Si el socket está en esta instancia, al momento (`AgentNotifier.credentialsRevoked`). Si está en otra, en su siguiente `tick`: la sesión guarda el hash de la clave con que se autenticó y lo compara con la base de datos. Una reconexión con la clave vieja recibe 401 en el upgrade (D-096);
  - la lista de conectores nunca devuelve el hash de la clave, solo si existe.
- **Dónde:** `manage-agents.use-case.ts`, `PrismaShopSetupRepository.createAgent/replacePairingCode/revokeAgent`, `WsAgentGateway` (`credentialsRevoked`, `tick`, `disconnectRevoked`), `CLOSE.CREDENTIALS_REVOKED` en `agent-session.ts`, `RecordJobEvent.execute(…, actor)`, `packages/edge-protocol/PROTOCOL.md`.
- **Por qué `UNKNOWN` también para los `DISPATCHED`:** sin el conector no se puede preguntar qué recibió. Un `DISPATCHED` pudo llegar con el `ack` perdido. Ante la duda decide una persona, nunca se reimprime solo (D-010).
- **Por qué los pasos 2 y 3 van después del commit, y por qué se puede repetir:** si la API cae entre el paso 1 y el 3, los trabajos quedan abiertos en un conector revocado. Llamar otra vez a `revoke` termina el trabajo: los encuentra y los pasa a `UNKNOWN`.
- **Alternativa descartada:** impedir revocar con trabajos abiertos. Revocar es una medida de seguridad (un PC robado) y no puede esperar.
- **Si cambia el requisito:**
  - reasignar automáticamente las impresoras a otro conector de la misma ubicación: decisión de negocio, porque hoy lo hace el dueño a mano;
  - que el conector vea por qué se le cerró: `4401` ya lo dice; el vibe coder debe parar y pedir un código, sin reconectar en bucle.
- **Cierra** el pendiente "Cerrar el socket de un conector al revocarlo" de `gateway-conector.md`.
- **Tests:** "connectors" en `test/admin-setup.e2e.test.ts`, también con la revocación decidida en "otra instancia" y vista en el `tick`.
- **Concepto:** **revocación de credenciales**. Revocar no basta si la sesión ya abierta sigue viva: hay que cortarla también.

### D-119 · QR: la URL la da la API; la imagen, el admin
- **Qué:**
  - `GET …/printers/:id/qr` devuelve `{ printerId, qrVersion, token, url }`, con `url = <CHECKOUT_BASE_URL>/q/<token>`. La firma es determinista, así que pedirlo otra vez da el mismo token: reimprimir una pegatina perdida no invalida las demás;
  - `POST …/qr/reissue` sube `printers.qr_version`. Todas las pegatinas anteriores responden `QR_REVOKED` en el checkout (D-042). Con `qr_version` en 65535 (el máximo del token, D-040), 409 `QR_VERSION_EXHAUSTED`;
  - **`CHECKOUT_BASE_URL`** pasa a `env.ts`: un origen exacto, `http://localhost:3001` por defecto y obligatoriamente `https://` en producción. Antes solo lo leía el seed, que ahora también usa 3001 por defecto;
  - **decisión del tech lead (8 dic 2026):** la API no dibuja la imagen. El admin genera el QR y la pegatina a partir de `url` (vibe coder).
- **Dónde:** `printer-qr.use-case.ts`, `admin-printers.controller.ts`, `config/env.ts`, `scripts/seed-dev.ts`.
- **Por qué https obligatorio en producción:** la URL va impresa en pegatinas que duran años. El valor por defecto (`localhost`) nunca debe llegar a una.
- **Alternativa descartada:** que la API devuelva un SVG. Necesita una dependencia nueva (`qrcode`) para algo que el navegador hace igual, y el diseño de la pegatina es cosa del admin.
- **Si cambia el requisito:** cambiar el dominio del checkout obliga a reimprimir todas las pegatinas (Pendientes de `qr-token.md`). Tests: "QR" en `test/admin-setup.e2e.test.ts` y `CHECKOUT_BASE_URL` en `env.test.ts`.
- **Concepto:** separar el **contenido** (la URL firmada, responsabilidad del servidor) de la **presentación** (la imagen, responsabilidad del cliente).

### D-120 · Precios: se sustituye la lista entera, con límites contra errores al teclear
- **Qué:**
  - `PUT …/printers/:id/prices` con `{ minimumOrderCents, prices: [...] }` reemplaza la lista entera y el pedido mínimo en una transacción. Una combinación que falte deja de ofrecerse, como hasta ahora;
  - la lista no puede estar vacía (para dejar de aceptar pedidos: `enabled: false`), ni repetir un tamaño y color;
  - **límites** (decisión del tech lead, 8 dic 2026), en `SHOP_SETTING_BOUNDS` de `@selfprint/domain`:

    | Campo | Mínimo | Máximo |
    |---|---|---|
    | Precio por cara | 1 centavo | 1.000 centavos |
    | Pedido mínimo | 0 | 2.500 centavos |
    | `maxPages` | 1 | 500 |
    | `maxCopies` | 1 | 100 |

  - los pedidos ya cotizados no cambian: su precio está congelado (D-031).
- **Dónde:** `packages/domain/src/pricing/setting-bounds.ts`, `http/admin-setup.schemas.ts`, `PrismaShopSetupRepository.setPrices`.
- **Por qué sin impresiones gratis:** a precio 0, la comisión de la plataforma también sería 0.
- **Por qué en `@selfprint/domain`:** el admin puede importar los mismos límites para avisar antes de enviar, igual que el checkout usa `quote()`.
- **Alternativa descartada:** `PATCH` por combinación. El dueño edita una tabla y la guarda entera. Con un `PUT`, lo que ve es exactamente lo que queda, sin estados intermedios.
- **Si cambia el requisito:** cambiar un límite es cambiar `SHOP_SETTING_BOUNDS` y su test (`setting-bounds.test.ts`). Tests: "prices" en `test/admin-setup.e2e.test.ts`.
- **Concepto:** **reemplazo idempotente**. Enviar el mismo `PUT` dos veces deja el mismo resultado.
- **Ampliada por D-121:** `PriceListBody` está ahora en `packages/api-contract/src/admin.ts` y aplica los mismos límites.

### D-131 · Impresora vinculada: dirección opcional y un dispositivo por impresora en cada tienda
- **Qué:**
  - `printers.ipp_uri` pasa a ser opcional y se añade `printers.device_uuid` (tipo `uuid`, opcional), con un índice único `(tenant_id, device_uuid)`. Varios NULL no chocan;
  - una impresora está **vinculada** cuando tiene conector y dirección (`isLinked`). Solo entonces:
    - va en el `config.sync` de su conector (`loadConfig`);
    - el `heartbeat` de su conector cambia su estado (`recordHeartbeat`);
    - acepta pedidos: `GET /q/:token` devuelve `acceptingOrders = vinculada y ONLINE`, y `POST /q/:token/orders` da 409 `PRINTER_NOT_ACCEPTING_ORDERS`;
    - `DispatchPrintJob` la usa para pagar y para reimprimir (`printableBy`). Si no, 409 `PRINTER_NOT_ACCEPTING_ORDERS` antes de tocar la tarjeta;
  - una impresora nueva sin vincular nace `OFFLINE` con `statusReasons: ['not-linked']`;
  - vincular o desvincular cuenta, para `config.sync`, como cambiar de conector (`agentsToResync`, D-117);
  - `PrinterResponse` añade `deviceUuid` y `linked`.
- **Dónde:** `schema.prisma` y la migración `20261211000000_printer_discovery`, `setup-rules.ts` (`isLinked`, `agentsToResync`), `prisma-agent.repository.ts`, `dispatch-print-job.use-case.ts`, `apps/api/src/modules/checkout/` (`linked` en el catálogo), `packages/api-contract/src/admin.ts`.
- **Por qué:** con la búsqueda (D-129), el orden natural es crear primero "Impresora 1" (con sus precios y su QR) y vincularla después. Con `ipp_uri` obligatorio había que inventarse una dirección.
- **Por qué mirar `linked` además de `ONLINE`:** una impresora sin vincular no debería llegar nunca a `ONLINE` (el latido la ignora y un cambio de vínculo la pone `OFFLINE`, D-134). Aun así, una fila antigua o una edición a mano no deben bastar para cobrar algo que nadie puede imprimir.
- **Por qué único por tienda y no global:** el uuid lo dice la impresora, no es un secreto ni una prueba. Con un índice global, una tienda podría bloquear a otra declarando su uuid, y el 409 revelaría que ese dispositivo existe en otro sitio.
- **Cambio de comportamiento:** antes, una impresora sin conector pero `ONLINE` aceptaba pedidos en el checkout. Los e2e antiguos que la sembraban así (`checkout`, `orders`, `documents`, `contract`) ahora le añaden un conector.
- **Alternativa descartada:** una tabla `devices` aparte. Con un dispositivo por impresora del admin, dos columnas bastan.
- **Si cambia el requisito:**
  - para tener varias direcciones por impresora (ipp e ipps), habría que pasar a una tabla hija;
  - para que una impresora sin conector acepte pedidos (por ejemplo, con otro tipo de envío), tocar `isLinked`, `printableBy` y `linked` en el catálogo.
  - Tests: `packages/db/src/schema.test.ts`, `setup-rules.test.ts` y "linking a printer to a device" en `test/printer-discovery.e2e.test.ts`.
- **Concepto:** **hacer explícito el estado derivado.** "Vinculada" se calcula en un solo sitio y todos los que deciden (checkout, pago, conector) preguntan lo mismo.

### D-132 · Buscar impresoras desde el admin: `POST` y `GET …/agents/:agentId/discovery`
- **Qué:**
  - `POST …/agents/:agentId/discovery`, solo `OWNER` (D-115), con cuerpo opcional `{ probe }`. Devuelve 202 con **la búsqueda entera** (`PrinterDiscoveryResponse`), no solo `{ discoveryId }`: la pantalla la pinta sin otra petición;
  - si ya hay una búsqueda `PENDING`, devuelve esa con sus propios sondeos y no envía nada (dos clics son una búsqueda). La fila del conector se bloquea (`FOR UPDATE`) mientras se decide;
  - 409 `AGENT_OFFLINE` si el conector no se ve desde hace tres heartbeats, o nunca. Es la misma regla que el barrido de D-092, ahora compartida en `agent-liveness.ts`. También 409 `AGENT_REVOKED` y 404 `AGENT_NOT_FOUND`;
  - `GET …/agents/:agentId/discovery`, para cualquier miembro: `status` (`PENDING`, `DONE` o `EXPIRED` a los 60 s), `requestedAt`, `deliveredAt`, `discoveredAt`, `expiresAt`, `probe`, `printers` y `unreachable`. 404 `DISCOVERY_NOT_FOUND` si ese conector nunca buscó;
  - cada impresora encontrada lleva `linkedPrinter` (`{ id, name }` o null), calculado por `linkedPrinterFor`:
    - primero por `deviceUuid`, en toda la tienda;
    - si no, por `uri`, entre las impresoras del mismo conector, y solo si una de las dos no tiene uuid;
  - `AgentResponse` añade `online` (visto en los últimos tres heartbeats y sin revocar), para desactivar el botón "Buscar" antes de que dé 409;
  - `probe` se valida en el contrato (`ProbeTarget`): se quitan los espacios y se aceptan una IP, un nombre de host con puerto opcional o una URI `ipp://`/`ipps://`, hasta 10. La API no resuelve ni contacta nada: solo lo pasa al conector;
  - las dos rutas llevan `Cache-Control: no-store`.
- **Dónde:** `discover-printers.use-case.ts`, `admin-agents.controller.ts`, `admin-presenters.ts` (`presentDiscovery`), `PrismaShopSetupRepository.requestDiscovery/findDiscovery`, `setup-rules.ts` (`linkedPrinterFor`), `manage-agents.use-case.ts` (`online`), `packages/api-contract/src/admin.ts` y `routes.ts`.
- **Por qué 202 y consultar, y no esperar la respuesta:** la búsqueda tarda hasta 30 s. Una petición colgada tanto tiempo choca con los timeouts de Vercel y del balanceador, y no sobrevive a que el conector esté en otra instancia. El admin consulta el `GET` cada 2 s mientras esté `PENDING`, como con el documento (D-126).
- **Por qué `AGENT_OFFLINE` de entrada:** con el conector apagado, la búsqueda caducaría sin respuesta y la tienda esperaría 60 s para nada.
- **Por qué la coincidencia por `uri` solo en el mismo conector:** dos ubicaciones pueden usar la misma IP privada (`192.168.1.10`) para impresoras distintas.
- **Por qué STAFF puede ver la búsqueda:** suele ser quien está delante de la impresora. Lanzarla cambia la configuración de la tienda, así que solo el `OWNER` puede (D-115).
- **Alternativa descartada:** SSE o WebSocket hacia el navegador. Es otra pieza para algo que una tienda hace pocas veces al año.
- **Si cambia el requisito:**
  - para que STAFF pueda buscar, quitar `@RequireRole('OWNER')` del `POST` y el 403 del contrato;
  - para cambiar el criterio de "conectado", tocar `MISSED_HEARTBEATS` en `agent-liveness.ts`, que también usa el barrido.
  - Tests: "who can search" y "a search" en `test/printer-discovery.e2e.test.ts`, `printer-discovery.test.ts` y `setup-rules.test.ts`.
- **Concepto:** **petición asíncrona.** Se acepta, se devuelve un recurso con su estado y el cliente lo consulta hasta que termina.

### D-134 · Vincular es el `PATCH` de la impresora; un cambio de vínculo la pone `OFFLINE`
- **Qué:**
  - no hay ruta nueva: vincular es `PATCH …/printers/:id { agentId, ippUri, deviceUuid }` con lo que se eligió de la lista (o lo mismo en el `POST` al crearla). Su conector recibe un `config.sync` con `deviceUuid` (D-130);
  - el dispositivo va con su dirección (`nextDeviceUuid`):
    - `deviceUuid` solo viaja con `ippUri`; si no, 400 `VALIDATION_FAILED`, por un `refine` del contrato;
    - una `ippUri` nueva sin `deviceUuid` lo borra, porque no se sabe qué hay en la dirección nueva;
    - la misma `ippUri` lo conserva;
    - `{ ippUri: null }` desvincula y lo borra;
    - se guarda en minúsculas;
  - 409 `DEVICE_ALREADY_LINKED` si el dispositivo ya es de otra impresora de la tienda. Se comprueba antes de escribir, y el índice único (D-131) cubre dos vínculos a la vez (error P2002 de Prisma);
  - 409 `PRINTER_HAS_OPEN_JOBS` también al desvincular (`ippUri: null`) una impresora con trabajos sin terminar, igual que al cambiarla de conector (D-117): su conector dejaría de conocerla. Cambiar la dirección por otra sí se permite;
  - un cambio de conector, dirección o dispositivo la pone `OFFLINE` con `statusReasons: ['link-changed']`, o `['not-linked']` si queda sin vincular, hasta que el heartbeat de su conector diga cómo está (`statusAfterLinkChange`).
- **Dónde:** `setup-rules.ts` (`nextDeviceUuid`, `statusAfterLinkChange`), `PrismaShopSetupRepository.createPrinter/updatePrinter` (`deviceTaken`, `deviceUnique`), `manage-printers.use-case.ts`, `admin-printers.controller.ts`, `PrinterPatchBody` y `PrinterCreateBody` en el contrato.
- **Por qué el `PATCH` y no `POST …/printers/:id/link`:** vincular es cambiar tres campos de la impresora. Una ruta aparte repetiría las reglas de D-117 (misma ubicación, trabajos abiertos, `config.sync`) por otro camino.
- **Por qué `OFFLINE` al cambiar:** el estado que tenía se refería al dispositivo anterior. Así no se acepta un pedido hasta que el conector haya visto el nuevo.
- **Alternativa descartada:** aceptar un `deviceUuid` sin dirección. El uuid solo tiene sentido junto a la dirección donde se leyó.
- **Si cambia el requisito:**
  - para que la impresora siga a su dispositivo cuando cambia de IP, ver D-130;
  - para dejar desvincular con trabajos abiertos, esos trabajos tendrían que pasar a `UNKNOWN`, como al revocar (D-118).
  - Tests: `setup-rules.test.ts` y "linking a printer to a device" en `test/printer-discovery.e2e.test.ts`.
- **Concepto:** **reutilizar la operación que ya existe.** Las reglas de una impresora están en un solo camino de escritura.

### D-149 · Página de prueba: un pedido de prueba que el conector imprime como cualquier otro
- **Qué:**
  - `POST …/printers/:printerId/test-page` con `{ paperSize, colorMode }` → 202 `{ orderId, shortCode }`. Cualquier miembro, como reimprimir (D-115): no cambia la configuración;
  - pide lo mismo que un pedido de un cliente (`testPageRefusal`):
    - la impresora habilitada, vinculada (conector e `ippUri`, D-131) y `ONLINE`; si no, 409 `PRINTER_NOT_ACCEPTING_ORDERS`;
    - un precio para ese papel y color; si no, 422 `PRICE_NOT_CONFIGURED`;
    - el estado de la tienda no cuenta: una tienda en `ONBOARDING` prueba su impresora antes de abrir;
  - la API genera un PDF de una página (`testPagePdf`, sin dependencias: Helvetica con WinAnsi). Lleva el nombre de la impresora, el papel, el color, el código corto, la hora en UTC y cuatro muestras de color o de gris. El nombre lo escribe la tienda: se escapa y se recorta;
  - el PDF va al bucket `clean`, en `cleanPdfKey`, antes de crear las filas: el trabajo nunca apunta a un archivo que no existe;
  - en una transacción se crean:
    - el pedido, con `orders.is_test = true`, nacido `QUEUED` y sin presupuesto (`totalCents` e `impressions` nulos). Su `accessTokenHash` es el de un secreto que se tira: nadie lo abre desde el checkout;
    - su documento `CLEAN`, con tamaño, sha256 y una página;
    - el trabajo (intento 1);
    - la primera entrada del historial: `null → QUEUED`, actor `user:<id>`, motivo `TEST_PAGE`;
  - después avisa al gateway (`jobsAvailable`). El conector recibe un `job.dispatch` normal y sus informes siguen `decideJobEvent`: `COMPLETED`, o `NEEDS_ATTENTION` si falla;
  - `AdminOrderResponse.isTest` lo dice en el detalle del pedido.
- **Dónde:** `print-test-page.use-case.ts`, `test-page-rules.ts`, `test-page-pdf.ts`, `test-page.port.ts`, `prisma-test-page.repository.ts`, `s3-test-page-storage.ts` y `admin-printers.controller.ts`; en el contrato, `TestPageBody`, `TestPageResponse` y la ruta `printTestPage`; la migración `20261212000000_test_page`.
- **Por qué un pedido y no un mensaje nuevo del protocolo:** el conector ya sabe descargar, comprobar el hash, imprimir e informar de un pedido, y `packages/edge-protocol` no se toca. La prueba recorre el camino de un cliente: si sale, un pedido real también.
- **Por qué no mueve dinero:** no hay pago.
  - `enqueueSettlement` solo actúa sobre pagos `AUTHORIZED`: completar, fallar o resolver la prueba no encola nada;
  - `awaitingDecision` (D-114) exige un pago retenido: una prueba fallida no se queda pidiendo una decisión. Reimprimirla se rechaza (`NO_AUTHORIZED_PAYMENT`); la tienda pide otra o la cierra con "Cancel the order";
  - `is_test` la separa de cualquier informe de ventas que venga después.
- **Objetivo:** que la tienda compruebe impresora, conector y precios antes de que lo intente un cliente.
- **Alternativa descartada:** la página de prueba de la propia impresora (IPP `Print-Test-Page` o similar). No todas la tienen, no pasa por la descarga del PDF y no comprueba ni el precio ni el papel.
- **Si cambia el requisito:**
  - más páginas o a doble cara: `TEST_PAGE_PAGES` y las opciones del caso de uso;
  - limitar cuántas pruebas se piden: un límite por impresora antes de crear el pedido;
  - en AWS, el rol de la API necesita escribir en `clean`, solo en `tenants/*/orders/*/document.pdf` (`docs/antes-de-produccion.md`). Es el único objeto que la API escribe ahí.
  - Tests: `test-page-rules.test.ts`, `test-page-pdf.test.ts` y `test/test-page.e2e.test.ts`. El de la impresora de otra tienda se vio fallar una vez.
- **Concepto:** **reutilizar el camino que ya funciona.** Una prueba que va por otro camino no prueba el de los clientes.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Alta de tiendas y de su primer `OWNER`: hoy un script de la plataforma; después, el panel de plataforma (`isPlatformAdmin`) | Tech lead | Fuera de `:tenantId` (D-116) |
| Borrar ubicaciones vacías | Tech lead | `admin-shop.controller.ts` (D-116) |
| Al revocar, ¿reasignar solas las impresoras a otro conector de la misma ubicación? | Tech lead (negocio) | `ManageAgents.revoke` (D-118) |
| Cobrar solo una parte en `PARTIAL` | Tech lead (negocio) | `PaymentGateway.capture` con importe + outbox |
| Invitar a empleados (crear `users` y `memberships`) | Tech lead | Con Clerk, antes de producción |
| Conectar Clerk | Tech lead | `docs/antes-de-produccion.md` |
| ~~Pantalla del admin para buscar y vincular impresoras~~ Hecha en el bloque 9, en la página de cada conector (D-144) | — | `apps/admin` (D-132, D-134) |
