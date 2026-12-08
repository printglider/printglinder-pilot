# Gateway del conector (módulo `agents` de la API)

El lado de la nube del protocolo con el Edge Connector: emparejamiento, WebSocket, envío de trabajos y registro de lo que pasa en la impresora (pasos 15, 16 y 19 de `docs/flujo.md`). Desde el bloque 8, también la entrega de las búsquedas de impresoras (D-133).
El contrato está en `packages/edge-protocol/PROTOCOL.md` y sus decisiones en `edge-protocol.md`. Aquí se explica cómo lo implementa la API.

## Mapa del código

```
apps/api/src/modules/agents/
├── agents.module.ts
├── application/
│   ├── agent-liveness.ts               cuándo un conector cuenta como conectado: visto en los últimos 3 heartbeats (D-092, D-132)
│   ├── agent-secrets.ts                clave del conector, código de emparejamiento y su hash
│   ├── agent-session.ts                el protocolo de UNA conexión: hello, ack, reenvío, deduplicación, reconciliación
│   ├── dedupe-window.ts                los últimos 1000 ids de mensaje de una conexión
│   ├── job-state.ts                    estado del trabajo en print_jobs según lo que informa el conector
│   ├── printer-discovery.ts            estado de una búsqueda de impresoras (PENDING, DONE, EXPIRED a los 60 s) (D-133)
│   ├── pair-agent.use-case.ts          POST /agent/v1/pair
│   ├── dispatch-print-job.use-case.ts  paso 15: pedido pagado -> QUEUED + print_jobs
│   ├── record-job-event.use-case.ts    paso 19: job.* -> print_jobs y estado del pedido
│   └── *.port.ts                       puertos (repositorios, notificador, URLs firmadas)
├── infrastructure/
│   ├── ws-agent-gateway.ts             servidor WebSocket en /agent/v1, sesiones y temporizadores
│   ├── prisma-agent.repository.ts      conectores e impresoras (SystemDb solo para buscar por hash)
│   ├── prisma-print-job.repository.ts  trabajos y cambios de estado del pedido
│   └── s3-job-document-urls.ts         URL firmada del PDF limpio
└── http/
    ├── agent-pairing.controller.ts
    └── dev-payment.controller.ts       SOLO desarrollo: simula el pago (D-094)
```

Tests: `test/agents.e2e.test.ts` y `test/printer-discovery.e2e.test.ts` (con WebSocket real) y los unitarios junto a cada archivo de `application/`.

### D-090 · `SystemDb`: conexión sin RLS, solo para buscar el conector por su hash
- **Qué:**
  - `SystemDb` es una segunda conexión de la API, con el rol `selfprint_system` (`BYPASSRLS`) y la variable `SYSTEM_DATABASE_URL`, con un pool de 2;
  - se usa **solo** para tres cosas: canjear un código de emparejamiento, encontrar el conector por el hash de su clave y el barrido que pone `OFFLINE` las impresoras de conectores callados;
  - en cuanto se sabe la tienda, todo pasa por `TenantDb`, con RLS.
- **Dónde:**
  - `infrastructure/database/database.module.ts`;
  - `prisma-agent.repository.ts` (`redeemPairingCode`, `findByKeyHash`, `markSilentAgentsOffline`);
  - en los tests, `TestSystemDb` (`test/support/test-app.ts`) y el rol `test_system` de `@selfprint/db/testing`.
- **Por qué:** el conector solo presenta su clave. Hasta encontrarla no se sabe de qué tienda es, y RLS sin tienda no deja ver ninguna fila (D-027).
- **Objetivo:** la excepción a RLS es pequeña, está en un solo archivo y se puede revisar entera. Cada consulta filtra por un hash único, así que no puede devolver datos de otra tienda.
- **Tests con PGlite:** PGlite tiene una sola sesión, compartida por todas las conexiones. `TestSystemDb` usa la misma conexión y cambia al rol `test_system` (`BYPASSRLS`) con `SET LOCAL ROLE`, solo dentro de cada transacción.
- **Alternativa descartada:** una función SQL `SECURITY DEFINER` que devuelva el conector a partir del hash. La API nunca usaría `BYPASSRLS`, pero sería lógica en SQL que hay que migrar y probar aparte. Se puede cambiar más adelante sin tocar los casos de uso, porque todo está detrás de `AgentRepository`.
- **Si cambia el requisito:**
  - los webhooks de pago (bloque 4) necesitarán lo mismo: buscar el pago por el id del proveedor. Se añaden a `SystemDb` con la misma regla, un filtro por un valor único;
  - en AWS, el architect debe crear el rol `selfprint_system` y su secreto (ya en Pendientes de `db.md`).
