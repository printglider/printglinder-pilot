# Proyecto: estructura y herramientas

### D-001 · Monorepo con pnpm workspaces
- **Estado:** confirmada por el tech lead el 2026-12-06. Las apps de frontend también van aquí (D-069).
- **Qué:** un solo repositorio con `packages/*` (librerías compartidas) y `apps/*` (api, checkout, admin, edge-connector, doc-worker cuando existan).
- **Dónde:** `package.json`, `pnpm-workspace.yaml`.
- **Por qué:** api, checkout web y doc-worker comparten las mismas reglas (estados, precios). Con repos separados habría que publicar paquetes y sincronizar versiones.
- **Objetivo:** un cambio de regla de negocio se hace en un sitio y lo usan todos en el mismo commit.
- **Alternativa descartada:** un repo por servicio; demasiada fricción para 3 personas. Nx/Turborepo: útiles con más paquetes, se pueden añadir encima sin rehacer nada.
- **Si cambia el requisito:** si hubiera que separar algo (por ejemplo, un frontend hecho por un proveedor externo sin acceso al backend), los paquetes compartidos se publicarían en un registro privado de npm. `@selfprint/domain` no depende de la ubicación.
- **Concepto:** *monorepo*. Varias apps en un repo con dependencias internas por nombre (`@selfprint/domain`), sin publicarlas.

### D-002 · El Edge Connector (Go) vive fuera del workspace de pnpm
- **Qué:** cuando se cree, irá en `apps/edge-connector` con su propio `go.mod`; pnpm lo ignora porque no tiene `package.json`.
- **Dónde:** `pnpm-workspace.yaml`.
- **Por qué:** es otro lenguaje con su propia cadena de build.
- **Objetivo:** mismo repo (contratos y docs juntos) sin mezclar toolchains.
- **Alternativa descartada:** repo aparte; los contratos WSS entre api y conector se desincronizarían.
- **Si cambia el requisito:** si se reescribe en Node, se añade `package.json` y entra al workspace solo.
- **Concepto:** un monorepo puede ser *poliglota*; el workspace manager solo gestiona lo de su ecosistema.

### D-003 · TypeScript en modo estricto máximo
- **Qué:** `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`.
- **Dónde:** `tsconfig.base.json`; cada paquete lo extiende.
- **Por qué:** en un sistema que cobra dinero, un `undefined` no controlado es un cobro mal hecho.
- **Objetivo:** que el compilador detecte accesos a índices inexistentes y opcionales mal usados.
- **Alternativa descartada:** `strict` solo; deja pasar `array[i]` como si siempre existiera.
- **Si cambia el requisito:** relajar una flag aquí afecta a todo el repo; preferible relajarla en el `tsconfig.json` del paquete que lo necesite.
- **Concepto:** `noUncheckedIndexedAccess` hace que `arr[0]` sea `T | undefined`, obligando a comprobarlo.

### D-004 · Vitest como runner de tests
- **Qué:** `vitest` en la raíz; cada paquete tiene `pnpm test`.
- **Dónde:** `package.json` (raíz y paquetes).
- **Por qué:** ejecuta TypeScript sin compilar antes, rápido y con la misma API que Jest.
- **Objetivo:** que escribir un test cueste poco y se ejecute en segundos.
- **Alternativa descartada:** Jest; necesita ts-jest o babel y configuración ESM extra. NestJS trae Jest por defecto; en la api se puede usar Vitest igual (decidir al crear la api).
- **Si cambia el requisito:** cambiar el runner solo afecta a los imports de `vitest` en los `*.test.ts`.
- **Concepto:** tests junto al código (`x.ts` + `x.test.ts`) para que se muevan juntos.

### D-044 · Docker Compose solo para el Postgres local; PGlite en los tests
- **Estado:** Reemplazada por D-072 (Compose levanta ahora todo el backend). La parte de los tests sigue igual.
- **Qué:** `docker-compose.yml` levanta Postgres 17 con los roles de D-047 (`docker/postgres/init.sql`). Los tests no usan Docker, sino PGlite.
- **Por qué:**
  - para desarrollar la API hace falta un Postgres completo: varias conexiones, pg-boss más adelante;
  - para los tests, PGlite arranca en milisegundos y no depende de que Docker esté abierto.
- **Objetivo:** un entorno local parecido a producción, y tests rápidos que también corran en CI.
- **Alternativa descartada:** Postgres 18. RDS lo ofrece desde hace poco; la 17 es la apuesta conservadora para el MVP.
- **Si cambia el requisito:** cambiar la versión es cambiar `image:` y volver a crear el volumen (`docker compose down -v`).

