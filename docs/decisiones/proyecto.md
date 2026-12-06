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

## Pendientes
- **Confirmar D-070 con el architect** (Architect): topología de despliegue, región `us-east-1` y entornos `staging`/`prod`.
- **Contratar Vercel Pro** (Tech lead): necesario para uso comercial; revisar precios.
