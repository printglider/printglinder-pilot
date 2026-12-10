# Paquete `@selfprint/db` (modelo de datos)

El esquema está en `packages/db/prisma/schema.prisma` y las migraciones en `packages/db/prisma/migrations/`.

### D-025 · Postgres como base de datos y Prisma como ORM (no son alternativas)
- **Qué:** los datos viven en **PostgreSQL**. El código accede a ellos con **Prisma**, que aporta tres cosas:
  - el esquema declarativo;
  - las migraciones;
  - un cliente con tipos de TypeScript.
- **Dónde:** `packages/db/`.
- **Por qué:**
  - **Postgres:** relacional y transaccional, que es lo que necesitan pedidos y pagos. Aporta Row Level Security para aislar tiendas, `jsonb` para datos flexibles, y pg-boss para usar la propia base de datos como cola. Además, RDS lo gestiona en AWS.
  - **Prisma, dentro de Postgres:**
    1. un `schema.prisma` legible que sirve como documentación del modelo;
    2. migraciones generadas y versionadas;
    3. un cliente tipado: si renombras una columna, TypeScript marca cada sitio que la usa;
    4. es el ORM de TypeScript que más conocen las herramientas de IA, y en el equipo hay un perfil de vibe coding.
- **Alternativas descartadas:**
  - **Drizzle:** más cercano a SQL, ligero, y permite declarar políticas RLS e índices parciales en el esquema. Es la alternativa seria. Pesó más el esquema legible de Prisma y que el plan ya lo fijaba. Si la RLS o el SQL avanzado empiezan a pelearse con Prisma, migrar a Drizzle es razonable, porque la base de datos no cambia.
  - **TypeORM:** el que trae NestJS por defecto, pero con tipos débiles y un historial de bugs en migraciones.
  - **SQL a mano (o Kysely):** máximo control, pero obliga a escribir y mantener tipos y migraciones a mano.
- **Si cambia el requisito:** el SQL de las migraciones es Postgres estándar, así que cambiar de ORM no obliga a migrar datos.
- **Limitaciones aceptadas:**
  - Prisma no declara políticas RLS: van en migraciones SQL a mano (D-027);
  - no expresa índices parciales: se evitan (D-036);
  - las consultas muy complejas se escriben con `$queryRaw` o TypedSQL.
- **Concepto:** la base de datos guarda los datos y el ORM es la capa de traducción entre tablas y objetos. Se eligen por separado.

### D-026 · Prisma 7.10.1 fijado, con `prisma.config.ts`
- **Qué:**
  - `prisma` y `@prisma/client` fijados en 7.10.1;
  - el generador es `prisma-client`, que genera el cliente en `src/generated/prisma` (fuera de git);
  - la URL de conexión está en `prisma.config.ts`, leída de `DATABASE_URL`.
- **Dónde:** `packages/db/package.json`, `prisma.config.ts`, `.gitignore`.
- **Por qué:** la etiqueta `latest` de npm apunta a una RC de Prisma 8. La última estable es la 7.10.1.
- **Objetivo:** no construir el MVP sobre una versión candidata.
- **Alternativa descartada:** usar `latest` (la RC). Podría cambiar la API antes de febrero.
- **Si cambia el requisito:** cuando salga Prisma 8 estable, actualizar en una rama, regenerar y pasar los tests.
- **Concepto:** fijar versiones exactas en piezas críticas; las actualizaciones se hacen a propósito, no por accidente.

### D-027 · Aislamiento entre tiendas con Row Level Security
- **Qué:** las tablas con `tenant_id` y `tenants` tienen RLS activado y forzado (`FORCE`). La política compara `tenant_id` con `current_setting('app.tenant_id')`.
- **Dónde:** `prisma/migrations/20261201000100_rls/migration.sql`; `TENANT_SETTING` en `src/index.ts`.
- **Por qué:** un `WHERE tenant_id = ?` olvidado en una sola consulta expondría los pedidos de una tienda a otra. Con RLS lo bloquea la propia base de datos.
- **Objetivo:** defensa en profundidad. El código filtra por tienda y, aunque falle, Postgres también lo hace.
- **Cómo se usa:**
  - cada request de tienda abre una transacción y ejecuta `set_config('app.tenant_id', id, true)`. El `true` hace que solo valga dentro de esa transacción, así que no se cuela a otra request que reutilice la conexión del pool;
  - sin contexto, el ajuste da `NULL` y no se ve ninguna fila (*fail closed*);
  - el trabajo entre tiendas (webhooks de Square, autenticación del conector, workers, panel de admin) usa otro rol con `BYPASSRLS`, creado por infraestructura (Terraform), no en la migración.
