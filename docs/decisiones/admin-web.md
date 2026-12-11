# Web del admin (`apps/admin`)

Bloque 9: el panel de las tiendas en Next.js, contra la API del admin (`admin.md`, D-111 a D-120 y D-129 a D-134). El panel de la plataforma (crear tiendas, invitar empleados) no está aquí: ver Pendientes de `admin.md`.

Cómo arrancarlo: con el backend de Docker en marcha (`AGENTS.md` §4), `pnpm --filter @selfprint/admin dev` y abrir http://localhost:3002. En local se entra con el id `dev_owner`, el `OWNER` de la tienda de ejemplo.

### D-135 · Stack del admin: Next.js con App Router, Tailwind, shadcn/ui y TanStack Query
- **Qué:**
  - **decisión del tech lead (9 dic 2026):**
    - Next.js 16 con App Router y `typedRoutes`, React 19;
    - Tailwind CSS 4 y shadcn/ui sobre Radix (`radix-ui`), con los componentes copiados en `src/components/ui`;
    - TanStack Query para los datos: volver a pedir después de cada cambio y consultas periódicas donde hacen falta;
    - formularios con react-hook-form y `@hookform/resolvers`, validados con los esquemas Zod de `@selfprint/api-contract`;
    - `lucide-react` para los iconos, `qrcode` para dibujar el QR y `sonner` para los avisos;
    - descartados: MUI, Ant, Mantine, Redux y Zustand;
  - versiones exactas y estables (D-045). Ninguna dependencia del admin necesita scripts de instalación;
  - Vitest para la lógica (cliente, errores, reglas de formularios y de pantallas), con el Vitest de la raíz.
- **Dónde:** `apps/admin/package.json`, `next.config.ts` (`transpilePackages`), `tsconfig.json`, `components.json`, `src/components/ui/`, `vitest.config.ts`.
- **Por qué:**
  - **shadcn/ui:** el código de cada componente es nuestro, no una dependencia que cambie sola. Los componentes se escribieron a mano siguiendo el estilo `new-york`, porque la CLI de shadcn no se pudo ejecutar en la máquina de desarrollo; `components.json` deja que se use en adelante;
  - **TanStack Query en lugar de un store global:** casi todo el estado del admin es una copia de la API. La caché por clave, los reintentos y las consultas periódicas ya están resueltos ahí;
  - **`transpilePackages`:** `@selfprint/api-contract` y `@selfprint/domain` son TypeScript sin compilar con imports `.ts` (D-046). Next los compila como código de la app, así que `tsconfig.json` lleva `allowImportingTsExtensions`.
- **Alternativa descartada:** una librería de componentes completa (MUI, Mantine). Más peso y un estilo que no es el nuestro, para un panel de pocas pantallas.
- **Si cambia el requisito:** un componente nuevo de shadcn se añade a `src/components/ui` (con su CLI o a mano). `pnpm --filter @selfprint/admin typecheck` ejecuta `next typegen` antes de `tsc` para tener los tipos de las rutas.
- **Concepto:** **estado del servidor frente a estado del cliente.** Lo que viene de la API se cachea y se invalida; no se copia a un store.

### D-136 · Cliente de la API: un `fetch` tipado por la tabla `routes` y errores decididos por `code`
- **Qué:**
  - **decisión del tech lead (9 dic 2026):** el admin importa los tipos de `@selfprint/api-contract` (opción 1 de D-125), sin cliente generado. Cierra para el admin el pendiente "Cómo consumen los frontends el contrato" de `api-contract.md`;
  - `createApiClient` devuelve `api(routeId, { params, body, signal })`. Toma el método y la ruta de `routes[routeId]`, sustituye los parámetros (codificados) y tipa el cuerpo con `BodyOf` y la respuesta con `SuccessOf`;
  - un error es siempre `ApiRequestError { route, status, code, issues }`, con `code` de tipo `ErrorCodeOf<ruta>` más dos códigos propios: `NETWORK_ERROR` (no hubo respuesta) y `UNEXPECTED_RESPONSE` (la respuesta no tiene forma de `ApiError`);
  - un 401 cierra la sesión (D-137). `message` de la API nunca se muestra;
  - cada pantalla traduce los códigos de su ruta con un `switch` y un caso por defecto (`commonErrorMessage`) para los genéricos. Los textos están en una sola tabla, `ERROR_TEXT`;
  - en desarrollo, cada respuesta se compara con el contrato (`contractProblems`) y una que no cumpla deja un aviso en la consola;
  - TanStack Query: claves anidadas por tienda (`['shops', tenantId, …]`), `staleTime` de 10 s y reintentos solo sin respuesta o con un 5xx. Un cambio (*mutation*) nunca se reintenta solo.
- **Dónde:** `src/lib/api/client.ts`, `error-messages.ts`, `api-provider.tsx`, `query-keys.ts`; cada `*-rules.ts` o `*-errors.ts` de `src/features/` con el `switch` de sus rutas.
- **Por qué:**
  - el paquete está en el mismo monorepo, así que generar código a partir de `openapi.json` solo añade un paso que se puede olvidar;
  - con `code` tipado por ruta, un código nuevo en el contrato aparece en el autocompletado, y uno que la ruta no puede dar no compila;
  - un 4xx contestará lo mismo la segunda vez, y repetir un `POST` que cambia algo (revocar, cobrar) solo debe hacerlo la persona.
- **Alternativa descartada:** `openapi-typescript` + `openapi-fetch`. Tipos parecidos, pero con un archivo generado más y sin los esquemas Zod para validar los formularios.
- **Si cambia el requisito:** una ruta nueva del contrato se puede usar en cuanto está en `routes.ts`. Para mostrar un código nuevo, se añade su caso al `switch` de la pantalla y su texto a `ERROR_TEXT`. Tests: `client.test.ts`, `error-messages.test.ts`.
- **Concepto:** **el contrato como fuente única.** El cliente no conoce rutas ni tipos propios: los lee del mismo paquete que la API.

### D-137 · El login detrás de una interfaz: proveedor falso hoy, Clerk antes de producción
- **Qué:**
  - el resto de la app solo ve `AdminSession { status, getToken(), signOut() }`. `src/lib/auth/index.ts` elige la implementación con `NEXT_PUBLIC_ADMIN_AUTH_PROVIDER`; hoy solo existe `fake`, que es el valor por defecto;
  - el proveedor falso pide un `auth_provider_id` (por ejemplo `dev_owner`) y envía `Authorization: Bearer fake-admin:<id>` (D-111). Guarda el id en `localStorage` para que un reinicio de `next dev` no cierre la sesión: no es un secreto, y la API solo lo acepta fuera de producción;
  - `getToken()` se pide en cada llamada, porque los tokens de Clerk caducan en minutos;
  - cerrar la sesión vacía toda la caché de TanStack Query: la siguiente persona en el PC de la tienda no ve los datos de la anterior;
  - tras el login se vuelve a la página de `?next=`, solo si es una ruta de la propia app (`safeNextPath` rechaza `//otro.sitio` y `/\otro.sitio`);
  - sin cookies entre dominios (D-070, regla 3).
- **Dónde:** `src/lib/auth/` (`session.ts`, `fake-auth.tsx`, `fake-sign-in.tsx`, `index.ts`), `src/lib/config.ts`, `src/features/shops/require-session.tsx`, `login-screen.tsx`.
- **Por qué:** Clerk se conecta antes del primer despliegue (D-111), y las pantallas no deben esperar a ello ni cambiar cuando llegue.
- **Alternativa descartada:** llamar a Clerk directamente desde las pantallas. Habría que tocarlas todas al conectarlo, y en local haría falta una cuenta de Clerk.
- **Si cambia el requisito:** conectar Clerk es añadir `clerk` a `AUTH_PROVIDERS`, un `ClerkAuthProvider` que rellene la misma `AdminSession` (`getToken` de `useAuth()`) y su `<SignIn />` como pantalla. TypeScript exige los dos en `IMPLEMENTATIONS`. Está en `docs/antes-de-produccion.md`. Tests: `session.test.ts`.
- **Concepto:** **puerto y adaptador** en el frontend, igual que `AdminIdentityVerifier` en la API.

