# Entorno local: levantar Self Print y probar el conector

Esta guía es para quien tiene que levantar el sistema en su máquina por primera vez. Está pensada sobre todo para probar el
Edge Connector contra el backend local. Si algo falla, mira §6.

El resumen técnico de los mismos comandos está en `AGENTS.md` §4. Cómo habla el conector con la API está en
`packages/edge-protocol/PROTOCOL.md`.

## 1. Requisitos

| Necesitas | Versión | Para qué | Para comprobarlo |
|---|---|---|---|
| Acceso al repo en GitHub | — | Es privado: pide al tech lead que te invite | Abrir https://github.com/printglider/printglinder |
| Git | cualquiera reciente | Clonar el repo | `git --version` |
| Node.js | 22.18 o superior (LTS 22 o 24) | Instalar, crear el `.env`, el admin y el script de pedidos | `node -v` |
| pnpm | 12.23.0 | Gestor de paquetes del monorepo | `pnpm -v` |
| Docker Desktop | con Compose v2 | Postgres, S3, la API y el revisor de archivos | `docker compose version` |
| Una impresora IPP | — | Solo para imprimir de verdad: en la misma red que tu PC | Que tu PC la vea (ping o su página web) |

**Cómo instalar pnpm**, si no lo tienes:
```powershell
corepack enable
```
`corepack` viene con Node 22 y 24 y usa la versión que pide el repo. En Windows, abre la terminal como administrador. Si
no funciona, también vale `npm install -g pnpm@12.23.0`.

**Docker Desktop** tiene que estar abierto antes de cualquier comando `docker`.

**Puertos libres en tu máquina:**
- 3000: la API;
- 3002: el admin;
- 5432: Postgres. Si tienes otro Postgres instalado, páralo;
- 9000 y 9001: S3.

El 3001 queda reservado para el checkout. Los puertos son fijos porque la API solo acepta llamadas de esos orígenes
(D-076, D-077).

## 2. Primera vez

En la carpeta donde guardes tus proyectos, al lado del repo del conector:

```powershell
git clone https://github.com/printglider/printglinder.git
```
```powershell
cd printglinder
```
```powershell
pnpm install
```
```powershell
node apps/api/scripts/init-env.ts
```
```powershell
docker compose up -d --build --wait
```
```powershell
docker compose logs setup
```

Qué hace cada paso:
1. **`pnpm install`:** instala las dependencias y genera el cliente de Prisma. Tarda un par de minutos la primera vez.
2. **`init-env.ts`:** crea `apps/api/.env` con una clave QR aleatoria, solo tuya. Nunca sobrescribe uno que ya exista. Ese
   archivo no se sube a git.
3. **`docker compose up`:** construye la imagen del backend (unos minutos la primera vez) y arranca todo:
   - Postgres y S3 (RustFS);
   - `setup`: aplica las migraciones, crea los buckets y carga los datos de ejemplo;
   - la API;
   - el `doc-worker`, que revisa los archivos subidos.

   `--wait` no devuelve el control hasta que la API responde.
4. **`docker compose logs setup`:** muestra tres cosas, que necesitarás después:
   - la URL del QR de la impresora de ejemplo;
   - el **código para emparejar el conector**. Vale 15 minutos; si caduca, ver §4.1;
   - la cabecera para entrar como dueño de la tienda en la API del admin.

**Comprueba que funciona:** abre http://localhost:3000/health en el navegador. Debe responder `{"status":"ok"}`.

### Los datos de ejemplo

| Qué | Nombre | Detalle |
|---|---|---|
| Tienda | Sunshine Prints (dev) | Dueño: `dev_owner` |
| Ubicación | Brickell | Miami, FL |
| Conector | Front desk PC (dev) | Esperando que lo empareje un conector |
| Impresora | Front desk | Apunta a `ipp://192.168.1.50:631/ipp/print`, una dirección inventada. En §4.2 la vinculas a tu impresora real |
| Precios | Carta B/N 0,15 · Carta color 0,75 · Legal B/N 0,20 USD | Pedido mínimo: 1 USD |

