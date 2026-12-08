# Paquete `@selfprint/edge-protocol` (contrato API ↔ Edge Connector)

La especificación para quien programe el conector en Go está en `packages/edge-protocol/PROTOCOL.md`. Aquí se explica por qué es así.

### D-019 · El contrato como código (Zod) y JSON Schema generado para Go
- **Qué:**
  - los mensajes se definen con Zod en `src/messages.ts`;
  - `pnpm --filter @selfprint/edge-protocol gen:json-schema` genera `json-schema/*.schema.json`.
- **Dónde:** `packages/edge-protocol/src/messages.ts`, `src/generate-json-schema.ts`, `json-schema/`.
- **Por qué:**
  - la API (TypeScript) valida cada mensaje en runtime y obtiene los tipos gratis;
  - el conector (Go) necesita un formato neutro.
- **Objetivo:** una sola fuente de verdad. Si se cambia un mensaje, se regeneran los schemas y el equipo de Go ve el diff.
- **Alternativas descartadas:**
  - **AsyncAPI:** buen estándar, pero mantener el YAML a mano es otra fuente que se desincroniza;
  - **Protobuf:** binario y eficiente, pero añade toolchain y depuración más difícil, cuando el volumen es bajo (pocos mensajes por minuto y tienda).
- **Si cambia el requisito:** un mensaje nuevo se añade a la union `AgentToCloud` o `CloudToAgent` (y a `RELIABLE_TYPES` si necesita ack); después se regenera el JSON Schema.
- **Concepto:** *schema-first*. El contrato entre equipos es un artefacto versionado, no una conversación.

### D-020 · Conexión saliente desde la tienda, emparejamiento con código de un solo uso
- **Qué:**
  - el conector abre el WebSocket hacia la nube; nunca al revés;
  - el alta se hace con un código de 8 caracteres que caduca en 15 minutos y se canjea por una `agentKey` larga;
  - en la base de datos solo se guarda el hash de la clave.
- **Dónde:** `PairRequest` y `PairResponse` en `messages.ts`; `edge_agents.key_hash` y `pairing_code_hash` en la base de datos.
- **Por qué:** las tiendas están detrás de NAT y firewalls que no controlamos. Abrir puertos en su red no es viable ni seguro.
- **Objetivo:** instalar el conector sin tocar el router de la tienda, y que una base de datos filtrada no permita hacerse pasar por un conector.
- **Alternativas descartadas:**
  - **VPN o túnel:** más piezas que mantener;
  - **clave escrita a mano en el dispositivo:** se copia por WhatsApp y se filtra.
- **Si cambia el requisito:** para revocar un conector se rellena `revoked_at` y la API cierra su socket. Volver a emparejarlo genera una clave nueva.
- **Concepto:** *outbound-only connectivity*, el mismo modelo que usan agentes como los de GitHub Actions o Cloudflare Tunnel.

### D-021 · Sobre con id y versión, ack y reenvío
- **Qué:**
  - cada mensaje lleva `{ v, id, type, sentAt, payload }`;
  - los mensajes de `RELIABLE_TYPES` se reenvían con el mismo `id` hasta recibir su `ack`;
  - los heartbeats no llevan ack.
- **Dónde:** `envelope()` y `RELIABLE_TYPES` en `messages.ts`.
- **Por qué:** un WebSocket puede cortarse justo después de enviar un mensaje, y TCP no te dice si la aplicación del otro lado lo procesó.
- **Objetivo:** que no se pierda ningún evento importante (trabajo enviado, trabajo completado); los duplicados se descartan por `id`.
- **Alternativas descartadas:**
  - **fire-and-forget:** se pierde el "completado" y el pago nunca se captura;
  - **exactly-once:** imposible en sistemas distribuidos sin coordinación costosa.
