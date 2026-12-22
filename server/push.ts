// Web push, as in RFC 8291 (encryption) and RFC 8292 (sender identity). Works for Android and for iPhone apps on the Home Screen.
const text = new TextEncoder()
export const b64 = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } }
export type Vapid = { publicKey: string; privateJwk: JsonWebKey }
const EC = { name: 'ECDH', namedCurve: 'P-256' }

export async function newVapid(): Promise<Vapid> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
  return {
    publicKey: b64((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer),
    privateJwk: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey,
  }
}

async function hkdf(salt: Uint8Array, secret: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey('raw', secret as BufferSource, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, length * 8),
  )
}

/** `fixed` is only for checking this against the worked example in the standard. */
export async function encrypt(message: string, sub: Subscription, fixed?: { pair: CryptoKeyPair; salt: Uint8Array }) {
  const theirs = unb64(sub.keys.p256dh),
    pair = fixed?.pair ?? ((await crypto.subtle.generateKey(EC, true, ['deriveBits'])) as CryptoKeyPair),
    salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const ours = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)
  const theirKey = await crypto.subtle.importKey('raw', theirs as BufferSource, EC, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirKey } as EcdhKeyDeriveParams, pair.privateKey, 256))
  const ikm = await hkdf(unb64(sub.keys.auth), shared, join(text.encode('WebPush: info\0'), theirs, ours), 32)
  const key = await crypto.subtle.importKey('raw', (await hkdf(salt, ikm, text.encode('Content-Encoding: aes128gcm\0'), 16)) as BufferSource, 'AES-GCM', false, ['encrypt'])
  const iv = await hkdf(salt, ikm, text.encode('Content-Encoding: nonce\0'), 12)
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, join(text.encode(message), new Uint8Array([2])) as BufferSource),
  )
  return join(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, sealed)
}

export async function sendPush(sub: Subscription, message: string, vapid: Vapid, contact: string, send: typeof fetch) {
  const part = (o: object) => b64(text.encode(JSON.stringify(o)))
  const claim = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`
  const key = await crypto.subtle.importKey('jwk', vapid.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const signature = b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, text.encode(claim)))
  const answer = await send(sub.endpoint, {
    method: 'POST',
    headers: {
      TTL: '43200',
      Urgency: 'high',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      Authorization: `vapid t=${claim}.${signature}, k=${vapid.publicKey}`,
    },
    body: (await encrypt(message, sub)) as BodyInit,
  })
  return answer.status
}
