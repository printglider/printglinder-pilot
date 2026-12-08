# Barridos periódicos (bloque 5)

Bloque 5 recortado (D-105): tareas pequeñas que la API ejecuta cada cierto tiempo para que nada se quede colgado. Son los pedidos abandonados, los pagos sin respuesta y lo que necesita a una persona. Los emails, la outbox general y pg-boss pasan a la fase 2.

```
apps/api/src/
├── infrastructure/scheduling/periodic-task.ts      temporizador común: uno a la vez, errores al log (D-110)
├── modules/orders/
│   ├── application/expire-abandoned-orders.use-case.ts   pedidos abandonados (D-106)
│   └── infrastructure/prisma-abandoned-orders.ts
├── modules/payments/
│   └── application/resolve-pending-payments.use-case.ts  pagos PENDING (D-107) y limpieza de webhooks (D-109)
└── modules/sweeps/
    ├── application/attention-report.use-case.ts    lo que necesita a una persona (D-108)
    ├── infrastructure/prisma-attention.repository.ts
    ├── infrastructure/sweep-scheduler.ts           arranca los barridos (D-110)
    └── sweeps.module.ts
```

| Barrido | Cada | Qué hace |
|---|---|---|
| Pagos `PENDING` (D-107) | 1 min | Pregunta al proveedor por los pagos sin respuesta de más de 2 min |
| Pedidos abandonados (D-106) | 1 min | `DRAFT`/`READY` → `CANCELLED` y `QUOTED` → `EXPIRED` tras 24 h sin actividad |
| Informe de atención (D-108) | 1 h | Escribe en el log lo que necesita a una persona |
| Webhooks antiguos (D-109) | 1 h | Borra los eventos procesados de más de 30 días |

### D-106 · Pedidos abandonados: se cierran tras 24 h sin actividad
- **Qué:** un pedido que espera al cliente y lleva 24 h sin cambiar se cierra:
  - `DRAFT` (nunca subió el archivo) → `CANCELLED`;
  - `READY` (archivo revisado, nunca eligió opciones) → `CANCELLED`;
  - `QUOTED` (tuvo precio, nunca pagó) → `EXPIRED`.

  Queda en el historial con `actor = sweep` y `reason = ABANDONED`.
- **Dónde:** `ExpireAbandonedOrders` y `PrismaAbandonedOrders` (módulo `orders`). Constantes `ABANDON_AFTER_MS` y `ABANDONED_OUTCOME`.
- **Por qué:**
  - sin esto, los pedidos a medias se quedan abiertos para siempre y ensucian el admin y las métricas;
  - **el precio congelado de 15 min no necesita barrido.** Pagar ya lo comprueba (`QUOTE_EXPIRED`), y el cliente puede pedir un precio nuevo en el mismo pedido (`QUOTED → QUOTED`). Si el barrido lo pasara a `EXPIRED` a los 15 min, el cliente que se distrae tendría que volver a subir el archivo. Por eso se espera un día entero.
- **Cómo es seguro:**
  - la búsqueda (SystemDb, solo lectura) se salta los pedidos con un pago `PENDING`: una autorización en curso decide primero (D-107);
  - el cierre va por `TenantDb`, con la fila del pedido bloqueada (`FOR UPDATE`, el mismo bloqueo que al pagar, D-100). Antes de cambiar nada vuelve a comprobar el estado, la antigüedad y que no haya un pago `PENDING`;
  - si quedaba una autorización (pagada mientras el pedido cambiaba, D-102), se anula por la outbox en la misma transacción (`enqueueSettlement`, D-101).
- **Qué no toca:**
  - `PROCESSING`: es del doc-worker, que ya reintenta y rechaza solo (D-083);
  - de `QUEUED` en adelante: es de la impresora y de la tienda.
- **Alternativa descartada:** `EXPIRED` en cuanto vence el precio. Es más "exacto", pero castiga al cliente sin ganar nada: el precio ya se protege al pagar.
- **Si cambia el requisito:** el plazo es `ABANDON_AFTER_MS`. Test: `test/sweeps.e2e.test.ts` ("abandoned orders").
- **Concepto:** distinguir **caducidad de una oferta** (el precio, se comprueba al usarla) de **abandono de un proceso** (el pedido, se cierra en segundo plano).