### D-138 · Rutas y carpetas: la tienda va en la URL; las pantallas se pintan en el navegador
- **Qué:**
  - rutas: `/login`; `/` (elegir tienda, o directo si solo hay una); y bajo `/shops/[tenantId]`: la portada (lo que necesita a una persona), `orders/[orderId]`, `printers`, `printers/[printerId]`, `connectors`, `connectors/[agentId]` y `settings`;
  - `ShopShell` comprueba la sesión y que la tienda de la URL está en `GET /admin/me`. Si no, "Shop not found", igual que el 404 de la API (D-112). Con dos o más tiendas, un selector cambia de una a otra;
  - carpetas: `src/app/` solo tiene páginas finas que leen los parámetros; `src/features/<área>/` tiene las pantallas, sus hooks y sus reglas con tests; `src/components/ui/` es shadcn; `src/components/app/` son las piezas comunes (cabecera, confirmación, errores, insignias de estado); `src/lib/` es el cliente, el login, las rutas, las etiquetas y los formatos;
  - las pantallas son *client components*: el token vive en el navegador (D-137), así que el servidor de Next no puede pedir datos en nombre de la persona.
- **Dónde:** `src/app/`, `src/lib/routes.ts`, `src/features/shops/`.
- **Por qué la tienda en la URL:** como en la API (`/admin/tenants/:tenantId`), un enlace dice siempre de qué tienda es, y nada de una tienda se sirve en otra (las claves de la caché también llevan la tienda).
- **Alternativa descartada:** la tienda elegida en un estado global. Un enlace copiado abriría otra tienda, y dos pestañas se pisarían.
- **Si cambia el requisito:** una pantalla nueva es una carpeta en `src/app/shops/[tenantId]/`, su componente en `src/features/` y su enlace en `src/lib/routes.ts` y en la barra lateral (`shop-shell.tsx`). Si algún día se usan cookies del mismo dominio, las páginas podrían pedir los datos en el servidor.
- **Concepto:** **la URL como estado.** Lo que se puede enlazar va en la URL.

### D-139 · El admin está solo en inglés, sin librería de idiomas
- **Qué:**
  - **decisión del tech lead (9 dic 2026):** todos los textos en inglés (EE. UU.), escritos en los componentes. Sin `next-intl` ni archivos de mensajes;
  - las etiquetas de los enums de la API (estados, tamaños de papel, roles) están en `src/lib/labels.ts`, con un `Record` por enum para que uno nuevo no compile sin su etiqueta;
  - el dinero se muestra en dólares (`en-US`) y las fechas en la zona horaria del navegador (la del PC de la tienda);
  - `<html lang="en">`.
- **Dónde:** `src/lib/labels.ts`, `src/lib/format.ts`, `src/lib/api/error-messages.ts`.
- **Por qué:** el piloto es en Florida y quien lo usa es la tienda. Un segundo idioma, si llega, se decide entonces.
- **Alternativa descartada:** `next-intl` desde el principio. Llegó a instalarse y se quitó: cada texto pasaba por una clave y un archivo aparte, sin que nadie lo necesitara.
- **Si cambia el requisito:** para el español, `next-intl` y mover los textos de los componentes, `labels.ts` y `ERROR_TEXT` a archivos de mensajes. Las etiquetas y los errores ya están centralizados.
- **Concepto:** **YAGNI.** La internacionalización cuesta en cada texto, aunque no se use.

### D-140 · Lo que necesita a una persona: la portada de la tienda, actualizada sola
- **Qué:**
  - la portada de cada tienda es `GET …/attention` (D-114), con una tarjeta por apartado y la explicación de qué hacer;
  - el informe solo da ids (como mucho 10 por apartado), así que cada pedido se pide aparte con `GET …/orders/:orderId` para mostrar código corto, importe y estado. Se piden en paralelo, sin repetir los que salen en dos apartados, y quedan en caché: abrir uno después es instantáneo;
  - se actualiza cada 30 s mientras la página está abierta y al volver a la ventana. La barra lateral muestra el total en una insignia roja;
  - en el pedido, las acciones `CAPTURE`, `VOID` y `REPRINT` se ofrecen con las mismas reglas que la API (D-113) y siempre piden confirmación. Si la API contesta que el pedido cambió (409), se vuelve a pedir y se explica.
- **Dónde:** `src/features/attention/`, `src/features/orders/` (`resolution.ts` con sus tests).
- **Por qué:** sustituye a los emails del MVP (D-128). Si la tienda no lo ve, nadie decide, y la retención de la tarjeta caduca.
- **Alternativa descartada:** un endpoint de listado con los campos de cada pedido. Sería una petición en vez de hasta 50, pero es un cambio de la API; con los límites de hoy, no hace falta (ver Pendientes).
- **Si cambia el requisito:** si la lista crece, un `GET …/attention/orders` con los campos de la tabla (D-114, "Si cambia el requisito") y quitar `useAdminOrders`. El intervalo está en `ATTENTION_REFRESH_MS`. Tests: `use-attention.test.ts`, `resolution.test.ts`.
- **Concepto:** **N+1 consciente.** Con un tope pequeño y conocido, varias peticiones en paralelo son más simples que un endpoint a medida.

### D-141 · Acciones de `OWNER`: visibles pero desactivadas para `STAFF`, con el motivo
- **Qué:**
  - `OwnerOnly` envuelve cada acción reservada al dueño (D-115). Para un `STAFF` se muestra desactivada, y al pasar el ratón o con el teclado dice "Only the shop's owner can do this.". En los formularios, los campos quedan de solo lectura;
  - el rol sale de `GET /admin/me` para la tienda de la URL (`useCanManage`);
  - el 403 `OWNER_ONLY` de la API sigue siendo la protección real, y si llega se muestra el mismo texto.
- **Dónde:** `src/components/app/owner-only.tsx`, `src/features/shops/shop-context.tsx`.
- **Por qué:** si la acción se ocultara, un empleado no sabría que existe ni a quién pedírsela.
- **Alternativa descartada:** ocultar las acciones. Menos ruido, pero el empleado no sabe qué puede pedir al dueño.
- **Si cambia el requisito:** si `STAFF` puede hacer una acción más (D-115), se quita su `OwnerOnly`. Un rol nuevo cambia `canManageSetup`.
- **Concepto:** la interfaz **explica** los permisos; el servidor los **aplica**.

### D-142 · Precios: la tienda escribe dólares, la API recibe centavos
- **Qué:**
  - el editor muestra las seis combinaciones de papel y color con una casilla "se ofrece" y el precio por cara, más el pedido mínimo;
  - `parseDollars` convierte el texto en centavos leyendo sus cifras, nunca con `parseFloat`: `"0.15"` → 15, `"$1"` → 100. Más de dos decimales, letras o negativos no son válidos;
  - se comprueba contra `SHOP_SETTING_BOUNDS` (D-120), con el mensaje de los límites en dólares, y que al menos una combinación se ofrezca;
  - el cuerpo se pasa por `PriceListBody.safeParse` antes de enviarlo con `PUT …/prices`, la lista entera.
- **Dónde:** `src/features/printers/prices.ts` (con `prices.test.ts`) y `prices-card.tsx`.
- **Por qué:** dinero siempre en centavos enteros (D-007). `0.1 + 0.2` en coma flotante no da `0.3`, y un precio así acabaría en un cobro.
- **Alternativa descartada:** pedir los precios en centavos. Exacto, pero nadie piensa en "15 centavos por cara" al escribir un precio.
- **Si cambia el requisito:** un tamaño de papel o un modo de color nuevo llega solo desde `PAPER_SIZES` y `COLOR_MODES` de `@selfprint/domain`, más su etiqueta en `labels.ts`. Otros límites, en `SHOP_SETTING_BOUNDS`.
- **Concepto:** **convertir en el borde.** La interfaz habla el idioma de la persona y la conversión exacta ocurre en un solo sitio, con tests.

### D-143 · El QR se dibuja en el navegador y se imprime solo la pegatina
- **Qué:**
  - `GET …/printers/:id/qr` da la URL firmada (D-119), y el admin dibuja la imagen con `qrcode` (corrección de errores `M`, 600 px). No se guarda en ningún sitio;
  - "Print sticker" llama a `window.print()`. Con `@media print`, solo `.print-area` (el QR, el nombre de la impresora y la versión del QR, para saber si una pegatina es la vigente) sale en el papel;
  - "New QR" (`POST …/qr/reissue`) pide confirmación, porque todas las pegatinas pegadas dejan de funcionar (`QR_REVOKED`);
  - la URL se pide una vez por visita (`staleTime: Infinity`): solo cambia al reemitirla.
