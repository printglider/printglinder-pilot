# Paquete `@selfprint/domain`

Reglas de negocio puras: sin base de datos, sin HTTP, sin Square. La api, el checkout y los workers las importan.

### D-005 · Un paquete de dominio sin dependencias
- **Qué:** `packages/domain` solo contiene funciones y tipos; cero dependencias de runtime.
- **Dónde:** `packages/domain/src/**`.
- **Por qué:** las reglas (qué estado sigue, cuánto se cobra) son lo que más cambia y lo que más caro sale romper. Mezcladas con NestJS o Prisma no se pueden probar sin levantar infraestructura.
- **Objetivo:** probar cada regla en milisegundos y reutilizarla en api y web (el checkout calcula el mismo precio que el servidor).
- **Alternativa descartada:** poner la lógica en los servicios de NestJS; obliga a mockear repositorios para probar una suma.
- **Si cambia el requisito:** cualquier cambio de regla de negocio empieza aquí.
- **Concepto:** *arquitectura hexagonal / ports & adapters*. El núcleo no conoce el exterior; el exterior se adapta al núcleo.

### D-006 · Errores de dominio con código estable
- **Qué:** `DomainError` con `code` tipado (`INVALID_ORDER_TRANSITION`, `PRICE_NOT_CONFIGURED`...).
- **Dónde:** `src/shared/domain-error.ts`.
- **Por qué:** la api necesita traducir errores a HTTP (409, 422) y el checkout a mensajes en pantalla sin parsear textos.
- **Objetivo:** contrato estable entre dominio y capas externas; el mensaje puede cambiar, el código no.
- **Alternativa descartada:** devolver `Result<T, E>`; más explícito pero más verboso para un equipo que va a trabajar con NestJS (que ya maneja excepciones con filters).
- **Si cambia el requisito:** añadir un código nuevo a `DomainErrorCode` y mapearlo en el exception filter de la api (cuando exista).
- **Concepto:** *error codes vs error messages*. Las máquinas leen códigos; las personas, mensajes.

### D-007 · Dinero en centavos enteros con tipo "branded"
- **Qué:** tipo `Cents` (entero ≥ 0) y `Bps` (0–10 000). Solo se crean con `cents()` y `bps()`, que validan.
- **Dónde:** `src/shared/money.ts`.
- **Por qué:** `0.1 + 0.2 !== 0.3` en coma flotante. Square y Stripe trabajan en centavos enteros.
- **Objetivo:** que sea imposible pasar un número de páginas donde va un precio, o un precio con decimales.
- **Alternativa descartada:** librerías como dinero.js; útiles con multimoneda, innecesarias con solo USD.
- **Si cambia el requisito:** multimoneda (expansión fuera de USA) → `Cents` pasa a `{ amount, currency }`; cambia `money.ts` y quien lo construye.
- **Concepto:** *branded types*. TypeScript es estructural; `number & { __brand }` crea un tipo nominal sin coste en runtime.

### D-008 · Redondeo "half up" con aritmética entera
- **Qué:** `percentOf(amount, rate)` = `floor((amount × rate + 5000) / 10000)`.
- **Dónde:** `src/shared/money.ts`; lo usan comisión e impuesto plano.
- **Por qué:** cualquier porcentaje genera fracciones de centavo; hay que fijar una sola regla.
- **Objetivo:** mismo resultado en servidor, navegador y tests; sin errores de coma flotante.
- **Alternativa descartada:** `Math.round(amount * rate / 10000)`; la división intermedia en flotante puede dar 25.499999.
- **Si cambia el requisito:** si el contador exige *banker's rounding* u otra regla, se cambia solo esta función y fallarán los tests de `money.test.ts` y `pricing.test.ts` que fijan los valores.
- **Concepto:** sumar la mitad del divisor antes de dividir con `floor` equivale a redondear al más cercano.