- **Concepto:** *least privilege* con una excepción acotada y visible, en lugar de un permiso amplio repartido por el código.

### D-091 · Emparejamiento: código de un solo uso, clave aleatoria, solo se guardan hashes
- **Qué:**
  - `POST /agent/v1/pair` con `{ pairingCode, agentVersion, hostname }` (`PairRequest`) devuelve `{ agentId, agentKey, wsUrl }`;
  - el código tiene 8 caracteres de un alfabeto sin `0/O` ni `1/I`, y caduca a los 15 minutos;
  - la clave tiene 32 bytes aleatorios en base64url (43 caracteres) y **sale del servidor una sola vez**;
  - en la base de datos solo quedan `sha256(código)` y `sha256(clave)`;
  - el canje es un único `UPDATE` con todas las condiciones (código, sin caducar, no revocado), así que dos conectores con el mismo código no pueden ganar los dos;
  - un código erróneo, usado, caducado o de un conector revocado da siempre el mismo `404 PAIRING_CODE_INVALID`;
  - `wsUrl` sale de `AGENT_WS_URL`, que en producción debe ser `wss://`.
- **Dónde:** `pair-agent.use-case.ts`, `agent-secrets.ts`, `agent-pairing.controller.ts`, `config/env.ts`.
- **Por qué SHA-256 sin sal:** el código y la clave son aleatorios y largos. No hay contraseña humana que adivinar desde el hash, que es para lo que sirven bcrypt o argon2.
- **En local:** el seed crea el conector de la tienda de ejemplo y muestra un código en `docker compose logs setup`. Para generar otro: `docker compose run --rm -e REPAIR_AGENT=1 setup`, o desde el admin (`POST /admin/tenants/:id/agents/:agentId/pairing-code`, D-118).
- **Pendiente:** limitar los intentos en `/agent/v1/pair`, igual que en `/q/:token` (Pendientes de `api.md`).
- **Concepto:** *bootstrap token*. Un secreto corto, temporal y de un solo uso se cambia por uno largo y permanente.

### D-092 · Heartbeat y barrido de impresoras sin conector
- **Qué:**
  - `welcome` indica al conector cada cuánto mandar el heartbeat (`AGENT_HEARTBEAT_SECONDS`, 15 por defecto);
  - cada heartbeat actualiza `edge_agents.last_seen_at` y el estado de las impresoras que **pertenecen a ese conector**;
  - cada `AGENT_HEARTBEAT_SECONDS`, el gateway pone `OFFLINE` (motivo `agent-silent`) las impresoras de los conectores sin noticias desde hace 3 intervalos;
  - un conector que **nunca** se ha conectado no entra en el barrido. Sus impresoras conservan el estado con el que se crearon: `OFFLINE` por defecto, o `ONLINE` en el seed de desarrollo.
- **Dónde:** `ws-agent-gateway.ts` (`sweepOffline`), `prisma-agent.repository.ts` (`recordHeartbeat`, `markSilentAgentsOffline`).
- **Por qué la excepción del conector nunca visto:** así quien desarrolla el checkout puede crear pedidos sin tener un conector en marcha. En producción no cambia nada, porque una impresora nueva nace `OFFLINE` y solo un heartbeat la pone `ONLINE`.
- **Objetivo:** el checkout deja de aceptar pedidos en una impresora cuyo conector se ha caído (`PRINTER_NOT_ACCEPTING_ORDERS`).
- **Si cambia el requisito:** con varias instancias de la API, todas ejecutan el barrido. Es idempotente (solo cambia lo que no está ya `OFFLINE`), así que no pasa nada. Si molesta, pasa a un único worker en el bloque 5.
- **Ampliada por D-131 y D-132:** el heartbeat ya no cambia el estado de una impresora sin dirección (no está en su `config.sync`). La regla de los 3 intervalos está ahora en `agent-liveness.ts`, porque también decide si un conector puede buscar impresoras (`AGENT_OFFLINE`).
- **Concepto:** *failure detector* por latido. Se decide "caído" tras varios latidos perdidos, no tras uno, para no reaccionar a cortes de segundos.

