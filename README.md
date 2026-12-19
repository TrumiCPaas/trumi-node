# Trumi para Node.js

`@trumi/sdk` permite solicitar y verificar códigos de un solo uso (OTP) desde un servidor JavaScript o TypeScript. Incluye tipos para las cinco operaciones de la [API de Trumi](https://github.com/TrumiCPaas/trumi-openapi). Usa módulos ESM, `fetch` y `node:crypto`, sin dependencias de ejecución.

**Versión candidata 0.1.0-rc.4.** Todavía no está publicada en npm. Mantené el cliente y las credenciales exclusivamente en tu servidor.

## Probar el paquete localmente

Desde la raíz del repositorio, con Node.js 22 o 24 y npm, ejecutá lo siguiente.

```sh
npm ci --ignore-scripts
npm run check
npm pack
```

El control usa datos ficticios y un servidor local. Podés ejecutarlo sin una cuenta de Trumi. Comprueba el contenido del paquete, lo instala sin red en un proyecto vacío y prueba los tipos, las firmas, los ejemplos y el flujo de verificación.

Para probarlo en otra aplicación, copiá allí el archivo que generó `npm pack` y ejecutá este comando desde la carpeta de la aplicación.

```sh
npm install --offline ./trumi-sdk-0.1.0-rc.4.tgz
```

## Verificar un inicio de sesión

En tu servidor, configurá `TRUMI_API_URL` con el origen HTTPS autorizado, sin ruta, consulta ni fragmento. Obtené `TRUMI_API_KEY` y `TRUMI_API_SECRET` de tu gestor de secretos. El cliente agrega `/v1`, firma los bytes de cada POST y rechaza las redirecciones. El tiempo de espera predeterminado es de diez segundos y se configura con `timeoutMs`.

El ejemplo solicita el modo de prueba. En ese modo la API omite la entrega y no devuelve el código. Para recorrer el flujo completo sin hacer envíos, usá el simulador que ejecuta `npm run check`.

```ts
import { Trumi, TrumiError, type Session } from '@trumi/sdk'

const client = new Trumi({
  baseUrl: process.env.TRUMI_API_URL!,
  apiKey: process.env.TRUMI_API_KEY!,
  apiSecret: process.env.TRUMI_API_SECRET!
})

// La aplicación conserva la clave de este intento y la sesión en el servidor.
export async function startLogin(
  trusted: { tenantId: string, apiClientId: string },
  destination: string,
  idempotencyKey: string
): Promise<Session> {
  const purpose = 'login'
  const { challengeId } = await client.otp.send(
    { channel: 'email', destination, purpose },
    { testMode: true, idempotencyKey }
  )
  return { challengeId, purpose, tenantId: trusted.tenantId, apiClientId: trusted.apiClientId }
}

// En la siguiente petición, tomá solo el código del formulario.
export async function confirmLogin(session: Session, code: string) {
  const expected = { ...session }
  try {
    const result = await client.otp.verify({ challengeId: expected.challengeId, code })
    if (result.outcome !== 'verified') return false
    const proof = await client.otp.validate({ assertionToken: result.assertionToken }, expected)
    return proof.valid
  } catch (error) {
    if (error instanceof TrumiError && error.code === 'INVALID_CODE') return false
    throw error
  }
}
```

Conservá el código como cadena, incluidos los ceros iniciales. `previously_verified` indica un 200 sin aserción nueva. Detené ese intento. Pasá siempre la sesión confiable a `validate` para cotejar empresa, cliente API, desafío y propósito. Si omitís ese argumento, la aplicación debe cotejar los cuatro campos de la prueba. Ante cualquier error, denegá el acceso. Tras una validación exitosa, consumí la sesión pendiente una sola vez de forma atómica antes de autorizar.

## Enviar, reenviar y cancelar

- `send` admite `email`, `sms` y `whatsapp` según la cuenta. Para teléfonos usá el signo + y de 8 a 15 dígitos sin cero inicial. El 201 indica creación del desafío. La entrega se confirma por separado. Usá `expiresAt` y `appliedTtlSec` del servidor.
- `send` y `resend` solicitan el modo de prueba de forma predeterminada. En ese modo no hay entrega y el SDK no recibe el código. `testMode: false` omite el encabezado de prueba y requiere autorización para envíos reales. La cuenta puede imponer el modo de prueba. En el reenvío manda el modo del desafío original.
- Para un desafío pendiente, a pedido del usuario llamá a `client.otp.resend({ challengeId }, { idempotencyKey })`. Usá la nueva fecha de vencimiento y `resendCount`. Para cancelar un desafío pendiente o fallido llamá a `client.otp.cancel({ challengeId })` y comprobá el estado `CANCELLED`. Ambos POST llevan cero bytes.
- Tratá `destination` como dato sensible incluso en pruebas. No registres respuestas, códigos, tokens, firmas, destinos ni credenciales. No presupongas los campos `maskedDestination` o `maxAttempts`.

## Idempotencia y errores

El SDK realiza un solo POST por llamada. La aplicación elige y conserva la clave opcional. Generá una clave opaca nueva por empresa, operación, desafío e intento, por ejemplo con `randomUUID()` de Node. Guardala junto con la solicitud **antes** de enviarla. Reutilizala únicamente para la misma acción, con idéntico ID, modo y contenido. Aunque dos reenvíos tengan el cuerpo vacío, sus claves deben ser distintas si cambia el desafío o el intento. Sin clave, la API evalúa cada llamada por separado.

`TrumiError` expone `kind`, `code`, `cached` y, cuando corresponde, `status`, `attemptsLeft` y `retryAfterSeconds`. Los detalles del servidor se filtran. La marca `cached` también está disponible en los resultados de envío y reenvío.

| Respuesta | Qué hacer |
| --- | --- |
| 202 `Processing` (`kind: 'pending'`), timeout, error de red o publicación sin confirmar | El resultado es incierto. Un 202 puede persistir aunque la operación haya terminado. Conservá la clave y conciliá el estado por un canal autorizado antes de decidir cómo seguir. |
| 401 `INVALID_CODE` | Consultá `attemptsLeft` si está disponible. Nunca repitas el código automáticamente. |
| 403 `SERVICE_NOT_CONTRACTED` o 503 `CONTRACT_STATUS_UNAVAILABLE` | Revisá si tu cuenta tiene el servicio contratado. El 503 indica que la API no pudo comprobar el estado. |
| 409 | Detené la operación y revisá el estado del desafío y el uso previo de la clave. Un reenvío con una clave antigua puede devolver un conflicto aun con el mismo ID. Si la respuesta es texto plano, usá `status` para identificar el conflicto. |
| 410 | El desafío venció. Iniciá otro. |
| 429 | Respetá la espera indicada. Si `cached` es verdadero, tanto `Retry-After` como los valores del cuerpo corresponden a la respuesta original y pueden estar desactualizados. Confirmá el estado antes de una nueva acción. |

## Desarrollo y licencia

`npm test` prueba la compilación local. `npm run check` prueba el paquete instalado y compila también el ejemplo de esta guía. La integración continua ejecuta este control en Linux y Windows con Node.js 22 y 24.

Para contrastar los ejemplos y las firmas con una copia local de OpenAPI OTP 0.1.0-rc.4, asigná a `TRUMI_OTP_CONTRACT_DIR` la carpeta que contiene `trumi-otp.json` y `vectores.json` antes de ejecutar el control.

[Licencia MIT](LICENSE) · [Cómo contribuir](https://github.com/TrumiCPaas/trumi-node/blob/main/CONTRIBUTING.md) · [Reportar una vulnerabilidad en privado](https://github.com/TrumiCPaas/trumi-node/blob/main/SECURITY.md)
