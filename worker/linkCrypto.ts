/**
 * Encryption at rest for stored Garmin links.
 *
 * The key is derived from the link code, and the Worker only ever stores a
 * HASH of that code. So KV on its own — a leaked export, a mis-scoped API
 * token, someone browsing the dashboard — yields neither working codes nor
 * usable Garmin tokens. The code has to arrive with a request for its record to
 * be readable at all.
 *
 * HKDF (not a slow password hash) is the right tool here because a link code is
 * 32 random bytes: there is nothing to brute-force.
 */

const encoder = new TextEncoder();

export interface SealedRecord {
  v: 2;
  iv: string;
  data: string;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

async function keyFor(linkCode: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(linkCode), 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode('fain-coach'),
      info: encoder.encode('garmin-link-v2'),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function isSealed(value: unknown): value is SealedRecord {
  return typeof value === 'object' && value !== null && (value as { v?: unknown }).v === 2;
}

/** `kvKey` is authenticated too, so a record can't be moved to another key. */
export async function seal(linkCode: string, kvKey: string, value: unknown): Promise<SealedRecord> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(kvKey) },
    await keyFor(linkCode),
    encoder.encode(JSON.stringify(value)),
  );
  return { v: 2, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

/** Throws if the code is wrong or the record was altered. */
export async function unseal<T>(linkCode: string, kvKey: string, record: SealedRecord): Promise<T> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(record.iv), additionalData: encoder.encode(kvKey) },
    await keyFor(linkCode),
    fromBase64(record.data),
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
