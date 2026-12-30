import { describe, expect, it } from "vitest";
import { TAILSCALE_CERTIFICATE_RENEW_BEFORE_MS, tailscaleCertificateRenewal } from "./index";

describe("when a Tailscale certificate is renewed", () => {
  const notAfter = Date.UTC(2027, 0, 1);

  it("leaves a certificate alone until less than two weeks of its life remain", () => {
    const now = notAfter - TAILSCALE_CERTIFICATE_RENEW_BEFORE_MS - 1;

    expect(tailscaleCertificateRenewal({ notAfter, now })).toEqual({
      status: "current",
      renewAt: notAfter - TAILSCALE_CERTIFICATE_RENEW_BEFORE_MS,
    });
  });

  it("renews from two weeks before the end up to the end", () => {
    expect(
      tailscaleCertificateRenewal({
        notAfter,
        now: notAfter - TAILSCALE_CERTIFICATE_RENEW_BEFORE_MS,
      }).status,
    ).toBe("due");
    expect(tailscaleCertificateRenewal({ notAfter, now: notAfter - 1 }).status).toBe("due");
  });

  it("reports a certificate past its end as expired", () => {
    expect(tailscaleCertificateRenewal({ notAfter, now: notAfter })).toEqual({ status: "expired" });
  });
});
