# Pagos (módulo `payments` de la API)

Bloque 4: el cliente paga, la tarjeta se **autoriza** (el dinero queda retenido, no cobrado), el pedido va a la impresora y, según cómo acabe la impresión, se **captura** (se cobra) o se **anula** (se libera). Pasos 10–15 y 20 de [../flujo.md](../flujo.md).

```
apps/api/src/modules/payments/
├── application/
│   ├── payment-gateway.port.ts        el proveedor (falso, Square o Stripe) detrás de una interfaz (D-099)
│   ├── payment.repository.port.ts     persistencia de pagos, webhooks y comandos de la outbox
│   ├── pay-order.use-case.ts          autorizar y encolar el pedido en una transacción (D-100, D-102)
│   ├── apply-payment-webhook.use-case.ts   lo que confirma el proveedor (D-103)
│   └── settle-payments.use-case.ts    capturar o anular lo que dice la outbox, con reintentos (D-101)
├── infrastructure/
│   ├── fake-payment-gateway.ts        proveedor falso para desarrollo y tests
│   ├── prisma-payment.repository.ts
│   ├── settlement-outbox.ts           enqueueSettlement(): escribe la captura o la anulación en la outbox
│   └── settlement-relay.ts            temporizador que ejecuta SettlePayments
└── http/
    ├── payments.controller.ts         POST /orders/:id/payment
    └── payment-webhooks.controller.ts POST /webhooks/payments/:provider
```

El recorrido de un pago:

```
checkout ── POST /orders/:id/payment (Idempotency-Key, sourceToken) ──► PayOrder
  1. ¿se puede imprimir? (DispatchPrintJob.plan)        no → 409, la tarjeta no se toca
  2. pago PENDING (fila del pedido bloqueada)            otro pago en curso → 409
  3. proveedor.authorize(clave = id del pago)            rechazada → 422 · sin respuesta → 503
  4. UNA transacción: pago AUTHORIZED + pedido QUEUED + print_job   (pedido cambiado → anulación a la outbox, 409)
                         │
conector ── job.completed ──► pedido COMPLETED + "payment.capture" en la outbox (misma transacción)
                         │
SettlementRelay (cada 5 s) ── proveedor.capture(clave = id del comando) ──► pago CAPTURED
```

---

### D-099 · El proveedor de pago detrás de un puerto, y un proveedor falso hasta elegir
- **Qué:**
  - interfaz `PaymentGateway` con `authorize`, `capture`, `void` y `parseWebhook`. Los casos de uso no saben qué proveedor hay detrás;
  - `FakePaymentGateway`: sin red. Responde según el "token de tarjeta" que manda el checkout:

    | `sourceToken` | Resultado |
    |---|---|
    | `fake-ok` | autorizado |
    | `fake-declined` | rechazado, `CARD_DECLINED` |
    | `fake-insufficient-funds` | rechazado, `INSUFFICIENT_FUNDS` |
    | `fake-unavailable` | el proveedor no responde: el pago queda `PENDING` |
    | cualquier otro | rechazado, `INVALID_SOURCE` |

  - sus webhooks se firman con HMAC-SHA256 del cuerpo (`x-fake-signature`) y el secreto `FAKE_PAYMENTS_WEBHOOK_SECRET`;
  - `PAYMENT_PROVIDER` solo admite `fake` por ahora, y la API **no arranca en producción** con él. Hoy, por tanto, producción no arranca: es a propósito hasta conectar Square o Stripe;
  - valor `FAKE` en el enum `PaymentProvider` (migración `20261209000000_payments`);
  - sustituye al endpoint de desarrollo `POST /dev/orders/:id/simulate-payment` (D-094), que se borró junto con `DEV_ENDPOINTS`.
