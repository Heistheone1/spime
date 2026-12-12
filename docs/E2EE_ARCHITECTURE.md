# SPIME End-to-End Encryption (E2EE) Architecture

## Honest Implementation Status
SPIME currently operates with:
1. **Transport & Storage Authorization**: TLS in transit, scrypt password hashing, server-verified session tokens, and participant-scoped Row Level Security / API authorization checks.
2. **Client Web Crypto Identity Keys (Active)**: Each device generates a real non-extractable **ECDH P-256** keypair via `window.crypto.subtle` and computes a deterministic **SHA-256 Safety Number Fingerprint** visible in the Conversation Info -> Security Verification drawer so participants can verify identity keys out-of-band.
3. **Full Double-Ratchet Message Payload E2EE (Architecture Specification — Not Yet Active on Stored Messages)**:
   We deliberately do **not** claim messages in PostgreSQL/SQLite are end-to-end encrypted yet, because:
   - Server-side global message search (`GET /api/search`) indexes plaintext message bodies.
   - Server-side link/media metadata and disappearing-message sweeps operate on server records.

## Reviewed Protocol Plan (Signal Protocol / MLS)
To enable full E2EE without breaking SPIME's Lifetime Messages and multi-device sync:
1. **Key Agreement**: X3DH using Curve25519 / ECDH P-256 identity keys, signed pre-keys, and one-time pre-keys stored in `public.devices`.
2. **Session Ratchet**: Double Ratchet (`@privacyresearch/libsignal-protocol-typescript` or audited WebAssembly Signal/MLS implementation) for 1:1 chats, and Sender Keys / MLS (RFC 9420) for group chats.
3. **Feature Trade-Offs Under Full E2EE**:
   - **Global Server Search**: Must shift to client-side local index (IndexedDB) because the server cannot read ciphertext.
   - **Moderation & Abuse Reports**: Reporting a message must attach an explicit user-decrypted plaintext + message signature proof to `public.reports`.
   - **Lifetime Messages**: Keeping a message forever preserves the ciphertext + sender key material on authorized devices and exempts the ciphertext row from `expires_at` deletion.