### D-045 · Lista blanca de scripts de instalación (`allowBuilds`)
- **Qué:** solo `prisma`, `@prisma/engines`, `esbuild` y `@swc/core` pueden ejecutar scripts al instalarse.
- **Dónde:** `pnpm-workspace.yaml`.
- **Por qué:** los scripts de instalación son la vía típica de los ataques a la cadena de suministro en npm. pnpm los bloquea por defecto.
- **Si cambia el requisito:** una dependencia nueva que lo necesite falla al instalarse con `ERR_PNPM_IGNORED_BUILDS`; se revisa y se añade con `pnpm approve-builds <paquete>`.
- **Concepto:** *supply-chain security*.

### D-059 · Saltos de línea LF en el repositorio y rama `main`
- **Qué:**
  - `.gitattributes` con `* text=auto eol=lf`: todos los archivos de texto se guardan con LF, sin importar el sistema operativo de quien hace commit;
  - la rama principal se llama `main`.
- **Por qué:**
  - en Windows, Git suele convertir a CRLF;
  - un `init.sql` o un script de shell con CRLF falla dentro de un contenedor Linux o en la Raspberry Pi del conector, con errores difíciles de diagnosticar;
  - `main` es el nombre por defecto en GitHub.
- **Objetivo:** el mismo archivo, byte a byte, en Windows, macOS, Linux y CI.
- **Concepto:** normalización de finales de línea.

### D-069 · Checkout y admin: dos apps Next.js dentro del monorepo
- **Estado:** confirmada por el tech lead el 2026-12-06. Las apps aún no están creadas.
- **Qué:** `apps/checkout` (cliente, público, sin cuenta) y `apps/admin` (plataforma y tiendas, con login) son dos apps separadas, ambas en este repo. Al crear el checkout, los tipos de respuesta de la API se moverán a un paquete `packages/api-contract` con esquemas Zod, que usarán la API y los frontends.
- **Por qué:**
  - **mismo repo:** comparten código real (`quote()` de `@selfprint/domain`, estados de pedido, contratos de la API). Un cambio de API y su pantalla van en el mismo PR y el CI comprueba que todo compila junto;
  - **dos apps y no una:** públicos, prioridades y seguridad distintos. El checkout debe ser ligero en el móvil y no lleva autenticación; el admin lleva login, tablas y formularios. En dominios distintos (`print.` y `admin.`), las sesiones del admin quedan aisladas de la página pública, y el cliente nunca descarga código del panel.
- **Objetivo:** reutilizar sin duplicar y aislar sin complicar.
- **Alternativas descartadas:**
  - **repos separados para el frontend:** obliga a publicar y versionar paquetes en cada cambio;
  - **una sola app Next.js con secciones:** mezcla la superficie pública con la autenticada y hace más pesado el checkout.
- **Si cambia el requisito:** si el frontend lo hiciera un tercero sin acceso al backend, se extraería esa app y se publicarían `domain` y `api-contract` en un registro privado.
- **Ampliada por D-121:** `packages/api-contract` existe desde el bloque 7, antes que las apps, para que el vibe coder las construya contra él.
- **Ampliada por D-135:** `apps/admin` existe desde el bloque 9 (`admin-web.md`). El checkout sigue sin crear.
- **Concepto:** separar por **audiencia y superficie de ataque**, no por tecnología.

### D-070 · Despliegue: API en AWS `us-east-1`, frontends en Vercel
- **Estado:** propuesta, pendiente de confirmar con el equipo (sobre todo con el architect, que se encarga de la infraestructura).
- **Qué:**
  - en AWS `us-east-1`: la API, los workers, RDS, S3 y el WebSocket del conector (ECS detrás de un ALB público con TLS);
  - en Vercel: `apps/checkout` y `apps/admin`, un proyecto por app con su *Root Directory*.
- **Por qué:**
  - la región por defecto de Vercel (`iad1`, Washington D.C.) está en `us-east-1`, así que la latencia entre Next.js y la API es mínima. El plan dejaba abierta `us-east-2`; con Vercel, `us-east-1` es la elección lógica;
  - Vercel da previews por PR, CDN y despliegues sin operar servidores, algo valioso para 3 personas.
- **Reglas que impone esta topología:**
  1. **Archivos directos del navegador a S3** con URL prefirmada, nunca a través de Vercel, cuyas funciones tienen un límite de tamaño de petición de unos 4.5 MB;
  2. **CORS en la API con orígenes exactos:** los dominios de producción, staging y el patrón de previews de **nuestro** proyecto, nunca `*.vercel.app` entero;
  3. **Autenticación con cabecera `Authorization: Bearer`**, no con cookies entre dominios (problemas con SameSite y bloqueos de los navegadores);
  4. **Vercel no guarda secretos importantes:** solo la URL pública de la API. La base de datos, Square, S3 y la clave de los QR viven en AWS Secrets Manager;
  5. **la API es pública y la base de datos privada:** Vercel no puede entrar en la VPC salvo en Enterprise; la base de datos sigue en una subred privada;
  6. **las previews de Vercel apuntan a la API de staging**, nunca a producción. Hacen falta dos entornos en AWS: `staging` y `prod`;
  7. **despliegues independientes:** cada proyecto de Vercel ignora los commits que no tocan su app ni los paquetes que usa; la API se despliega con GitHub Actions.
