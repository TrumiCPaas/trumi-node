// Test harness only. Routes this process exclusively to the ephemeral simulator.
export const origin = 'https://trumi.example.invalid'
export const fake = Object.freeze({
  TRUMI_API_URL: origin,
  TRUMI_API_KEY: 'example-only',
  TRUMI_API_SECRET: 'local-only-not-a-key'
})
const nativeFetch = globalThis.fetch
export function localOnly(port) {
  if (!/^[1-9][0-9]{0,4}$/.test(String(port)) || Number(port) > 65535) throw new Error('Invalid local port')
  const url = 'http://127.0.0.1:' + port
  globalThis.fetch = (input, init) => {
    const request = new URL(input)
    if (
      request.origin !== origin ||
      init?.headers?.['X-API-Key'] !== fake.TRUMI_API_KEY ||
      !request.pathname.startsWith('/v1/challenges/') ||
      init.method !== 'POST' ||
      init.redirect !== 'manual'
    )
      throw new Error('Local simulation accepts synthetic requests only')
    return nativeFetch(url + request.pathname, init)
  }
  return () => {
    globalThis.fetch = nativeFetch
  }
}
