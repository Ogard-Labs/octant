/**
 * TLS 1.3 key-exchange groups offered by every Octant TLS server and client:
 * post-quantum hybrid ML-KEM-768 + X25519 first, with classical X25519 and
 * P-256 fallback so classical-only peers continue to connect.
 *
 * Verified across Node 24 (OpenSSL 3.5), Bun 1.4 (BoringSSL), and Electron 45
 * (BoringSSL).
 */
export const OCTANT_TLS_KEY_EXCHANGE_GROUPS = "X25519MLKEM768:X25519:P-256" as const;
