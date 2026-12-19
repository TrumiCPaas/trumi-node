import { createHash, createHmac } from 'node:crypto'
import { TrumiError } from './error.js'
import type { DeliveryOptions, TrumiOptions } from './types.js'

type RecordValue = Record<string, unknown>
const isObject = (v: unknown): v is RecordValue => !!v && typeof v === 'object' && !Array.isArray(v)
const isKey = (v: unknown): v is string =>
  typeof v === 'string' && /^[\x21-\x7e]{1,255}$/.test(v) && !v.includes(',')

function origin(value: string) {
  try {
    const url = new URL(value)
    if (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (value === url.origin || value === url.origin + '/')
    )
      return url.origin
  } catch {
    /* URL parser errors may include the submitted value. */
  }
  throw new TrumiError('config')
}

async function readJson(response: Response): Promise<RecordValue | undefined> {
  if (!response.body) return undefined
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let total = 0,
    body = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > 64 * 1024) {
        await reader.cancel()
        return undefined
      }
      body += decoder.decode(value, { stream: true })
    }
    const result: unknown = JSON.parse(body + decoder.decode())
    return isObject(result) ? result : undefined
  } catch {
    return undefined
  } finally {
    reader.releaseLock()
  }
}

export function transport(config: TrumiOptions) {
  const { baseUrl, apiKey, apiSecret, timeoutMs = 10_000 } = config ?? {}
  if (
    !isKey(apiKey) ||
    typeof apiSecret !== 'string' ||
    !apiSecret.trim() ||
    apiSecret !== apiSecret.trim() ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 120_000
  )
    throw new TrumiError('config')
  const base = origin(baseUrl)

  return async (path: string, data: RecordValue | undefined, status: number, options?: DeliveryOptions) => {
    const body = data === undefined ? '' : JSON.stringify(data)
    const time = Math.floor(Date.now() / 1000).toString()
    const hash = createHash('sha256').update(body, 'utf8').digest('hex')
    const signature = createHmac('sha256', apiSecret)
      .update(['POST', path, time, hash].join('\n'))
      .digest('hex')
    const headers: Record<string, string> = {
      'X-API-Key': apiKey,
      'X-Timestamp': time,
      'X-Signature': 'sha256=' + signature,
      Accept: 'application/json'
    }
    if (body) headers['Content-Type'] = 'application/json'
    if (options !== undefined) {
      if (!isObject(options)) throw new TrumiError('input')
      const testMode = Object.hasOwn(options, 'testMode') ? options.testMode : undefined
      const idempotencyKey = Object.hasOwn(options, 'idempotencyKey') ? options.idempotencyKey : undefined
      if (testMode !== undefined && typeof testMode !== 'boolean') throw new TrumiError('input')
      if (testMode !== false) headers['X-Test-Mode'] = 'true'
      if (idempotencyKey !== undefined) {
        if (!isKey(idempotencyKey)) throw new TrumiError('input')
        headers['Idempotency-Key'] = idempotencyKey
      }
    }
    const signal = AbortSignal.timeout(timeoutMs)
    try {
      const response = await fetch(base + path, {
        method: 'POST',
        headers,
        body: body || undefined,
        signal,
        redirect: 'manual'
      })
      const cached = response.headers.get('x-idempotency-cached') === 'true'
      const json = await readJson(response)
      if (signal.aborted) throw new TrumiError('timeout', response.status, { cached })
      if (response.status === 202) throw new TrumiError('pending', 202, { cached })
      if (!response.ok) {
        const retry = response.headers.get('retry-after')
        const seconds =
          retry && /^\d+$/.test(retry) && Number.isSafeInteger(Number(retry)) ? Number(retry) : undefined
        throw new TrumiError('http', response.status, {
          cached,
          error: json?.error,
          attemptsLeft: json?.attemptsLeft,
          retryAfterSeconds: seconds ?? json?.retryAfterSeconds
        })
      }
      if (response.status !== status || !json) throw new TrumiError('protocol', response.status, { cached })
      return { json, cached }
    } catch (error) {
      if (error instanceof TrumiError) throw error
      throw new TrumiError(signal.aborted ? 'timeout' : 'network')
    }
  }
}