### D-093 · Pagar = imprimir: `DispatchPrintJob` (paso 15)
- **Qué:**
  - decidido por el tech lead (2026-12-08): **en cuanto el pago se autoriza, el pedido va a la impresora**, sin botón "Imprimir" aparte;
  - `DispatchPrintJob` comprueba que el pedido está `QUOTED`, que el precio no ha caducado y que la impresora está activa y tiene conector;
  - en una transacción: pedido `QUOTED → QUEUED` (con bloqueo optimista), fila nueva en `print_jobs` en estado `DISPATCHED` (`attempt` = intentos anteriores + 1) y el evento en `order_events`;
  - después avisa al gateway (`AgentNotifier`) para que lo envíe ya si el conector está conectado.
- **Dónde:** `dispatch-print-job.use-case.ts`, `prisma-print-job.repository.ts` (`queue`).
- **Por qué:** no deja autorizaciones colgadas de clientes que pagan y no pulsan "Imprimir".
- **Pendiente para el bloque 4:** la autorización del pago llamará a `DispatchPrintJob`. Si devuelve error (por ejemplo, la impresora se quedó sin conector entre el precio y el pago), el pago se anula.
- **Concepto:** el estado del pedido y el trabajo se escriben juntos. Nunca hay un pedido `QUEUED` sin su trabajo, ni al revés.

### D-094 · Endpoint de desarrollo para simular el pago
> **Reemplazada por D-099** (bloque 4): el pago real con el proveedor falso hace lo mismo. Se borraron el controller y `DEV_ENDPOINTS`.

- **Qué:**
  - `POST /dev/orders/:id/simulate-payment` (con el token del pedido) llama a `DispatchPrintJob` como si el pago se hubiera autorizado. El actor queda registrado como `dev-simulated-payment`;
  - responde 404 salvo con `DEV_ENDPOINTS=true`, y la API **no arranca** en producción con esa variable activa;
  - en `docker-compose.yml` está activada.
- **Dónde:** `http/dev-payment.controller.ts`, `config/env.ts`.
- **Por qué:** el conector y el checkout necesitan pedidos que lleguen a la impresora antes de que existan los pagos.
- **Si cambia el requisito:** el bloque 4 **borra** este controller. `DEV_ENDPOINTS` puede quedarse para otros atajos de desarrollo.
- **Concepto:** *feature flag* de entorno, con la comprobación en el arranque para que no se pueda activar por error en producción.

### D-095 · Se guarda el tamaño del PDF limpio
- **Qué:** columna `documents.clean_size_bytes` (migración `20261208000000_agent_gateway`). El doc-worker la rellena al marcar el documento `CLEAN`.
- **Dónde:** `schema.prisma`, `apps/doc-worker/src/queue.ts` y `worker.ts`.
- **Por qué:** `job.dispatch` envía `document.sizeBytes`, y el conector lo usa para comprobar la descarga. `size_bytes` es el tamaño del archivo **original**; el PDF saneado puede ser mayor o menor.
- **Alternativa descartada:** un `HEAD` a S3 en cada envío. Es una llamada de red más por trabajo para un dato que el worker ya conoce.

### D-096 · El gateway WebSocket: autenticación en el upgrade, una sesión por conector, la base de datos como cola
- **Qué:**
  - el servidor WebSocket (`ws`) comparte el puerto de la API, en `/agent/v1`;
  - la clave se comprueba **en el upgrade HTTP** (`Authorization: Bearer <agentKey>`): sin clave válida, la respuesta es `401` y nunca se abre el socket. Una ruta distinta da `404`;
  - el primer mensaje debe ser `hello` con el `agentId` de la clave; si no, se cierra con `4400` o `4403`;
  - hay una sola sesión por conector: una segunda conexión con la misma clave cierra la primera con `4409`;
  - al apagar la API, se cierra con `4503` y el conector reconecta con backoff;
  - **entrega de trabajos:** `print_jobs` en estado `DISPATCHED` es la cola. Un trabajo se envía en tres momentos:
    1. al instante, si el conector está conectado a esta instancia (`AgentNotifier`);
    2. en la reconciliación del `hello`;
    3. en el sondeo de cada `AGENT_ACK_TIMEOUT_SECONDS`, por si otra instancia de la API lo encoló;
  - los mensajes fiables sin `ack` se reenvían con **el mismo id** pasado `AGENT_ACK_TIMEOUT_SECONDS` (10 por defecto);
  - el PDF viaja por una URL prefirmada de S3 válida `AGENT_DOCUMENT_URL_TTL_SECONDS` (900 por defecto);
  - los mensajes que manda la nube también se validan contra el contrato (`CloudToAgent.parse`) antes de salir;
  - tamaño máximo por mensaje: 64 KiB. Solo se aceptan mensajes de texto.
