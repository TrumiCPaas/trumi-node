import { test, beforeEach, afterEach } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { inspect } from 'node:util'
import { createHash } from 'node:crypto'
import { checkSource } from './contract-source.mjs'
import { Trumi, TrumiError } from '@trumi/sdk'

const load = (file) => JSON.parse(readFileSync(new URL('./fixtures/' + file + '.json', import.meta.url)))
const fixture = load('vectores')
const examples = load('examples')
test('OpenAPI · pinned vectors cover the five OTP operations', () => {
  const bytes = readFileSync(new URL('./fixtures/vectores.json', import.meta.url))
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    'd0f27372479b86dd9f3412b0102e4ea26fd7743a282b29af2b28f48f7667bbe4'
  )
  assert.deepEqual(fixture.vectors.map((v) => v.operationId).sort(), Object.keys(examples).sort())
})

const source = process.env.TRUMI_OTP_CONTRACT_DIR
if (source)
  test('OpenAPI · responses and signing vectors', () => checkSource(source, fixture, examples))

const config = {
  baseUrl: 'https://api.example.invalid',
  apiKey: fixture.apiKey,
  apiSecret: fixture.apiSecret
}
const example = (n, status = 200) => examples[fixture.vectors[n].operationId][status]
const {
  new: { value: first },
  prior: { value: prior }
} = example(1)
const successes = [example(0, 201), first, example(2), example(3), example(4)]
const { challengeId, tenantId, apiClientId, purpose } = successes[2]
const expected = { challengeId, tenantId, apiClientId, purpose }
const challenge = { challengeId }
const [send, verify, validate] = fixture.vectors.slice(0, 3).map((v) => JSON.parse(v.bodyText))
const { otp } = new Trumi(config)
const invoke = [
  () => otp.send(send),
  () => otp.verify(verify),
  () => otp.validate(validate, expected),
  () => otp.resend(challenge),
  () => otp.cancel(challenge)
]
const ok = (body, status = 200, headers) => new Response(JSON.stringify(body), { status, headers })
const realFetch = globalThis.fetch
const clock = Date.now
let calls, handler
beforeEach(() => {
  calls = []
  handler = () => {
    throw new Error('unexpected call')
  }
  globalThis.fetch = async (url, options) => {
    calls.push({ url, ...options })
    return handler(url, options)
  }
  Date.now = () => fixture.timestampSec * 1000
})
afterEach(() => {
  globalThis.fetch = realFetch
  Date.now = clock
})

for (const [i, v] of fixture.vectors.entries())
  test('OpenAPI · ' + v.operationId, async () => {
    handler = () => ok(successes[i], i === 0 ? 201 : 200)
    const result = await invoke[i]()
    assert.equal(result.challengeId, challengeId)
    assert.equal(calls.length, 1)
    const { url, method, body, headers, redirect } = calls[0]
    assert.equal(url, config.baseUrl + v.path)
    assert.equal(method, v.method)
    assert.equal(body ?? '', v.bodyText)
    assert.equal(
      createHash('sha256')
        .update(body ?? '')
        .digest('hex'),
      v.bodyHash
    )
    assert.equal(headers['X-Signature'], v.signature)
    assert.equal(headers['X-API-Key'], fixture.apiKey)
    assert.equal(headers['X-Timestamp'], fixture.timestampSec.toString())
    assert.equal(headers['X-Test-Mode'], i === 0 || i === 3 ? 'true' : undefined)
    assert.equal(redirect, 'manual')
    assert.equal(headers['Accept'], 'application/json')
    assert.equal(headers['Idempotency-Key'], undefined)
    if (v.bodyText) assert.equal(headers['Content-Type'], 'application/json')
    if (v.bodyText === '') {
      assert.equal(body, undefined)
      assert.equal(headers['Content-Type'], undefined)
    }
  })