- **Alternativa descartada:** todo en AWS (Next.js en ECS o Amplify + CloudFront). Una plataforma menos y sin CORS, pero habría que montar a mano previews, cachés y despliegues del frontend. Se puede migrar más adelante sin tocar la API.
- **Coste a tener en cuenta:** el plan gratuito de Vercel (Hobby) no permite uso comercial; hace falta Pro, que se paga por miembro. Hay que confirmar los precios actuales.
- **Si cambia el requisito:** cambiar de región o de proveedor de frontend afecta a la configuración de CORS (`bootstrap.ts`) y a las variables de entorno de cada app, no al código de negocio.
- **Concepto:** separar *edge/frontend* de *backend*: el frontend vive cerca del usuario y el backend cerca de los datos.

### D-071 · `AGENTS.md` como única fuente de instrucciones; arranque en un comando por paso
- **Qué:**
  - `AGENTS.md` en la raíz reúne el contexto, el mapa, los comandos, las reglas, la guía de frontends, git y el registro de decisiones;
  - `CLAUDE.md` solo lo importa (`@AGENTS.md`);
  - `pnpm install` genera el cliente de Prisma (`postinstall` en la raíz);
  - `pnpm --filter @selfprint/api env:init` crea `apps/api/.env` con una clave QR aleatoria, sin sobrescribir nunca uno existente.
- **Dónde:** `AGENTS.md`, `CLAUDE.md`, `package.json` (raíz), `apps/api/package.json`, `apps/api/scripts/init-env.ts`.
- **Por qué:**
  - cada persona del equipo trabaja con su propio agente de IA, que no comparte la memoria ni el contexto de los demás. Las reglas tienen que vivir en el repo;
  - `AGENTS.md` es el nombre estándar que leen varias herramientas (Codex, Cursor…) y Claude Code lo carga a través de `CLAUDE.md`;
  - el cliente de Prisma no está en git (D-026): sin `postinstall`, un clon recién hecho no compila.
- **Objetivo:** que cualquier agente o persona produzca código coherente con lo decidido desde su primera sesión, y que un clon limpio funcione siguiendo §4 de `AGENTS.md`. Verificado clonando el repo en una carpeta temporal: instala, genera, compila y pasa los tests.
- **Alternativa descartada:**
  - **mantener dos archivos (`CLAUDE.md` y `AGENTS.md`) con el mismo contenido:** se desincronizan;
  - **reglas solo en la cabeza o en el chat de cada uno:** se pierden.
- **Si cambia el requisito:** toda regla nueva o cambiada se edita en `AGENTS.md`, en el mismo PR que el código que la motiva. Si una regla tiene una decisión detrás, `AGENTS.md` la cita (D-xxx) en lugar de repetir el razonamiento.
- **Nota:** pnpm no ejecuta `postinstall` cuando todo está ya instalado ("Already up to date"). Si alguien borra `src/generated`, debe ejecutar `pnpm --filter @selfprint/db prisma:generate`.
- **Concepto:** *docs as code*: las instrucciones del proyecto se versionan, revisan y cambian como el código.

### D-072 · Todo el backend local con un solo `docker compose up`
- **Qué:** `docker-compose.yml` levanta estos servicios (el `doc-worker` se añadió en el bloque 2, D-085):
  - `postgres`: con los roles de D-047, igual que antes;
  - `s3`: almacenamiento compatible con S3 (D-073);
  - `setup`: trabajo de una sola vez. Aplica las migraciones como `owner`, crea los buckets (D-074) y carga el seed (D-057). Es idempotente y se ejecuta en cada `up`;
  - `api`: la API con el rol restringido, así que RLS aplica.

  La API arranca solo cuando `setup` termina bien (`service_completed_successfully`). `docker compose up --wait` espera a su healthcheck en `/health`.
- **Dónde:** `docker-compose.yml`, `apps/api/Dockerfile` (D-075), `.dockerignore`.
- **Por qué:** el vibe coder construye el checkout, el admin y el conector contra la API. No debería tener que instalar y arrancar la API a mano, ni desplegarla en AWS, para desarrollar.
- **Objetivo:** con Docker Desktop y Node (solo para crear el `.env`), el backend completo queda listo en `localhost:3000` con dos comandos (`AGENTS.md` §4).
- **Qué no cambia:** los tests siguen sin Docker (PGlite, D-056). Docker sirve para **arrancar** el sistema, no para probarlo.
- **Alternativa descartada:**
  - **un entorno compartido en AWS para desarrollo:** cuesta dinero, depende de la red y los cambios de uno pisan a los de otro;
  - **migrar y sembrar dentro del arranque de la API:** la API tendría que conectarse como `owner` y saltarse la separación de roles de D-047.