- **Dónde:** `src/features/printers/qr-card.tsx`, `src/app/globals.css` (`@media print`).
- **Por qué:** pedir el QR otra vez da la misma URL, así que reimprimir una pegatina perdida no invalida las demás. Dibujarlo en el navegador evita que la API genere imágenes.
- **Alternativa descartada:** una imagen PNG o un PDF desde la API. Más código en el servidor para algo que el navegador hace con una librería pequeña.
- **Si cambia el requisito:** para una plantilla de pegatina con marca o instrucciones, se cambia el `figure` de `.print-area`. Para un PDF con varias pegatinas, haría falta una librería de PDF en el admin.
- **Concepto:** **la autoridad en el servidor, el dibujo en el cliente.** El contenido del QR lo firma la API; cómo se ve es cosa de la pantalla.

### D-144 · Buscar y vincular impresoras desde la página del conector
- **Qué:** la pantalla del flujo de `AGENTS.md` §6, en la página de cada conector:
  - en la lista de conectores, cada fila tiene también "Find printers": empieza una búsqueda sin direcciones y abre la página del conector, donde sale el resultado. Se desactiva igual que el de la página (sin conexión o para `STAFF`), y un conector revocado no lo tiene. Los dos botones usan el mismo `useStartDiscovery`;
  - "Find printers" solo se activa con el conector `online` y sin revocar, y solo para `OWNER`. Si no, dice por qué (sin emparejar, apagado o revocado). Admite hasta 10 direcciones opcionales, validadas con `PrinterDiscoveryBody` del contrato;
  - tras el 202, la búsqueda se guarda en la caché y se consulta `GET …/discovery` cada 2 s mientras sea `PENDING`. Con `DONE` o `EXPIRED` se para. Un 404 `DISCOVERY_NOT_FOUND` no es un error: el conector aún no ha buscado;
  - el nombre, el modelo y el host vienen de la red de la tienda y se muestran **como texto** (hijos de React, que los escapa), nunca como HTML. Un test con `renderToStaticMarkup` lo comprueba con un nombre hostil y se vio fallar una vez usando `dangerouslySetInnerHTML`;
  - una fila con `linkedPrinter` enlaza a esa impresora. Una con `acceptsPdf: false` no se puede vincular, porque sus pedidos fallarían; con `null` (desconocido) sí;
  - "Link to…" ofrece solo las impresoras de la ubicación del conector (otra daría `AGENT_IN_OTHER_LOCATION`), avisa si la elegida ya imprime en otro dispositivo y envía `PATCH …/printers/:id { agentId, ippUri: uri, deviceUuid }` (D-134). Después se vuelven a pedir las impresoras, los conectores y la búsqueda, y se avisa de que la impresora sale `Offline` hasta el siguiente heartbeat;
  - desvincular está en la página de la impresora: `PATCH { ippUri: null }`, con confirmación;
  - la página del conector sale de `GET …/agents` (la API no tiene un `GET` de uno solo), que se actualiza cada 30 s para que el botón siga al conector. También tiene "New pairing code" y "Revoke", con confirmación; el código se muestra una sola vez (D-118) y nunca entra en la caché ni en la URL.
- **Dónde:** `src/features/connectors/` (`connectors-page.tsx` para el botón de la lista, `connector-page.tsx`, `connector-rules.ts`, `discovered-device.tsx`, `use-discovery.ts`, `pairing-code-dialog.tsx`, con `connector-rules.test.ts` y `discovered-device.test.tsx`); `src/features/printers/printer-page.tsx` (desvincular).
- **Por qué:** cierra el pendiente "Pantalla del admin para buscar y vincular impresoras" de `admin.md`. El nombre de un dispositivo lo elige quien controle la red de la tienda, así que pintarlo como HTML sería un XSS en un panel que mueve dinero.
- **Alternativa descartada:** la búsqueda en la página de cada impresora. La búsqueda es del conector (ve su red), y una sola búsqueda sirve para vincular varias impresoras.
- **Si cambia el requisito:** si la API da un `GET` de un conector, `ConnectorPage` lo usaría en lugar de la lista. Otro intervalo de consulta: `DISCOVERY_POLL_MS`. Tests: `connector-rules.test.ts`, `discovered-device.test.tsx`.
- **Concepto:** **datos no confiables como texto.** Lo que llega de fuera se muestra, no se interpreta.

### D-145 · Cabeceras de seguridad del admin; fuera de la imagen Docker del backend
- **Qué:**
  - todas las páginas llevan `Content-Security-Policy: frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` y `Referrer-Policy: strict-origin-when-cross-origin`, sin `X-Powered-By`;
  - `robots: noindex`: el panel no debe salir en buscadores;
  - el admin se arranca fuera de Docker con `next dev` en el puerto 3002 (D-072, D-077), así que `.dockerignore` excluye `**/.next` y la imagen del backend no copia `apps/admin`. Las variables están en `apps/admin/.env.example`, y sin `.env` funcionan los valores locales;
  - `next-env.d.ts`, `.next/` y `*.tsbuildinfo` no se suben (`apps/admin/.gitignore`).
- **Dónde:** `apps/admin/next.config.ts`, `src/app/layout.tsx`, `.dockerignore`, `apps/admin/.gitignore`, `apps/admin/.env.example`.
- **Por qué:** desde el admin se cobra, se anula y se revocan conectores. Una web que lo cargara en un `iframe` invisible podría engañar a la persona para que haga clic (*clickjacking*).
- **Alternativa descartada:** una CSP completa (`script-src`…) desde ya. Next necesita *nonces* para sus scripts en línea; se decide al desplegar, con el dominio real (ver Pendientes).
- **Si cambia el requisito:** al desplegar en Vercel, la CSP completa y `Strict-Transport-Security` van en `next.config.ts` o en la configuración del proyecto.
- **Concepto:** **defensa en profundidad.** Cabeceras baratas que cierran ataques enteros aunque falle otra cosa.

### D-146 · Estado de una impresora: cada distintivo dice una cosa, y los motivos de la API en palabras
- **Estado:** Reemplazada por D-150 en lo de los distintivos: ahora hay una sola línea de estado. Los motivos de la API en palabras (`statusReasonsText`) siguen igual, y los de IPP más comunes ya se traducen.
- **Qué:**
  - junto al nombre de una impresora, en su página y en la lista, van dos distintivos: su estado (`Online`, `Offline`, `Error`) y si acepta pedidos. El segundo dice qué arreglar primero (`Disabled`, `Not linked to a device`) o, si lo que falla es el estado, solo `Not taking orders`, sin repetir `Offline` (`notTakingOrdersReason`);
  - `statusReasons` mezcla motivos que pone la propia API con los `printer-state-reasons` de IPP que manda la impresora. Los de la API se explican con palabras: `link-changed` (D-134), `agent-silent` (D-092) y `agent-revoked` (D-118); `not-linked` (D-131) no añade nada porque la página ya lo dice. Los de IPP (`media-empty`, `toner-low`…) se muestran tal cual, tras "Reported by the printer:". `none` es "ningún motivo" en IPP y no se muestra (`statusReasonsText`).
- **Dónde:** `apps/admin/src/features/printers/printer-rules.ts` (con `printer-rules.test.ts`), `printer-page.tsx` y `printers-page.tsx`.
- **Por qué:** al probar las pantallas con el conector simulado, la cabecera decía "Offline" dos veces y "Reported by the printer: agent-silent", que culpa a la impresora de algo que es del PC de la tienda.
- **Alternativa descartada:** traducir también los motivos de IPP. Son decenas, cada fabricante añade los suyos y la tienda los busca tal cual en el manual de su impresora.
- **Si cambia el requisito:** un motivo nuevo de la API se añade a `API_STATUS_REASON_TEXT`; si no, saldrá como si lo mandara la impresora. Si el contrato separa los motivos de la API de los de IPP, `statusReasonsText` deja de mezclarlos. Tests: `printer-rules.test.ts`.
- **Concepto:** **un dato, un sitio.** Si dos distintivos dicen lo mismo, el segundo no informa y esconde lo que de verdad falta.

