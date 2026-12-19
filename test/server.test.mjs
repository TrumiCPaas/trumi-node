import { test } from 'node:test'
import assert from 'node:assert/strict'
import { start, finish, serverClient, newResendAttempt, resend } from '../examples/session.mjs'
import { simulator, trusted, destination } from './simulator.mjs'
import { fake, localOnly } from './local-fetch.mjs'

async function setup(t) {
  const sim = await simulator()
  const restore = localOnly(sim.port)
  t.after(async () => {
    restore()
    await sim.close()
  })
  const client = serverClient(fake)
  return { sim, client, create: (key) => start(client, trusted, destination, key) }
}

test('Server · send, verify and validate a code in the same session', async (t) => {
  const { sim, client, create } = await setup(t)
  const session = await create('login-1')
  const input = sim.codeFor(session.challengeId)
  const result = await finish(client, session, input)
  assert.equal(result.granted, true)
  assert.deepEqual(
    sim.calls.map((c) => c.action),
    ['send', 'verify', 'validate-assertion']
  )
  const previous = await finish(client, session, input)
  assert.equal(previous.granted, false)
  assert.equal(previous.reason, 'previously_verified')
  assert.equal(sim.calls.filter((c) => c.action === 'validate-assertion').length, 1)
})
test('Server · reuse the same key for a replay and a new key for a resend', async (t) => {
  const { client, create, sim } = await setup(t)
  const first = await create('login-2')
  const replay = await create('login-2')
  assert.equal(replay.challengeId, first.challengeId)
  await assert.rejects(start(client, trusted, 'another@example.invalid', 'login-2'), { status: 409 })
  const pending = await create('login-3')
  const attempt = newResendAttempt(pending)
  const resent = await resend(client, attempt)
  assert.equal(resent.resendCount, 1)
  const same = await resend(client, attempt)
  assert.equal(same.cached, true)
  const next = newResendAttempt(pending)
  assert.notEqual(next.idempotencyKey, attempt.idempotencyKey)
  const cooldown = { status: 429, code: 'RESEND_COOLDOWN', retryAfterSeconds: 30 }
  await assert.rejects(resend(client, next), { ...cooldown, cached: false })
  // Explicit duplicate from the caller. No SDK retry on either response.
  await assert.rejects(resend(client, next), { ...cooldown, cached: true })
  assert.deepEqual(
    sim.calls.filter((c) => c.action === 'resend').map((c) => c.key),
    [attempt.idempotencyKey, attempt.idempotencyKey, next.idempotencyKey, next.idempotencyKey]
  )
  const separate = await create('login-4')
  assert.notEqual(separate.challengeId, pending.challengeId)
  assert.equal((await client.otp.cancel(separate)).status, 'CANCELLED')
  await assert.rejects(client.otp.cancel(separate), { status: 409 })
  assert.ok(sim.calls.filter((c) => ['send', 'resend'].includes(c.action)).every((c) => c.test))
})
test('Server · make only one attempt for an invalid or expired code', async (t) => {
  const { client, create, sim } = await setup(t)
  const session = await create('login-5')
  await assert.rejects(finish(client, session, '000000'), { code: 'INVALID_CODE', attemptsLeft: 2 })
  assert.equal(sim.calls.filter((c) => c.action === 'verify').length, 1)
  sim.expire(session.challengeId)
  await assert.rejects(finish(client, session, '000000'), { status: 410 })
  assert.equal(sim.calls.filter((c) => c.action === 'verify').length, 2)
})
test('Server · reject a valid assertion bound to another client', async (t) => {
  const { client, create, sim } = await setup(t)
  const session = await create('login-6')
  await assert.rejects(
    finish(client, { ...session, apiClientId: 'other' }, sim.codeFor(session.challengeId)),
    { kind: 'session' }
  )
})

test('Simulated server · reusing a key with another ID returns a plain-text 409 without retries', async (t) => {
  const { client, create, sim } = await setup(t)
  const first = await create('start-1')
  const second = await create('start-2')
  assert.notEqual(first.challengeId, second.challengeId)
  const opts = { idempotencyKey: 'resend-1' }
  const original = await client.otp.resend(first, opts)
  assert.equal(original.challengeId, first.challengeId)
  await assert.rejects(client.otp.resend(second, opts), {
    kind: 'http',
    status: 409,
    code: 'HTTP',
    cached: false
  })
  assert.deepEqual(
    sim.calls.filter((c) => c.action === 'resend').map((c) => [c.path, c.key]),
    [
      [`/v1/challenges/${first.challengeId}/resend`, opts.idempotencyKey],
      [`/v1/challenges/${second.challengeId}/resend`, opts.idempotencyKey]
    ]
  )
})
