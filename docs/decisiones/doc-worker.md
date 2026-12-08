# App `@selfprint/doc-worker`

Revisa y sanea cada archivo subido, y deja el pedido en `READY` o `REJECTED` (paso 7 de `docs/flujo.md`).

## Mapa del código

```
apps/doc-worker/src/
├── main.ts               bucle: reclama un documento, lo procesa, espera si no hay trabajo; para con SIGTERM
├── config.ts             variables de entorno validadas (Zod)
├── queue.ts              DocumentQueue: la tabla documents como cola (claim, markClean, markRejected, release)
├── worker.ts             handleJob: un documento de principio a fin (S3 → proceso → S3 → base de datos)
├── process-document.ts   la revisión completa, sin S3 ni base de datos: tipo, límites, saneado, páginas, miniaturas
├── detect.ts             tipo real por los primeros bytes
├── image-info.ts         tamaño y orientación EXIF leyendo solo la cabecera de la imagen
├── rebuild-pdf.ts        PDF nuevo solo con el contenido visible; imagen → PDF tamaño Letter
├── sandbox.ts            ejecuta rebuild-pdf en un hilo aparte con límite de memoria y de tiempo
├── sandbox-thread.ts     el código que corre dentro de ese hilo
├── tools.ts              qpdf y pdftoppm como programas externos con timeout
├── rejection.ts          error "el archivo es el problema": se rechaza, no se reintenta
└── test-fixtures.ts      PDFs e imágenes de prueba generados en código (incluido uno hostil)
```

Se ejecuta con *type stripping* de Node, como los paquetes (D-046): sin paso de compilación y solo con sintaxis "borrable".

### D-083 · La tabla `documents` es la cola del worker
- **Qué:**
  - un documento espera cuando cumple las tres condiciones: `scan_status = 'PENDING'`, `uploaded_at IS NOT NULL` y su pedido está en `PROCESSING`;
  - `claim()` toma el más antiguo con `FOR UPDATE SKIP LOCKED`, suma 1 a `attempts` y anota `claimed_at`;
  - una reclamación caduca a los `LEASE_SECONDS` (300). Si el worker muere a mitad de un archivo, otro lo vuelve a intentar;
  - si un documento supera `MAX_ATTEMPTS` (3), se rechaza con `PROCESSING_FAILED` **sin volver a abrirlo**.
- **Dónde:**
  - `apps/doc-worker/src/queue.ts`;
  - migración `20261206000000_document_processing`, que añade `uploaded_at`, `attempts`, `claimed_at`, `preview_count` y el índice `(scan_status, uploaded_at)`;
  - tests en `queue.test.ts` (Postgres real con PGlite).
- **Por qué:**
  - el propio documento ya dice si está pendiente. Una cola aparte duplicaría ese estado y podría desincronizarse;
  - `SKIP LOCKED` permite arrancar varios workers sin que dos cojan el mismo archivo;
  - **la caducidad y el contador protegen de los archivos venenosos.** Un PDF diseñado para tumbar el proceso lo tumba como mucho `MAX_ATTEMPTS` veces y después queda rechazado.
- **El rol:** el worker se conecta como `selfprint_system` (`BYPASSRLS`), porque atiende a todas las tiendas (D-047). Por eso **todas** sus consultas filtran por el id del documento o del pedido.
- **Alternativa descartada:** pg-boss (una cola sobre Postgres), que sigue siendo la propuesta para el outbox, los emails y los barridos (bloque 5). Para este paso no aporta nada que la tabla no tenga ya, y así no se decide pg-boss antes de tiempo.
- **Si cambia el requisito:**
  - más rendimiento: arrancar más contenedores `doc-worker`, sin tocar código;
  - si algún día se usa pg-boss para todo, `claim()` se sustituye por su suscripción y el resto de `handleJob` no cambia.
- **Concepto:** *transactional outbox / queue table* y *lease*. Una fila "alquilada" durante un tiempo se libera sola si quien la tenía desaparece.

### D-084 · El proceso de revisión: tipo real, límites, PDF reconstruido, miniaturas
- **Qué:** `processDocument` hace, en orden:
  1. comprueba que el tamaño no pasa de `MAX_UPLOAD_BYTES`;
  2. **detecta el tipo real** por los primeros bytes. Si no es PDF, JPEG ni PNG: `UNSUPPORTED_TYPE`;
  3. según el tipo:
     - **PDF:** `qpdf` lo repara, le quita el cifrado de propietario y dibuja en la página las anotaciones imprimibles y los campos de formulario rellenados. Después **se reconstruye**: un PDF nuevo con solo las páginas, sin anotaciones ni acciones;
     - **imagen:** lee el tamaño **de la cabecera, sin decodificar**. Si pasa de `MAX_IMAGE_PIXELS` (40 MP): `IMAGE_TOO_LARGE`. Si no, la pone derecha según su EXIF y la coloca en una página Letter;
  4. comprueba las páginas: cero da `NO_PAGES`; más que el límite de la impresora da `TOO_MANY_PAGES`;
  5. genera las miniaturas (D-086) con `pdftoppm`;
  6. calcula el `sha256` del PDF **final**, que el conector comprueba antes de imprimir.

  Un fallo del archivo lanza `Rejection(motivo)` y se rechaza para siempre. Cualquier otro error (S3 caído, timeout) se reintenta. `handleJob` sube a S3 **antes** de marcar `CLEAN`, así que un pedido nunca está `READY` sin sus archivos.