### D-149 · Diseño del admin «Papel y tinta»: secciones planas, estado en una línea y un diálogo por cambio
- **Estado:** Reemplazada por D-152 en el menú: Locations y Printers son ahora dos pestañas. Por D-154 en la marca: el avión va sin cuadro y se dibuja en `BrandPlane`. Y por D-157 en el estado de impresoras y conectores: un icono por significado en lugar del punto, que se queda para los registros. Lo demás sigue igual.
- **Qué:**
  - **decisión del fundador (10 dic 2026):** se aplica al piloto la propuesta de diseño «Papel y tinta» (lienzo v2, sin cajas);
  - **sin tarjetas con contorno.** Cada pantalla es una hoja con secciones planas (`Section`): título, una línea y sus acciones a la derecha. Separan líneas finas (`DetailList`, tablas a todo el ancho). Solo lo que de verdad es papel lleva sombra (`paper-sheet`: la pegatina del QR y las hojas de precios). Se borran `card.tsx`, `alert.tsx`, `status-badges.tsx` y `step-section.tsx`;
  - **el estado de cada cosa es un punto de color y una palabra**, con una línea debajo que dice qué pasa (`StatusDot`, `StatusText`, tonos de `lib/tone.ts`). Un error es una línea roja con su acción, no un recuadro (`ErrorLine`, `ErrorAlert`);
  - **cada cambio, en un diálogo** sobre la página. Lo que no se puede deshacer pide confirmación, y si deja cosas atrás (un conector emparejado, una ubicación) hay que escribir su nombre (`ConfirmDialog` con `requireText`). Las fichas llevan migas de pan (`Breadcrumbs`);
  - **menú:** Overview, History, Locations & printers, Connectors y Company profile. History aparece desde el primer día aunque la API aún no liste pedidos: dice qué llegará y dónde están hoy los pedidos;
  - **Overview** (D-140): tres cifras (lo que te necesita, impresoras listas, conectores en línea), los pedidos cuyo dinero espera una decisión y el estado de cada impresora. La decisión (D-113) se confirma en la misma fila: el botón se convierte en la pregunta, con el importe y si se puede deshacer (`OrderDecision`). El dinero nunca se mueve con un solo clic;
  - **Company profile:** una fila por dato (nombre de la tienda, email de avisos, plan, ubicaciones y tu acceso). Cada dato se edita en un diálogo que envía solo ese campo (`ShopPatchBody`). A la derecha, un teléfono muestra el nombre tal como lo ve el cliente al escanear el QR;
  - **dibujos propios** en SVG y CSS (`components/art/`): impresoras por marca, el conector, el teléfono del cliente y el recorrido de un pedido. Siguen los tokens de color. No hay imágenes ni fuentes externas: la letra es la del sistema (`--font-sans`).
- **Dónde:**
  - `src/app/globals.css`: tokens, `paper-sheet` y animaciones;
  - `src/components/app/`: `section.tsx`, `detail-list.tsx`, `status-dot.tsx`, `breadcrumbs.tsx`, `page-header.tsx`, `copy-button.tsx`, `error-alert.tsx`, `confirm-dialog.tsx`, `centered-panel.tsx`;
  - `src/components/art/`, `src/features/attention/overview-page.tsx`, `src/features/orders/order-decision.tsx`, `src/features/history/` y `src/features/settings/settings-page.tsx`.
- **Por qué:**
  - el panel anterior metía cada bloque en una tarjeta con borde, a veces una dentro de otra. Las páginas obligaban a bajar mucho, y las tablas no usaban el ancho;
  - dos distintivos por fila repetían lo mismo (D-146);
  - la tienda cambia sus datos pocas veces: un diálogo por cambio deja la página limpia el resto del tiempo.
- **Objetivo:** cada pantalla se entiende de un vistazo, con poco scroll. Lo que pide atención destaca por su color, no por una caja.
- **Alternativa descartada:**
  - **las tarjetas de shadcn con otra paleta:** el problema era la estructura (cajas dentro de cajas), no el color.
- **Si cambia el requisito:**
  - la marca definitiva sigue abierta en Pendientes. Se cambia en los tokens de `globals.css` y en `BrandMark`;
  - las ilustraciones generadas con Meshy siguen abiertas en Pendientes. Si el fundador las aprueba, sustituyen a los dibujos de `src/components/art/`, que hoy son SVG propios;
  - una pantalla nueva se arma con `Section`, `DetailList` y `StatusText`. No se vuelve a `Card`, que ya no existe;
  - tests: `gauge.test.ts`, `format.test.ts` y los de cada `*-rules.ts`.
- **Concepto:** **la jerarquía la da la estructura, no el adorno.** Una hoja con títulos, líneas y estados claros se lee mejor que muchas cajas iguales.

### D-150 · Impresoras: «lista» solo con precios, encender y apagar con deshacer, y añadirlas desde la red
- **Estado:** Reemplazada por D-152 en la lista (ya no se agrupa por ubicación ni lleva menú: cada fila tiene todas sus acciones) y por D-153 en cómo se añade y se vincula una impresora (cuatro maneras y los pasos siguientes en el mismo diálogo; `device-picker.tsx` ya no existe). La regla de estado, el interruptor y la ficha siguen igual. Y por D-156 en los motivos que el panel no conoce: salen como código, y solo si lo parecen.
- **Qué:**
  - **una sola regla de estado** para todo el panel (`printerReadiness`). Una impresora puede estar apagada, sin vincular, con un problema, sin conexión, sin precios o lista. Solo `Ready` cuenta como lista para los clientes: encendida, vinculada, en línea y con al menos un precio. Sustituye a los dos distintivos de D-146;
  - **los motivos, en palabras.** Los de la API siguen como en D-146 (`statusReasonsText`). Los de IPP más comunes también se traducen ahora (`lib/ipp-reasons.ts`: "The printer says: out of paper."). Uno que no está en la lista se muestra tal cual;
  - **un solo interruptor** para encender y apagar (`PATCH enabled`, D-131), igual en la lista, en la ficha y en la página de prueba (`usePrinterPower`):
    - apagar pide confirmación y deja deshacer;
    - encender dice si ya acepta pedidos o qué le falta, con un atajo a los precios. Solo lo cambia el `OWNER` (D-115);
  - **añadir una impresora:**
    - se elige la ubicación. Si su conector está en línea, se elige uno de los dispositivos que encuentra, y la impresora se crea ya vinculada (D-134);
    - si no, se añade a mano y se vincula después desde su ficha ("Link to a printer");
    - en la búsqueda del conector, "Add printer" está junto a "Link to…" (D-151). Una impresora nueva empieza sin precios;
  - **lista de impresoras:** agrupada por ubicación, con filtros (todas, listas, a revisar, apagadas) y búsqueda por nombre o modelo. Cada fila tiene su interruptor y un menú con el resto de acciones;
  - **en la ficha:**
    - los precios se dibujan sobre el papel al que corresponden (`PriceSheets`);
    - la ficha y los precios se editan en diálogos;
    - la pegatina del QR se abre en un diálogo para descargarla en PNG o imprimirla (`qr-sticker.tsx`, antes `qr-card.tsx`, D-143), y reemitirla pide confirmación;
    - la página de prueba también va en un diálogo, con el mismo flujo de D-148.
- **Dónde:** `src/features/printers/`:
  - `printer-rules.ts`, `printer-power.tsx`, `add-printer-dialog.tsx`, `device-picker.tsx`, `link-printer-dialog.tsx`, `edit-printer-dialog.tsx`;
  - `prices-dialog.tsx`, `price-sheets.tsx`, `qr-sticker.tsx`, `test-page.ts`, `test-page-dialog.tsx`, `printers-page.tsx`, `printer-page.tsx`;
  - también `src/lib/ipp-reasons.ts`.
- **Por qué:**
  - `Online` no basta: sin precios el checkout no tiene qué cobrar, y la tienda creía que la impresora ya vendía;
  - apagar una impresora por error deja a los clientes del QR sin poder pedir: deshacer es más rápido que volver a buscarla;
  - añadir y vincular eran dos pasos en dos páginas cuando el conector ya había visto el dispositivo.
- **Objetivo:** que "lista" signifique lo mismo en la portada, en la lista y en la ficha, y que poner una impresora a vender sea un solo diálogo.
- **Alternativa descartada:**
  - **desactivar el interruptor mientras falte algo:** el dueño quiere encender o apagar sin condiciones, y el estado ya explica qué falta;
  - **traducir todos los motivos de IPP:** son decenas, y cada fabricante añade los suyos (D-146). Se traducen los que la tienda ve a diario.
- **Si cambia el requisito:**
  - una condición nueva de "lista" va en `printerReadiness`, y con ella cambian la portada, los filtros y la ficha;
  - un motivo de IPP nuevo va en `IPP_REASON_TEXT`;
  - tests: `printer-rules.test.ts`, `ipp-reasons.test.ts`, `test-page.test.ts`.