- **Si cambia el requisito:**
  - un servicio nuevo (doc-worker, emails, impresora simulada) se añade al mismo `docker-compose.yml`;
  - para empezar de cero: `docker compose down -v` borra la base de datos y los archivos.
- **Concepto:** *paridad entre entornos*. El entorno local reproduce las piezas de producción (roles, S3, CORS) para que los fallos aparezcan en tu máquina y no en staging.

### D-073 · RustFS como S3 local en lugar de MinIO
- **Qué:** el servicio `s3` usa la imagen `rustfs/rustfs:1.0.7` (Apache 2.0), con la API S3 en el puerto 9000 y la consola web en el 9001.
- **Dónde:** `docker-compose.yml`.
- **Por qué:**
  - MinIO, la opción habitual, dejó de publicar imágenes de su edición comunitaria en octubre de 2025, entró en modo mantenimiento en diciembre de 2025 y archivó el repositorio en 2026. No recibe parches de seguridad;
  - RustFS se probó el 2026-12-06 con el SDK de AWS que usará la API y pasó todo lo que necesitamos:
    - una subida con URL prefirmada POST que respeta los límites → 204;
    - una subida que excede el tamaño, cambia la ruta o cambia el tipo de archivo → 400;
    - una URL prefirmada de lectura → 200;
    - CORS que permite el origen del checkout y rechaza cualquier otro;
    - la caducidad automática de objetos (*lifecycle*).
- **Objetivo:** probar en local el mismo flujo de subida que tendremos en AWS S3.
- **Alternativa descartada:**
  - **SeaweedFS:** válido, pero no se probó y su configuración es más compleja;
  - **imágenes antiguas o *forks* de MinIO:** sin mantenimiento o de origen poco claro;
  - **LocalStack:** emula muchos servicios de AWS y pesa más de lo que necesitamos.
- **Ojo:** las versiones de RustFS anteriores a `1.0.0-alpha.83` **no validaban** las condiciones de una subida POST (CVE-2026-27607). Al cambiar de versión, no bajar de esa.
- **Si cambia el requisito:** cambiar de servidor S3 es cambiar `image:` y las variables `RUSTFS_*`. La API no lo nota, porque solo habla el protocolo S3.
- **Concepto:** depender de un **protocolo** (S3) y no de un producto permite cambiar el producto sin tocar el código.

### D-074 · Buckets `quarantine` y `clean`, creados por script solo en local
- **Qué:** `apps/api/scripts/init-storage.ts` crea dos buckets, si no existen, y les aplica:
  - CORS con los orígenes de `CORS_ORIGINS` (checkout y admin), solo para `GET` y `POST`;
  - caducidad automática: `quarantine` a 1 día, `clean` a 7 días.
- **Dónde:** `apps/api/scripts/init-storage.ts`, servicio `setup` de `docker-compose.yml`, variables `S3_*`.
- **Por qué:**
  - **dos buckets:** lo que sube el cliente no se ha revisado. Nunca se mezcla con lo saneado, que es lo único que llega a la impresora;
  - **caducidad:** son documentos personales. No guardamos nada más tiempo del necesario para imprimir y resolver incidencias.
- **Objetivo:** que el bloque de subida (bloque 2) tenga sus buckets listos, con las mismas reglas que en AWS.
- **Seguridad:** el script se niega a ejecutarse con `NODE_ENV=production`. En AWS, los buckets, su CORS y su caducidad los crea Terraform.
- **Alternativa descartada:** un contenedor con la CLI de AWS o de MinIO. Añade una imagen de cientos de MB solo para crear dos buckets, cuando la imagen de la API ya tiene el SDK.
- **Si cambia el requisito:**
  - los días de caducidad se cambian aquí y en Terraform;
  - los nombres son variables (`S3_BUCKET_QUARANTINE`, `S3_BUCKET_CLEAN`), porque en AWS deben ser únicos en todo el mundo.
- **Concepto:** *cuarentena*. Lo que llega de fuera se guarda aparte hasta revisarlo, como en un aeropuerto.

### D-075 · Imagen Docker de la API para desarrollo
- **Estado:** ampliada por D-087 (ahora es la imagen común `docker/backend.Dockerfile`).
- **Qué:** `apps/api/Dockerfile`:
  - parte de `node:22.23.1-bookworm-slim`;
  - instala las dependencias en una capa propia, que se reutiliza mientras no cambie ningún `package.json` ni el lockfile;
  - compila la API con SWC.

  `setup` y `api` usan la misma imagen.
