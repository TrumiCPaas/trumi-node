import { TrumiError } from './error.js'
import { transport } from './transport.js'
import type {
  TrumiOptions,
  DeliveryOptions,
  Channel,
  ChallengeInput,
  VerifyInput,
  AssertionInput,
  SendInput,
  Created,
  Resent,
  Cancelled,
  Verification,
  Proof,
  Session
} from './types.js'

export { TrumiError } from './error.js'
export type { ErrorKind, ErrorCode } from './error.js'
export type * from './types.js'

const string = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.trim() === v
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,256}$/.test(v)
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const channel = (v: unknown): v is Channel => v === 'email' || v === 'sms' || v === 'whatsapp'
const timestamp = (v: unknown): v is string =>
  string(v) &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v) &&
  Number.isFinite(Date.parse(v))
const prefix = '/v1/challenges/'

function delivery(json: Record<string, unknown>, cached: boolean, status: number) {
  const { challengeId, expiresAt, channel: via, destination } = json
  if (!id(challengeId) || !timestamp(expiresAt) || !channel(via) || !string(destination))
    throw new TrumiError('protocol', status, { cached })
  return { challengeId, expiresAt, channel: via, destination, cached }
}

function operations(config: TrumiOptions) {
  const post = transport(config)
  return Object.freeze({
    async send(input: SendInput, options: DeliveryOptions = {}): Promise<Created> {
      const { channel: via, destination, purpose, verificationType = 'code' } = input ?? {}
      if (
        !channel(via) ||
        !string(destination) ||
        !string(purpose) ||
        verificationType !== 'code' ||
        (via !== 'email' && !/^\+[1-9]\d{7,14}$/.test(destination))
      ) {
        throw new TrumiError('input')
      }
      const { json, cached } = await post(
        prefix + 'send',
        {
          channel: via,
          destination,
          purpose,
          verificationType
        },
        201,
        options
      )
      if (!count(json.appliedTtlSec) || json.channel !== via)
        throw new TrumiError('protocol', 201, { cached })
      return { ...delivery(json, cached, 201), appliedTtlSec: json.appliedTtlSec }
    },

    async verify(input: VerifyInput): Promise<Verification> {
      const { challengeId, code } = input ?? {}
      if (!id(challengeId) || !string(code)) throw new TrumiError('input')
      const { json } = await post(prefix + 'verify', { challengeId, code }, 200)
      if (json.challengeId !== challengeId) throw new TrumiError('protocol', 200)
      if (json.message === 'Challenge already verified' && !('assertionToken' in json)) {
        return { outcome: 'previously_verified', challengeId }
      }
      if (json.message !== 'Challenge verified successfully' || !string(json.assertionToken)) {
        throw new TrumiError('protocol', 200)
      }
      return { outcome: 'verified', challengeId, assertionToken: json.assertionToken }
    },

    /** Pass the original server session to enforce its binding before granting access. */
    async validate(input: AssertionInput, expected?: Session): Promise<Proof> {
      const assertionToken = input?.assertionToken
      if (!string(assertionToken)) throw new TrumiError('input')
      const binding =
        expected === undefined
          ? undefined
          : {
              challengeId: expected?.challengeId,
              tenantId: expected?.tenantId,
              apiClientId: expected?.apiClientId,
              purpose: expected?.purpose
            }
      if (
        binding &&
        (!id(binding.challengeId) ||
          !string(binding.tenantId) ||
          !string(binding.apiClientId) ||
          !string(binding.purpose))
      )
        throw new TrumiError('input')
      const { json } = await post(prefix + 'validate-assertion', { assertionToken }, 200)
      const { valid, status, challengeId, tenantId, apiClientId, purpose, verifiedAt } = json
      if (
        valid !== true ||
        status !== 'verified' ||
        !id(challengeId) ||
        !string(tenantId) ||
        !string(apiClientId) ||
        !string(purpose) ||
        !count(verifiedAt)
      )
        throw new TrumiError('protocol', 200)
      if (
        binding &&
        (binding.challengeId !== challengeId ||
          binding.tenantId !== tenantId ||
          binding.apiClientId !== apiClientId ||
          binding.purpose !== purpose)
      ) {
        throw new TrumiError('session', 200)
      }
      return { valid, status, challengeId, tenantId, apiClientId, purpose, verifiedAt }
    },

    async resend(input: ChallengeInput, options: DeliveryOptions = {}): Promise<Resent> {
      const challengeId = input?.challengeId
      if (!id(challengeId)) throw new TrumiError('input')
      const { json, cached } = await post(prefix + challengeId + '/resend', undefined, 200, options)
      if (json.challengeId !== challengeId || !count(json.resendCount))
        throw new TrumiError('protocol', 200, { cached })
      return { ...delivery(json, cached, 200), resendCount: json.resendCount }
    },

    async cancel(input: ChallengeInput): Promise<Cancelled> {
      const challengeId = input?.challengeId
      if (!id(challengeId)) throw new TrumiError('input')
      const { json } = await post(prefix + challengeId + '/cancel', undefined, 200)
      if (json.challengeId !== challengeId || json.status !== 'CANCELLED')
        throw new TrumiError('protocol', 200)
      return { challengeId, status: 'CANCELLED' }
    }
  })
}

export class Trumi {
  readonly otp: ReturnType<typeof operations>
  constructor(config: TrumiOptions) {
    this.otp = operations(config)
  }
}
