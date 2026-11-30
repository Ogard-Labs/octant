import { describe, expect, it, vi } from "vitest";
import {
  readMobileAttachmentPicture,
  type MobileAttachmentPictureTarget,
} from "./mobileAttachmentPictureClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const transportAnswering = (answer: () => Promise<Response>) => {
  const authenticatedFetch = vi.fn(answer);
  const transport: MobileRemoteTransport = {
    hostId: "11111111-1111-4111-8111-111111111111",
    authenticatedFetch: authenticatedFetch as MobileRemoteTransport["authenticatedFetch"],
  };
  return { transport, authenticatedFetch };
};
const attachment = {
  threadId: "30000000-0000-4000-8000-000000000001",
  attachmentId: "40000000-0000-4000-8000-000000000001",
  mediaType: "image/png",
  byteLength: 2048,
  digest: "a".repeat(64),
} as const;
const target = (mode: MobileAttachmentPictureTarget["mode"]): MobileAttachmentPictureTarget => ({
  mode,
  ...attachment,
});
const jpeg = new Uint8Array([0xff, 0xd8, 0xff]);
const picture = async () => new Response(jpeg, { headers: { "content-type": "image/jpeg" } });

describe("the phone's picture of an attachment", () => {
  it("asks Chat by the attachment's own path with the thread in its header", async () => {
    const { transport, authenticatedFetch } = transportAnswering(picture);
    await expect(readMobileAttachmentPicture(transport, target("chat"), "small")).resolves.toEqual({
      status: "found",
      mediaType: "image/jpeg",
      bytes: jpeg,
    });
    expect(authenticatedFetch).toHaveBeenCalledWith({
      method: "GET",
      path: `/api/chat/attachments/${attachment.attachmentId}/picture`,
      query: "?size=small",
      headers: { "x-octant-chat-thread-id": attachment.threadId },
    });
  });

  it("asks Work and Code with what the thread recorded for the attachment", async () => {
    for (const mode of ["work", "code"] as const) {
      const { transport, authenticatedFetch } = transportAnswering(picture);
      await readMobileAttachmentPicture(transport, target(mode), "large");
      expect(authenticatedFetch).toHaveBeenCalledWith({
        method: "GET",
        path: `/api/${mode}/attachments/picture`,
        query: `?thread=${attachment.threadId}&attachment=${attachment.attachmentId}&mediaType=image%2Fpng&byteLength=2048&digest=${attachment.digest}&size=large`,
      });
    }
  });

  it("says an attachment has no picture, and does not take another type for one", async () => {
    for (const answer of [
      async () => new Response("{}", { status: 404 }),
      async () => new Response("{}", { status: 400 }),
      async () => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }),
      async () => new Response(new Uint8Array(), { headers: { "content-type": "image/png" } }),
    ]) {
      const { transport } = transportAnswering(answer);
      await expect(
        readMobileAttachmentPicture(transport, target("work"), "small"),
      ).resolves.toEqual({ status: "none" });
    }
  });

  it("leaves the question open when the computer cannot be asked", async () => {
    const refused = transportAnswering(async () => new Response("{}", { status: 503 }));
    await expect(
      readMobileAttachmentPicture(refused.transport, target("code"), "small"),
    ).resolves.toEqual({ status: "unavailable" });
    const unreachable = transportAnswering(async () => {
      throw new Error("offline");
    });
    await expect(
      readMobileAttachmentPicture(unreachable.transport, target("code"), "small"),
    ).resolves.toEqual({ status: "unavailable" });
  });
});
