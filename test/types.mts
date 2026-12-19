import { Trumi, TrumiError } from '@trumi/sdk'
import type { ErrorCode, Session, Created, Resent, Cancelled, Proof } from '@trumi/sdk'

declare const client: Trumi
declare const session: Session
declare const code: string
declare const idempotencyKey: string
declare const resendKey: string
declare const error: TrumiError

const created: Created = await client.otp.send(
  {
    channel: 'whatsapp',
    destination: '+12025550123',
    purpose: 'login'
  },
  { idempotencyKey }
)
const resend: Resent = await client.otp.resend(session, { idempotencyKey: resendKey })
const cancelled: Cancelled = await client.otp.cancel(session)
const verification = await client.otp.verify({ challengeId: session.challengeId, code })
if (verification.outcome === 'verified') {
  const proof: Proof = await client.otp.validate({ assertionToken: verification.assertionToken }, session)
} else {
  // @ts-expect-error No new assertion exists for a previously verified challenge.
  await client.otp.validate(verification)
}
const cause: ErrorCode = error.code
const admissionErrors: ErrorCode[] = ['SERVICE_NOT_CONTRACTED', 'CONTRACT_STATUS_UNAVAILABLE']
// @ts-expect-error Unknown causes are not exposed as public error codes.
const privateCause: ErrorCode = 'PRIVATE_UNKNOWN_CAUSE'
const replay: boolean = error.cached
const seconds: number | undefined = error.retryAfterSeconds
// @ts-expect-error OTP must retain leading zeroes.
await client.otp.verify({ challengeId: 'id', code: 123456 })
// @ts-expect-error Only send and resend accept delivery options.
await client.otp.cancel(session, { idempotencyKey })
// @ts-expect-error Voice is outside the public contract.
await client.otp.send({ channel: 'voice', destination: '+12025550123', purpose: 'login' })
// @ts-expect-error Internal context tokens stay out of the public result.
created.contextToken
