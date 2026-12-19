# Trumi para Node.js

SDK de servidor para integrar códigos de un solo uso (OTP) en aplicaciones JavaScript y TypeScript.

**En preparación.** El nombre previsto en npm es `@trumi/sdk`. Todavía no hay una versión pública para instalar.

## Cómo se integra

1. Tu servidor solicita un código y conserva el identificador de la verificación.
2. La persona ingresa el código en tu aplicación. Tu servidor lo envía a Trumi para verificarlo.
3. Tu servidor valida la constancia de verificación antes de autorizar la operación.

Las credenciales de firma deben permanecer en el servidor. Mantenelas fuera del navegador, las aplicaciones móviles y los registros de diagnóstico.

Consultá el [contrato de la API](https://github.com/TrumiCPaas/trumi-openapi) y los [ejemplos de integración](https://github.com/TrumiCPaas/trumi-examples) para seguir el desarrollo.

## Participar

[Cómo contribuir](CONTRIBUTING.md) · [Reportar una vulnerabilidad en privado](SECURITY.md)