- **Dónde:** `application/payment-gateway.port.ts`, `infrastructure/fake-payment-gateway.ts`, `payments.module.ts` (fábrica de `PAYMENT_GATEWAY`), `config/env.ts`.
- **Por qué:** Square o Stripe sigue sin decidirse, y el resto del flujo (idempotencia, encolar, capturar, webhooks) es igual con cualquiera de los dos.
- **Objetivo:** construir y probar todo el bloque sin credenciales. El checkout y el simulador del conector pagan de verdad contra la API.
- **Alternativa descartada:**
  - **Square sandbox desde el principio:** ataría el diseño a un proveedor que aún no está elegido, y los tests dependerían de la red;
  - **mantener el endpoint de desarrollo:** dejaba sin probar la mitad del flujo (idempotencia, rechazos, webhooks).
- **Si cambia el requisito:**
  - **conectar Square o Stripe:** una clase nueva que implemente `PaymentGateway` (OAuth del comercio, `app_fee_money` o `application_fee_amount`, captura diferida), una opción nueva en `PAYMENT_PROVIDER` y la fábrica de `payments.module.ts`. Los casos de uso no cambian;
  - el test de `env.test.ts` sobre producción cambiará cuando exista un proveedor real.
- **Concepto:** *puertos y adaptadores*. El núcleo define la interfaz que necesita y cada proveedor es un adaptador intercambiable. El adaptador falso es un *test double* que también sirve para desarrollar.

### D-100 · Pagar es seguro de repetir: `Idempotency-Key` y pagos `PENDING`
- **Qué:**
  - `POST /orders/:id/payment` exige la cabecera `Idempotency-Key` (8–128 caracteres; un UUID por intento). Sin ella: 400 `IDEMPOTENCY_KEY_REQUIRED`;
  - la clave se guarda en `payments.request_key`, única por pedido. La misma clave siempre llega a la misma fila de pago;
  - el **id de esa fila** es la clave de idempotencia que se manda al proveedor. Repetir la llamada nunca crea una segunda autorización;
  - si el proveedor no responde, el pago queda `PENDING` y la API responde 503 `PAYMENT_PROVIDER_UNAVAILABLE`. Con la **misma** clave, el checkout reintenta y se retoma ese pago. El webhook también puede resolverlo (D-103);
  - mientras un pago está `PENDING`, `AUTHORIZED` o cobrado, otro intento con **otra** clave recibe 409 `PAYMENT_IN_PROGRESS`. El pago se crea con la fila del pedido bloqueada (`SELECT … FOR UPDATE`), así que dos peticiones a la vez no pueden autorizar dos tarjetas;
  - repetir una clave ya terminada devuelve la misma respuesta: 202 si se pagó, 422 si se rechazó;
  - una tarjeta rechazada deja el pago `FAILED` y el pedido `QUOTED`: el cliente prueba con otra tarjeta y **otra** clave.
- **Dónde:** `pay-order.use-case.ts`, `prisma-payment.repository.ts` (`start`), `payments.controller.ts`; `schema.prisma` (`Payment.requestKey`, `@@unique([orderId, requestKey])`).
- **Por qué:** en un móvil con 4G la respuesta del pago se pierde a menudo. El cliente vuelve a pulsar "Pagar" y no se le puede cobrar dos veces. Lo mismo ocurre entre la API y el proveedor.
- **Objetivo:** cualquier reintento, del navegador o nuestro, termina en un solo cargo.
- **Alternativa descartada:**
  - **la tabla genérica `idempotency_keys`**, que guarda la respuesta: no resuelve el caso difícil, que es una petición que murió a mitad. Atar la clave a la fila de pago sí lo resuelve, porque el reintento retoma el pago `PENDING`;
  - **un índice parcial único** ("un pago activo por pedido"): Prisma lo vería como desviación del esquema. El bloqueo de fila consigue lo mismo.
- **Si cambia el requisito:**
  - **varios pagos por pedido** (por ejemplo, propina aparte): quitar la comprobación de `PAYMENT_IN_PROGRESS` de `start`;
  - **pagos `PENDING` que nadie resuelve:** está en Pendientes.
  - Tests: `payments.e2e.test.ts` ("a retry with the same key…", "provider timeout…").
- **Concepto:** *idempotency key*. El cliente da un nombre a cada intento, y el servidor convierte "repetir" en "consultar el resultado del mismo intento".

