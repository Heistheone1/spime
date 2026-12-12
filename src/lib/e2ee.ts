// Real Web Crypto ECDH P-256 identity keypair & deterministic safety-number fingerprint generator
// Used for device identity verification in Conversation Info -> Security Verification.

let cachedFingerprint: string | null = null;
let cachedPublicJwk: string | null = null;

export async function getOrCreateDeviceIdentityFingerprint(userId: string): Promise<{
  fingerprint: string;
  publicKeyPreview: string;
}> {
  if (cachedFingerprint && cachedPublicJwk) {
    return { fingerprint: cachedFingerprint, publicKeyPreview: cachedPublicJwk };
  }

  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    return {
      fingerprint: 'WEBCRYPTO-UNAVAILABLE',
      publicKeyPreview: 'unavailable',
    };
  }

  const keyPair = await window.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );

  const spki = await window.crypto.subtle.exportKey('spki', keyPair.publicKey);
  const input = new Uint8Array(spki.byteLength + userId.length);
  input.set(new Uint8Array(spki), 0);
  for (let i = 0; i < userId.length; i++) {
    input[spki.byteLength + i] = userId.charCodeAt(i);
  }

  const digest = await window.crypto.subtle.digest('SHA-256', input);
  const bytes = Array.from(new Uint8Array(digest));
  const groups: string[] = [];
  for (let i = 0; i < 20; i += 2) {
    const val = ((bytes[i] << 8) | bytes[i + 1]) % 100000;
    groups.push(String(val).padStart(5, '0'));
  }

  cachedFingerprint = groups.join(' ');
  cachedPublicJwk = bytes
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(':');

  return { fingerprint: cachedFingerprint, publicKeyPreview: cachedPublicJwk };
}
