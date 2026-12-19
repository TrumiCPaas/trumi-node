export type Channel = 'email' | 'sms' | 'whatsapp'

export interface TrumiOptions {
  /** HTTPS origin only, without /v1. */
  baseUrl: string
  apiKey: string
  apiSecret: string
  /** Applies to the response body as well as connection setup. Defaults to 10 seconds. */
  timeoutMs?: number
}

export interface DeliveryOptions {
  /** Defaults to true. Resends retain the original challenge mode. */
  testMode?: boolean
  /** Unique per tenant, operation, challenge and attempt. Only replay identical requests. */
  idempotencyKey?: string
}

export interface SendInput {
  channel: Channel
  destination: string
  purpose: string
  verificationType?: 'code'
}
export interface ChallengeInput {
  challengeId: string
}
export interface VerifyInput extends ChallengeInput {
  code: string
}
export interface AssertionInput {
  assertionToken: string
}
export interface Session extends ChallengeInput {
  tenantId: string
  apiClientId: string
  purpose: string
}

interface Delivery extends ChallengeInput {
  expiresAt: string
  channel: Channel
  /** May be cleartext in test mode. Do not log it. */
  destination: string
  /** Replay of the original result. Its expiry may have passed. */
  cached: boolean
}
export interface Created extends Delivery {
  appliedTtlSec: number
}
export interface Resent extends Delivery {
  resendCount: number
}
export interface Cancelled extends ChallengeInput {
  status: 'CANCELLED'
}
export type Verification =
  | (ChallengeInput & { outcome: 'verified'; assertionToken: string })
  | (ChallengeInput & { outcome: 'previously_verified'; assertionToken?: never })
export interface Proof extends Session {
  valid: true
  status: 'verified'
  verifiedAt: number
}
