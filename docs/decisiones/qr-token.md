# Paquete `@selfprint/qr-token`

### D-040 · Token propio firmado con HMAC, compacto y binario (no JWT)
- **Qué:** el token tiene la forma `v1.<payload>.<firma>`, unos 73 caracteres:
  - **payload:** 35 bytes con printerId, tenantId, qrVersion y kid;
  - **firma:** HMAC-SHA256 truncado a 16 bytes.
- **Dónde:** `packages/qr-token/src/qr-token.ts`.
- **Por qué:** cuantos menos caracteres, más simple es el QR (menos módulos) y mejor se escanea con un móvil viejo o con poca luz.
- **Objetivo:** que nadie pueda fabricar un QR válido para una impresora que no le corresponde, ni enumerar impresoras cambiando ids.
- **Alternativas descartadas:**
  - **JWT:** más de 200 caracteres, con cabecera JSON innecesaria y un historial de errores de configuración (`alg: none`);
  - **solo el UUID de la impresora sin firmar:** no se puede fabricar sin conocerlo, pero no permite revocar ni rotar.
- **Si cambia el requisito:** un campo nuevo exige el formato `v2`. El verificador puede aceptar `v1` y `v2` a la vez durante la transición.
- **Concepto:** un MAC (código de autenticación de mensaje) prueba que el mensaje lo creó alguien con la clave y que no ha cambiado. 128 bits de firma bastan contra la falsificación.

### D-041 · El `tenantId` va dentro del token
- **Qué:** el token lleva la tienda además de la impresora.
- **Por qué:** con RLS (D-027), la API no puede leer la impresora sin saber antes de qué tienda es. Como el token está firmado, ese `tenantId` es fiable.
- **Objetivo:** el checkout público (sin login) fija `app.tenant_id` desde el token verificado, sin usar el rol de sistema.
- **Alternativa descartada:** una función SQL `SECURITY DEFINER` que resuelva impresora → tienda saltándose RLS. Funciona, pero es una puerta más que auditar.
- **Concepto:** un token firmado puede transportar contexto de autorización fiable.

### D-042 · Revocación con `qrVersion` y rotación con `kid`
- **Qué:**
  - **revocar:** si un QR se roba o se sustituye, se incrementa `printers.qr_version` y todos los QR viejos de esa impresora dejan de valer. La API compara la versión del token con la de la base de datos;
  - **rotar:** el keyring admite varias claves por `kid`. Se firma con la actual y se aceptan las antiguas hasta retirar las pegatinas viejas.
- **Dónde:** `createKeyring`, `verifyQrToken`; columna `printers.qr_version`.
- **Por qué:** las pegatinas son físicas y duran años; no pueden caducar por tiempo.
- **Objetivo:** invalidar QR concretos o todo el sistema sin reimprimir lo demás.
- **Si cambia el requisito:** las claves irán en Secrets Manager como `{ "currentKid": 1, "keys": { "1": "<base64>" } }`.
- **Concepto:** *key rotation* con identificador de clave (`kid`).

### D-043 · Comparación en tiempo constante y decodificación canónica
- **Qué:**
  - la firma se compara con `timingSafeEqual`;
  - el base64url se rechaza si no reproduce exactamente la misma cadena al recodificarlo.
- **Por qué:**
  - con `===`, el tiempo de respuesta revela cuántos bytes acertó un atacante;
  - un base64 no canónico daría varias cadenas distintas para el mismo token (útil para eludir cachés o listas de bloqueo).
- **Objetivo:** cerrar ataques de temporización y de maleabilidad.
- **Concepto:** *timing attack* y *canonical encoding*.

## Pendientes

| Tema | Quién decide | Dónde impacta |
|---|---|---|
| Ataque de pegatina sustituida: alguien pega un QR propio que apunta a una web falsa. Firmar no lo evita. Mitigaciones: pegatinas a prueba de manipulación, dominio corto y visible impreso junto al QR, y que el checkout muestre el nombre de la tienda y de la impresora | Negocio + Tech lead | Diseño de pegatina y checkout |
| Dominio definitivo del checkout (va dentro de cada QR y cambiarlo obliga a reimprimir) | Negocio | URL del QR |