### D-101 · Captura y anulación por una outbox mínima
- **Qué:**
  - `enqueueSettlement(tx, …)` se llama en la **misma transacción** que cambia el pedido. Si el estado nuevo mueve dinero (`settlementActionFor` del dominio), escribe un comando en `outbox_events`: `payment.capture` (COMPLETED) o `payment.void` (CANCELLED, EXPIRED, REJECTED). Un solo comando pendiente por pago;
  - hoy la llaman los eventos del conector (`saveEvent` del módulo `agents`) y el pago autorizado que no se pudo encolar (D-102). El admin la llamará en el bloque 6;
  - `PARTIAL` y `NEEDS_ATTENTION` **no** escriben nada: el dinero queda retenido y decide una persona de la tienda (decisión del tech lead, 2026-12-08);
  - `SettlementRelay` ejecuta `SettlePayments` cada `PAYMENT_RELAY_INTERVAL_SECONDS` (5 s):
    1. toma hasta 10 comandos vencidos con `FOR UPDATE SKIP LOCKED` y los **reserva** 60 s (`available_at`, columna nueva), para que otra instancia de la API no los tome;
    2. llama al proveedor con el **id del comando** como clave de idempotencia;
    3. si sale bien, en una transacción: pago `CAPTURED` o `VOIDED` y comando publicado;
    4. si falla, reintenta con espera creciente: 5 s, 10 s, 20 s… hasta 1 h, con un máximo de 12 intentos. Si se agotan, el comando se queda sin publicar y lo registra el log (el aviso a una persona llega en el bloque 5);
    5. si el pago ya no está `AUTHORIZED` (lo resolvió un webhook), el comando se da por hecho sin llamar al proveedor;
  - tomar comandos usa `SystemDb`, porque la outbox tiene los de todas las tiendas. El pago se actualiza con `TenantDb`.
- **Dónde:** `infrastructure/settlement-outbox.ts`, `settle-payments.use-case.ts`, `settlement-relay.ts`, `prisma-payment.repository.ts` (`claimSettlements`…), `agents/infrastructure/prisma-print-job.repository.ts` (`saveEvent`); `schema.prisma` (`OutboxEvent.availableAt`).
- **Por qué:** capturar depende de un evento del conector y de una llamada externa que puede fallar. Si se llamara al proveedor directamente al recibir `job.completed`, un fallo o una caída en mal momento dejaría el pedido impreso y sin cobrar, sin rastro.
- **Objetivo:** "el pedido se completó" y "hay que cobrarlo" se guardan juntos o no se guarda ninguno, y el cobro se reintenta hasta que sale.
- **Alternativa descartada:**
  - **llamada directa** al proveedor después de guardar el evento: si falla, nadie lo reintenta;
  - **pg-boss ya:** la decisión de la cola es del bloque 5. Esta outbox es la parte mínima que ese bloque generalizará, y `SettlePayments` no cambiará;
  - **llamar al proveedor con la transacción abierta:** bloquearía filas durante una llamada de red. Por eso se reserva el comando y se trabaja sin transacción.
- **Si cambia el requisito:**
  - **captura proporcional automática de los parciales:** `settlementActionFor` en `packages/domain` y un comando `payment.capture` con importe;
  - **más tipos de comandos** (emails, avisos): el bloque 5 extiende el relay o lo pasa a pg-boss.
  - Tests: `payments.e2e.test.ts` ("a completed print is captured…", "PARTIAL and NEEDS_ATTENTION…").
- **Concepto:** *transactional outbox*. El efecto externo se escribe como dato en la misma transacción que el cambio, y un proceso aparte lo ejecuta *al menos una vez*. La idempotencia del proveedor hace que "al menos una vez" cobre una sola vez.