- **Dónde:** `process-document.ts`, `detect.ts`, `image-info.ts`, `rebuild-pdf.ts`, `tools.ts` y `worker.ts`, con sus tests.
- **Por qué reconstruir el PDF en lugar de buscar y quitar lo peligroso:** copiar las páginas a un documento vacío deja fuera todo lo que vive a nivel de documento (JavaScript, `OpenAction`, adjuntos, formularios, metadatos). Una lista de lo prohibido siempre se queda corta; una lista de lo permitido (páginas) no.
- **Probado:**
  - `hostilePdf()` contiene JavaScript al abrir, JavaScript de documento, un `.exe` adjunto, un formulario, un enlace con JavaScript y una acción de página que lanza `cmd.exe`;
  - el test comprueba primero que el archivo de prueba **sí** tiene todo eso, y después que el resultado no conserva nada;
  - se vio fallar el test quitando la limpieza de anotaciones.
- **Herramientas y licencias:**
  - **`@cantoo/pdf-lib`** (MIT): fork mantenido de pdf-lib, que no se actualiza desde 2022;
  - **qpdf** (Apache 2.0);
  - **pdftoppm** de poppler (GPL), usado como programa aparte;
  - se descartaron **Ghostscript** y **MuPDF**: son AGPL, una licencia delicada para un SaaS.
- **Pérdidas aceptadas:**
  - los enlaces y comentarios no imprimibles desaparecen, porque en papel no sirven;
  - las imágenes con espejo EXIF (orientaciones 2, 4, 5 y 7, raras) se dibujan con la rotación más cercana.
- **Si cambia el requisito:**
  - aceptar un tipo nuevo exige convertirlo a PDF en este proceso (D-082);
  - si se quiere antivirus, ClamAV entra como un paso más antes del 3, con su propio contenedor.
- **Concepto:** *Content Disarm and Reconstruction (CDR)*. En lugar de detectar lo malo, se reconstruye solo lo bueno.

### D-085 · Aislamiento: hilo con límites dentro de un contenedor sin internet
- **Qué:**
  - **hilo:** pdf-lib analiza el archivo en un `worker_thread` con `maxOldGenerationSizeMb` (`SANDBOX_MEMORY_MB`, 512) y un timeout (`STEP_TIMEOUT_MS`, 60 s). Si se agota cualquiera de los dos, el hilo muere y el job se reintenta; el proceso sigue vivo;
  - **programas externos:** qpdf y pdftoppm corren como procesos aparte con timeout;
  - **contenedor** (`docker-compose.yml`, servicio `doc-worker`):
    - 1 GB de memoria, 1 CPU y 64 procesos como máximo;
    - sistema de archivos de solo lectura, salvo `/tmp`;
    - usuario sin privilegios (`1000`, `node`), sin capacidades de Linux y con `no-new-privileges`;
    - **solo en la red `files`** (interna): llega a Postgres y a S3, pero no a internet ni a la API.
- **Comprobado en Docker (2026-12-06):** desde el contenedor, internet y la API no resuelven (`EAI_AGAIN`), S3 responde 200, escribir fuera de `/tmp` da `Read-only file system` y el proceso corre con uid 1000.
- **Por qué:** el worker abre archivos de desconocidos. Si un PDF explota un fallo de pdf-lib, qpdf o poppler, el atacante se encuentra en un hilo o contenedor sin red hacia fuera, sin permisos y con poca memoria. Además, ni siquiera tiene las claves de S3 de producción: en AWS el rol IAM del worker solo debe poder leer de cuarentena y escribir en limpio (pendiente del architect).
- **Si cambia el requisito:** en AWS (ECS) el equivalente es una tarea con su propio *security group* (salida solo a RDS y a S3 por un VPC endpoint) y límites de CPU y memoria en la definición de la tarea.
- **Concepto:** *defensa en profundidad*. Cada capa asume que la anterior puede fallar.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Rol IAM del worker: leer `quarantine`, escribir `clean`, nada más; *security group* sin salida a internet | Architect | Terraform |
| ¿Antivirus (ClamAV) además del saneado? | Tech lead | `process-document.ts` y un contenedor nuevo |
| Avisar al cliente si el worker está caído (pedido atascado en `PROCESSING`) | Tech lead | Hoy el equipo lo ve en el informe de atención (D-108); el cliente, sin aviso |
| Aceptar HEIC o documentos de Office | Tech lead (negocio) | D-082, D-084 |