- **Dónde:** `ws-agent-gateway.ts`, `agent-session.ts`.
- **Por qué `ws` y no `@nestjs/websockets`:** el adaptador de Nest no permite rechazar la conexión durante el upgrade según una cabecera, y añade una capa de decoradores que aquí no aporta nada. `ws` es la librería que hay debajo de casi todos los servidores WebSocket de Node.
- **Por qué la base de datos como cola:** un trabajo encolado no se pierde aunque el socket esté caído o el conector esté conectado a otra instancia de la API. El sondeo cuesta una consulta por conector conectado cada 10 s, nada a la escala del piloto.
- **Alternativa descartada:** `LISTEN/NOTIFY` de Postgres o Redis pub/sub para avisar a la instancia correcta. Es más inmediato, pero añade piezas. Se puede añadir más adelante sin quitar el sondeo, que sigue siendo la red de seguridad.
- **Si cambia el requisito:**
  - para revocar un conector conectado, el admin (bloque 6) debe además cerrar su socket. Hecho en D-118: cierre `4401`, al instante en esta instancia y en el siguiente `tick` en las demás. El `tick` también reenvía `config.sync` cuando cambian las impresoras (D-117);
  - en AWS, el balanceador debe permitir WebSocket y un *idle timeout* mayor que el intervalo de heartbeat.
- **Concepto:** autenticar antes de aceptar la conexión. Un socket abierto ya consume recursos, así que se rechaza lo antes posible.

### D-097 · Eventos del conector → trabajo y pedido; reconciliación al reconectar
- **Qué:**
  - cada `job.*` actualiza `print_jobs`. El estado solo avanza: un duplicado, un progreso tardío o cualquier cosa después de un estado final no cambia nada (`nextJobState`);
  - el pedido cambia solo si `decideJobEvent` lo permite (D-018), con bloqueo optimista y reintentos. El evento de `order_events` queda con el actor `agent:<agentId>`;
  - un `job.failed` con `outcome: UNKNOWN` deja el trabajo en `UNKNOWN`; con `NOT_PRINTED` o `PARTIAL`, en `FAILED`. En los dos casos el pedido pasa a `NEEDS_ATTENTION`;
  - si el resultado contradice el pedido (`CONFLICT`, por ejemplo "impreso" en un pedido cancelado), se registra en el trabajo y se escribe un aviso en el log. La alerta a una persona llega con el outbox (bloque 5);
  - un conector solo puede informar de **sus** trabajos. El filtro por `agentId` se suma a RLS, que ya separa las tiendas. Un trabajo ajeno se confirma con `ack` (para que no lo reenvíe) y se ignora;
  - **reconciliación en el `hello`** (amplía D-023). Para cada trabajo abierto en la base de datos:
    - si el conector lo conoce: se espera su resultado;
    - si no lo conoce y nunca lo aceptó (`DISPATCHED`): se le reenvía;
    - si no lo conoce pero lo había aceptado: **no se reenvía nunca**, porque puede que ya se haya impreso. Pasa a `UNKNOWN` (`AGENT_LOST_JOB`) y el pedido a `NEEDS_ATTENTION`.
- **Dónde:** `record-job-event.use-case.ts`, `job-state.ts`, `agent-session.ts` (`reconcile`).
- **Por qué no reenviar un trabajo aceptado y olvidado:** el conector pudo perder su SQLite (disco cambiado, reinstalación) después de mandarlo a la impresora. Reenviarlo podría imprimir dos veces y cobrar una (D-010).
- **Probado:** en `agents.e2e.test.ts` se vio fallar el test de aislamiento quitando el filtro por `agentId` (con otro conector de la misma tienda).
- **Concepto:** ante la duda, se para y decide una persona.

### D-098 · Deduplicación: últimos 1000 ids por conexión
- **Qué:** cada sesión recuerda los ids de los últimos 1000 mensajes procesados. Si llega uno repetido, se vuelve a enviar el `ack` (si es fiable) y no se procesa otra vez. Un id se marca como visto **después** de procesar el mensaje: si el proceso falla, no hay `ack` y el reenvío se procesa.
- **Dónde:** `dedupe-window.ts`, `agent-session.ts`.
- **Por qué basta en memoria:** un duplicado más antiguo, o que llegue por otra conexión, tampoco hace daño: las máquinas de estados del trabajo y del pedido ignoran los eventos repetidos. La ventana solo ahorra trabajo.
- **Alternativa descartada:** una tabla de ids durante 24 h. Sería una escritura más por mensaje y un barrido para limpiarla, para proteger algo que ya está protegido.
- **Decidido por:** tech lead (2026-12-08). Cierra el pendiente de `edge-protocol.md`.

