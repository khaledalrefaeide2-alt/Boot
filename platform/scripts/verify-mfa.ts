import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  encodeAuthenticatorSeed, hashRecoveryCode, matchAuthenticatorStep, newAuthenticatorSeed,
  newRecoveryCodes, openSeed, sealSeed, totpAt,
} from '../src/lib/auth/mfa-crypto';

// RFC 6238 Appendix B, SHA-1 with the published deterministic test seed.
const vectorSeed = Buffer.from('12345678901234567890');
const vectors: [number, string][] = [
  [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'],
  [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130'],
];
for (const [seconds, expected] of vectors) assert.equal(totpAt(vectorSeed, Math.floor(seconds / 30), 8), expected);
assert.equal(encodeAuthenticatorSeed(Buffer.from('foobar')), 'MZXW6YTBOI');
assert.equal(newAuthenticatorSeed().length, 20);
const now = 1_234_567_890_000;
const step = Math.floor(now / 30_000);
assert.equal(matchAuthenticatorStep(vectorSeed, totpAt(vectorSeed, step), now), step);
assert.equal(matchAuthenticatorStep(vectorSeed, totpAt(vectorSeed, step - 1), now), step - 1);
assert.equal(matchAuthenticatorStep(vectorSeed, 'no-code', now), null);

const key = Buffer.alloc(32, 7);
const cipher = sealSeed(vectorSeed, key, 'sample-a');
assert.deepEqual(openSeed(cipher, key, 'sample-a'), vectorSeed);
assert.notEqual(sealSeed(vectorSeed, key, 'sample-a'), cipher);
assert.throws(() => openSeed(cipher, key, 'sample-b'));
assert.throws(() => openSeed(cipher, Buffer.alloc(32, 8), 'sample-a'));

const recovery = newRecoveryCodes();
assert.equal(recovery.length, 10);
assert.equal(new Set(recovery).size, 10);
const code = recovery[0]!;
const hash = hashRecoveryCode(key, 'sample-a', code);
assert.ok(hash?.match(/^[a-f0-9]{64}$/));
assert.equal(hashRecoveryCode(key, 'sample-a', code.replace(/-/g, '').toLowerCase()), hash);
assert.notEqual(hashRecoveryCode(key, 'sample-b', code), hash);
assert.equal(hashRecoveryCode(key, 'sample-a', 'invalid'), null);

console.log('MFA: passed RFC TOTP, secret protection, and recovery-code tests');
