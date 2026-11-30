# Self Print — reglas del proyecto

## Registro de decisiones (obligatorio)

Toda decisión estructural o funcional que se tome al generar código se documenta en
`docs/decisiones/`, en el archivo del módulo afectado (ver `docs/decisiones/README.md`).

Esto incluye, entre otros: índices y constraints de base de datos, entidades y relaciones,
middlewares, guards, interceptors, mappers, servicios, colas/jobs, reglas de negocio,
validaciones, reglas de redondeo, contratos entre servicios, dependencias nuevas y
cambios de configuración.

Cada entrada sigue la plantilla del README: **qué** se hizo, **dónde** (rutas de archivo),
**por qué**, **objetivo**, **alternativa descartada**, **si cambia el requisito** (qué tocar)
y **concepto** (la idea de fondo, para aprender).

- Se documenta en el mismo cambio que el código, no después.
- Si un cambio contradice una entrada anterior, no se borra: se marca como
  `Reemplazada por D-xxx` y se añade la nueva.
- Las decisiones abiertas (que dependen del equipo o del negocio) se apuntan en la sección
  "Pendientes" del archivo del módulo, con quién debe decidir.

## Convenciones

- Código, nombres e identificadores en inglés. Documentación de decisiones en español.
- Dinero siempre en enteros (centavos de USD). Porcentajes en basis points (1 bps = 0.01 %).
- El paquete `@selfprint/domain` es puro: sin I/O, sin frameworks, sin dependencias de runtime.
