# API del admin (módulo `admin`)

Bloque 6: lo que usa el panel de la tienda. **6a** (hecho) cubre el login, el acceso por tienda, lo que necesita a una persona y cómo resolverlo. **6b** (pendiente) cubre impresoras, precios, QR y conectores.

```
apps/api/src/modules/admin/
├── application/
│   ├── admin-identity.port.ts       quién llama: el proveedor de login detrás de una interfaz (D-111)
│   ├── admin.repository.port.ts     usuarios, membresías, detalle de pedido, resolver
│   └── resolve-order.use-case.ts    cobrar, anular o reimprimir (D-113)
├── infrastructure/
│   ├── fake-admin-identity.ts       login falso para desarrollo y tests
│   └── prisma-admin.repository.ts
└── http/
    ├── admin-auth.guard.ts          token → usuario → miembro de la tienda (D-112)
    └── admin.controller.ts
```

| Ruta | Uso |
|---|---|
| `GET /admin/me` | La persona y sus tiendas con su rol, para elegir una |
| `GET /admin/tenants/:tenantId/attention` | Lo que necesita a una persona en esa tienda (D-114) |
| `GET /admin/tenants/:tenantId/orders/:orderId` | Pedido, pago, intentos de impresión e historial |
| `POST /admin/tenants/:tenantId/orders/:orderId/resolution` | `{ action: "CAPTURE" \| "VOID" \| "REPRINT" }` → 202, o 409 si no se puede (D-113) |

Todas llevan `Authorization: Bearer <token del login>`. En local, `fake-admin:<auth_provider_id>`.

### D-111 · Login del admin: Clerk en producción, proveedor falso mientras tanto
- **Qué:** el login va detrás de `AdminIdentityVerifier`. Hoy solo existe `FakeAdminIdentity`: el token `fake-admin:<auth_provider_id>` nombra al usuario sin verificar nada. `ADMIN_AUTH_PROVIDER` solo admite `fake`, y `env.ts` lo **rechaza en producción**, igual que el proveedor de pago falso (D-099).
- **Dónde:** `admin-identity.port.ts`, `fake-admin-identity.ts`, `admin.module.ts` (factory de `ADMIN_IDENTITY`) y `config/env.ts`.
- **Por qué:**
  - **decisión del tech lead (8 dic 2026):** se usará Clerk, pero se conecta antes de desplegar en AWS, no ahora. Así el admin avanza sin esperar a crear la cuenta;
  - **Clerk frente a Better Auth:**
    - el plan gratis de Clerk cubre de sobra el piloto (hoy 50.000 usuarios recurrentes y 100 organizaciones);
    - Clerk manda él los emails de invitación y de recuperar la contraseña. Con Better Auth tendríamos que enviarlos nosotros, y los emails pasaron a la fase 2 (D-105);
  - **una clave en el frontend no sirve:** el JavaScript del navegador es público. No identifica ni a la tienda ni a la persona, y no se puede revocar a un solo empleado.
- **Si cambia el requisito:** conectar Clerk es escribir un adaptador que verifique su JWT y devuelva `authProviderId`, y añadir `clerk` a `ADMIN_AUTH_PROVIDER`. Nada más cambia. Cambiar a Better Auth es lo mismo. Está en `docs/antes-de-produccion.md`.
- **Concepto:** **autenticación** (quién eres, la da el proveedor) frente a **autorización** (qué puedes hacer, es nuestra: D-112).

### D-112 · Acceso por tienda: membresía comprobada en cada petición
- **Qué:** `AdminAuthGuard`:
  1. verifica el token (sin token o no válido: 401);
  2. busca al usuario en `users` por `auth_provider_id` (no existe: 403 `NO_ACCOUNT`, es decir, tiene login pero nadie lo invitó aquí);
  3. en `/admin/tenants/:tenantId/**`, exige que sea miembro de esa tienda. Si no lo es, 404 `TENANT_NOT_FOUND`, la misma respuesta que una tienda que no existe.

  El rol (`OWNER` o `STAFF`) queda en la petición. En 6a los dos roles pueden todo; 6b reservará a `OWNER` los precios y las impresoras.
- **Dónde:** `admin-auth.guard.ts` y `PrismaAdminRepository.findUser/findMemberships/findRole`.
- **Por qué:**
  - la tienda va en la ruta, no en el token: una persona puede trabajar en varias tiendas, y cada petición dice en cuál;
  - con el `tenantId` ya comprobado, todo lo demás va por `TenantDb`, y RLS impide ver otra tienda aunque falle un filtro;
  - el 404 no revela qué tiendas existen.