test('same bytes and key on replay, new key for a subsequent delivery, mode only on explicit opt-in', async () => {
  handler = () => ok(successes[0], 201, { 'x-idempotency-cached': 'true' })
  const opts = { idempotencyKey: 'create-1', testMode: true }
  const created = await otp.send({ ...send, unexpected: 'discard' }, opts)
  assert.equal(created.cached, true)
  await otp.send(send, opts)
  handler = () => ok(successes[3])
  await otp.resend(challenge, { idempotencyKey: 'resend-1', testMode: false })
  assert.deepEqual(
    calls.map((r) => r.headers['Idempotency-Key']),
    ['create-1', 'create-1', 'resend-1']
  )
  assert.equal(calls[0].body, calls[1].body)
  assert.equal(calls[0].headers['X-Signature'], calls[1].headers['X-Signature'])
  assert.equal(calls[2].headers['X-Test-Mode'], undefined)
  assert.equal(created.contextToken, undefined)
})
test('201 → 200 → 200 for a server session, leading zeros preserved', async () => {
  handler = () => ok(successes[calls.length - 1], calls.length === 1 ? 201 : 200)
  const newId = (await otp.send(send)).challengeId
  const result = await otp.verify({ challengeId: newId, code: verify.code })
  assert.equal(result.outcome, 'verified')
  const proof = await otp.validate({ assertionToken: result.assertionToken }, expected)
  assert.deepEqual(proof, successes[2])
  assert.equal(JSON.parse(calls[1].body).code, '012345')
})
test('previously verified is terminal and provides no new assertion', async () => {
  handler = () => ok(prior)
  const result = await otp.verify(verify)
  assert.equal(result.outcome, 'previously_verified')
  assert.equal(result.assertionToken, undefined)
  await assert.rejects(otp.validate(result), { kind: 'input' })
  assert.equal(calls.length, 1)
})
for (const field of Object.keys(expected))
  test('session mismatch · ' + field, async () => {
    handler = () => ok(successes[2])
    await assert.rejects(otp.validate(validate, { ...expected, [field]: 'other' }), {
      kind: 'session',
      status: 200
    })
  })
