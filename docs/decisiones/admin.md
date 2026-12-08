# API del admin (módulo `admin`)

Bloque 6: lo que usa el panel de la tienda. Los dos bloques están hechos:
- **6a:** el login, el acceso por tienda, lo que necesita a una persona y cómo resolverlo;
- **6b:** los roles, la tienda y sus ubicaciones, las impresoras, los precios, los QR y los conectores.

```
apps/api/src/modules/admin/
├── application/
│   ├── admin-identity.port.ts           quién llama: el proveedor de login detrás de una interfaz (D-111)
│   ├── admin.repository.port.ts         usuarios, membresías, detalle de pedido, resolver
│   ├── resolve-order.use-case.ts        cobrar, anular o reimprimir (D-113)
│   ├── shop-setup.repository.port.ts    tienda, ubicaciones, impresoras, precios, QR y conectores (6b)
│   ├── setup-rules.ts                   reglas puras: dónde puede ir una impresora, a quién reenviar config.sync, estado de un conector
│   ├── manage-printers.use-case.ts      crear y cambiar impresoras, y avisar al gateway (D-117)
│   ├── manage-agents.use-case.ts        alta, código nuevo y revocación de conectores (D-118)
│   └── printer-qr.use-case.ts           URL del QR y reemisión (D-119)
├── infrastructure/
│   ├── fake-admin-identity.ts           login falso para desarrollo y tests
│   ├── prisma-admin.repository.ts
│   └── prisma-shop-setup.repository.ts
└── http/
    ├── admin-auth.guard.ts              token → usuario → miembro de la tienda (D-112) → rol (@RequireRole, D-115)
    ├── admin-setup.schemas.ts           adaptador: los cuerpos de 6b vienen de @selfprint/api-contract (D-121); aquí solo se quitan los campos undefined de los PATCH
    ├── admin-presenters.ts              construyen cada respuesta con los tipos del contrato (D-122)
    ├── admin.controller.ts              6a
    ├── admin-shop.controller.ts         tienda y ubicaciones
    ├── admin-printers.controller.ts     impresoras, precios y QR
    └── admin-agents.controller.ts       conectores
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
| `POST …/printers` · `PATCH …/printers/:id` | `OWNER` | Crear y cambiar. Reenvía `config.sync` si hace falta (D-117) |
| `PUT …/printers/:id/prices` | `OWNER` | `{ minimumOrderCents, prices: [{ paperSize, colorMode, perImpressionCents }] }`: sustituye la lista entera (D-120) |
| `GET …/printers/:id/qr` | Miembro | `{ printerId, qrVersion, token, url }` para imprimir la pegatina (D-119) |
| `POST …/printers/:id/qr/reissue` | `OWNER` | QR nuevo: las pegatinas anteriores dejan de valer (D-119) |
| `GET …/agents` | Miembro | Conectores, con su estado (`WAITING_FOR_PAIRING`, `PAIRING_EXPIRED`, `PAIRED`, `REVOKED`) |
| `POST …/agents` | `OWNER` | `{ locationId, name }` → 201 `{ agentId, pairingCode, expiresAt }`. El código se muestra **una vez** (D-118) |
| `POST …/agents/:id/pairing-code` | `OWNER` | Código nuevo para el mismo conector: la clave instalada deja de valer al instante (D-118) |
| `POST …/agents/:id/revoke` | `OWNER` | Revocación definitiva (D-118) |

Errores de 6b: 403 `OWNER_ONLY` (D-115) · 404 cuando el id de la **ruta** no es de la tienda (`PRINTER_NOT_FOUND`, `LOCATION_NOT_FOUND`, `AGENT_NOT_FOUND`) · 422 cuando el **cuerpo** nombra algo que no se puede usar (`LOCATION_NOT_FOUND`, `AGENT_NOT_FOUND`, `AGENT_REVOKED`, `AGENT_IN_OTHER_LOCATION`) · 409 `PRINTER_HAS_OPEN_JOBS`, `AGENT_REVOKED` (código nuevo para uno revocado) y `QR_VERSION_EXHAUSTED`.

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

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Alta de tiendas y de su primer `OWNER`: hoy un script de la plataforma; después, el panel de plataforma (`isPlatformAdmin`) | Tech lead | Fuera de `:tenantId` (D-116) |
| Borrar ubicaciones vacías | Tech lead | `admin-shop.controller.ts` (D-116) |
| Al revocar, ¿reasignar solas las impresoras a otro conector de la misma ubicación? | Tech lead (negocio) | `ManageAgents.revoke` (D-118) |
| Cobrar solo una parte en `PARTIAL` | Tech lead (negocio) | `PaymentGateway.capture` con importe + outbox |
| Invitar a empleados (crear `users` y `memberships`) | Tech lead | Con Clerk, antes de producción |
| Conectar Clerk | Tech lead | `docs/antes-de-produccion.md` |
