import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { readMobileProjectIcon } from "./mobileProjectIconClient";

const projectId = "20000000-0000-4000-8000-000000000001";
const draws = ["image/png", "image/x-icon"] as const;
const transportAnswering = (answer: () => Promise<Response>) => {
  const authenticatedFetch = vi.fn(answer);
  const transport: MobileRemoteTransport = {
    hostId: "11111111-1111-4111-8111-111111111111",
    authenticatedFetch: authenticatedFetch as MobileRemoteTransport["authenticatedFetch"],
  };
  return { transport, authenticatedFetch };
};

describe("a Project's icon on the phone", () => {
  it("reads the icon its computer found, by the Project's own route, naming the types it draws", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const { transport, authenticatedFetch } = transportAnswering(
      async () => new Response(png, { headers: { "content-type": "image/png" } }),
    );
    await expect(readMobileProjectIcon(transport, projectId, draws)).resolves.toEqual({
      status: "found",
      mediaType: "image/png",
      bytes: png,
    });
    expect(authenticatedFetch).toHaveBeenCalledWith({
      method: "GET",
      path: `/api/projects/${projectId}/icon`,
      headers: { accept: "image/png, image/x-icon" },
    });
  });

  it("says a Project has none, which is the ordinary answer", async () => {
    const { transport } = transportAnswering(async () => new Response("{}", { status: 404 }));
    await expect(readMobileProjectIcon(transport, projectId, draws)).resolves.toEqual({
      status: "none",
    });
  });

  it("leaves the question open when the computer cannot be asked", async () => {
    const refused = transportAnswering(async () => new Response("{}", { status: 503 }));
    await expect(readMobileProjectIcon(refused.transport, projectId, draws)).resolves.toEqual({
      status: "unavailable",
    });
    const unreachable = transportAnswering(async () => {
      throw new Error("offline");
    });
    await expect(readMobileProjectIcon(unreachable.transport, projectId, draws)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("takes no answer that is not an icon: another type, nothing, or more than an icon weighs", async () => {
    const html = transportAnswering(
      async () => new Response("<html>", { headers: { "content-type": "text/html" } }),
    );
    await expect(readMobileProjectIcon(html.transport, projectId, draws)).resolves.toEqual({
      status: "none",
    });
    const large = transportAnswering(
      async () =>
        new Response(new Uint8Array(262_145), { headers: { "content-type": "image/png" } }),
    );
    await expect(readMobileProjectIcon(large.transport, projectId, draws)).resolves.toEqual({
      status: "none",
    });
  });
});