## 3. El admin (el panel de la tienda)

Para probar el conector conviene tenerlo abierto, porque desde aquí se buscan y vinculan impresoras y se ven los pedidos.
Con el backend de Docker en marcha, en otra terminal:

```powershell
pnpm --filter @selfprint/admin dev
```

Abre http://localhost:3002 y entra con el id `dev_owner`, que ya viene escrito. El login es falso, solo para desarrollo. No hace falta crear
ningún `.env`.

## 4. Probar el conector

El conector corre en tu máquina, fuera de Docker, y habla con la API en `localhost:3000`.

### 4.1 Emparejar

1. Copia el código de `docker compose logs setup` (8 caracteres, válido 15 minutos).
2. Tu conector hace `POST http://localhost:3000/agent/v1/pair` con
   `{ "pairingCode": "<código>", "agentVersion": "<versión>", "hostname": "<nombre del PC>" }`.
   Recibe `agentId`, `agentKey` y `wsUrl`, que en local es `ws://localhost:3000/agent/v1`. El formato exacto está en
   `packages/edge-protocol/json-schema/pair-request.schema.json` y `pair-response.schema.json`.
3. Abre el WebSocket en `wsUrl` con `Authorization: Bearer <agentKey>` y envía `hello`. La API responde `welcome` y
   después `config.sync` (PROTOCOL.md §1).
4. En el admin, en **Connectors**, "Front desk PC (dev)" debe salir emparejado y **Online**.

**Para pedir un código nuevo** (caducó, o quieres emparejar otra vez), elige una de estas dos formas:
- en el admin: **Connectors** → **Open** en "Front desk PC (dev)" → **New pairing code**;
- en la terminal: `docker compose run --rm -e REPAIR_AGENT=1 setup`. El código sale en la salida del comando.

Con un código nuevo, la clave anterior deja de valer al instante. Si el conector seguía conectado, la API cierra el socket
con 4401: borra la clave guardada y vuelve a emparejar.

### 4.2 Vincular tu impresora real

La impresora de ejemplo apunta a una dirección inventada. Para que imprima la tuya:
1. En el admin, **Connectors** → **Find printers** en la fila de "Front desk PC (dev)". El botón solo se activa si el conector está
   Online.
2. La API manda `printers.discover` al conector, que tiene 30 segundos para responder con `printers.discovered`
   (PROTOCOL.md §8). Si tu impresora no aparece, escribe su IP en **Printer addresses** y busca otra vez.
3. En la fila de tu impresora, **Link to…** → "Front desk".
4. El conector recibe un `config.sync` nuevo con la dirección (`ippUri`) y el `deviceUuid` de tu impresora. En el admin,
   la impresora sale Offline hasta el siguiente heartbeat del conector que la reporte.

### 4.3 Mandarle un trabajo

Todavía no hay checkout. Este script hace lo mismo que hará el cliente desde el móvil: crea el pedido desde el QR, sube
un PDF de una página, elige las opciones y paga con el proveedor falso. Al pagar, la API manda `job.dispatch` al conector.

```powershell
node apps/api/scripts/dev-order.ts
```

Después sigue el pedido y muestra cada cambio de estado hasta que termina. Una salida normal (1 USD es el pedido
mínimo de la tienda de ejemplo):

```
17:17:25  printer "Front desk" · ONLINE · ipp://192.168.1.50:631/ipp/print
17:17:25  order J29JMD · 01a25bcf-58e0-76de-a8fc-d180a5ffc9e7
17:17:27  file self-print-test.pdf · 1 page(s)
17:17:27  price 1.00 USD
17:17:27  paid with fake-ok: the connector should get job.dispatch now
17:17:27  QUEUED · payment AUTHORIZED
17:17:28  PRINTING · payment AUTHORIZED
17:17:31  COMPLETED · payment AUTHORIZED
17:17:32  COMPLETED · payment CAPTURED
```

