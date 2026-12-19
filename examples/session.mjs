// This file is the example application code. The caller owns the session store.
import { randomUUID } from 'node:crypto'
import { Trumi } from '@trumi/sdk'

/** @param {Record<string, string | undefined>} env */
export function serverClient(env) {
  return new Trumi({
    baseUrl: env.TRUMI_API_URL ?? '',
    apiKey: env.TRUMI_API_KEY ?? '',
    apiSecret: env.TRUMI_API_SECRET ?? ''
  })
}

/**
 * Persist this binding in the server-side session, separate from browser input.
 * @param {Trumi} client
 * @param {Omit<import('@trumi/sdk').Session,'challengeId'>} trusted
 * @param {string} destination
 * @param {string} idempotencyKey
 * @returns {Promise<import('@trumi/sdk').Session>}
 */
export async function start(client, trusted, destination, idempotencyKey) {
  const { tenantId, apiClientId, purpose } = trusted
  const { challengeId } = await client.otp.send(
    { channel: 'email', destination, purpose },
    { testMode: true, idempotencyKey }
  )
  return { challengeId, tenantId, apiClientId, purpose }
}

/**
 * Load a pending session on the server. Do not accept its binding from the form.
 * @param {Trumi} client
 * @param {import('@trumi/sdk').Session} session
 * @param {string} code
 */
export async function finish(client, session, code) {
  const expected = { ...session }
  const result = await client.otp.verify({ challengeId: expected.challengeId, code })
  if (result.outcome !== 'verified') return { granted: false, reason: 'previously_verified' }
  const proof = await client.otp.validate({ assertionToken: result.assertionToken }, expected)
  // The calling application must atomically consume the pending session before granting access.
  return { granted: true, verifiedAt: proof.verifiedAt }
}

/**
 * Create once per user action and save with the trusted server session before sending.
 * @param {import('@trumi/sdk').Session} session
 */
export function newResendAttempt(session) {
  return Object.freeze({ challengeId: session.challengeId, idempotencyKey: randomUUID() })
}

/**
 * Reuse the stored pair only to replay the exact same attempt after reconciliation.
 * @param {Trumi} client
 * @param {ReturnType<typeof newResendAttempt>} attempt
 */
export async function resend(client, attempt) {
  const { challengeId, idempotencyKey } = attempt
  const { expiresAt, resendCount, cached } = await client.otp.resend(
    { challengeId },
    { idempotencyKey, testMode: true }
  )
  return { expiresAt, resendCount, cached }
}