### D-107 · Pagos `PENDING`: preguntar al proveedor
- **Qué:** cada minuto, los pagos `PENDING` de más de 2 min se consultan al proveedor (`PaymentGateway.lookup`, por nuestra clave de idempotencia y `referenceId`):
  - `AUTHORIZED`: el mismo camino que el webhook (`PayOrder.authorizeAndQueue`). El pedido se imprime o, si cambió mientras tanto (por ejemplo, venció el precio), la autorización se anula por la outbox (D-102). Historial con `actor = payment-sweep`;
  - `DECLINED`: el pago pasa a `FAILED` con el código del proveedor;
  - `NOT_FOUND`: se espera. A los 15 min el pago pasa a `FAILED` con `NOT_AUTHORIZED`, y el pedido queda libre para otro intento o para el barrido de abandonados;
  - el proveedor tampoco responde: sigue `PENDING` y lo reintenta la siguiente pasada.
- **Dónde:** `ResolvePendingPayments` (módulo `payments`); `lookup` en `payment-gateway.port.ts` y en `FakePaymentGateway`. Nuevo índice `payments(status, created_at)`, migración `20261210000000_sweeps`.
- **Por qué:** un pago queda `PENDING` cuando nuestra llamada no tuvo respuesta (D-100). Lo normal es que el checkout reintente con la misma clave o que llegue el webhook (D-103). Si el cliente cierra la pestaña y el webhook se pierde, sin este barrido el pago se queda colgado para siempre:
  - el dinero puede estar retenido sin que el pedido se imprima;
  - o el pedido queda bloqueado (`PAYMENT_IN_PROGRESS`) sin que nadie haya cobrado nada.
- **Los dos plazos:**
  - **2 min antes de mirar:** no pisar al checkout, que puede estar reintentando;
  - **15 min antes de rendirse:** margen para que un proveedor lento registre el pago.
- **Proveedor falso:** recuerda en memoria lo que autorizó o rechazó, para `lookup`. El token nuevo `fake-lost-answer` autoriza pero "pierde" la respuesta (503), para probar este barrido. `fake-unavailable` no llega al proveedor, así que da `NOT_FOUND`.
- **Riesgo conocido:** si el proveedor autoriza **después** de que marquemos el pago `FAILED`, el webhook `AUTHORIZED` de un pago `FAILED` se ignora y el dinero queda retenido hasta que caduque (6–7 días). No se cobra, pero molesta al cliente. Ver Pendientes.
- **Si cambia el requisito:**
  - plazos: `PENDING_CHECK_AFTER_MS` y `PENDING_GIVE_UP_AFTER_MS`;
  - Square o Stripe: implementar `lookup` (Square: buscar el pago por `reference_id`; Stripe: buscar el PaymentIntent por metadata).

  Tests: `test/sweeps.e2e.test.ts` ("PENDING payments").
- **Concepto:** **reconciliación**. Cuando dos sistemas pueden discrepar (no sabemos si el proveedor autorizó), uno de ellos pregunta periódicamente al otro cuál es la verdad. Webhook y barrido son dos caminos al mismo resultado, y los dos son idempotentes.

### D-108 · Informe de lo que necesita a una persona
- **Qué:** cada hora, una consulta de toda la plataforma (SystemDb, solo lectura) cuenta, con hasta 10 ids de pedido por apartado:
  - `awaitingDecision`: pedidos `NEEDS_ATTENTION` o `PARTIAL` con el dinero aún retenido;
  - `authorizationsExpiring`: autorizaciones de más de 5 días (Square ~6, Stripe 7);
  - `settlementsFailed`: capturas o anulaciones que agotaron los 12 intentos (D-101);
  - `documentsStuck`: archivos subidos hace más de 10 min que el doc-worker no ha terminado (¿worker caído?);
  - `jobsUnacknowledged`: trabajos enviados hace más de 10 min que el conector no ha confirmado (¿conector apagado?).

  Si algo no es cero, escribe un `warn` en el log con los recuentos y los ids. Nunca datos del cliente, solo ids.
- **Dónde:** `AttentionReport` y `PrismaAttentionRepository` (módulo `sweeps`).
- **Por qué:** sin emails en el MVP (D-105), es el aviso mínimo. En AWS, una alarma de CloudWatch sobre ese texto puede avisar al equipo. El admin (bloque 6) mostrará el mismo resumen a cada tienda, filtrado por la suya.
- **Alternativa descartada:** actuar solo, por ejemplo anulando una autorización a punto de caducar. Es una decisión de negocio que aún no está tomada (Pendientes de `pagos.md`).
- **Si cambia el requisito:**
  - umbrales: `AUTHORIZATION_WARN_AFTER_MS` y `STUCK_AFTER_MS`;
  - un apartado nuevo: añadir un campo a `AttentionSummary` y su consulta.

  Test: "attention report".