- **Concepto:** **una regla, un sitio.** Si cada pantalla decidiera por su cuenta qué es "lista", tarde o temprano dirían cosas distintas.

### D-151 · Conectores y ubicaciones: un código nuevo solo pregunta si corta algo, y revocar pide el nombre
- **Estado:** Reemplazada por D-152 en dónde están las ubicaciones: tienen su pestaña, Locations, y sus ficheros pasan a `src/features/locations/`. Y por D-155 en cómo se borra: los borrados que el contrato aún no tiene pasan por `pending-delete.ts`, que mira primero si el contrato tiene la ruta. Lo demás sigue igual.
- **Qué:**
  - **lista de conectores:**
    - es una tabla con el estado de cada uno: "Seen 3 minutes ago", o hasta qué hora vale su código;
    - muestra también sus impresoras, su versión y un solo paso siguiente: "Find printers" si está en línea, "New code" si espera o su código caducó, y "Open" en los demás casos;
    - los revocados van al final;
  - **"Download"** ofrece los instaladores de Windows y de Linux, servidos por el propio admin desde `public/downloads`. Las rutas están en un solo sitio (`downloads.ts`);
  - **la guía de cinco pasos** sale en la página mientras una ubicación se está configurando (sin conectores, o con uno esperando). Si no, se abre con "How it works";
  - **el código de emparejamiento** se muestra una sola vez (D-091, D-118):
    - aparece en ocho fichas, con cuenta atrás;
    - mientras está en pantalla, la lista se consulta cada 5 s, y la ventana dice "paired" en cuanto el PC lo usa;
    - si caduca, la ventana ofrece otro;
    - al pedir uno nuevo, la lista se corrige en el acto (`withNewCode`), para que nada lea un `PAIRED` anterior;
  - **un código nuevo solo pregunta antes si corta algo** (`newCodeWarning`):
    - si el conector está emparejado, el PC deja de funcionar al instante, así que la pregunta va en rojo;
    - si el código actual aún vale, deja de valer;
    - si el último ya caducó, se pide sin preguntar;
  - **revocar** dice antes qué pasa con sus impresoras y sus pedidos (`revokeConsequences`). Si estaba emparejado, hay que escribir su nombre;
  - **la búsqueda de impresoras** pasa a `printer-search.tsx` con la lógica de D-144. Solo aparece con el conector emparejado, y añade "Add printer" (D-150). El enlace a los ajustes de la impresora se valida en `printerSettingsUrl`, ahora con tests;
  - **ubicaciones** (en Locations & printers):
    - la zona horaria se elige de una lista de EE. UU. (`US_TIME_ZONES`). Si una ubicación tiene otra zona, se conserva en la lista;
    - cada ubicación se resume en una línea (`locationLine`);
  - **borrar una ubicación** (piloto, lo pidió el fundador):
    - el diálogo pide escribir el nombre y llama a `DELETE …/locations/:id` con un `fetch` directo, porque el contrato aún no tiene esa ruta;
    - mientras la API conteste 404 o 405, dice que llegará pronto;
    - es la única llamada fuera del cliente tipado (D-136).
- **Dónde:**
  - `src/features/connectors/`: `connectors-page.tsx`, `connector-page.tsx`, `pairing-code-dialog.tsx`, `add-connector-dialog.tsx`, `download-menu.tsx`, `downloads.ts`, `setup-guide.tsx`, `printer-search.tsx`, `connector-rules.ts`, `use-agents.ts`;
  - `src/features/settings/location-dialog.tsx`, `location-text.ts`;
  - `src/lib/time-zones.ts`.
- **Por qué:**
  - pedir un código nuevo para un conector cuyo código ya caducó no corta nada, y preguntar ahí solo entrena a pulsar "sí" sin leer;
  - un conector emparejado sí deja impresoras y pedidos atrás: escribir su nombre evita revocar el que no era;
  - escribir una zona IANA a mano fallaba por una letra.
- **Objetivo:** que emparejar sea un camino sin dudas (descargar, código, "paired") y que solo pregunten las acciones que pierden algo.
- **Alternativa descartada:**
  - **preguntar siempre, como antes:** la pregunta deja de leerse justo cuando importa;
  - **esconder "Delete" hasta que exista la ruta:** el fundador lo quiere ya en el panel, y la petición al tech lead lo describe así.
- **Si cambia el requisito:**
  - cuando el contrato tenga `deleteLocation`, `DeleteLocationDialog` pasa a `api('deleteLocation')` y a sus códigos de error;
  - si la API cambia la vida del código (`PAIRING_CODE_TTL_MINUTES`), se cambia `PAIRING_CODE_MINUTES`: solo afecta a los textos, porque la cuenta atrás lee `expiresAt`;
  - tests: `connector-rules.test.ts`, `time-zones.test.ts`, `location-text.test.ts`.
- **Concepto:** **preguntar solo cuando algo se pierde.** Una confirmación que aparece siempre deja de leerse.

### D-152 · Locations y Printers en dos pestañas, y cada impresora con todas sus opciones a la vista
- **Qué:**
  - **decisión del fundador (10 dic 2026):** ubicaciones e impresoras van en dos pestañas separadas, y en la de impresoras están todas las opciones. El menú queda así: Overview, History, Locations, Printers, Connectors y Company profile;
  - **Locations** (`/locations`): una sección plana por ubicación con:
    - su dirección y su zona horaria (`locationLine`);
    - su conector y lo único que le falta, resuelto ahí (`LocationConnector`): si no hay, la descarga y "Set up connector"; si espera o su código caducó, "Get pairing code"; si está apagado, lo dice;
    - sus impresoras con su estado;
    - las ubicaciones se crean, se editan y se borran aquí, y "Add printer" de cada sección abre el diálogo con esa ubicación elegida. Un enlace a una ubicación (`locationPath`) baja a su sección;
  - **Printers** (`/printers`): una tabla plana con todas las impresoras, ordenadas por ubicación:
    - filtros por estado (con sus cuentas, sobre la ubicación elegida), por ubicación (si hay más de una) y búsqueda;
    - cada fila lo tiene todo a la vista, sin menú: estado, dónde imprime ("Link it" o "Change"), precios (se editan al pulsarlos), el interruptor, la página de prueba, la pegatina QR (descargar, imprimir y "Reissue…") y "Edit". Desvincular está en "Change" y en la ficha;
  - **ninguna opción se ha quitado:** las que antes estaban en menús o solo en la ficha se ven ahora en la fila;
  - las migas de la ficha son "Printers › nombre". La ubicación de una impresora o de un conector enlaza a su sección, y "Manage" de Company profile lleva a Locations.
- **Dónde:**
  - `src/app/shops/[tenantId]/locations/page.tsx`, `src/lib/routes.ts` (`locationsPath`, `locationPath`) y `src/features/shops/shop-shell.tsx`;
  - `src/features/locations/`: `locations-page.tsx`, y `use-locations.ts`, `location-dialog.tsx`, `location-text.ts` y `location-errors.ts`, que vienen de `src/features/settings/`;
  - `src/features/printers/`: `printers-page.tsx`, `price-cell.tsx`, `printer-page.tsx` y `qr-sticker.tsx` (`onReissue`);
  - `src/features/connectors/location-connector.tsx`.
- **Por qué:**
  - la tienda piensa en dos cosas distintas: dónde está (dirección, impuestos, el PC con el conector) y qué imprime. Juntas en una página agrupada, había que bajar mucho, y las impresoras de las últimas ubicaciones no se veían;
  - el menú «…» de cada fila escondía la mitad de las acciones: el fundador echó en falta opciones que seguían ahí.
- **Objetivo:** cada impresora se gestiona desde su fila, sin buscar, y cada ubicación dice de un vistazo si su conector está listo.
- **Alternativa descartada:**
  - **la página agrupada con dos pestañas dentro:** seguía mezclando dos cosas en una URL y en una cabecera;
  - **un menú «…» por fila:** cabe más, pero esconde justo lo que la tienda busca.
- **Si cambia el requisito:**
  - una acción nueva de impresora va como icono en `PrinterRow`, con su nombre al pasar el ratón, o en la ficha si se usa poco;
  - con una sola ubicación, la columna Location no se muestra;
  - tests: `connector-rules.test.ts` (`emptyLocationHint`), `printer-rules.test.ts` y `location-text.test.ts`.
- **Concepto:** **lo que se usa, a la vista.** Un menú ahorra sitio a costa de que la tienda no sepa que la opción existe.