### D-009 · Máquinas de estado como tablas de transición
- **Qué:** `ORDER_TRANSITIONS` y `PAYMENT_TRANSITIONS` son objetos `estado → estados permitidos`; `assert*Transition` lanza si el salto no está.
- **Dónde:** `src/shared/state-machine.ts`, `src/orders/order-status.ts`, `src/payments/payment-status.ts`.
- **Por qué:** con jobs concurrentes, webhooks de Square y mensajes del conector, el mismo pedido recibe eventos desordenados o duplicados. Hay que rechazar saltos imposibles.
- **Objetivo:** todo el ciclo de vida visible en un solo objeto, que se puede testear y dibujar.
- **Alternativa descartada:** XState; potente pero excesivo para transiciones sin efectos. `if/else` por servicio; la regla se dispersa.
- **Si cambia el requisito:** un estado nuevo → añadirlo al array `*_STATUSES` y a la tabla; TypeScript obliga a definir sus salidas. Fallará el test de estados terminales.
- **Concepto:** *máquina de estados finita*. La tabla es la fuente de verdad; la base de datos solo guarda el estado actual. En la api, cada cambio de estado será un `UPDATE ... WHERE status = :from` (control optimista) para que dos procesos no avancen el mismo pedido a la vez.

### D-010 · Reglas concretas del ciclo de vida del pedido *(ampliada por D-018)*
- **Qué:**
  - no se puede llegar a `QUEUED` sin pasar por `QUOTED` (no se imprime sin presupuesto pagado);
  - `QUOTED → READY` si el cliente cambia opciones tras ver el precio;
  - `PRINTING` no se puede cancelar (la impresora ya tiene el trabajo);
  - de `PRINTING` nunca se vuelve a `QUEUED`: reimprimir solo desde `NEEDS_ATTENTION` y por decisión de una persona.
- **Dónde:** `src/orders/order-status.ts`.
- **Por qué:** imprimir exactamente una vez es imposible de garantizar en red; un reintento automático puede imprimir dos veces y cobrar una.
- **Objetivo:** ante la duda, para y pregunta a la tienda.
- **Alternativa descartada:** reintento automático con límite; con impresoras reales el "no sé si imprimió" es frecuente (timeout de red tras enviar el trabajo).
- **Si cambia el requisito:** si se quiere cancelar en `PRINTING` (enviar cancel IPP), añadir `CANCELLED` a sus salidas y revisar `settlementActionFor`.
- **Concepto:** *at-most-once* vs *at-least-once*. En impresión física se elige at-most-once + intervención humana.

### D-011 · Pedido y pago en máquinas separadas, unidas por una política
- **Qué:** `settlementActionFor(orderStatus, paymentStatus)` devuelve `CAPTURE`, `VOID`, `MANUAL_REVIEW` o `NONE`.
- **Dónde:** `src/payments/settlement-policy.ts`.
- **Por qué:** un pedido puede completarse y el cobro fallar, o al revés. Un único estado mezclado no puede representarlo.
- **Objetivo:** un solo lugar donde se decide qué pasa con el dinero según el resultado de la impresión.
- **Alternativa descartada:** capturar dentro del handler de "impresión completada"; la regla quedaría escondida en un servicio.
- **Si cambia el requisito:** p. ej. "en PARTIAL cobrar proporcional" → cambiar el caso `PARTIAL` aquí, añadir el cálculo de importe parcial y su test.
- **Concepto:** *policy object*. Decisión pura (sin efectos) que otro componente ejecuta; se testea sin Square.

### D-012 · Precio por cara impresa, por tamaño y color
- **Qué:** `PriceList.perImpression[paperSize][colorMode]` en centavos. Precio = caras × copias × precio unitario. Duplex no cambia el precio; solo reduce hojas (`sheets`, informativo).
- **Dónde:** `src/pricing/price-list.ts`, `src/pricing/print-options.ts`, `src/pricing/quote.ts`.
- **Por qué:** la comisión es "por impresión"; una impresión = una cara. Es como cuentan los contadores de Kyocera y Konica Minolta.
- **Objetivo:** que lo cobrado cuadre con el contador de la impresora y con la comisión.
- **Alternativa descartada:** precio por hoja; descuadra con el contador cuando hay duplex.
- **Si cambia el requisito:** si una tienda quiere descuento por duplex → añadir `duplexPerImpression` opcional en `PriceList` y usarlo en `quote()`.
- **Concepto:** modelar el precio con la misma unidad que mide el sistema físico evita conciliaciones.