- **Dónde:** `apps/api/Dockerfile`, `.dockerignore`.
- **Por qué:**
  - **se copia el workspace entero:** los paquetes compartidos se ejecutan como TypeScript (D-046) y Node no quita los tipos dentro de `node_modules`. Aplanar con `pnpm deploy` los rompería;
  - **Debian slim y no Alpine:** el CLI de Prisma (migraciones) necesita OpenSSL y glibc, y en Alpine da problemas;
  - **`.dockerignore`:** ni `.env`, ni `node_modules` de Windows, ni `dist` entran en la imagen.
- **Objetivo:** que la API en Docker sea el mismo código que se prueba, construida igual en cualquier máquina.
- **Alternativa descartada:** ejecutar la API desde el código del host montado como volumen. Mezcla `node_modules` de Windows y Linux, que no son compatibles.
- **Si cambia el requisito:** la imagen de **producción** (sin dependencias de desarrollo, con usuario sin privilegios) queda para el architect; ver Pendientes.
- **Concepto:** *capas de Docker*. Cada instrucción es una capa en caché; lo que cambia poco va arriba para no reinstalar dependencias cada vez que tocas una línea de código.

### D-087 · Una sola imagen para la API y el worker, con caché de pnpm
- **Qué:**
  - `apps/api/Dockerfile` pasa a `docker/backend.Dockerfile`. Construye la imagen `selfprint-backend:dev` con la API compilada, el worker, qpdf y poppler;
  - cada servicio (`setup`, `api`, `doc-worker`) es un contenedor distinto, con sus propios límites y redes;
  - `pnpm install` usa una caché de BuildKit (`--mount=type=cache`).
- **Dónde:** `docker/backend.Dockerfile`, `docker-compose.yml`.
- **Por qué:**
  - el aislamiento lo dan los **contenedores** (D-085), no las imágenes. Una sola imagen se construye una vez en lugar de dos;
  - la primera construcción tardó 13 minutos, casi todo descargando dependencias. Con la caché, añadir una dependencia solo descarga esa.
- **Coste:** la imagen de la API lleva qpdf y poppler aunque no los use. En desarrollo no importa; las imágenes de producción, separadas y mínimas, quedan para el architect (Pendientes).
- **Si cambia el requisito:** separar las imágenes es dividir el Dockerfile en dos *stages* finales (`FROM base AS api`, `FROM base AS worker`).

### D-077 · Puertos locales fijos; el QR apunta al checkout
- **Qué:**

  | Pieza | Puerto |
  |---|---|
  | API | 3000 |
  | Checkout | 3001 |
  | Admin | 3002 |
  | Postgres | 5432 |
  | S3 | 9000 |
  | Consola de S3 | 9001 (`/rustfs/console/`) |

  Las URLs de QR que imprime el seed apuntan al checkout (`CHECKOUT_BASE_URL=http://localhost:3001`).
- **Dónde:** `docker-compose.yml`, `apps/api/.env.example`, `AGENTS.md` §4 y §6.
- **Por qué:**
  - el QR lo abre el móvil del cliente, que ve el **checkout**. El checkout es quien llama a la API (`docs/flujo.md`, paso 1);
  - los orígenes de CORS (D-076) son exactos, así que los puertos deben ser fijos y conocidos.
- **Objetivo:** que el checkout del vibe coder funcione contra la API sin tocar configuración.
- **Si cambia el requisito:** cambiar un puerto obliga a cambiar `CORS_ORIGINS` y `CHECKOUT_BASE_URL` en `docker-compose.yml` y en `.env.example`.

### D-080 · Paquete `@selfprint/storage`: configuración de S3, claves y firmas en un solo sitio
- **Qué:** el paquete contiene tres piezas:
  - `storageConfigFromEnv`: valida las variables `S3_*`. En AWS basta con la región y los buckets: las credenciales salen del rol IAM;
  - `originalKey`, `cleanPdfKey` y `previewKey`: las rutas dentro de los buckets. Siempre empiezan por `tenants/<tenantId>/orders/<orderId>/` y **solo** contienen UUIDs, nunca el nombre del archivo del cliente;
  - `ObjectStorage`: un cliente interno para las llamadas reales y otro que **solo firma** con la dirección pública (D-078). Incluye el formulario de subida POST, las URLs de descarga, el tamaño, la descarga y la subida.
- **Dónde:** `packages/storage/`. Lo usan `apps/api` (`infrastructure/storage`, `S3DocumentStorage`) y `apps/doc-worker`.
- **Por qué:**
  - la API escribe unas claves y el worker otras, y las dos partes tienen que coincidir;
  - la trampa del host de D-078 se resuelve una vez y no en cada app;
  - el tenant al principio de la ruta permite borrar o auditar una tienda entera, y deja claro de quién es cada archivo.