- **Si cambia el requisito:** un cambio incompatible exige `v: 2` y una ruta `/agent/v2`, y la API sirve ambas versiones mientras los conectores se actualizan.
- **Concepto:** *at-least-once delivery + idempotencia = efecto exactly-once*.

### D-022 · `jobId` como clave de idempotencia; `rejected` frente a `failed`
- **Qué:**
  - el conector guarda cada `jobId` en SQLite y nunca imprime dos veces el mismo;
  - todo fallo **antes** de enviar a la impresora se reporta como `job.rejected` (garantiza que no se imprimió);
  - todo fallo **después** es `job.failed`, con `outcome` `NOT_PRINTED`, `PARTIAL` o `UNKNOWN`;
  - tras `SUBMITTED` no hay reintentos automáticos.
- **Dónde:** `JobDispatch`, `JobRejected`, `JobFailed` y `AgentJobState` en `messages.ts`; reglas en `PROTOCOL.md` §5.
- **Por qué:** el dinero depende de saber si salió papel. "Seguro que no" permite anular el cobro; "no sé" necesita una persona.
- **Objetivo:** ni dobles impresiones ni cobros por algo que no salió.
- **Alternativa descartada:** un único evento de error. Mezcla dos situaciones con consecuencias económicas opuestas.
- **Si cambia el requisito:** una reimpresión decidida por la tienda es un `jobId` nuevo (una fila nueva en `print_jobs` con `attempt + 1`). Nunca se reutiliza el anterior.
- **Concepto:** modelar la **incertidumbre** como un estado explícito (`UNKNOWN`) en lugar de forzarla a éxito o fallo.

### D-023 · Reconciliación al reconectar
- **Qué:** `hello.inFlightJobs` lista los trabajos que el conector aún no ha cerrado, con su estado local. Con eso la nube decide:
  - reenvía los que el conector no conoce;
  - espera el resultado de los que sí conoce.
- **Dónde:** `Hello` en `messages.ts`; índice `print_jobs(agent_id, state)` en la base de datos.
- **Por qué:** cortes de luz e internet en la tienda son lo normal, no la excepción.
- **Objetivo:** tras un corte, ambas partes vuelven a estar de acuerdo sin intervención humana.
- **Alternativa descartada:** que la nube pregunte trabajo por trabajo. Hace falta más ida y vuelta y abre carreras de concurrencia.
- **Si cambia el requisito:** si se añaden estados al trabajo local, se amplía `AgentJobState`.
- **Concepto:** *state reconciliation*. Cada lado declara lo que cree y se calcula la diferencia.

### D-024 · El PDF viaja por URL prefirmada de S3 con SHA-256, no por el socket
- **Qué:** `job.dispatch` incluye `document.url` (prefirmada, de corta duración), `sha256`, `sizeBytes` y `pageCount`.
- **Dónde:** `JobDispatch.document` en `messages.ts`.
- **Por qué:**
  - meter megas por el WebSocket bloquea heartbeats y acks;
  - S3 sirve descargas grandes con reintentos HTTP estándar;
  - el hash garantiza que se imprime exactamente el archivo saneado.
- **Objetivo:** un canal de control ligero, separado del canal de datos.
- **Alternativa descartada:** enviar el PDF en base64 por el socket. Ocupa un 33 % más y bloquea el canal.
- **Si cambia el requisito:** si la URL caduca, el conector responde `DOCUMENT_EXPIRED` y la nube envía un trabajo nuevo con URL nueva.
- **Concepto:** separar el *control plane* del *data plane*.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Validar con el architect el protocolo antes de que empiece el conector en Go | Architect | `PROTOCOL.md` |
| Comprobar con la tienda piloto si las impresoras reportan `job-impressions-completed` y si tienen Job Accounting o Account Track activos | Quien esté en Florida | `job.completed`, `job.failed` |
| ~~Tamaño de la ventana de deduplicación por `id`~~ Decidido: últimos 1000 ids por conexión (D-098). El conector puede usar el mismo criterio | — | — |