- **Alternativas descartadas:**
  - **un schema o una base de datos por tienda:** aislamiento más fuerte, pero migraciones N veces y más coste; excesivo para el MVP;
  - **solo filtros en código:** un despiste basta para filtrar datos.
- **Si cambia el requisito:** una tabla nueva con `tenant_id` se añade al array de la migración RLS, en una migración nueva. Si no, queda sin proteger.
- **Concepto:** *multi-tenancy* con base de datos compartida + RLS. `FORCE` hace que incluso el dueño de la tabla obedezca la política.
- **Verificado:** `src/schema.test.ts` aplica las migraciones en Postgres real (PGlite) y comprueba aislamiento, *fail closed* y bloqueo de escritura cruzada.

### D-028 · `tenant_id` repetido en tablas hijas
- **Qué:** `printer_prices`, `documents`, `payments`, `print_jobs` y `order_events` llevan su propio `tenant_id`, aunque se podría deducir del padre.
- **Dónde:** `schema.prisma`.
- **Por qué:** la política RLS necesita la columna en la propia fila; con joins en la política, cada consulta sería más lenta y más compleja.
- **Objetivo:** políticas simples e iguales en todas las tablas.
- **Alternativa descartada:** políticas con subconsultas al padre.
- **Riesgo aceptado:** la base de datos no comprueba que `payments.tenant_id` coincida con el `tenant_id` de su pedido, porque eso exigiría claves foráneas compuestas. Hoy lo mitiga RLS: no puedes leer el pedido de otra tienda, así que no obtienes su id. Ver Pendientes.
- **Concepto:** *desnormalización controlada*. Se duplica un dato a propósito para simplificar una regla transversal.

### D-029 · IDs UUID v7 generados por Prisma
- **Qué:** `@id @default(uuid(7)) @db.Uuid` en todas las tablas.
- **Por qué:**
  - frente a los enteros autoincrementales: los UUID no revelan cuántos pedidos hay ni permiten adivinar el siguiente;
  - frente al UUID v4: el v7 empieza por un timestamp, así que las inserciones van al final del índice y no lo fragmentan.
- **Objetivo:** ids seguros para exponer en URLs y eficientes en índices.
- **Alternativa descartada:**
  - **UUID v4:** aleatorio, degrada el índice B-tree con mucho volumen;
  - **bigserial:** expone el volumen del negocio.
- **Nota:** el id lo genera el cliente de Prisma, no la base de datos (no hay `DEFAULT` en SQL). Un script SQL a mano debe dar el id.
- **Concepto:** los ids ordenados en el tiempo mantienen la localidad del índice.

### D-030 · snake_case en Postgres, camelCase en TypeScript
- **Qué:** `@map` y `@@map` en todos los campos y modelos.
- **Por qué:** en SQL a mano (RLS, consultas de soporte, BI) las comillas de `"tenantId"` son incómodas y propensas a error.
- **Objetivo:** cada lenguaje con su convención.
- **Si cambia el requisito:** no aplica; es una convención.

### D-031 · El pedido congela el presupuesto
- **Qué:** `orders` guarda opciones, impresiones, precio unitario, ajuste mínimo, subtotal, impuesto, total, `fee_bps` y comisión en el momento de `QUOTED`.
- **Por qué:** si la tienda cambia precios o su plan después, el pedido y su comisión no deben cambiar.
- **Objetivo:** el recibo, el cobro y la comisión siempre cuadran con lo que vio el cliente.
- **Alternativa descartada:** recalcular desde `printer_prices` cada vez.
- **Si cambia el requisito:** si se añaden componentes de precio (descuentos, cupones), van como columnas nuevas aquí, con su cálculo en `@selfprint/domain`.
- **Concepto:** *snapshot* de datos transaccionales. Las facturas guardan importes, no fórmulas.

### D-032 · Bloqueo optimista con `version`
- **Qué:** `orders.version` y `payments.version`. Cada cambio de estado hace `UPDATE ... SET version = version + 1 WHERE id = ? AND version = ?`; si no afecta a ninguna fila, alguien se adelantó.
- **Por qué:** pueden llegar a la vez un webhook de Square, un mensaje del conector y la acción del cliente sobre el mismo pedido.
- **Objetivo:** que dos procesos no apliquen transiciones incompatibles a la vez.
- **Alternativa descartada:** `SELECT ... FOR UPDATE` (bloqueo pesimista). Válido, pero mantiene bloqueos mientras se llama a APIs externas.
- **Concepto:** *optimistic concurrency control*.