test('refuses a malformed or unverified proof', async () => {
  for (const change of [{ valid: false }, { status: 'failed' }, { verifiedAt: '1' }, { apiClientId: '' }]) {
    handler = () => ok({ ...successes[2], ...change })
    await assert.rejects(otp.validate(validate), { kind: 'protocol', status: 200 })
  }
  handler = () => ok({ ...first, challengeId: 'other' })
  await assert.rejects(otp.verify(verify), { kind: 'protocol' })
  handler = () => ok({ ...first, assertionToken: '' })
  await assert.rejects(otp.verify(verify), { kind: 'protocol' })
})
for (const [i, status] of [
  [0, 409],
  [0, 429],
  [0, 503],
  [1, 401],
  [1, 403],
  [1, 404],
  [1, 410],
  [2, 400],
  [2, 401],
  [2, 403],
  [2, 404],
  [3, 404],
  [3, 409],
  [3, 429],
  [3, 503],
  [4, 404],
  [4, 409]
]) {
  const details = status === 503 ? example(i, status).unconfirmed.value : example(i, status)
  test(fixture.vectors[i].operationId + ' · no retry · ' + status + ' ' + details.error, async () => {
    handler = () => ok(details, status)
    await assert.rejects(invoke[i](), (error) => {
      assert.ok(error instanceof TrumiError)
      assert.equal(error.code, details.error)
      assert.equal(error.status, status)
      assert.equal(error.attemptsLeft, details.attemptsLeft)
      assert.equal(error.retryAfterSeconds, details.retryAfterSeconds)
      return true
    })
    assert.equal(calls.length, 1)
  })
}
test('429 Retry-After seconds available without raw payload', async () => {
  handler = () => ok({ error: 'RESEND_COOLDOWN' }, 429, { 'Retry-After': '14' })
  await assert.rejects(otp.resend(challenge), { status: 429, retryAfterSeconds: 14, cached: false })
})
test('202 without a body is still ambiguous', async () => {
  handler = () => new Response('', { status: 202 })
  await assert.rejects(otp.send(send), { kind: 'pending', status: 202 })
  assert.equal(calls.length, 1)
})
test('refuses insecure or ambiguous origins, bad settings and missing credentials before any request', () => {
  for (const baseUrl of [
    'http://example.invalid',
    'https://example.invalid/v1',
    'https://u:p@example.invalid',
    'https://example.invalid?x',
    'https://example.invalid#x',
    'https://example.invalid/sub/../',
    '',
    undefined
  ]) {
    assert.throws(() => new Trumi({ ...config, baseUrl }), { kind: 'config' })
  }
  for (const bad of [
    { apiKey: '' },
    { apiSecret: ' ' },
    { apiKey: 'a\nb' },
    { timeoutMs: -1 },
    { timeoutMs: NaN }
  ]) {
    assert.throws(() => new Trumi({ ...config, ...bad }), { kind: 'config' })
  }
  assert.equal(calls.length, 0)
})
test('never follows redirects, never exposes raw response or remote error', async () => {
  const sensitive = [
    config.apiSecret,
    config.apiKey,
    verify.code,
    validate.assertionToken,
    fixture.vectors[1].signature,
    send.destination,
    'private-body'
  ]
  const unsafe = sensitive.join(' ')
  for (const [status, body, kind] of [
    [307, unsafe, 'http'],
    [502, unsafe, 'http'],
    [200, unsafe, 'protocol'],
    [403, JSON.stringify({ message: unsafe, error: unsafe }), 'http'],
    [200, 'x'.repeat(66000), 'protocol']
  ]) {
    handler = () => new Response(body, { status, headers: { Location: 'https://other.invalid/' } })
    await assert.rejects(otp.verify(verify), (e) => {
      assert.equal(e.kind, kind)
      assert.equal(e.status, status)
      for (const secret of sensitive) assert.ok(!(inspect(e) + JSON.stringify(e) + e.stack).includes(secret))
      return true
    })
  }
  assert.equal(calls.length, 5)
  assert.ok(!inspect(new Trumi(config)).includes(config.apiSecret))
})
test('transport error and timeout redact input, never retry', async () => {
  handler = () => {
    throw new Error(config.apiSecret)
  }
  await assert.rejects(otp.send(send), { kind: 'network' })
  handler = (_, o) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('test deadline')), 500)
      o.signal.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(o.signal.reason)
      })
    })
  await assert.rejects(new Trumi({ ...config, timeoutMs: 10 }).otp.verify(verify), { kind: 'timeout' })
  assert.equal(calls.length, 2)
})
test('rejects ambiguous identifiers, numeric codes, invalid options and invalid credentials without a request', async () => {
  for (const value of ['..', '../any', 'a?b', '/cancel', 'id%20', 'id#fragment', '', null]) {
    await assert.rejects(otp.cancel({ challengeId: value }), { kind: 'input' })
    await assert.rejects(otp.resend({ challengeId: value }), { kind: 'input' })
  }
  await assert.rejects(otp.verify({ challengeId, code: 123 }), { kind: 'input' })
  await assert.rejects(otp.send({ ...send, verificationType: 'magic-link' }), { kind: 'input' })
  for (const bad of [{ idempotencyKey: 'a,b' }, { testMode: 'false' }, null, { idempotencyKey: 'key\n' }]) {
    await assert.rejects(otp.send(send, bad), { kind: 'input' })
  }
  assert.equal(calls.length, 0)
})

for (const i of [0, 3]) {
  const operation = fixture.vectors[i].operationId
  for (const [status, cause, expectedCode] of [
    [403, example(i, 403).error, 'SERVICE_NOT_CONTRACTED'],
    [503, example(i, 503).unavailable.value.error, 'CONTRACT_STATUS_UNAVAILABLE'],
    [403, 'PRIVATE_UNKNOWN_CAUSE', 'HTTP']
  ]) {
    test(operation + ' · ' + status + ' ' + cause + ' filters the response without retrying', async () => {
      handler = () => ok({ error: cause, message: 'private-body' }, status)
      await assert.rejects(invoke[i](), (error) => {
        assert.ok(error instanceof TrumiError)
        assert.equal(error.kind, 'http')
        assert.equal(error.status, status)
        assert.equal(error.code, expectedCode)
        assert.doesNotMatch(inspect(error) + JSON.stringify(error), /private-body|PRIVATE_UNKNOWN_CAUSE/)
        return true
      })
      assert.equal(calls.length, 1)
    })
  }

  test(operation + ' · 202 Processing is inconclusive, even with a key', async () => {
    handler = () => new Response(example(i, 202), { status: 202 })
    const opts = { idempotencyKey: 'one-action' }
    await assert.rejects(i === 0 ? otp.send(send, opts) : otp.resend(challenge, opts), (e) => {
      assert.equal(e.kind, 'pending')
      assert.equal(e.status, 202)
      assert.match(e.message, /incierto/)
      assert.ok(!inspect(e).includes(opts.idempotencyKey))
      return true
    })
    assert.equal(calls.length, 1)
  })

  test(operation + ' · cached 429 keeps the original wait and cause, without another POST', async () => {
    const details = example(i, 429)
    handler = () => ok(details, 429, { 'Retry-After': '14', 'X-Idempotency-Cached': 'true' })
    const opts = { idempotencyKey: 'same-attempt' }
    await assert.rejects(i === 0 ? otp.send(send, opts) : otp.resend(challenge, opts), {
      kind: 'http',
      status: 429,
      code: details.error,
      retryAfterSeconds: 14,
      cached: true
    })
    assert.equal(calls.length, 1)
  })
}

