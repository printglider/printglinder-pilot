# Proyecto: estructura y herramientas

### D-001 · Monorepo con pnpm workspaces
- **Qué:** un solo repositorio con `packages/*` (librerías compartidas) y `apps/*` (api, web, edge-connector, doc-worker cuando existan).
- **Dónde:** `package.json`, `pnpm-workspace.yaml`.
- **Por qué:** api, checkout web y doc-worker comparten las mismas reglas (estados, precios). Con repos separados habría que publicar paquetes y sincronizar versiones.
- **Objetivo:** un cambio de regla de negocio se hace en un sitio y lo usan todos en el mismo commit.
- **Alternativa descartada:** un repo por servicio; demasiada fricción para 3 personas. Nx/Turborepo: útiles con más paquetes, se pueden añadir encima sin rehacer nada.
- **Si cambia el requisito:** si el architect prefiere otra estructura, solo se mueven carpetas; `@selfprint/domain` no depende de la ubicación. **Provisional hasta validarlo con el architect.**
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

## Pendientes
- **Validar D-001 con el architect** (Architect): estructura del monorepo y dónde van las apps.