- **Seguridad:** las claves rechazan cualquier id que no sea un UUID, así que no hay trucos del tipo `../` que lleguen a S3. Hay un test que lo comprueba.
- **Si cambia el requisito:** cambiar la estructura de rutas obliga a migrar los objetos que ya existen, aunque caducan solos en 1 a 7 días (D-074).

### D-078 · Dos direcciones para S3: interna y pública
- **Qué:** la API recibe dos variables:
  - `S3_ENDPOINT` (`http://s3:9000`): la usa para hablar con S3 desde dentro de Docker;
  - `S3_PUBLIC_ENDPOINT` (`http://localhost:9000`): la usa para **firmar** las URLs que abrirá el navegador o el conector.
- **Dónde:** `docker-compose.yml` (bloque `x-s3-dev`) y `packages/storage/src/s3.ts` (`ObjectStorage`, D-080).
- **Por qué:**
  - una URL prefirmada incluye el host en la firma. Si se firma para `s3:9000` y el navegador la abre como `localhost:9000`, S3 responde **403**. Se comprobó con RustFS;
  - dentro de Docker, el nombre `s3` existe y `localhost` es el propio contenedor. En tu máquina es al revés.
  - Firmar una URL no hace ninguna llamada de red: es un cálculo. Por eso se puede firmar con un host que la API no alcanza.
- **Objetivo:** que las subidas y descargas con URL prefirmada funcionen igual en Docker que en AWS. En AWS, las dos variables no se ponen y el SDK usa el S3 real.
- **Ojo:** si el conector se ejecuta **dentro** de otro contenedor, `localhost:9000` no le sirve. Debe ejecutarse en el host o usar `host.docker.internal`.
- **Concepto:** una firma **HMAC** cubre el método, el host, la ruta y la caducidad. Cambiar cualquiera de ellos la invalida, y eso es lo que impide reutilizar una URL para otra cosa.

### D-079 · El conector lo desarrolla el vibe coder
- **Qué:** el vibe coder pasa a desarrollar también el Edge Connector, además del checkout y el admin. El architect sigue con la infraestructura de AWS y Terraform.
- **Dónde:** tabla de equipo de `AGENTS.md`.
- **Por qué:** decisión del tech lead (2026-12-06).
- **Qué no cambia:**
  - el lenguaje sigue siendo Go (D-002), salvo que el vibe coder proponga otra cosa y lo apruebe el tech lead;
  - el contrato es `packages/edge-protocol` (`PROTOCOL.md` y JSON Schema), y lo mantiene el tech lead.
- **Objetivo:** que el conector se construya contra el contrato y contra la API en Docker, sin depender de una impresora física (impresora IPP simulada en el bloque 3).
- **Si cambia el requisito:** actualizar la tabla de equipo en `AGENTS.md`.
- **Modificada por D-147:** la web del admin pasa al tech lead. El vibe coder sigue con el checkout y el conector.

### D-105 · Bloque 5 recortado para el MVP: solo barridos; outbox general, cola y emails a la fase 2
- **Qué:** el bloque 5 deja de ser "outbox, cola y emails". En el MVP solo incluye los **barridos periódicos**:
  - presupuestos vencidos → `EXPIRED`;
  - pagos `PENDING` que nadie resolvió → preguntar al proveedor;
  - autorizaciones a punto de caducar en pedidos `NEEDS_ATTENTION` o `PARTIAL`;
  - trabajos atascados (en `PROCESSING` o sin respuesta del conector);
  - limpieza de `webhook_events` antiguos y de pedidos `DRAFT` abandonados.

  Pasan a la **fase 2**: la outbox general (para más que capturar y anular), pg-boss y los emails a la tienda y al cliente.
- **Dónde:** el plan de `docs/flujo.md` (paso 21, trabajos en segundo plano y orden de construcción) y los Pendientes de `pagos.md`, `gateway-conector.md` y `api.md`. Todavía no hay código.
- **Por qué:**
  - **la cola no hace falta todavía:**
    - el doc-worker ya tiene su cola en Postgres (D-083);
    - los trabajos van a la impresora directamente por el WebSocket (D-096);
    - captura y anulación ya pasan por la outbox mínima (D-101);
  - **sin emails, nada más usa la outbox**, así que generalizarla ahora sería trabajo sin cliente;
  - **el recibo al cliente lo puede mandar el proveedor de pago** (Square y Stripe lo hacen);
  - **los barridos sí hacen falta:** protegen el dinero retenido y evitan pedidos atascados para siempre.
- **Qué cubre el hueco de los emails:** el admin (bloque 6) mostrará los pedidos que necesitan a una persona:
  - `NEEDS_ATTENTION`, `PARTIAL` y `CONFLICT`;
  - comandos de la outbox que agotaron los 12 intentos (D-101);
  - autorizaciones cerca de caducar.

  Es un contador visible al entrar, más el log.