### D-033 · `print_jobs` separado del pedido; una fila por intento
- **Qué:** cada envío a impresora es una fila con `attempt`, con `UNIQUE (order_id, attempt)`. El `id` de la fila es el `jobId` del protocolo.
- **Por qué:** una reimpresión manual es un trabajo distinto (D-022) y hay que conservar el historial de intentos.
- **Objetivo:** auditoría completa y un `jobId` nuevo por intento.
- **Alternativa descartada:** columnas de trabajo dentro de `orders`; se pierde el historial al reimprimir.

### D-034 · Historial `order_events` de solo inserción
- **Qué:** cada transición de pedido inserta una fila (de, a, actor, motivo). Un trigger a nivel de sentencia rechaza `UPDATE`, `DELETE` y `TRUNCATE`. La relación con `orders` no tiene cascada.
- **Dónde:** `OrderEvent` en `schema.prisma`; trigger en la migración RLS.
- **Por qué:** ante una reclamación ("pagué y no salió") hace falta reconstruir qué pasó y quién lo hizo.
- **Objetivo:** un rastro que ni un bug ni un script pueden reescribir.
- **Detalle:** es a nivel de sentencia, no de fila, porque un trigger por fila no se dispara cuando la sentencia no afecta a ninguna fila. Lo detectó el test.
- **Concepto:** *audit log* append-only.

### D-035 · Índices y para qué sirve cada uno
| Índice | Consulta que acelera |
|---|---|
| `orders (tenant_id, created_at DESC)` | Panel de la tienda: últimos pedidos |
| `orders (printer_id, status)` | Cola de una impresora: pedidos `QUEUED` de la impresora X |
| `orders (status, quote_expires_at)` | Job que caduca presupuestos `QUOTED` vencidos |
| `orders UNIQUE (tenant_id, short_code)` | Buscar pedido por código corto en mostrador |
| `orders UNIQUE (access_token_hash)` | Enlace de seguimiento del cliente |
| `payments UNIQUE (provider, provider_payment_id)` | Webhook de Square → pago, y evitar duplicados |
| `payments (order_id)` | Pagos de un pedido |
| `print_jobs (agent_id, state)` | Reconciliación al reconectar (D-023) |
| `print_jobs UNIQUE (order_id, attempt)` | Un intento por número |
| `order_events (order_id, created_at)` | Línea de tiempo del pedido |
| `edge_agents UNIQUE (key_hash)` | Autenticar al conector al abrir el socket |
| `idempotency_keys UNIQUE (scope, key)` | Detectar requests repetidas |
| `idempotency_keys (expires_at)` | Limpieza periódica |
| `(tenant_id)` en cada tabla de tienda | La política RLS añade este filtro a todas las consultas |

- **Si cambia el requisito:** cada consulta nueva frecuente se revisa con `EXPLAIN ANALYZE` antes de añadir un índice. Cada índice encarece las escrituras.
- **Concepto:** un índice se justifica por una consulta concreta, no "por si acaso". En un índice compuesto, la primera columna es la del filtro de igualdad.

### D-036 · Tablas de infraestructura sin RLS
- **Qué:**
  - `idempotency_keys`: respuestas guardadas para requests repetidas con la cabecera `Idempotency-Key`;
  - `outbox_events`: eventos escritos en la misma transacción que el cambio de negocio y publicados después por un worker;
  - `webhook_events`: webhooks deduplicados por el id de evento de Square.
- **Por qué:**
  - el outbox evita el clásico "guardé el pedido pero se perdió el email";
  - los webhooks de Square se reintentan y llegan duplicados.
- **Objetivo:** consistencia entre la base de datos y los efectos externos.
- **Detalle:** para el outbox se usaba el índice `(published_at, created_at)`; desde D-101 es `(published_at, available_at)`, con la misma idea en lugar de un índice parcial `WHERE published_at IS NULL`. Prisma no sabe expresar índices parciales y los vería como diferencia a borrar en la siguiente migración.
- **Sin RLS porque:** solo las usan la API y los workers con el rol de sistema, nunca consultas de una tienda.
- **Concepto:** *transactional outbox*.

### D-037 · Ningún secreto en claro en la base de datos
- **Qué:**
  - la clave del conector, el código de emparejamiento y el token del enlace del cliente se guardan como hash SHA-256;
  - los tokens OAuth de Square van en AWS Secrets Manager; en la base de datos solo está `provider_merchant_id`.
- **Por qué:** un backup filtrado no debe permitir suplantar conectores ni cobrar en nombre de tiendas.
- **Alternativa descartada:** bcrypt o argon2 para estas claves. No hace falta, porque son valores aleatorios largos (no contraseñas humanas) y SHA-256 basta. Los lentos están pensados para contraseñas débiles.
- **Concepto:** hashear secretos de alta entropía con SHA-256 y contraseñas humanas con argon2.

