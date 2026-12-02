// Key handling shared (byte-for-byte) with the PC side: see src/RemoteConnect.Common/KeyCrypto.cs.
//
// Key = 8 characters of Crockford base32 (no I, L, O, U) = 40 bits.
// PBKDF2-SHA256(key, "RemoteConnect/v1", 200k) -> 48 bytes:
//   bytes  0..15 -> room id (hex)  : what the broker sees
//   bytes 16..47 -> auth key       : never leaves the phone / PC

export const KEY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const KEY_LENGTH = 8;
const SALT = "RemoteConnect/v1";
const ITERATIONS = 200_000;

const enc = new TextEncoder();

export function normalizeKey(raw) {
  return (raw || "")
    .toUpperCase()
    .replace(/[\s\-_]/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");
}

export function isValidKey(k) {
  if (k.length !== KEY_LENGTH) return false;
  for (const ch of k) if (!KEY_ALPHABET.includes(ch)) return false;
  return true;
}

export const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, "0")).join("");
export const b64 = (u8) => btoa(String.fromCharCode(...u8));
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

export async function deriveKeys(key) {
  const base = await crypto.subtle.importKey("raw", enc.encode(key), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(SALT), iterations: ITERATIONS },
      base,
      48 * 8,
    ),
  );
  return { roomId: hex(bits.slice(0, 16)), authKey: bits.slice(16, 48) };
}

export async function hmac(keyBytes, text) {
  const k = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(text)));
}

export function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
