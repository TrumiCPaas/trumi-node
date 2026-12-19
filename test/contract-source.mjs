import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Compare a local OpenAPI checkout with the SDK's independent test data.
export function checkSource(dir, vectors, examples) {
  const spec = JSON.parse(readFileSync(join(dir, 'trumi-otp.json')))
  assert.equal(spec.info.version, '0.1.0-rc.4')
  assert.deepEqual(vectors, JSON.parse(readFileSync(join(dir, 'vectores.json'))))
  assert.equal(Object.keys(spec.paths).length, vectors.vectors.length)
  assert.deepEqual(spec.components.schemas.Send.properties.channel.enum, ['email', 'sms', 'whatsapp'])
  const actual = {}
  for (const [path, { post }] of Object.entries(spec.paths)) {
    const vector = vectors.vectors.find((v) => v.operationId === post.operationId)
    assert.equal(vector.path, path.replace('{id}', spec.components.parameters.ChallengeId.example))
    assert.equal(vector.method, 'POST')
    const responses = {}
    for (const [status, response] of Object.entries(post.responses)) {
      const json = response.content['application/json']
      const value = json?.example ?? json?.examples ?? response.content['text/plain']?.example
      if (value !== undefined) responses[status] = value
      if (status === '409' && ['sendOtp', 'resendOtp'].includes(post.operationId))
        assert.equal(response.content['text/plain'].example, 'Idempotency-Key reused with different payload')
    }
    actual[post.operationId] = responses
  }
  assert.deepEqual(actual, examples)
}