### D-013 · Combinación sin precio = no disponible
- **Qué:** si falta `perImpression[size][color]`, `quote()` lanza `PRICE_NOT_CONFIGURED`.
- **Dónde:** `src/pricing/price-list.ts` (`unitPriceFor`).
- **Por qué:** no todas las impresoras tienen bandeja Tabloid o color.
- **Objetivo:** una sola configuración define qué se ofrece y a qué precio; el checkout solo muestra lo que tiene precio.
- **Alternativa descartada:** lista de capacidades aparte; dos fuentes que se pueden contradecir.
- **Si cambia el requisito:** si se quieren capacidades reales leídas de la impresora (IPP `media-supported`), se cruzan con la lista de precios en la api, no aquí.
- **Concepto:** *make illegal states unrepresentable* (en la medida posible).

### D-014 · Pedido mínimo: se sube el importe, no se rechaza
- **Qué:** si el subtotal es menor que `minimumOrder`, se añade `minimumAdjustment` hasta llegar al mínimo. El desglose lo muestra aparte.
- **Dónde:** `src/pricing/quote.ts`.
- **Por qué:** con importes pequeños la comisión fija de la tarjeta (~$0.30) se come el margen.
- **Objetivo:** que imprimir 1 página siga siendo posible y rentable; el cliente ve por qué paga más.
- **Alternativa descartada:** rechazar pedidos bajo el mínimo; peor experiencia en un quiosco.
- **Si cambia el requisito:** si se prefiere rechazar, cambiar el bloque de `minimumAdjustment` por un `DomainError`. El valor del mínimo es configuración por tienda.
- **Concepto:** mostrar el ajuste como línea separada es transparencia de precio (importante para reclamaciones).

### D-015 · Límites de páginas y copias por tienda
- **Qué:** `PrintLimits { maxPages, maxCopies }`, por defecto 200 y 50. Se validan antes de calcular precio.
- **Dónde:** `src/pricing/print-options.ts`.
- **Por qué:** un PDF de 2 000 páginas bloquea la impresora de la tienda horas; 999 copias por error son un cobro enorme.
- **Objetivo:** proteger la cola y al cliente.
- **Alternativa descartada:** sin límite en dominio y solo en el doc-worker; el doc-worker limita tamaño de archivo, no intención de impresión.
- **Si cambia el requisito:** los valores por defecto son provisionales; pasarán a configuración por impresora en la base de datos.
- **Concepto:** validar en el dominio las reglas de negocio; en los bordes (doc-worker, api), las técnicas.

### D-016 · Impuesto como "port" (interfaz inyectada)
- **Qué:** `quote()` recibe un `TaxPolicy`. Existen `flatRateTax(bps)` y `NO_TAX` solo para desarrollo y tests.
- **Dónde:** `src/pricing/tax-policy.ts`.
- **Por qué:** Florida usa tabla de tramos (*bracket system*) y recargo por condado; aún no sabemos el condado de la tienda piloto ni si Square calculará el impuesto.
- **Objetivo:** avanzar con precios y comisión sin bloquearse por la regla fiscal.
- **Alternativa descartada:** codificar 7 % fijo; daría importes incorrectos en producción sin que nadie lo note.
- **Si cambia el requisito:** implementar `floridaBracketTax(county)` cumpliendo `TaxPolicy`; nada más cambia.
- **Concepto:** *dependency inversion*. El dominio define la interfaz que necesita; la implementación llega de fuera.

