# Registro de decisiones

Cada decisión estructural o funcional del código queda aquí. Sirve para dos cosas:

1. **Control:** si cambia un requisito, buscas el requisito aquí y la entrada te dice qué archivos tocar.
2. **Aprendizaje:** cada entrada explica la idea de fondo, no solo lo que se hizo.

## Archivos

| Archivo | Cubre |
|---|---|
| [proyecto.md](proyecto.md) | Estructura del repo (monorepo, apps de frontend), herramientas, convenciones globales, despliegue, entorno Docker local, equipo |
| [domain.md](domain.md) | Paquete `@selfprint/domain`: dinero, estados, precios, comisión, eventos de impresión |
| [edge-protocol.md](edge-protocol.md) | Contrato API ↔ Edge Connector (WebSocket) |
| [db.md](db.md) | Modelo de datos, Prisma, RLS, índices |
| [qr-token.md](qr-token.md) | Firma y verificación del token de los QR |
| [doc-worker.md](doc-worker.md) | Worker de documentos: cola, revisión y saneado de archivos, aislamiento |
| [api.md](api.md) | App NestJS: estructura, roles de base de datos, checkout, tests e2e, cómo arrancar en local |
| [gateway-conector.md](gateway-conector.md) | Módulo `agents` de la API: emparejamiento, WebSocket del conector, envío de trabajos y sus resultados |
| [pagos.md](pagos.md) | Módulo `payments` de la API: proveedor de pago, autorizar = imprimir, captura y anulación por la outbox, webhooks |
| [admin.md](admin.md) | Módulo `admin` de la API: login (Clerk, falso en local), acceso por tienda y roles, resolver pedidos que necesitan a una persona, tienda, ubicaciones, impresoras, precios, QR y conectores; búsqueda y vinculación de impresoras (bloque 8); página de prueba (D-149) |
| [barridos.md](barridos.md) | Bloque 5: barridos periódicos (pedidos abandonados, pagos `PENDING`, informe de atención, limpieza) y `PeriodicTask` |
| [api-contract.md](api-contract.md) | Bloque 7: paquete `@selfprint/api-contract` (contrato HTTP en Zod de checkout y admin), errores con `code`, comprobación en los e2e, `openapi.json`; seguimiento del pedido y `accessToken` en el checkout |
| [admin-web.md](admin-web.md) | Bloque 9: web del admin (`apps/admin`). Stack, cliente de la API y errores por `code`, login intercambiable, rutas, solo inglés, atención y pedidos, permisos en pantalla, precios, QR, conectores, la pantalla de buscar y vincular impresoras y la página de prueba (D-150) |

El flujo completo de un pedido (quién habla con quién) está en [../flujo.md](../flujo.md). Lo que falta antes del primer despliegue real, en [../antes-de-produccion.md](../antes-de-produccion.md).

Cuando nazca un módulo nuevo (`api/orders`, `edge-connector`, `doc-worker`...) se crea su archivo y se añade a esta tabla.

## Plantilla de entrada

```markdown
### D-000 · Título corto
- **Qué:** lo que se creó o cambió.
- **Dónde:** rutas de archivo (y símbolo si aplica).
- **Por qué:** el problema o requisito que lo motiva.
- **Objetivo:** lo que se consigue.
- **Alternativa descartada:** qué otra opción había y por qué no.
- **Si cambia el requisito:** qué tocar y qué tests romperán.
- **Concepto:** la idea general detrás, aplicable fuera de este proyecto.
```

## Reglas

- Numeración global y correlativa (D-001, D-002...), sin importar el archivo.
- Una entrada nunca se borra. Si se revierte, se marca `Reemplazada por D-xxx`.
- Lo que depende de una decisión de negocio o del equipo va a "Pendientes", con responsable.