- **Riesgo aceptado:** si nadie abre el admin, una autorización puede caducar (Square ~6 días, Stripe 7) y ese dinero se pierde. En el piloto hay una sola tienda y la vigilamos de cerca.
- **Cómo corren los barridos:** igual que el `SettlementRelay` (D-101):
  - un temporizador dentro del proceso de la API que despierta cada cierto tiempo y lanza una consulta pequeña con índice. Si no hay nada, termina;
  - mientras espera no usa CPU: el temporizador es una entrada en el bucle de eventos de Node, no un hilo dando vueltas;
  - con varias instancias de la API, todas lo ejecutan. Por eso cada barrido debe ser idempotente o reclamar filas con `FOR UPDATE SKIP LOCKED`, como el relay.
- **Alternativa descartada:**
  - **pg-boss ya:** aporta reintentos y planificación, pero añade una dependencia y tablas propias para unos pocos barridos que caben en un temporizador;
  - **EventBridge + Lambda o `pg_cron`:** sacan el reloj fuera de la API, pero añaden infraestructura que hoy no se justifica. Se reconsidera si hay muchas instancias o barridos pesados.
- **Si cambia el requisito:**
  - si la tienda necesita avisos fuera del admin: fase 2, outbox general + `send-email`, o un canal más simple (SMS o Slack) por la misma outbox;
  - si los barridos crecen o tardan: moverlos a un proceso propio o a pg-boss sin cambiar sus casos de uso.
- **Concepto:** **YAGNI** (no construir lo que aún no tiene quien lo use) y **polling barato**. Una consulta por índice cada minuto cuesta mucho menos que mantener una cola, siempre que el trabajo sea pequeño y pueda repetirse sin daño.
- **Ampliada por D-128:** los emails dejan de estar en la fase 2: salen del plan. La outbox general y pg-boss siguen en la fase 2.

### D-128 · El MVP no envía emails
- **Qué:** el MVP no manda ningún email, ni a la tienda ni al cliente. No hay proveedor de email, ni trabajo `send-email`, ni plantillas.

  D-105 los dejaba para la fase 2. Ahora quedan **fuera del plan**: si algún día hacen falta, se decide de nuevo.
- **Cómo se entera cada uno:**
  - **la tienda:** en el admin, con el contador de lo que necesita a una persona (D-114) y el detalle de cada pedido. Además, el informe de cada hora en el log (D-108);
  - **el cliente:** al pagar, el checkout le muestra el código corto (D-126). Si se quiere un recibo, lo puede mandar el proveedor de pago (Square y Stripe lo hacen), sin código nuestro.
- **Qué se queda:** el campo `notificationEmail` de la tienda (D-116). Es su dirección de contacto; en el MVP nada le envía correos.
- **Dónde:**
  - `AGENTS.md`: paso 6 del flujo;
  - `docs/flujo.md`: paso 21, trabajos en segundo plano, orden de construcción y Pendientes;
  - los Pendientes de `pagos.md` y `gateway-conector.md`;
  - el Plan MVP.

  No hay código que cambiar: nunca se escribió.
- **Por qué:**
  - **el admin ya cubre los avisos que importan** (D-105, D-114);
  - **un proveedor de email es trabajo que no acerca el piloto:** dominio verificado (SPF y DKIM), plantillas, rebotes y bajas;
  - **con una sola tienda en el piloto**, la vigilamos de cerca (el riesgo aceptado de D-105).
- **Alternativa descartada:** dejarlos en la fase 2 por defecto. Así parecería que están planificados, y nadie los ha pedido.
- **Si cambia el requisito:**
  - si la tienda necesita avisos fuera del admin, mirar antes algo más simple que el email (SMS, Slack o una notificación push), enviado por la outbox (D-101);
  - si se quiere mandar al cliente un enlace de seguimiento, el token va en el fragmento de la URL (D-061).
- **Concepto:** **YAGNI**. Quitarlo del plan, y no solo aplazarlo, evita que alguien lo construya porque "estaba en la fase 2".

### D-147 · La web del admin la hace el tech lead
- **Qué:**
  - **decisión del tech lead** (8 dic 2026, confirmada el 9 dic al empezar el bloque 9);
  - `apps/admin` la construye el tech lead, con Claude, como bloque 9 (`admin-web.md`, D-135 a D-146);
  - el vibe coder sigue con el checkout y el Edge Connector (D-079).
- **Dónde:** tabla de equipo de `AGENTS.md`.
- **Por qué:** disponibilidad del vibe coder. El conector en Go y el checkout ya llenan su tiempo hasta el MVP, y la tienda piloto necesita el panel para dar de alta impresoras, precios y QR antes de la primera impresión real.
- **Objetivo:** que el admin no espere al vibe coder y esté listo antes que el checkout.
- **Alternativa descartada:** esperar al vibe coder. El admin llegaría después del checkout y del conector, demasiado cerca del piloto.
- **Si cambia el requisito:** si el vibe coder toma el admin, basta con cambiar la tabla de equipo. `admin-web.md` y `AGENTS.md` §6 explican cómo está construido.
- **Concepto:** **repartir por disponibilidad, no por etiqueta.** "Frontend" no obliga a que lo haga una sola persona si el contrato (D-121) deja claro dónde se tocan las piezas.