### D-102 · Pagar = imprimir en una sola transacción
- **Qué:**
  - `DispatchPrintJob` deja de encolar por su cuenta. Ahora tiene `plan()`, que comprueba (pedido `QUOTED`, presupuesto vigente, impresora aceptando pedidos) y prepara el trabajo, y `notify()`;
  - `PayOrder` pide el plan **antes** de tocar la tarjeta (no se autoriza un pedido que no puede imprimirse) y **otra vez después** de autorizar, porque la autorización tarda y el pedido puede cambiar mientras tanto;
  - `authorizeAndQueue` guarda en una transacción el pago `AUTHORIZED`, el pedido `QUEUED`, el `print_job` y el evento del historial (`queueOrderInTx`, exportada desde `agents`);
  - si el pedido ya no se puede encolar (por ejemplo, el presupuesto caducó durante la autorización), el pago queda `AUTHORIZED`, se escribe un `payment.void` en la outbox y el cliente recibe 409 `ORDER_CHANGED`. Nunca hay dinero retenido sin pedido en marcha;
  - el historial registra el actor `customer-payment`, o `payment-webhook` si fue el webhook.
- **Dónde:** `agents/application/dispatch-print-job.use-case.ts`, `agents/infrastructure/prisma-print-job.repository.ts` (`queueOrderInTx`), `pay-order.use-case.ts`, `prisma-payment.repository.ts` (`authorizeAndQueue`).
- **Por qué:** D-093 decidió que pagar es imprimir. Con dos transacciones, una caída entre ambas dejaría un pago autorizado con el pedido en `QUOTED`, o un pedido en cola sin pago.
- **Objetivo:** no existen estados a medias entre el pago y la impresión.
- **Alternativa descartada:** que el módulo de pagos llame a `DispatchPrintJob.execute` después de guardar el pago. Son dos transacciones, con el hueco descrito.
- **Si cambia el requisito:**
  - **reimprimir desde el admin** (`NEEDS_ATTENTION` → `QUEUED`, bloque 6): un plan nuevo desde ese estado; `queueOrderInTx` hoy solo acepta `QUOTED`;
  - **pagar sin imprimir al instante** (por ejemplo, el cliente pulsa "Imprimir" después): separar `authorizeAndQueue` en dos pasos.
- **Concepto:** *consistencia transaccional* entre dos agregados que cambian juntos. Se prepara fuera (lecturas y llamadas externas), se vuelve a comprobar y se escribe todo dentro de una transacción con *optimistic lock*.

### D-103 · Webhooks de pago: firma, deduplicación y búsqueda del pago
- **Qué:**
  - `POST /webhooks/payments/:provider`. Solo existe el del proveedor configurado (hoy `fake`); cualquier otro da 404;
  - la firma se comprueba sobre los **bytes exactos** recibidos: la app se crea con `rawBody: true` (`main.ts` y los tests). Sin firma o con firma mala: 401;
  - el evento trae **nuestro id de pago** (lo mandamos como `referenceId` al autorizar). Con `SystemDb` se busca su tienda y después todo sigue con `TenantDb`;
  - deduplicación en `webhook_events` (único por proveedor e id de evento). El evento se marca procesado **después** de actuar: si la API se cae a mitad, el proveedor lo reenvía y la acción se repite, sin daño porque todas son idempotentes;
  - qué hace cada evento:
    - `AUTHORIZED` con el pago `PENDING`: igual que un pago que sale bien (D-102); el pedido se encola;
    - `FAILED` con el pago `PENDING`: pago `FAILED`, y el cliente puede probar otra tarjeta;
    - `CAPTURED` o `VOIDED` con el pago `AUTHORIZED`: se registra (por ejemplo, alguien capturó desde el panel del proveedor);
    - cualquier otro caso (repetido, desordenado o de un pago que no es nuestro): 200 sin cambios.
- **Dónde:** `apply-payment-webhook.use-case.ts`, `payment-webhooks.controller.ts`, `prisma-payment.repository.ts`, `main.ts`; `database.module.ts` (usos permitidos de `SystemDb`).
- **Por qué:** el webhook es la fuente de verdad del proveedor (paso 13 de `docs/flujo.md`) y resuelve lo que nuestras llamadas dejaron sin respuesta.
- **Objetivo:** cualquier pago `PENDING` termina resuelto aunque el navegador desaparezca, y un webhook falso no puede marcar nada como pagado.
- **Alternativa descartada:**
  - **buscar por el id del proveedor:** si la llamada de autorización se cortó, todavía no lo tenemos guardado. Nuestro id existe desde antes de llamar al proveedor;
  - **responder 4xx a un pago desconocido:** el proveedor lo reenviaría durante días.
