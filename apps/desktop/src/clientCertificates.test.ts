import { describe, expect, it, vi } from "vitest";
import {
  refuseClientCertificatesWithoutPage,
  type ClientCertificateEvents,
} from "./clientCertificates";

function installed() {
  let listener: Parameters<ClientCertificateEvents["on"]>[1] | undefined;
  refuseClientCertificatesWithoutPage({
    on: (_event, handler) => {
      listener = handler;
    },
  });
  if (listener === undefined) throw new Error("No client certificate listener was installed.");
  return listener;
}

describe("client certificates for requests without a page", () => {
  it("continues a request from no page without any of the person's certificates", () => {
    const preventDefault = vi.fn();
    const callback = vi.fn();
    installed()({ preventDefault }, null, "example.com:443", [], callback);
    expect(preventDefault).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledWith();
  });

  it("leaves a page's request to the handler of its own web contents", () => {
    const preventDefault = vi.fn();
    const callback = vi.fn();
    installed()({ preventDefault }, {}, "example.com:443", [], callback);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
  });
});