- **SystemDb:** solo para dos lecturas antes de saber la tienda. Ambas por un id único:
  - el usuario por su `auth_provider_id` (`users` no tiene tienda);
  - las membresías de **ese** usuario (`/admin/me`).
- **Si cambia el requisito:** permisos por rol, con un decorador `@RequireRole('OWNER')` que mire `AdminAccess.role`. Tests: `test/admin.e2e.test.ts` ("login and access").

### D-113 · Resolver pedidos: cobrar, anular o reimprimir
- **Qué:** `POST …/resolution` con una acción:

  | Pedido | `CAPTURE` | `VOID` | `REPRINT` |
  |---|---|---|---|
  | `NEEDS_ATTENTION` | → `COMPLETED` y se cobra | → `CANCELLED` y se libera | → `QUEUED`, trabajo nuevo (intento + 1) |
  | `PARTIAL` | se cobra todo; el pedido sigue `PARTIAL` | se libera; el cliente no paga | 409: `PARTIAL` es final |
  | otro estado | 409 `INVALID_ORDER_STATE` | 409 | 409 |

- **Reglas:**
  - **El dinero va siempre por la outbox**, en la misma transacción que la decisión (D-101). Con la fila del pedido bloqueada, como al pagar.
  - **En `PARTIAL` solo se decide una vez.** Si ya hay un cobro o una anulación en camino, 409 `ALREADY_SETTLING`. Si ya no hay dinero retenido, 409 `NO_AUTHORIZED_PAYMENT`. La decisión queda en el historial como `PARTIAL → PARTIAL` con `reason = RESOLVED_<acción>`.
  - **Reimprimir solo con el dinero retenido.** Si no, se imprimiría gratis: 409 `NO_AUTHORIZED_PAYMENT`. El trabajo nuevo usa el precio congelado del pedido; el plazo de 15 min del precio no aplica, porque el cliente ya pagó. `QueuePlan.from` admite ahora `NEEDS_ATTENTION` además de `QUOTED`, y `DispatchPrintJob.planReprint` lo prepara.
  - **El historial guarda quién decidió:** `actor = user:<id>`.
- **Dónde:** `resolve-order.use-case.ts`, `PrismaAdminRepository.settle/reprint`, `DispatchPrintJob.planReprint` y `queueOrderInTx` (`plan.from`).
- **Por qué:** `NEEDS_ATTENTION` y `PARTIAL` dejan el dinero retenido a propósito (D-101): la máquina no sabe si se imprimió bien. Sin esta pantalla, ese dinero caduca a los 6–7 días.
- **Alternativa descartada:** cobrar solo una parte en `PARTIAL`. Necesita que el proveedor lo permita (Stripe sí; Square cambiando el importe antes de capturar) y una regla de negocio (¿proporcional a las páginas?). Ver Pendientes.
- **Si cambia el requisito:** una acción nueva es una fila más en la tabla de arriba, implementada en `PrismaAdminRepository`. Tests: "resolving orders".
- **Concepto:** **human-in-the-loop**. Lo que el sistema no puede saber (¿salió bien la hoja?) lo decide una persona, pero el sistema garantiza que su decisión se aplique entera o nada.

### D-114 · Lo que necesita a una persona, por tienda
- **Qué:** `GET …/attention` devuelve el mismo resumen que el informe horario (D-108), solo de esa tienda: recuento e ids por apartado. `AttentionReport.forTenant` lo calcula con `TenantDb` (RLS), más un filtro explícito por tienda para `outbox_events`, que no tiene RLS. No escribe nada en el log.
- **Dónde:** `AttentionReport.forTenant` y `PrismaAttentionRepository.summarize({ tenantId })`.
- **Por qué:** sustituye a los emails en el MVP (D-105). El admin lo muestra al entrar como un contador, y con los ids abre el detalle de cada pedido.
- **Si cambia el requisito:** si el admin necesita más campos en la lista (código corto, importe), añadir un endpoint de listado. Hoy el detalle ya los da. Test: "attention and order detail".

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| 6b: tiendas, ubicaciones, impresoras, precios, QR, emparejar y revocar conectores, reenviar `config.sync` | Tech lead | Este módulo |
| Permisos por rol (`OWNER` frente a `STAFF`) | Tech lead (negocio) | `AdminAuthGuard` + decorador |
| Cobrar solo una parte en `PARTIAL` | Tech lead (negocio) | `PaymentGateway.capture` con importe + outbox |
| Invitar a empleados (crear `users` y `memberships`) | Tech lead | Con Clerk, antes de producción |
| Conectar Clerk | Tech lead | `docs/antes-de-produccion.md` |
