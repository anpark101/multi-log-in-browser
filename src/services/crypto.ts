/**
 * Client-side AES-256-GCM encryption with PBKDF2 key derivation.
 *
 * The master password never leaves the device. Each envelope carries its
 * own random salt + IV, so encrypting the same bundle twice produces
 * different ciphertexts.
 */

export interface EncryptionEnvelope {
  v: 1;
  algo: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // base64
  iv: string; // base64
  data: string; // base64 ciphertext (includes GCM auth tag)
}

const PBKDF2_ITERATIONS = 310_000;
const KEY_LENGTH_BITS = 256;

function requireSubtle(): SubtleCrypto {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    throw new Error(
      'Web Crypto is unavailable in this context. Open the app over HTTPS (or inside the installed APK) to use encrypted sync.',
    );
  }
  return window.crypto.subtle;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function utf8ToBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

/** Encode arbitrary UTF-8 text to base64 (for the GitHub Contents API). */
export function utf8ToBase64(text: string): string {
  return bytesToBase64(utf8ToBytes(text));
}

export function base64ToUtf8(b64: string): string {
  return bytesToUtf8(base64ToBytes(b64));
}

function asBufferSource(bytes: Uint8Array): BufferSource {
  // Copy into a freshly allocated ArrayBuffer-backed view so the result is
  // assignable to BufferSource across TS DOM lib versions.
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy as BufferSource;
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = requireSubtle();
  if (!password) throw new Error('Master encryption password is empty.');
  const material = await subtle.importKey('raw', asBufferSource(utf8ToBytes(password)), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: asBufferSource(salt), iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: KEY_LENGTH_BITS },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptText(plaintext: string, password: string): Promise<string> {
  const subtle = requireSubtle();
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  const ciphertext = new Uint8Array(
    await subtle.encrypt({ name: 'AES-GCM', iv: asBufferSource(iv) }, key, asBufferSource(utf8ToBytes(plaintext))),
  );
  const envelope: EncryptionEnvelope = {
    v: 1,
    algo: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(ciphertext),
  };
  return JSON.stringify(envelope);
}

export async function decryptText(envelopeJson: string, password: string): Promise<string> {
  const subtle = requireSubtle();
  let envelope: EncryptionEnvelope;
  try {
    envelope = JSON.parse(envelopeJson) as EncryptionEnvelope;
  } catch {
    throw new Error('Encrypted file is not a valid encryption envelope.');
  }
  if (envelope.algo !== 'AES-GCM' || envelope.kdf !== 'PBKDF2-SHA256' || !envelope.salt || !envelope.iv || !envelope.data) {
    throw new Error('Unsupported encryption format.');
  }
  const key = await deriveKey(password, base64ToBytes(envelope.salt), envelope.iterations || PBKDF2_ITERATIONS);
  try {
    const plaintext = await subtle.decrypt(
      { name: 'AES-GCM', iv: asBufferSource(base64ToBytes(envelope.iv)) },
      key,
      asBufferSource(base64ToBytes(envelope.data)),
    );
    return bytesToUtf8(new Uint8Array(plaintext));
  } catch {
    throw new Error('Decryption failed — wrong master password or corrupted encrypted data.');
  }
}