### D-153 · Añadir y vincular una impresora de cuatro maneras, comprobada por el conector y sin cabos sueltos
- **Qué:**
  - **cuatro maneras** de decir qué impresora real imprime los pedidos (`PrinterFinder`). Son las mismas al añadir y, sin la última, al vincular o al cambiar el vínculo:
    1. **Search network:** el conector busca en su red (D-132) y se elige una;
    2. **By IP:** la dirección IP o el nombre, y el puerto si no es 631. El conector la sondea (PROTOCOL.md §8: prueba `/ipp/print` y después `/ipp`). Si contesta una sola impresora que se puede vincular, queda elegida;
    3. **Full address:** IPP o IPPS, la dirección, el puerto (631) y la ruta (`/ipp/print`), con la dirección completa a la vista. El conector la comprueba antes de guardar, y la impresora se vincula con el uuid del dispositivo;
    4. **Link later:** se añade con su nombre, su marca y su modelo, sin vincular (D-131);
  - **sin comprobar, solo con el conector fuera de línea.** Si la ubicación tiene conector pero no está en línea (PC apagado, o conector sin emparejar), la dirección completa se puede guardar tal cual, sin uuid (D-130), con un aviso: con una dirección mal escrita, los pedidos van a otra impresora o a ninguna. Con el conector en línea, una dirección que no contesta no se guarda;
  - **cada diálogo ve solo su búsqueda.** El conector guarda solo la última (D-133); `useStartedSearch` muestra únicamente la que pidió ese diálogo. Lo escrito en un modo de dirección pasa al otro;
  - **sin cabos sueltos y sin salir del diálogo:**
    - sin ubicaciones, se crea una ahí ("New location");
    - sin conector, se descarga, se le pone nombre y se saca su código ahí (`LocationConnector`, `AddConnectorDialog` con la ubicación fija). Al emparejarse, "Continue" vuelve al diálogo, que lo ve en línea en unos segundos;
    - con el PC apagado, lo dice y abre la dirección completa;
    - una impresora sin PDF dice por qué no se puede elegir y cómo activarlo (`NoPdfHelp`);
    - una ya añadida dice con qué nombre;
  - **el modo inicial** depende del conector: buscar si está en línea, la dirección completa si existe pero no lo está, y "Link later" si no hay. Los modos que no se pueden usar se ven apagados, y la línea del conector explica por qué (`connectorHelp`);
  - **los pasos siguientes, en el mismo diálogo** (`PrinterNextSteps`): vincular (si se dejó para después), precios, página de prueba y pegatina QR, numerados. El que toca destaca (`nextSetupStep`). Recién vinculada, "Offline" se explica como una espera de un minuto, no como una avería (`waitingForFirstReport`).
- **Dónde:**
  - `src/features/printers/`: `printer-finder.tsx` (sustituye a `device-picker.tsx`), `find-printer-rules.ts`, `printer-address.ts`, `add-printer-dialog.tsx`, `link-printer-dialog.tsx` (`UnlinkPrinterDialog`), `printer-next-steps.tsx`, `printer-rules.ts` (`typedPrinter`, `nextSetupStep`, `waitingForFirstReport`) y `use-printers.ts`;
  - `src/features/connectors/`: `location-connector.tsx`, `no-pdf-help.tsx`, `use-discovery.ts` (`useStartedSearch`), `connector-rules.ts` (`connectorHelp`), `add-connector-dialog.tsx`, `pairing-code-dialog.tsx` (`afterPairing`) y `download-menu.tsx`.
- **Por qué:**
  - el fundador pidió añadir impresoras por IPP, por IP, por IP escrita a mano y por puerto, sin dejar puntos sueltos para emparejar una impresora en un local;
  - la búsqueda de red no encuentra las impresoras que no se anuncian (otra subred, anuncios apagados), y la tienda sí sabe su IP;
  - antes, sin conector en línea solo cabía añadirla sin vincular, y había que ir a Connectors para configurarlo.
- **Objetivo:** que una tienda deje una impresora vendiendo desde un solo diálogo, sepa o no su dirección, y que nada se guarde mal sin avisar.
- **Alternativa descartada:**
  - **impresoras por el puerto 9100 (RAW), por LPD o por colas de Windows y CUPS:** el contrato (`ippUri`, `ProbeTarget`) y el protocolo del conector solo aceptan `ipp://` e `ipps://` (PROTOCOL.md §8). Es un cambio de protocolo y de contrato que decide el tech lead: queda en Pendientes;
  - **guardar sin comprobar también con el conector en línea:** si el conector puede comprobarla y no contesta, guardarla deja una impresora que no imprime;
  - **mostrar la última búsqueda del conector, la pidiera quien la pidiera:** otra pantalla u otro modo pudo pedirla, y la lista no correspondería a lo que se ve.
- **Si cambia el requisito:**
  - si el protocolo acepta otros esquemas, se añaden a `IPP_SCHEMES` y a `buildIppUri`, y manda el contrato;
  - un modo nuevo va en `FINDER_MODES`, `finderModeBlocker` y `MODE_TEXT`;
  - tests: `printer-address.test.ts`, `find-printer-rules.test.ts`, `printer-rules.test.ts` y `connector-rules.test.ts`.
- **Concepto:** **comprobar antes de guardar, y decir el riesgo cuando no se puede.** Una dirección que nadie comprobó es una apuesta: si la tienda la elige, que sea sabiendo lo que se juega.

### D-154 · El logo y los iconos, sin nada que los encierre
- **Qué:**
  - **decisión del fundador (10 dic 2026):** el logo deja el cuadrado turquesa que lo rodeaba. Queda el avión de papel solo, turquesa y con su pliegue azul oscuro. Es el mismo junto al nombre, en el menú (fondo azul oscuro) y en las pantallas centradas (entrar, elegir tienda y errores, sobre blanco), y en el dibujo del recorrido de un pedido de la guía de Connectors, que lo tenía dentro de un círculo turquesa;
  - el avión se dibuja en un solo sitio (`BrandPlane`), con los colores de los tokens (`--sidebar-primary` y `--sidebar-primary-foreground`), no con valores fijos;
  - por la misma razón, los iconos decorativos pierden su círculo de fondo: el pin de cada ubicación y los iconos de las pantallas vacías de Locations y Printers;
  - conservan su forma los elementos en los que la forma informa: el número de cada paso, en su círculo (en los pasos de una impresora, el círculo se pone verde con una marca al completarse), las casillas del código de emparejamiento (un carácter en cada una, para copiarlo sin errores) y la inicial del usuario.
- **Dónde:** `src/components/art/glyphs.tsx` (`BrandPlane` y `BrandMark`, que usan `shop-shell.tsx` y `centered-panel.tsx`), `src/components/art/scenes.tsx` (`MarkGlyph`, en `OrderFlow`), `src/features/locations/locations-page.tsx` y `src/features/printers/printers-page.tsx` (`Empty`).
- **Por qué:** D-149 quitó las cajas de las secciones y de los estados, pero el logo seguía dentro de un cuadro en todas las pantallas y dentro de un círculo en la guía. El fundador no quiere nada encerrado.
- **Objetivo:** que ninguna pantalla encierre un adorno en una caja. La identidad la dan la forma y el color del avión.
- **Alternativa descartada:**
  - **un cuadro más claro o con un borde fino:** sigue siendo una caja.
- **Si cambia el requisito:**
  - la marca definitiva sigue en Pendientes. Un logo nuevo solo cambia `BrandPlane`;
  - si algún día se añade un icono para la pantalla de inicio del móvil, ese sí necesita fondo, porque el sistema lo recorta en un cuadrado. Hoy el admin no tiene ninguno.
- **Concepto:** **la marca, sin marco.** Un logo que se reconoce por su forma no necesita un recuadro que lo sostenga.