### D-017 · Comisión sobre el subtotal sin impuestos
- **Qué:** `splitFees(quote, feeRate)` → `platformFee = subtotal × feeRate`, `merchantGross = total − platformFee`.
- **Dónde:** `src/pricing/platform-fee.ts`.
- **Por qué:** el impuesto es dinero del estado que la tienda remite; cobrar comisión sobre él es incorrecto y difícil de explicar.
- **Objetivo:** cifra lista para enviar a Square como `app_fee_money`.
- **Alternativa descartada:** comisión sobre el total; más simple pero cobra comisión sobre impuestos.
- **Si cambia el requisito:** comisión fija + % (p. ej. $0.05 + 3 %) → añadir campo fijo y sumarlo aquí. El % viene del plan de suscripción de la tienda (`fee_bps`).
- **Concepto:** en marketplaces, la *application fee* se calcula en tu sistema y el proveedor solo la ejecuta.

### D-018 · Traducir eventos del conector a estados del pedido (`decideJobEvent`)
- **Qué:** función pura que recibe el estado actual del pedido y un evento del conector (`ACCEPTED`, `PROGRESS`, `COMPLETED`, `REJECTED`, `FAILED`). Devuelve una de tres decisiones:
  - `TRANSITION`: pasar a un estado nuevo;
  - `IGNORE`: evento duplicado o tardío;
  - `CONFLICT`: el evento contradice el estado, por ejemplo "imprimió" cuando el pedido estaba cancelado.
- Además, `QUEUED` puede pasar directamente a `COMPLETED`/`PARTIAL`. Esto **amplía D-010**.
- **Dónde:** `src/orders/job-outcome.ts`, `src/orders/order-status.ts`.
- **Por qué:**
  - el protocolo entrega mensajes *al menos una vez*, así que llegan duplicados y desordenados;
  - una impresora rápida puede terminar un trabajo de 1 página antes de que el conector la vea "imprimiendo".
- **Objetivo:**
  - que un duplicado nunca lance error ni cambie nada;
  - que una contradicción real nunca se trague en silencio y quede como alerta para una persona.
- **Alternativa descartada:** lanzar error ante cualquier transición inválida. Inundaría los logs de falsos errores por simples reintentos.
- **Si cambia el requisito:** si se decide que `job.rejected` cancele y anule automáticamente, cambia el caso `REJECTED` en `targetFor` a `CANCELLED` y añade `CANCELLED` como salida de `QUEUED` (ya existe).
- **Concepto:** *idempotent consumer*. Quien consume una cola con entrega at-least-once debe poder recibir el mismo mensaje N veces con el mismo efecto que una.

### D-060 · Re-presupuestar: `QUOTED → QUOTED`
- **Qué:** se permite la transición de `QUOTED` a sí mismo. Se mantiene `QUOTED → READY` para descartar un presupuesto sin crear otro. **Amplía D-010.**
- **Dónde:** `src/orders/order-status.ts`; lo usa `QuoteOrder` en la API.
- **Por qué:** el cliente cambia de blanco y negro a color tras ver el precio. Pasar por `READY` dejaría dos eventos de historial por un solo clic.
- **Objetivo:** un cambio de opciones = una transición = un evento en `order_events`.
- **Si cambia el requisito:** si se quiere limitar el número de re-presupuestos, se controla en el caso de uso, no en la tabla.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Regla fiscal real de Florida (tramos + condado de la tienda piloto) y si la calcula Square | Tech lead + contador | `tax-policy.ts` (D-016) |
| ¿Qué cobrar en `PARTIAL`? (todo, proporcional, nada) | Negocio | `settlement-policy.ts` (D-011) |
| Importe del pedido mínimo y % de comisión por plan | Negocio | Configuración de tienda (D-014, D-017) |
| Límites por defecto de páginas y copias | Tech lead con la tienda piloto | `print-options.ts` (D-015) |
| Validez del presupuesto antes de `EXPIRED` | Tech lead | Pendiente de implementar (job en api) |
| ¿`job.rejected` (nada impreso, garantizado) cancela y anula solo, o espera a la tienda? | Negocio | `job-outcome.ts` (D-018) |
| Cancelar un pedido `QUEUED` debe esperar la confirmación del conector (`job.rejected(CANCELLED)`); si ya lo envió a la impresora, no se cancela | Tech lead, al implementar la api | Servicio de pedidos |
