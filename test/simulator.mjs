// Only for local examples. This process owns its in-memory codes. No external service or email.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes, randomInt, createHash, createHmac } from 'node:crypto'
import { fake } from './local-fetch.mjs'

export const trusted = Object.freeze({
  tenantId: 'example-tenant',
  apiClientId: 'example-client',
  purpose: 'inicio de sesión'
})
export const destination = 'persona@example.invalid'
const code = () => String(randomInt(100000, 1000000))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

export async function simulator() {
  const rows = new Map(),
    assertions = new Map(),
    receipts = new Map()
  let lastId = 0
  const calls = []
  const server = createServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      res.end(JSON.stringify(body))
    }
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const bytes = Buffer.concat(chunks)
      const method = req.method,
        path = req.url,
        headers = req.headers
      const timestamp = headers['x-timestamp']
      const canonical = [method, path, timestamp, hash(bytes)].join('\n')
      const signature =
        'sha256=' + createHmac('sha256', fake.TRUMI_API_SECRET).update(canonical).digest('hex')
      if (
        method !== 'POST' ||
        headers['x-signature'] !== signature ||
        headers['x-api-key'] !== fake.TRUMI_API_KEY ||
        !/^\d{10}$/.test(timestamp) ||
        Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300
      ) {
        return send(401, { error: 'UNAUTHORIZED' })
      }
      const body = bytes.length ? JSON.parse(bytes.toString('utf8')) : {}
      const action = path.split('/').at(-1)
      const delivery = ['send', 'resend'].includes(action)
      const key = headers['idempotency-key']
      const slot = key && action + ':' + key
      calls.push({ action, path, key, test: headers['x-test-mode'] === 'true' })
      if (delivery && headers['x-test-mode'] !== 'true') return send(403, { error: 'FEATURE_NOT_AVAILABLE' })
      if (slot && receipts.has(slot)) {
        const previous = receipts.get(slot)
        if (previous.hash !== hash(bytes) || previous.path !== path) {
          res.writeHead(409, { 'Content-Type': 'text/plain' })
          return res.end('Idempotency-Key reused with different payload')
        }
        return send(previous.status, previous.output, { ...previous.headers, 'X-Idempotency-Cached': 'true' })
      }
      function record(status, output, headers = {}) {
        if (slot) receipts.set(slot, { status, output, hash: hash(bytes), path, headers })
        return send(status, output, headers)
      }
      if (path === '/v1/challenges/send') {
        const challengeId = 'chg_local_' + ++lastId
        const expiresAt = new Date(Date.now() + 300000).toISOString()
        const delivery = { challengeId, expiresAt, channel: body.channel, destination: body.destination }
        rows.set(challengeId, {
          delivery,
          purpose: body.purpose,
          code: code(),
          state: 'pending',
          resendCount: 0
        })
        return record(201, { ...delivery, appliedTtlSec: 300, contextToken: 'opaque-example-only' })
      }
      if (path === '/v1/challenges/validate-assertion') {
        const proof = assertions.get(body.assertionToken)
        return proof ? send(200, proof) : send(401, { error: 'INVALID_TOKEN' })
      }
      const challengeId = action === 'verify' ? body.challengeId : path.split('/').at(-2)
      const row = rows.get(challengeId)
      if (!row) return send(404, { error: 'NOT_FOUND' })
      if (row.state === 'expired') return send(410, { error: 'CHALLENGE_EXPIRED' })
      if (action === 'verify' && row.state === 'verified')
        return send(200, { message: 'Challenge already verified', challengeId })
      if (row.state !== 'pending') return send(409, { error: 'INVALID_STATUS' })
      if (path === '/v1/challenges/verify') {
        if (body.code !== row.code)
          return send(401, { error: 'INVALID_CODE', attemptsLeft: 2, message: 'private simulator response' })
        row.state = 'verified'
        row.assertionToken = randomBytes(24).toString('hex')
        assertions.set(row.assertionToken, {
          ...trusted,
          challengeId,
          purpose: row.purpose,
          status: 'verified',
          valid: true,
          verifiedAt: Math.floor(Date.now() / 1000)
        })
        return send(200, {
          message: 'Challenge verified successfully',
          challengeId,
          assertionToken: row.assertionToken
        })
      }
      if (bytes.length !== 0) return send(400, { error: 'VALIDATION_ERROR' })
      if (path === '/v1/challenges/' + challengeId + '/resend') {
        if (row.resendCount)
          return record(429, { error: 'RESEND_COOLDOWN', retryAfterSeconds: 30 }, { 'Retry-After': '30' })
        row.code = code()
        return record(200, { ...row.delivery, resendCount: ++row.resendCount })
      }
      if (path === '/v1/challenges/' + challengeId + '/cancel') {
        row.state = 'cancelled'
        return send(200, { challengeId, status: 'CANCELLED' })
      }
      return send(404, { error: 'NOT_FOUND' })
    } catch {
      send(400, { error: 'VALIDATION_ERROR' })
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    port: server.address().port,
    calls,
    codeFor: (challengeId) => rows.get(challengeId).code,
    expire: (challengeId) => {
      rows.get(challengeId).state = 'expired'
    },
    close: () =>
      new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
  }
}