### D-155 · Borrar a la vista, y lo que dice la impresora, en la prueba y en el pedido
- **Estado:** Afinada por D-156: lo que manda la impresora y el panel no conoce sale como código, y solo si lo parece; y borrar cierra la sesión con un 401. Y por D-157: en la prueba, lo que reporta la impresora sale en lista, con un icono por pieza. Lo demás sigue igual.
- **Qué:**
  - **decisión del fundador (10 dic 2026):** borrar impresoras, ubicaciones y conectores con un botón a la vista, y usar los estados de la impresora en todo el panel;
  - **ubicaciones:** "Delete" en la cabecera de cada ubicación, primero y en gris, rojo al pasar el ratón, lejos de "Add printer". Sigue también al pie del formulario de editar. Pide escribir el nombre;
  - **impresoras:**
    - una papelera al final de cada fila de Printers, roja solo al pasar el ratón, y "Delete printer…" en el menú de la página de la impresora. Tras borrarla, esa página vuelve a Printers;
    - pide escribir el nombre y dice antes lo que pasa: la pegatina deja de funcionar, el conector deja de mandarle pedidos y los pedidos pasados siguen en History;
  - **conectores:** quitar un conector es revocarlo (D-118), la única forma que tiene la API. El botón de revocar sale también al final de cada fila de Connectors, no solo en el menú de su página, con la misma confirmación (`RevokeConnectorDialog`). Un conector revocado sigue en la lista, al final y marcado "Revoked";
  - **las rutas que faltan:** el core no tiene `DELETE` de ubicaciones ni de impresoras (pedidas al tech lead). Los dos borrados pasan por un solo sitio, `pending-delete.ts`, fuera del contrato a propósito:
    - mientras el contrato no tenga la ruta (`contractHasDelete`), el diálogo lo dice al abrirse ("todavía no está disponible") y explica lo que hará, sin llamar a la API. La API solo deja al navegador usar los métodos del contrato (CORS, D-124), así que el navegador bloquearía la llamada;
    - cuando el contrato la tenga, el botón llama sin más cambios. Un 404 `NOT_FOUND` o un 405 (una API desplegada antes que su contrato) dice "todavía no está disponible", y un 404 con el código propio de la ruta (`LOCATION_NOT_FOUND`, `PRINTER_NOT_FOUND`), que ya estaba borrada. Un 409 dice qué la usa todavía y qué hacer primero, y un 403, que solo puede el dueño;
  - **los estados que ya llegan:**
    - la prueba dice antes de imprimir lo que informa una impresora que puede imprimir ("The printer says: toner is low"). Si algo la bloquea, dice qué: "out of paper", o que el PC del conector no responde;
    - si la prueba no sale, dice por qué con las palabras de la página del pedido (`orderProblem`): qué dijo la impresora y cuántas caras salieron. Lo lee del pedido en la vista del admin (`getAdminOrder`);
    - la página del pedido muestra en palabras el error de cada intento, con el código de la impresora debajo para quien la repare.
- **Dónde:**
  - `src/lib/api/pending-delete.ts` y `src/components/app/pending-delete-dialog.tsx`;
  - `src/features/locations/`: `location-dialog.tsx`, `locations-page.tsx`;
  - `src/features/printers/`: `delete-printer-dialog.tsx`, `printers-page.tsx`, `printer-page.tsx`, `printer-rules.ts`, `test-page.ts`, `test-page-dialog.tsx`;
  - `src/features/connectors/`: `revoke-connector-dialog.tsx`, `connector-page.tsx`, `connectors-page.tsx`;
  - `src/features/orders/order-page.tsx`.
- **Por qué:**
  - borrar una ubicación estaba al pie del formulario de editar, y una impresora no se podía borrar;
  - el borrado de ubicaciones de D-151 nunca llegaba a la API: el navegador cortaba el `DELETE` (CORS) y el panel respondía que la ubicación aún tenía impresoras o conectores. Se vio en la demo;
  - los avisos de la impresora solo se veían en la columna de estado. En la prueba, donde el dueño comprueba si la impresora funciona, no salían, y un fallo mostraba el estado interno del pedido ("NEEDS_ATTENTION").
- **Objetivo:** que el dueño quite lo que sobra desde donde lo ve, sin borrar nada por un clic de más, y que sepa por qué una impresora no imprime sin llamar a nadie.
- **Alternativa descartada:**
  - **borrar desde un menú "…" en la lista:** el fundador lo quiere a la vista;
  - **un `fetch` en cada diálogo de borrar:** repetía en dos sitios la excepción al cliente tipado (D-136);
  - **mostrar ya los niveles de tóner, tinta y papel:** el protocolo no los manda (`PrinterState` solo trae el estado y los avisos). Se piden al tech lead, con dónde los usaría el panel: la lista, la página de la impresora, Overview, la prueba, al añadir una impresora y History.
- **Si cambia el requisito:**
  - cuando el contrato tenga `deleteLocation` y `deletePrinter`, el botón empieza a llamar solo, y un test de `pending-delete.test.ts` falla para recordar el paso siguiente: llevar cada borrado a `api()` y a sus códigos de error. Cuando no quede ninguno, el archivo se borra;
  - si se decide que un conector revocado desaparezca de la lista, basta con filtrarlo en `connectorsForList`.
- **Concepto:** **quitar sin miedo, entender sin preguntar.** Borrar está a la vista, pero pide el nombre. Lo que la impresora dice llega en palabras allí donde se mira.

### D-156 · Lo que manda la impresora se enseña como código, nunca con la voz del panel; y borrar cierra la sesión con un 401
- **Qué:**
  - **revisión de seguridad automática (11 dic 2026)** de lo subido con D-155. De sus dos avisos, uno tenía razón entera y otro a medias;
  - **los textos de la impresora:** los `statusReasons` de una impresora y el `errorCode` de un trabajo llegan del conector como texto libre (`messages.ts`: `z.string()`, sin formato ni largo), y la API los guarda tal cual. Un motivo que el panel no conocía entraba en sus propias frases ("The printer says: … Fix it and try again."). React lo escapa, así que no se puede inyectar código. Pero quien tuviera el token de un conector, o un aparato de la red de la tienda si el conector deja pasar el texto, podía hacer que el panel dijera cualquier cosa con su voz, como un teléfono de soporte falso. Ahora (`lib/ipp-reasons.ts`):
    - los motivos comunes siguen en palabras, cada uno una sola vez;
    - uno que el panel no conoce va después, nombrado como código ("The printer sends a code PrintGlider doesn't recognize: spool-area-full."), para que la tienda lo busque en el manual (D-146). Se nombran tres como mucho y el resto se cuenta;
    - solo se repite lo que parece un código (`printableCode`): letras, cifras, `.`, `_` y `-`, empezando por letra y hasta 64 caracteres, como las palabras clave de IPP (RFC 8011 §5.1.4) y los códigos del conector. Lo demás no se repite: "The printer sends something PrintGlider can't read.";
    - en la página del pedido, el código bajo las palabras sale solo si parece un código y las palabras no lo nombran ya (`jobErrorCode`);
  - **borrar** (`pending-delete.ts`):
    - un 401 cierra la sesión, como en el cliente tipado (`onUnauthorized`), y avisa con el texto común ("Your session has ended. Sign in again.");
    - un 404 sin el código del core (`NOT_FOUND`) ni el de la ruta ya no se lee como «todavía no está disponible». Puede no venir del core (un proxy), así que se trata como cualquier otro rechazo;
    - el resto del aviso no se adopta. El 404 `NOT_FOUND` es la respuesta del core a una ruta que no tiene (`api-error.filter.ts`), y no hace falta mirar la cabecera `Allow`. Tampoco había un fallo «abierto»: ninguna respuesta da por borrado lo que no se borró, y hoy la llamada ni se hace (D-155).
- **Dónde:**
  - `src/lib/ipp-reasons.ts`, `src/features/orders/resolution.ts` y `order-page.tsx`;
  - `src/lib/api/pending-delete.ts` y `src/components/app/pending-delete-dialog.tsx`;
  - tests: `ipp-reasons.test.ts`, `printer-rules.test.ts`, `resolution.test.ts` y `pending-delete.test.ts`.
- **Por qué:** el dueño actúa según lo que lee en el panel. Un texto que llega de fuera no puede hablar con la voz de PrintGlider.
- **Objetivo:** que el panel diga solo lo que dice el panel, y que lo que manda la impresora se vea como lo que es: su código.
- **Alternativa descartada:**
  - **no enseñar nunca un código desconocido:** la tienda lo busca tal cual en el manual de su impresora (D-146);
  - **filtrar solo en el panel:** la autoridad es la API, que es quien guarda esos textos. Se pide al tech lead que los valide al recibirlos; el panel se defiende igual.
- **Si cambia el requisito:**
  - si la API valida esos textos, `printableCode` queda como segunda barrera;
  - el mensaje libre de la impresora que se pide (`message`, D-155) se enseñará como cita suya, con largo máximo y sin caracteres de control, nunca dentro de una frase del panel.
- **Concepto:** **la voz del panel es solo suya.** Lo que llega de fuera se enseña como dato.

