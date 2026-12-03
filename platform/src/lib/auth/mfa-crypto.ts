import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const INTERVAL_SECONDS = 30;

export function newAuthenticatorSeed(): Buffer {
  return randomBytes(20);
}

export function encodeAuthenticatorSeed(seed: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of seed) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32[(value >>> bits) & 31];
    }
  }
  if (bits) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

export function totpAt(seed: Buffer, step: number, digits = 6): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', seed).update(counter).digest();
  const offset = digest[digest.length - 1]! & 15;
  const value = (digest.readUInt32BE(offset) & 0x7fffffff) % (10 ** digits);
  return String(value).padStart(digits, '0');
}

export function matchAuthenticatorStep(seed: Buffer, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 1000 / INTERVAL_SECONDS);
  for (const step of [current, current - 1, current + 1]) {
    if (step >= 0 && timingSafeEqual(Buffer.from(totpAt(seed, step)), Buffer.from(code))) return step;
  }
  return null;
}

export function sealSeed(seed: Buffer, key: Buffer, userId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('boot-mfa-v1:' + userId));
  const body = Buffer.concat([cipher.update(seed), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString('base64url')).join('.');
}

export function openSeed(value: string, key: Buffer, userId: string): Buffer {
  const parts = value.split('.');
  if (parts.length !== 3) throw new Error('Invalid protected MFA record');
  const [iv, tag, body] = parts.map((part) => Buffer.from(part, 'base64url'));
  if (iv?.length !== 12 || tag?.length !== 16 || body?.length !== 20) throw new Error('Invalid protected MFA record');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from('boot-mfa-v1:' + userId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

export function newRecoveryCodes(): string[] {
  return Array.from({ length: 10 }, () => randomBytes(10).toString('hex').toUpperCase().match(/.{5}/g)!.join('-'));
}

export function hashRecoveryCode(key: Buffer, userId: string, code: string): string | null {
  const normalized = code.replace(/[\s-]/g, '').toUpperCase();
  if (!/^[0-9A-F]{20}$/.test(normalized)) return null;
  return createHmac('sha256', key).update('boot-mfa-recovery-v1:' + userId + ':').update(normalized).digest('hex');
}
