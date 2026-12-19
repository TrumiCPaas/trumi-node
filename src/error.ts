const knownCauses = [
  'INVALID_CODE',
  'CHALLENGE_EXPIRED',
  'CHALLENGE_FAILED',
  'MISSING_CHALLENGE',
  'INVALID_TOKEN',
  'MISSING_TOKEN',
  'CHALLENGE_NOT_VERIFIED',
  'CHALLENGE_NOT_FOUND',
  'NOT_FOUND',
  'INVALID_STATUS',
  'RESEND_COOLDOWN',
  'RATE_LIMIT_EXCEEDED',
  'OTP_PUBLISH_UNCONFIRMED',
  'OTP_ATTEMPT_ALREADY_RECORDED',
  'EMAIL_NOT_CONFIGURED',
  'SERVICE_NOT_CONTRACTED',
  'CONTRACT_STATUS_UNAVAILABLE',
  'FEATURE_NOT_AVAILABLE',
  'FEATURE_MISCONFIGURED',
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'IDEMPOTENCY_CONFLICT',
  'IDEMPOTENCY_KEY_REUSED',
  'USAGE_LIMIT_EXCEEDED',
  'INVALID_CHANNEL',
  'INVALID_DESTINATION',
  'UNSUPPORTED_VERIFICATION_METHOD',
  'MISSING_TENANT',
  'MISSING_API_CLIENT',
  'INTERNAL_ERROR',
  'UPDATE_FAILED',
  'CHALLENGE_CREATION_FAILED',
  'AUTH_CODE_CREATION_FAILED'
] as const

export type ErrorKind =
  | 'config'
  | 'input'
  | 'http'
  | 'pending'
  | 'network'
  | 'timeout'
  | 'protocol'
  | 'session'

export type ErrorCode = (typeof knownCauses)[number] | Uppercase<ErrorKind>

const descriptions: Record<ErrorKind, string> = {
  config: 'The SDK configuration is incomplete or invalid.',
  input: 'Check the input for this operation.',
  http: 'The API did not confirm the operation.',
  pending: 'The outcome is uncertain. Keep the idempotency key and check the operation status before proceeding.',
  network: 'A network error prevented confirmation of the request.',
  timeout: 'The request timed out. The outcome is still unknown.',
  protocol: 'The API returned an unexpected response.',
  session: 'The assertion does not match the session.'
}

export class TrumiError extends Error {
  readonly code: ErrorCode
  readonly attemptsLeft?: number
  /** True if the API replayed an earlier response, including its original wait. */
  readonly cached: boolean
  /** May be stale when cached is true. Never schedules a retry. */
  readonly retryAfterSeconds?: number

  constructor(
    readonly kind: ErrorKind,
    readonly status?: number,
    details: { cached?: boolean; error?: unknown; attemptsLeft?: unknown; retryAfterSeconds?: unknown } = {}
  ) {
    super(descriptions[kind])
    this.name = 'TrumiError'
    this.cached = details.cached === true
    this.code =
      knownCauses.find((cause) => cause === details.error) ?? (kind.toUpperCase() as Uppercase<ErrorKind>)
    const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
    if (this.code === 'INVALID_CODE' && count(details.attemptsLeft)) this.attemptsLeft = details.attemptsLeft
    if (status === 429 && count(details.retryAfterSeconds)) this.retryAfterSeconds = details.retryAfterSeconds
  }
}