Opciones:

| Opción | Qué hace |
|---|---|
| `ruta/al/archivo.pdf` | Usa tu archivo: PDF, JPEG o PNG, hasta 25 MiB |
| `--printer "Nombre"` | Si la tienda tiene más de una impresora vinculada |
| `--copies 2` · `--color` · `--duplex` · `--paper LEGAL` | Opciones de impresión. Sin ellas: 1 copia, carta, B/N, una cara |
| `--card fake-declined` | Prueba un pago rechazado; también `fake-insufficient-funds` y `fake-unavailable`. Así no llega nada al conector |
| `--wait 600` | Segundos que sigue el pedido. Por defecto, 300 |

Al terminar muestra el enlace al pedido en el admin, con su historial y sus intentos de impresión.

### 4.4 Qué esperar según lo que envíe el conector

La tabla completa está en PROTOCOL.md §6:
- **`job.completed` con todas las impresiones:** el pedido pasa a `COMPLETED` y se captura el cobro;
- **menos impresiones de las esperadas:** `PARTIAL`;
- **`job.failed` o `job.rejected`:** `NEEDS_ATTENTION`.

En los dos últimos casos el cobro queda retenido. El pedido aparece en la portada del admin para que una persona decida:
cobrar, anular o reimprimir. Nunca se reimprime solo.

**Para ver qué recibe y responde la API:**
```powershell
docker compose logs -f api
```

## 5. Día a día

| Quiero… | Comando |
|---|---|
| Actualizar después de un `git pull` | `pnpm install` y después `docker compose up -d --build --wait` |
| Parar todo, sin perder los datos | `docker compose stop` |
| Volver a arrancar | `docker compose up -d --wait` |
| Empezar de cero (borra pedidos, archivos y emparejamientos) | `docker compose down -v` y después `docker compose up -d --build --wait`. El conector tendrá que emparejarse otra vez |
| Ver el estado de cada servicio | `docker compose ps` |
| Pasar los tests (no necesitan Docker) | `pnpm -r test` |

## 6. Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| `failed to connect to the docker API` | Docker Desktop no está abierto |
| `port is already allocated` | Otro programa usa ese puerto, a menudo un Postgres local en el 5432. Páralo y repite `docker compose up` |
| `env file <tu carpeta>/apps/api/.env not found` | Falta el paso `node apps/api/scripts/init-env.ts` |
| El emparejamiento responde 404 `PAIRING_CODE_INVALID` | El código caducó, ya se usó, o hay un error al copiarlo. Pide uno nuevo (§4.1) |
| El WebSocket responde 401 | La clave no vale: se pidió un código nuevo, o se borró la base con `down -v`. Empareja otra vez |
| `dev-order` dice `Expected one linked printer` | No hay ninguna vinculada, o hay varias: vincula la tuya (§4.2) o usa `--printer` |
| El pedido se queda en `QUEUED` | El conector no está conectado, o la impresora no le llegó en `config.sync`. Mira Connectors en el admin y `docker compose logs -f api` |
| El conector no puede descargar el PDF | La URL apunta a `http://localhost:9000`: el conector tiene que correr en el mismo PC que Docker (§7) |
| Algo raro después de un `git pull` | `docker compose up -d --build --wait`. Si sigue, empieza de cero con `docker compose down -v` |

## 7. Lo que el entorno local no cubre

- **El conector corre en el mismo PC que Docker.** Tanto `wsUrl` como las URLs de descarga usan `localhost`. Para
  probarlo desde otro PC de la red hay que cambiar `AGENT_WS_URL` y `S3_PUBLIC_ENDPOINT` en `docker-compose.yml`. No está
  preparado: pregunta al tech lead.
- **En local es `ws://`; en producción, `wss://`.**
- **Los pagos son falsos** (D-099): no se mueve dinero.
- **No hay checkout todavía:** `dev-order.ts` lo sustituye (D-148).
- **No hay correos** (D-128): lo que necesita a una persona solo se ve en el admin.