### D-133 · Entrega de una búsqueda: la fila del conector como cola, solo la última
- **Qué:**
  - `edge_agents` guarda **la última búsqueda** del conector, sin historial: `discovery_id`, `discovery_probe`, `discovery_requested_at`, `discovery_sent_at`, `discovered_at` y `discovery_result` (jsonb con `printers` y `unreachable`). Una búsqueda nueva sustituye a la anterior;
  - `printers.discover` se envía en tres momentos, como los trabajos (D-096):
    1. al instante, si el socket está en esta instancia (`AgentNotifier.discoveryRequested`, después del commit);
    2. en el `hello`, después de la reconciliación;
    3. en el `tick`: `loadSessionState` ya trae `discovery_id` en la misma consulta; si es distinto del último que miró la sesión, la sesión carga la búsqueda;
  - solo se envía mientras está `PENDING` (60 s, `DISCOVERY_TIMEOUT_SECONDS`). El mensaje pendiente de `ack` lleva su caducidad: el reenvío lo abandona cuando la búsqueda ya caducó, y una búsqueda nueva sustituye al `printers.discover` anterior sin `ack`;
  - `discovery_sent_at` se marca una sola vez al enviarlo (`deliveredAt` en el admin);
  - el resultado se guarda con un **update condicional**: mismo `discoveryId`, sin respuesta todavía y pedida hace menos de 60 s. La primera respuesta gana. Una tardía, una de una búsqueda anterior o una repetida se confirma con `ack` y se ignora, con un aviso en el log;
  - antes de guardarlo, los uuid se pasan a minúsculas (`normalizeDiscoveryResult`, D-130);
  - una respuesta también sirve de `ack` del `printers.discover`: si el `ack` se perdió, no se reenvía.
- **Dónde:** `agent-session.ts` (`deliverDiscovery`, `sendPendingDiscovery`, `onDiscovered`), `ws-agent-gateway.ts` (`discoveryRequested`, `tick`), `prisma-agent.repository.ts` (`loadDiscoveryRequest`, `markDiscoverySent`, `saveDiscoveryResult`), `printer-discovery.ts`, migración `20261211000000_printer_discovery`.
- **Por qué en la fila del conector y no en una tabla:** el admin solo enseña la última búsqueda. Una tabla pediría RLS (D-027), un índice y un barrido de limpieza, sin que nadie mire el historial.
- **Por qué 60 s:** el conector tiene 30 s para responder (`PROTOCOL.md` §8). El doble cubre un reenvío y la latencia. Pasado ese tiempo, quien está delante del admin ya prefiere buscar otra vez.
- **Coste:** ninguna consulta nueva en el `tick`. La sesión recuerda el último `discoveryId` que miró, así que solo lee la búsqueda cuando cambia.
- **Alternativa descartada:** guardar la búsqueda en la memoria de la instancia que recibe el `POST`. Con varias instancias, el socket del conector y el `GET` del admin pueden estar en otra.
- **Si cambia el requisito:**
  - para tener historial de búsquedas, crear una tabla `printer_discoveries` con `tenant_id` y RLS y mover ahí estas columnas;
  - para cambiar el plazo, tocar `DISCOVERY_TIMEOUT_SECONDS` y `PROTOCOL.md` §8.
  - Tests: `printer-discovery.test.ts` y "a search" en `test/printer-discovery.e2e.test.ts` (al instante, en el `tick`, en el `hello`, caducada y respuesta tardía).
- **Concepto:** **notificación más reconciliación**, igual que en D-117. Para el estado, guardar solo lo que alguien va a mirar.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Limitar intentos en `POST /agent/v1/pair` | Tech lead + architect | `main.ts` o WAF (junto con `/q/:token`) |
| Avisar a una persona de los `CONFLICT` y de los pedidos `NEEDS_ATTENTION` | Tech lead | Admin (bloque 6, D-114). Sin emails (D-128) |
| Balanceador con WebSocket e *idle timeout* > heartbeat | Architect | Terraform (ALB) |
| `job.cancel`: cancelar un pedido `QUEUED` antes de que se imprima | Tech lead (negocio) | Ya en Pendientes de `domain.md` |