### D-038 · Tests de esquema sobre Postgres real (PGlite)
- **Qué:** `src/schema.test.ts` hace dos comprobaciones:
  - que los enums de Prisma coinciden con los arrays de `@selfprint/domain`;
  - que, aplicando las migraciones en PGlite (Postgres compilado a WebAssembly, sin Docker), RLS y el trigger funcionan.
- **Por qué:** los estados están definidos en dos sitios (dominio y base de datos) y la RLS es SQL que ningún compilador revisa.
- **Objetivo:** si alguien añade un estado en un lado y no en el otro, o rompe una política, el test falla.
- **Alternativa descartada:** Docker con Postgres para estos tests. Más pesado para tu equipo y para CI. Docker se usará cuando la API necesite un Postgres completo (pg-boss, conexiones reales).

### D-039 · `locations` con condado y zona horaria
- **Qué:** cada tienda física tiene dirección, `county` y `timezone`.
- **Por qué:** en Florida el recargo de sales tax depende del condado. Los emails y el panel deben mostrar la hora local.
- **Objetivo:** que la regla fiscal (D-016) tenga el dato que necesita.

### D-088 · `@selfprint/db/testing`: el Postgres de test, compartido
- **Qué:** `startTestDatabase` (PGlite con las migraciones aplicadas y accesible por TCP) pasa de `apps/api/test/support` a `packages/db/src/testing.ts`, exportado como `@selfprint/db/testing`.
- **Dónde:** `packages/db/src/testing.ts`, `packages/db/package.json` (`exports`). Lo usan los tests e2e de la API y `apps/doc-worker/src/queue.test.ts`.
- **Por qué:** el worker también necesita probar su SQL contra un Postgres real (`FOR UPDATE SKIP LOCKED`, el trigger de solo inserción de D-034). Copiar el helper lo desincronizaría.
- **Regla:** solo se importa desde tests. El código de producción importa `@selfprint/db`.
- **Lo aprendido:** el trigger de D-034 impide borrar `order_events` también en los tests. Por eso cada test usa pedidos nuevos en lugar de vaciar las tablas.
- **Ampliado (D-090):** incluye el rol `test_system` (`BYPASSRLS`) para probar el código que usa `SystemDb`. Se activa con `SET LOCAL ROLE` dentro de una transacción.

La migración `20261208000000_agent_gateway` (columna `documents.clean_size_bytes`) está explicada en D-095, en `gateway-conector.md`.

La migración `20261209000000_payments` está explicada en `pagos.md`: valor `FAKE` del proveedor (D-099), `payments.request_key` único por pedido, que sustituye al índice `payments(order_id)` (D-100), y `outbox_events.available_at` (D-101). Por ahora los pagos no usan `idempotency_keys` (motivo en D-100).

La migración `20261210000000_sweeps` añade el índice `payments(status, created_at)` para el barrido de pagos `PENDING` (D-107, en `barridos.md`).

La migración `20261211000000_printer_discovery` hace opcional `printers.ipp_uri`, añade `printers.device_uuid` con el índice único `(tenant_id, device_uuid)` (D-131, en `admin.md`) y guarda en `edge_agents` la última búsqueda de impresoras de cada conector (D-133, en `gateway-conector.md`). No hay tablas nuevas, así que RLS no cambia.

La migración `20261212000000_test_page` añade `orders.is_test`, falso por defecto: la página de prueba del admin es un pedido sin cliente ni pago, y nunca una venta (D-149, en `admin.md`). Es una columna de una tabla que ya tiene RLS y permisos, así que no cambian.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Claves foráneas compuestas `(id, tenant_id)` para garantizar que un hijo y su padre son de la misma tienda | Tech lead + architect | `schema.prisma` (D-028) |
| Crear en RDS los roles `selfprint_owner`, `selfprint_app` y `selfprint_system` (`BYPASSRLS`). En local ya existen (D-047) | Architect (Terraform) | Infraestructura (D-027) |
| Retención: cuánto tiempo se guardan pedidos y eventos, y cuándo se borran los archivos de S3 | Negocio + Tech lead | Lifecycle de S3 y job de limpieza |
| Reembolsos: ¿tabla `refunds` propia o solo `refunded_cents`? | Tech lead | `payments` |
| `print_jobs.printer_id` no tiene índice; añadirlo si se consultan trabajos por impresora | Tech lead | `schema.prisma` (D-035) |