- **Si cambia el requisito:**
  - con Square o Stripe, solo cambia `parseWebhook` del adaptador (firma de Square: HMAC de la URL más el cuerpo; Stripe: cabecera `Stripe-Signature`);
  - limpiar `webhook_events` antiguos está en Pendientes.
  - Tests: `payments.e2e.test.ts`, bloque "webhooks".
- **Concepto:** *at-least-once delivery* del lado del que recibe: verificar la autenticidad, deduplicar por id de evento y aplicar solo transiciones válidas, para que los repetidos y los desordenados no cambien nada.

### D-104 · Respuesta del pago y estado del pago en `GET /orders/:id`
- **Qué:**
  - `POST /orders/:id/payment` responde:

    | HTTP | `code` | Qué hace el checkout |
    |---|---|---|
    | 202 | — | `{ orderId, status: "QUEUED", payment: { status: "AUTHORIZED" } }`: pagado, va a la impresora |
    | 400 | `IDEMPOTENCY_KEY_REQUIRED`, `VALIDATION_FAILED` | error de programación |
    | 404 | `ORDER_NOT_FOUND` | — |
    | 409 | `INVALID_ORDER_STATE`, `QUOTE_EXPIRED`, `PRINTER_NOT_ACCEPTING_ORDERS`, `PAYMENT_IN_PROGRESS`, `ORDER_CHANGED` | volver a pedir precio o esperar |
    | 422 | `PAYMENT_DECLINED` (+ `declineCode`) | otra tarjeta, con una clave nueva |
    | 503 | `PAYMENT_PROVIDER_UNAVAILABLE` | reintentar con la **misma** clave |

  - `GET /orders/:id` añade `payment: { status, failureCode } | null`, con el último intento: `PENDING`, `AUTHORIZED`, `CAPTURED`, `VOIDED`, `FAILED`…;
  - la comisión de la plataforma nunca aparece (D-066).
- **Dónde:** `payments.controller.ts`, `orders/http/order-presenter.ts`, `orders/infrastructure/prisma-order.repository.ts` (`findView`).
- **Por qué:** el checkout tiene que distinguir "pruebe otra tarjeta" de "vuelva a intentarlo" y de "su pedido cambió", y mostrar el estado del cobro.
- **Objetivo:** que el frontend decida por `code`, como en el resto de la API (D-067).
- **Alternativa descartada:** 402 Payment Required para el rechazo: no tiene semántica estándar y algunos clientes lo tratan raro. 422 es "regla de negocio", como en D-067.
- **Si cambia el requisito:** nuevos códigos de rechazo vienen del adaptador del proveedor (`declineCode`). El checkout debe tener un mensaje genérico para los que no conozca.
- **Concepto:** contrato de errores estable: el código dice qué **acción** tomar, no qué pasó por dentro.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Square o Stripe. **Bloquea producción** (D-099) | Tech lead (negocio) | Adaptador nuevo de `PaymentGateway` |
| Pagos `PENDING` sin webhook ni reintento: barrido que pregunta al proveedor | Tech lead | Bloque 5 (barridos) |
| Ventana de la autorización (Square ~6 días, Stripe 7): avisar o anular antes de que caduque un pedido en `NEEDS_ATTENTION` o `PARTIAL` | Tech lead (negocio) | Barrido (bloque 5) + admin (bloque 6) (D-105) |
| Resolver `PARTIAL` y `NEEDS_ATTENTION`: capturar todo, una parte o anular | Tech lead (negocio) | Admin (bloque 6) + `enqueueSettlementCommand` con importe |
| Avisar de los comandos que agotan los 12 intentos | Tech lead | Admin (bloque 6); email en la fase 2 (D-105) |
| Cómo sabe el checkout qué SDK cargar (proveedor e id público de la app) | Tech lead + vibe coder | `GET /q/:token` |
| Reembolsos (`CAPTURED` → `REFUNDED`) | Tech lead (negocio) | Admin (bloque 6) |
| Borrar `webhook_events` antiguos | Tech lead | Bloque 5 |
