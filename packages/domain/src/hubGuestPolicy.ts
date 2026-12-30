/** How long before a Tailscale certificate expires the host asks for a new one. */
export const TAILSCALE_CERTIFICATE_RENEW_BEFORE_MS = 14 * 24 * 60 * 60 * 1_000;

export type CertificateRenewal =
  | { readonly status: "current"; readonly renewAt: number }
  | { readonly status: "due"; readonly renewAt: number }
  | { readonly status: "expired" };

/**
 * Whether a certificate is still good, due for renewal, or past its end.
 * Renewal is due once less than `renewBeforeMs` of its life remains; a host
 * that was asleep through the whole window finds it expired and asks anew.
 */
export function tailscaleCertificateRenewal(input: {
  readonly notAfter: number;
  readonly now: number;
  readonly renewBeforeMs?: number;
}): CertificateRenewal {
  if (input.now >= input.notAfter) return { status: "expired" };
  const renewAt = input.notAfter - (input.renewBeforeMs ?? TAILSCALE_CERTIFICATE_RENEW_BEFORE_MS);
  return input.now >= renewAt ? { status: "due", renewAt } : { status: "current", renewAt };
}
