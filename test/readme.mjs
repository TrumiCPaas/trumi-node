// Executed only in the clean consumer, using the code block compiled from README.md.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { simulator, trusted, destination } from './simulator.mjs'
import { fake, localOnly } from './local-fetch.mjs'

test('README · installed SDK validates only a fresh assertion for the original session', async (t) => {
  const sim = await simulator()
  const restore = localOnly(sim.port)
  t.after(async () => {
    restore()
    await sim.close()
  })
  Object.assign(process.env, fake)
  const { startLogin, confirmLogin } = await import('../compiled/quickstart.js')
  const session = await startLogin(trusted, destination, 'login')
  const code = sim.codeFor(session.challengeId)
  assert.equal(await confirmLogin(session, '000000'), false)
  assert.equal(await confirmLogin(session, code), true)
  assert.equal(await confirmLogin(session, code), false)
  assert.deepEqual(
    sim.calls.map((c) => c.action),
    ['send', 'verify', 'verify', 'validate-assertion', 'verify']
  )
})