test('resend · a cached 200 for a different challenge is never accepted', async () => {
  handler = () => ok(successes[3], 200, { 'X-Idempotency-Cached': 'true' })
  await assert.rejects(otp.resend({ challengeId: 'ch_other' }, { idempotencyKey: 'one-attempt' }), {
    kind: 'protocol',
    status: 200
  })
  assert.equal(calls.length, 1)
})

test('plain-text 409 stays a conflict without disclosing its body or retrying', async () => {
  handler = () => new Response('private-conflict', { status: 409 })
  await assert.rejects(otp.resend(challenge), (e) => {
    assert.equal(e.status, 409)
    assert.equal(e.kind, 'http')
    assert.ok(!inspect(e).includes('private-conflict'))
    return true
  })
  assert.equal(calls.length, 1)
})

test('only code OTP via email, SMS and WhatsApp, with E.164 phone numbers', async () => {
  for (const channel of ['sms', 'whatsapp']) {
    const destination = '+12025550123'
    handler = () => ok({ ...successes[0], channel, destination }, 201)
    const result = await otp.send({ ...send, channel, destination })
    assert.equal(result.channel, channel)
    assert.equal(result.destination, destination)
    for (const invalid of ['12345678', '+012345678', '+1234567', '+1234567890123456']) {
      await assert.rejects(otp.send({ ...send, channel, destination: invalid }), { kind: 'input' })
    }
  }
  await assert.rejects(otp.send({ ...send, channel: 'voice' }), { kind: 'input' })
  await assert.rejects(otp.send({ ...send, verificationType: 'hybrid' }), { kind: 'input' })
  assert.equal(calls.length, 2)
})

test('a byte change in the signed JSON changes the signature', async () => {
  handler = () => ok(successes[0], 201)
  await otp.send({ ...send, purpose: send.purpose + '1' })
  assert.notEqual(calls[0].headers['X-Signature'], fixture.vectors[0].signature)
})

test('the SDK strips optional confidential fields from creation and resend', async () => {
  for (const i of [0, 3]) {
    handler = () =>
      ok({ ...successes[i], verificationUrl: 'private-link', other: 'unexpected' }, i === 0 ? 201 : 200)
    const result = await invoke[i]()
    assert.equal(result.contextToken, undefined)
    assert.equal(result.verificationUrl, undefined)
    assert.equal(result.other, undefined)
    assert.equal(result.expiresAt, successes[i].expiresAt)
  }
})

test('inconsistent responses cannot complete an operation', async () => {
  for (const [i, change] of [
    [0, { channel: 'voice' }],
    [0, { expiresAt: '123' }],
    [0, { appliedTtlSec: -1 }],
    [1, { message: prior.message }],
    [3, { resendCount: -1 }],
    [4, { status: 'PENDING' }],
    [4, { challengeId: 'other' }]
  ]) {
    handler = () => ok({ ...successes[i], ...change }, i === 0 ? 201 : 200)
    await assert.rejects(invoke[i](), { kind: 'protocol' })
  }
})

test('delivery requires an explicit opt-in to omit test mode', async () => {
  handler = () => ok(successes[0], 201)
  await otp.send(send, Object.create({ testMode: false, idempotencyKey: 'inherited' }))
  assert.equal(calls[0].headers['X-Test-Mode'], 'true')
  assert.equal(calls[0].headers['Idempotency-Key'], undefined)
})

test('the expected session cannot change while the request is in flight', async () => {
  const session = { ...expected }
  handler = () => {
    session.tenantId = 'different'
    return ok({ ...successes[2], tenantId: session.tenantId })
  }
  await assert.rejects(otp.validate(validate, session), { kind: 'session' })
})