### D-157 · Un icono por significado: estados de impresoras y conectores, y lo que reporta la impresora, con un solo sistema
- **Qué:**
  - **decisión del fundador (11 dic 2026):** dibujar los estados y avisos de las impresoras, cada uno con su icono, con coherencia y buenas prácticas, y con el estilo y los iconos definidos una sola vez para reutilizarlos. El sistema está en el lienzo de diseño del piloto, en la hoja «Status and icons», y el código lo sigue uno a uno;
  - **la fórmula:** el icono dice qué pasa o de qué pieza se trata; el color, cuánto urge (el tono de `lib/tone.ts`); la palabra, exactamente qué; y la línea de debajo, por qué o qué hacer. El color nunca va solo: siempre hay una palabra al lado;
  - **el color de cada tono**, con contraste de 4,5:1 o más sobre blanco, como el texto: `ok` en `text-success`, `warn` en `text-warning-foreground`, `bad` en `text-destructive` e `idle` en `text-muted-foreground`;
  - **iconos sueltos**, sin nada detrás (D-154): los de Lucide, el set del panel, a 16 px y con trazo 2;
  - **un significado, un icono:**
    - estados de una impresora: Off `power-off`, Not linked `unlink`, Has a problem `triangle-alert`, Offline `unplug`, Needs prices `tag`, Ready `check`;
    - estados de un conector: Online `plug`, Offline `unplug`, Waiting to pair `hourglass`, Code expired `timer-off`, Revoked `ban`. Una ubicación sin conector lleva `minus`, la raya de una celda vacía;
    - lo que reporta la impresora, un icono por pieza: papel `file` (sin papel, poco papel, atasco), tóner y tinta `droplet`, puertas y tapas `door-open`, bandejas `inbox`, en pausa `pause` y trabajo detenido `x`. Un código que el panel no conoce lleva `hash` y sale en monoespaciada (D-156); un texto que no parece código, `question-mark`;
    - desconectado es siempre `unplug`, y esperar, siempre `hourglass`: en una impresora, en un conector y en los motivos de la API (`agent-silent`, `link-changed`);
    - un estado lleva el icono del botón que lo causa: Unlink da Not linked, Revoke da Revoked y el botón de precios da Needs prices;
  - **los puntos se quedan para los registros:** pedidos, pagos, intentos de impresión, la tienda y la búsqueda de impresoras. Avanzan por pasos y no hay nada que arreglar en un aparato;
  - **la luz que late:** el latido del punto de «conectado ahora» pasa a la luz del dibujo del aparato (`live` en `PrinterGlyph` y `ConnectorGlyph`). Es un anillo de su color que crece y se apaga, en Overview, en la cabecera de la impresora y del conector, y en la lista de conectores. Las tablas de impresoras no laten, para que una lista larga no parpadee. Con movimiento reducido, el anillo no se mueve y queda oculto bajo la luz;
  - **lo que reporta la impresora, en lista:**
    - donde hay sitio (la página de la impresora y la prueba), cada motivo va en su línea, con su icono y su tono (`printerReports`). Primero van los de la API, que explican el estado, y después los de la impresora, el más urgente primero;
    - la frase de una línea (`statusReasonsText`) se queda en las tablas y en Overview, y también pone primero lo más urgente;
    - en la página de la impresora, la línea bajo el estado se omite cuando solo repetiría la lista (`detailFromReasons`);
  - **en la prueba:** "It can print, but the printer reports:" y la lista (`testPageReports`, que sustituye a `testPageWarning`).
- **Dónde:**
  - `src/lib/glyph.ts` (los nombres), `src/components/app/status-icon.tsx` (`GLYPH_ICON`, `StatusIcon` y `StatusText`, que sale de `status-dot.tsx`), `src/lib/tone.ts` (`TONE_URGENCY`) y `src/lib/ipp-reasons.ts` (`printerReasonReports`);
  - `src/features/printers/`: `printer-rules.ts` (`glyph`, `detailFromReasons`, `printerReports` y `testPageReports`), `printer-reports.tsx`, `printer-page.tsx`, `printers-page.tsx` y `test-page-dialog.tsx`;
  - `src/features/connectors/`: `connector-rules.ts` (`glyph`), `connector-page.tsx`, `connectors-page.tsx` y `location-connector.tsx`;
  - `src/features/locations/locations-page.tsx` y `src/features/attention/overview-page.tsx`;
  - `src/components/art/glyphs.tsx` (`Led` y `live`) y `src/app/globals.css` (`--animate-led`);
  - tests: `ipp-reasons.test.ts`, `printer-rules.test.ts` y `connector-rules.test.ts`.
- **Por qué:**
  - todos los estados eran el mismo punto, y el color solo separa cuatro tonos: Offline, Not linked y Needs prices eran el mismo punto ámbar;
  - lo que reporta la impresora iba en una frase; con tres avisos, el dueño tenía que leerla entera para saber qué pieza mirar;
  - sin un catálogo, cada pantalla elegiría su icono, y un mismo estado acabaría con dibujos distintos.
- **Objetivo:** que el dueño sepa de un vistazo qué pasa y dónde mirar, igual en todas las pantallas, y que un estado nuevo se dibuje en un solo sitio.
- **Alternativa descartada:**
  - **iconos dentro de círculos o insignias de color:** el fundador no quiere nada encerrado (D-154);
  - **iconos también en los registros:** un pedido o un pago no se arregla en un aparato; el punto y la palabra bastan;
  - **el mismo tono para Offline en impresoras y conectores:** una impresora offline va en ámbar, porque puede ser ella, el PC o solo esperar; un conector offline va en rojo, porque deja sin pedidos a todas sus impresoras. El icono es el mismo y el tono dice cuánto urge en cada caso;
  - **que también latan las tablas de impresoras:** con muchas filas, parpadearían.
- **Si cambia el requisito:**
  - un estado o una pieza nuevos llevan un nombre en `lib/glyph.ts`, su icono en `GLYPH_ICON` y su fila en la hoja del lienzo. Ninguna pantalla elige por su cuenta el icono de un estado;
  - cuando lleguen los niveles de tóner, tinta y papel (pedidos al tech lead, D-155), usarán los mismos iconos por pieza (`toner`, `paper`, `tray`) y los mismos tonos;
  - si se cambia de set de iconos, solo cambia `status-icon.tsx`.
- **Concepto:** **un vistazo, un significado.** El icono dice dónde mirar, el color cuánto urge y la palabra qué pasa.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Buscar un pedido por su código corto en el mostrador (hoy solo se llega a los que necesitan a una persona). Necesita una ruta nueva en la API | Tech lead | API del admin, `src/features/orders/` |
| Listado de atención con los campos de cada pedido en una sola petición, si la lista crece | Tech lead | `GET …/attention` (D-114, D-140) |
| CSP completa con *nonces* y `Strict-Transport-Security` al desplegar | Architect + vibe coder | `next.config.ts` (D-145) |
| Tests de las pantallas en un navegador (Playwright o similar) contra el backend de Docker | Tech lead + vibe coder | `apps/admin` |
| Marca del panel: logo, colores y plantilla de la pegatina del QR | Tech lead (negocio) | `globals.css`, `glyphs.tsx` (`BrandPlane`), `qr-sticker.tsx` (D-143, D-149, D-154) |
| Rutas para borrar una ubicación y una impresora (`DELETE …/locations/:id`, `DELETE …/printers/:id`): qué pasa con sus impresoras, conectores y pedidos | Tech lead | API del admin, contrato, `pending-delete.ts` (D-151, D-155) |
| Niveles de tóner, tinta y tambor, bandejas y papel cargado, mensaje y contadores de la impresora: `PrinterState` solo trae el estado y los avisos | Tech lead | `PROTOCOL.md`, contrato (`PrinterResponse`), conector, `src/features/printers/` (D-155) |
| Validar al recibirlos los textos que manda el conector: cada motivo, una palabra clave de IPP con largo máximo; el `errorCode`, igual; el `message` que se pide, con tope y sin caracteres de control | Tech lead | `PROTOCOL.md`, `packages/edge-protocol`, API de los conectores (D-156) |
| Ilustraciones del panel generadas con Meshy: si se usan y con qué cuenta | Fundador | `src/components/art/` (D-149) |
| Impresoras sin IPP (puerto 9100, LPD, colas de Windows o CUPS): el contrato y el protocolo solo aceptan `ipp://` e `ipps://` (§8) | Tech lead | `PROTOCOL.md` §8, contrato (`ippUri`, `ProbeTarget`), conector (D-153) |
