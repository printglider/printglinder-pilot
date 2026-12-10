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
- **Qué:**
  - junto al nombre de una impresora, en su página y en la lista, van dos distintivos: su estado (`Online`, `Offline`, `Error`) y si acepta pedidos. El segundo dice qué arreglar primero (`Disabled`, `Not linked to a device`) o, si lo que falla es el estado, solo `Not taking orders`, sin repetir `Offline` (`notTakingOrdersReason`);
  - `statusReasons` mezcla motivos que pone la propia API con los `printer-state-reasons` de IPP que manda la impresora. Los de la API se explican con palabras: `link-changed` (D-134), `agent-silent` (D-092) y `agent-revoked` (D-118); `not-linked` (D-131) no añade nada porque la página ya lo dice. Los de IPP (`media-empty`, `toner-low`…) se muestran tal cual, tras "Reported by the printer:". `none` es "ningún motivo" en IPP y no se muestra (`statusReasonsText`).
- **Dónde:** `apps/admin/src/features/printers/printer-rules.ts` (con `printer-rules.test.ts`), `printer-page.tsx` y `printers-page.tsx`.
- **Por qué:** al probar las pantallas con el conector simulado, la cabecera decía "Offline" dos veces y "Reported by the printer: agent-silent", que culpa a la impresora de algo que es del PC de la tienda.
- **Alternativa descartada:** traducir también los motivos de IPP. Son decenas, cada fabricante añade los suyos y la tienda los busca tal cual en el manual de su impresora.
- **Si cambia el requisito:** un motivo nuevo de la API se añade a `API_STATUS_REASON_TEXT`; si no, saldrá como si lo mandara la impresora. Si el contrato separa los motivos de la API de los de IPP, `statusReasonsText` deja de mezclarlos. Tests: `printer-rules.test.ts`.
- **Concepto:** **un dato, un sitio.** Si dos distintivos dicen lo mismo, el segundo no informa y esconde lo que de verdad falta.

### D-150 · Página de prueba en la página de cada impresora
- **Qué:**
  - una tarjeta "Test page" bajo la del dispositivo, para cualquier miembro (D-149);
  - el desplegable solo ofrece los papeles y colores con precio, en el orden de la lista de precios (`testPageChoices`);
  - si la impresora no puede imprimir, el botón se desactiva y la tarjeta dice qué arreglar primero, en el orden en que la API lo rechaza: deshabilitada, sin vincular, con un error, desconectada y, al final, sin precio (`testPageBlocker`);
  - al enviarla, un aviso con el código corto que sale en el papel y un enlace al pedido, para ver cuándo se imprime;
  - en el pedido, el distintivo "Test page" junto al estado, y "No payment: a test page is free." en el pago. Si falla, resolverla no habla de cobrar al cliente: solo cambia el estado del pedido.
- **Dónde:** `apps/admin/src/features/printers/test-page-card.tsx`, `printer-rules.ts` (con `printer-rules.test.ts`), `printer-page.tsx`, `features/orders/order-page.tsx` y `lib/api/error-messages.ts`.
- **Por qué desactivar y no dejar que la API responda:** la tienda ve qué le falta antes de pulsar. La API comprueba lo mismo igualmente: la pantalla nunca es la autoridad.
- **Objetivo:** probar la impresora desde el admin, sin un cliente ni un pago.
- **Alternativa descartada:** un botón en la lista de impresoras. En la página de la impresora están a la vista el estado, el vínculo y los precios que la prueba necesita.
- **Si cambia el requisito:** si la API añade un motivo de rechazo, va a `testPageBlocker` y a `printTestPageError`. Tests: `printer-rules.test.ts`.
- **Concepto:** **decir qué falta, no solo que falla.** Un botón desactivado sin motivo hace que la tienda llame a soporte.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Buscar un pedido por su código corto en el mostrador (hoy solo se llega a los que necesitan a una persona). Necesita una ruta nueva en la API | Tech lead | API del admin, `src/features/orders/` |
| Listado de atención con los campos de cada pedido en una sola petición, si la lista crece | Tech lead | `GET …/attention` (D-114, D-140) |
| CSP completa con *nonces* y `Strict-Transport-Security` al desplegar | Architect + vibe coder | `next.config.ts` (D-145) |
| Tests de las pantallas en un navegador (Playwright o similar) contra el backend de Docker | Tech lead + vibe coder | `apps/admin` |
| Marca del panel: logo, colores y plantilla de la pegatina del QR | Tech lead (negocio) | `globals.css`, `qr-card.tsx` (D-143) |
