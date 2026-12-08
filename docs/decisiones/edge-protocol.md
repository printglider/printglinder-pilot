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

### D-129 · Búsqueda de impresoras: `printers.discover` y `printers.discovered`
- **Qué:** dos mensajes fiables (con `ack`) para que la tienda busque impresoras desde el admin:
  - `printers.discover { discoveryId, probe[] }`, de la nube al conector. `probe` va **siempre**, vacío si la tienda no escribió direcciones: hasta 10 IP, nombres de host (con `:puerto` opcional) o URI `ipp://`/`ipps://`, para redes donde mDNS está bloqueado;
  - `printers.discovered { discoveryId, printers[], unreachable[] }`, del conector a la nube. Cada impresora lleva `uri`, `deviceUuid` (o null), `name`, `makeAndModel`, `host`, `state` (`IDLE`, `PROCESSING`, `STOPPED`, `UNKNOWN`) y `acceptsPdf`, `color` y `duplex`, que pueden ser null si la impresora no lo dice. `unreachable` devuelve, tal cual, las entradas de `probe` que no respondieron como impresora IPP;
  - límites (`PRINTER_DISCOVERY`): 10 sondeos, 32 impresoras, `name` y `makeAndModel` de 127 caracteres, `uri` de 255 y `host` de 253. La respuesta más grande posible cabe en los 64 KiB de un mensaje (lo comprueba un test);
  - el conector busca por DNS-SD (`_ipp._tcp`, `_ipps._tcp`), pregunta a cada una con `Get-Printer-Attributes`, informa **una vez por dispositivo** y responde en 30 s aunque sea con resultados parciales. Los sondeos solo usan IPP y solo direcciones privadas (RFC 1918, enlace local, `.local`): el conector no debe servir para escanear internet;
  - todo el texto viene de la LAN y **no es fiable**: el conector lo limpia y lo recorta; la nube lo valida con el esquema y lo trata como dato.
- **Dónde:** `packages/edge-protocol/src/messages.ts` (`PrintersDiscover`, `PrintersDiscovered`, `DiscoveredPrinter`, `PRINTER_DISCOVERY`), `PROTOCOL.md` §8, `json-schema/`.
- **Por qué:** la tienda no sabe la IP de su impresora. Con el diseño anterior, alguien tenía que teclear `ipp://10.0.0.5/ipp/print` en el admin. Ahora crea "Impresora 1" sin dirección, busca y elige de una lista.
- **Objetivo:** dar de alta una impresora sin saber nada de redes, con el conector como único programa en la tienda.
- **Alternativa descartada:**
  - **que el conector dé de alta las impresoras solo:** cualquier impresora de la LAN (la de la oficina de atrás) acabaría aceptando pedidos sin que nadie lo decida;
  - **escanear la subred entera:** lento, ruidoso para el antivirus de la tienda y peligroso si la máscara es grande. DNS-SD más unos pocos sondeos escritos por la tienda cubre el piloto;
  - **un mensaje sin fiabilidad:** si se pierde, la tienda espera 60 s para nada; con `ack` y reenvío, solo pasa si el conector está caído.
- **Si cambia el requisito:** un campo nuevo de la impresora encontrada se añade a `DiscoveredPrinter` (opcional o nullable, para no romper conectores antiguos), a `DiscoveredPrinterResponse` del contrato del admin y al presenter; luego se regenera el JSON Schema. Tests: `messages.test.ts` y `test/printer-discovery.e2e.test.ts`.
- **Concepto:** **el dispositivo descubre, la persona decide.** La red dice qué hay; qué se vende lo elige el dueño.

### D-130 · `deviceUuid`: el conector comprueba que la dirección sigue siendo la misma impresora
- **Qué:**
  - `PrinterConfig` (en `config.sync`) lleva `deviceUuid` opcional: el `printer-uuid` de la impresora vinculada, sin el prefijo `urn:uuid:`;
  - si viene, antes de cada trabajo el conector lee `printer-uuid` de `ippUri`. Si no coincide, rechaza el trabajo con `job.rejected` y el motivo nuevo `DEVICE_MISMATCH` (regla 9 del §5 de `PROTOCOL.md`); el pedido va a `NEEDS_ATTENTION` como cualquier rechazo;
  - si no viene (dirección escrita a mano o impresora sin uuid), no se comprueba nada;
  - en el cable, el uuid se acepta en mayúsculas o minúsculas; la base de datos lo guarda como `uuid` de Postgres, que lo devuelve en minúsculas, y la API lo pasa a minúsculas antes de compararlo.
- **Dónde:** `PrinterConfig.deviceUuid` y `JobRejected` en `messages.ts`, `PrismaAgentRepository.loadConfig`, `normalizeDiscoveryResult` en `apps/api/src/modules/agents/application/printer-discovery.ts`.
- **Por qué:** las impresoras de una tienda suelen tener IP por DHCP. Si la IP pasa a otra impresora (la de color en vez de la de blanco y negro), se imprimiría en la equivocada y el precio no correspondería a lo impreso.
- **Objetivo:** detectar el cambio antes de imprimir, sin que la tienda configure IP fijas.
- **Alternativa descartada:**
  - **resolver otra vez por DNS-SD antes de cada trabajo:** más lento, y no funciona en las redes donde se usaron sondeos;
  - **comprobar el número de serie:** no hay un atributo IPP estándar para él; `printer-uuid` sí lo es (RFC 8011).
- **Si cambia el requisito:** si se quiere que el conector siga a la impresora a su nueva IP en lugar de rechazar, hace falta un mensaje nuevo (por ejemplo `printer.moved`) y que la nube actualice `ippUri`. Tests: `messages.test.ts` (config.sync con y sin uuid, `DEVICE_MISMATCH`).
- **Concepto:** **identidad, no dirección.** Una dirección dice dónde está algo hoy; un identificador estable dice qué es.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Validar con el architect el protocolo antes de que empiece el conector en Go | Architect | `PROTOCOL.md` |
| Comprobar con la tienda piloto si las impresoras reportan `job-impressions-completed` y si tienen Job Accounting o Account Track activos | Quien esté en Florida | `job.completed`, `job.failed` |
| ~~Tamaño de la ventana de deduplicación por `id`~~ Decidido: últimos 1000 ids por conexión (D-098). El conector puede usar el mismo criterio | — | — |
| Programar la búsqueda en Go dentro del conector: DNS-SD, `Get-Printer-Attributes`, sondeos solo a direcciones privadas, texto limpio y respuesta en 30 s; y la comprobación de `deviceUuid` antes de cada trabajo | Senior vibe coder (D-079) | `apps/edge-connector`, `PROTOCOL.md` §5 regla 9 y §8 (D-129, D-130) |
| ¿Imprimir por `ipp` o por `ipps` cuando una impresora ofrece las dos? `ipps` en la LAN suele llevar un certificado autofirmado que el conector tendría que aceptar | Tech lead + architect | `PROTOCOL.md` §8, el conector (D-129) |
| ¿Normalizar la `uri` encontrada (puerto 631 por defecto, mayúsculas del host) antes de compararla con `ipp_uri`? Hoy se compara tal cual | Tech lead | `linkedPrinterFor` (D-132) |