- **Concepto:** **observabilidad antes que automatización**. Primero se ve el problema; cuando se sabe qué hacer siempre, se automatiza.

### D-109 · Limpieza de `webhook_events`
- **Qué:** cada hora se borran los eventos de webhook **procesados** recibidos hace más de 30 días. Los no procesados se quedan: son webhooks que fallaron y alguien tendrá que mirarlos.
- **Dónde:** `PurgeWebhookEvents` y `PrismaPaymentRepository.purgeWebhookEvents`.
- **Por qué:** la tabla solo sirve para deduplicar (D-103), y los proveedores solo reenvían durante unos días (Stripe hasta 3). Guardarlos para siempre es crecer sin motivo.
- **Si cambia el requisito:** el plazo es `WEBHOOK_RETENTION_MS`. Si la tabla crece mucho, añadir un índice por `received_at`. Test: "deletes processed webhook events".

### D-110 · Los barridos corren dentro de la API, con `PeriodicTask`
- **Qué:** un temporizador común, `PeriodicTask`:
  - nunca dos pasadas a la vez en el mismo proceso;
  - un fallo se escribe en el log y la siguiente pasada sigue normal;
  - `unref()`, para no retener el apagado.

  `SweepScheduler` arranca dos tareas:
  - **frecuente**, `SWEEP_INTERVAL_SECONDS` (60): primero los pagos `PENDING` y después los pedidos abandonados, porque un pago resuelto libera su pedido;
  - **mantenimiento**, `HOUSEKEEPING_INTERVAL_SECONDS` (3600): el informe y la limpieza.

  `SettlementRelay` (D-101) usa ahora la misma clase.
- **Dónde:** `infrastructure/scheduling/periodic-task.ts` y `modules/sweeps/`. La lógica de cada barrido vive en su módulo (`orders`, `payments`); `sweeps` solo los programa, más el informe, que cruza módulos.
- **Por qué:**
  - **coste:** mientras espera, un temporizador no usa CPU. Es una entrada en el bucle de eventos de Node, no un hilo dando vueltas. Cada pasada es una consulta con índice que, sin nada que hacer, tarda menos de un milisegundo. La API ya está encendida para atender a los clientes;
  - **varias instancias:** en AWS puede haber varias copias de la API, y todas ejecutan los barridos. Por eso cada barrido busca en solo lectura y cambia con updates condicionales ("solo si sigue `PENDING`", "solo si sigue `QUOTED` y nadie lo tocó"). Dos instancias a la vez no hacen nada dos veces.
- **SystemDb:** los barridos sirven a todas las tiendas, así que buscan con SystemDb. Es solo lectura, por estado y antigüedad, salvo el borrado de `webhook_events`, que no tiene tienda. Cada cambio de datos de una tienda va después por `TenantDb`. Queda anotado en `database.module.ts` y en `AGENTS.md`.
- **Alternativa descartada:**
  - **pg-boss:** reintentos y planificación, pero una dependencia y tablas propias para cuatro consultas (D-105);
  - **EventBridge + Lambda, o `pg_cron`:** el reloj fuera de la API, pero más infraestructura.

  Se reconsidera si los barridos crecen o tardan.
- **Si cambia el requisito:** moverlos a un proceso propio es cambiar dónde se instancia `SweepScheduler`. Los casos de uso no cambian. En los tests, los intervalos son de horas y se llama a `tick()` o a los casos de uso.
- **Concepto:** **polling barato e idempotente**. Una consulta con índice cada minuto es más simple que una cola, siempre que el trabajo sea pequeño y repetirlo no haga daño.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Webhook `AUTHORIZED` de un pago que ya marcamos `FAILED` (D-107): anular esa autorización | Tech lead | `ApplyPaymentWebhook` + outbox |
| Qué hacer con una autorización a punto de caducar: solo avisar (hoy) o anular sola | Tech lead (negocio) | `AttentionReport` / admin (bloque 6) |
| Alarma de CloudWatch sobre el `warn` del informe | Architect | Terraform |
| `lookup` real de Square o Stripe | Tech lead | Adaptador de `PaymentGateway` (D-099) |