### D-148 · Guía del entorno local y `dev-order`: un pedido pagado sin checkout
- **Qué:**
  - `docs/entorno-local.md`: requisitos, primera vez, admin, cómo emparejar el conector, vincular una impresora real, mandarle trabajos, el día a día y problemas frecuentes. Está escrita para el vibe coder, que prueba el conector desde su propio repo;
  - `apps/api/scripts/dev-order.ts`: hace lo que hará el checkout. Crea el pedido desde el QR, sube el archivo a S3, elige opciones y paga con el proveedor falso (D-099). Después sigue el pedido hasta que termina. Opciones: archivo propio, `--printer`, `--copies`, `--color`, `--duplex`, `--paper`, `--card` y `--wait`;
  - el token del QR lo pide a la API del admin como `dev_owner` (D-111, D-119), así que sirve para cualquier impresora vinculada, no solo la del seed.
- **Dónde:** `docs/entorno-local.md`, `apps/api/scripts/dev-order.ts`. Enlazada desde `AGENTS.md` §4 y §6, y desde `PROTOCOL.md` §7.
- **Por qué:**
  - sin checkout, la única forma de que el conector reciba un `job.dispatch` eran unos diez pasos HTTP a mano, con una subida multipart a S3;
  - el simulador que se usó en los bloques anteriores es privado y no está en el repo;
  - `AGENTS.md` §4 lista los comandos, pero no los requisitos de una máquina nueva, los puertos que tienen que estar libres, ni qué hacer cuando algo falla.
- **Objetivo:** que alguien con el repo recién clonado pueda emparejar su conector, vincular su impresora e imprimir con un solo comando. Verificado el 9 dic 2026 con un clon limpio de `main` y Docker sin datos:
  - `pnpm install` (unos 70 s), `init-env` y `docker compose up` (unos 30 s con la imagen ya construida);
  - pedido completado y cobrado, tarjeta rechazada, archivo propio PNG con opciones, conector desconectado (se queda `QUEUED`) y atasco (`NEEDS_ATTENTION`, visible en el admin);
  - un código nuevo con `REPAIR_AGENT=1` corta al conector conectado.
- **Alternativa descartada:**
  - **publicar el simulador privado:** mezcla el conector falso con el pedido, y el vibe coder ya tiene el conector real;
  - **los pasos con `curl` en la guía:** dependen del sistema operativo (las comillas del JSON en PowerShell, la subida multipart) y nadie los repetiría más de una vez;
  - **firmar el token del QR con la clave de `.env`, como el seed:** solo serviría para la impresora del seed.
- **Si cambia el requisito:**
  - cuando exista el checkout, `dev-order` sigue sirviendo para probar el conector sin abrir el móvil; se puede borrar si nadie lo usa;
  - si cambia una ruta del checkout o del admin, `pnpm -r typecheck` falla aquí, porque el script usa los tipos de `@selfprint/api-contract`;
  - si el conector necesita correr en otro PC de la red, hay que cambiar `AGENT_WS_URL` y `S3_PUBLIC_ENDPOINT` en `docker-compose.yml` (guía §7).
- **Seguridad:** solo funciona contra la API local. El login `fake-admin` y el proveedor de pago falso no existen en producción.
- **Concepto:** **probar una pieza sin esperar a las demás.** Un *driver* de pruebas sustituye al cliente que falta para que el conector tenga trabajo real, con los mismos endpoints que usará el checkout.

## Pendientes
- **Confirmar D-070 con el architect** (Architect): topología de despliegue, región `us-east-1` y entornos `staging`/`prod`.
- **Contratar Vercel Pro** (Tech lead): necesario para uso comercial; revisar precios.
- **Imágenes Docker de producción de la API y del worker** (Architect): separadas, sin dependencias de desarrollo, con usuario sin privilegios, y Node 22 o 24 (D-075, D-087).
- **Lenguaje y repo del conector** (Vibe coder + Tech lead):
  - **lenguaje:** Go según D-002. Falta confirmar si el vibe coder lo escribió en Go o en Rust (D-079);
  - **repo:** hoy el vibe coder lo tiene en un repo aparte. Falta decidir si se queda allí o viene a este monorepo, en `apps/edge-connector/`. Si se queda aparte, hay que decidir también cómo sigue los cambios de `packages/edge-protocol`: por ejemplo, anotando contra qué commit de este repo está probado.
