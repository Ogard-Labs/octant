import { describe, expect, it } from "vitest";
import {
  holdMobileThreadAttachment,
  MOBILE_ATTACHMENT_MAX_BYTES,
  mobileAttachmentOffer,
  mobileModeAttachmentOffer,
  uploadMobileFolderlessAttachment,
  uploadMobileCheckoutAttachment,
  uploadMobileFolderAttachment,
} from "./mobileAttachmentClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import type { MobileModelOption } from "./mobileProviderClient";

const threadId = "00000000-0000-4000-8000-000000000201";
const attachmentId = "00000000-0000-4000-8000-000000000301";
const digest = "a".repeat(64);

function option(
  attachmentModalities: MobileModelOption["attachmentModalities"],
): MobileModelOption {
  return {
    id: "p1::m1",
    providerInstanceId: "p1",
    modelId: "m1",
    label: "Model",
    detail: "Provider",
    attachmentModalities,
  };
}

interface Recorded {
  readonly method: string;
  readonly path: string;
  readonly contentType?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string | Uint8Array;
}

function recordingTransport(answer: (request: Recorded) => Response): {
  readonly transport: MobileRemoteTransport;
  readonly requests: Recorded[];
} {
  const requests: Recorded[] = [];
  return {
    requests,
    transport: {
      hostId: "host-1",
      authenticatedFetch: async (request) => {
        requests.push(request);
        return answer(request);
      },
    },
  };
}

describe("what a phone may attach to a thread", () => {
  it("offers every thread any file, and the camera only when the thread's model takes images", () => {
    for (const mode of ["chat", "work", "code"] as const) {
      expect(mobileAttachmentOffer(mode, option(["image", "document"]))).toEqual({
        sources: ["camera", "library", "file"],
        mediaTypes: ["*/*"],
      });
      expect(mobileAttachmentOffer(mode, option(["document"]))).toEqual({
        sources: ["file"],
        mediaTypes: ["*/*"],
      });
    }
    // A Chat model that reads text alone still takes a text file, as text.
    expect(mobileAttachmentOffer("chat", option([]))).toEqual({
      sources: ["file"],
      mediaTypes: ["*/*"],
    });
  });

  it("offers nothing when the host does not list the thread's model as ready", () => {
    expect(mobileAttachmentOffer("chat", undefined)).toEqual({ sources: [], mediaTypes: [] });
  });
});

describe("uploading a phone attachment to the thread's own route", () => {
  const photo = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);

  it("stages a Work photo under the folder thread's identity", async () => {
    const { transport, requests } = recordingTransport(() =>
      Response.json({
        attachmentId,
        displayName: "photo.jpg",
        mediaType: "image/jpeg",
        byteLength: 4,
        digest,
      }),
    );

    const reference = await uploadMobileFolderAttachment({
      transport,
      threadId,
      attachmentId,
      displayName: "photo.jpg",
      mediaType: "image/jpeg",
      bytes: photo,
    });

    expect(reference).toMatchObject({ attachmentId, byteLength: 4 });
    expect(requests).toEqual([
      {
        method: "PUT",
        path: "/api/work/attachments",
        contentType: "image/jpeg",
        headers: {
          "x-octant-work-thread-id": threadId,
          "x-octant-work-attachment-id": attachmentId,
          "x-octant-work-display-name": "photo.jpg",
        },
        body: photo,
      },
    ]);
  });

  it("stages a Code photo under the checkout thread's identity", async () => {
    const { transport, requests } = recordingTransport(() =>
      Response.json({
        attachmentId,
        displayName: "whiteboard 1.png",
        mediaType: "image/png",
        byteLength: 4,
        digest,
      }),
    );

    await uploadMobileCheckoutAttachment({
      transport,
      threadId,
      attachmentId,
      displayName: "whiteboard 1.png",
      mediaType: "image/png",
      bytes: photo,
    });

    expect(requests[0]).toMatchObject({
      method: "PUT",
      path: "/api/code/attachments",
      contentType: "image/png",
      headers: {
        "x-octant-code-thread-id": threadId,
        "x-octant-code-attachment-id": attachmentId,
        "x-octant-code-display-name": "whiteboard%201.png",
      },
    });
  });

  it("refuses a file the mode does not take or larger than a paired upload, without sending it", async () => {
    const { transport, requests } = recordingTransport(() => Response.json({}));
    const tooLarge = new Uint8Array(MOBILE_ATTACHMENT_MAX_BYTES + 1);

    await expect(
      uploadMobileFolderAttachment({
        transport,
        threadId,
        attachmentId,
        displayName: "notes",
        mediaType: "not a media type",
        bytes: photo,
      }),
    ).rejects.toMatchObject({ category: "rejected" });
    await expect(
      uploadMobileCheckoutAttachment({
        transport,
        threadId,
        attachmentId,
        displayName: "big.jpg",
        mediaType: "image/jpeg",
        bytes: tooLarge,
      }),
    ).rejects.toMatchObject({ category: "rejected" });
    await expect(
      uploadMobileFolderlessAttachment({
        transport,
        threadId,
        attachmentId,
        displayName: "big.jpg",
        mediaType: "image/jpeg",
        bytes: tooLarge,
      }),
    ).rejects.toMatchObject({ category: "rejected" });
    expect(requests).toEqual([]);
  });

  it("says the host refused an image it could not read", async () => {
    const { transport } = recordingTransport(() => new Response("{}", { status: 415 }));

    await expect(
      uploadMobileFolderAttachment({
        transport,
        threadId,
        attachmentId,
        displayName: "photo.jpg",
        mediaType: "image/jpeg",
        bytes: photo,
      }),
    ).rejects.toMatchObject({ category: "rejected" });
  });
});

describe("putting a file that waited on the computer", () => {
  const upload = (transport: MobileRemoteTransport) => ({
    transport,
    threadId,
    attachmentId,
    displayName: "notes.txt",
    mediaType: "text/plain",
    bytes: Uint8Array.from([1, 2, 3]),
  });
  const hold = (answer: () => Response, mode: "chat" | "code" = "code") =>
    holdMobileThreadAttachment(mode, upload(recordingTransport(answer).transport));

  it("tells held, refused, unclear and out of reach apart", async () => {
    const reference = {
      attachmentId,
      displayName: "notes.txt",
      mediaType: "text/plain",
      byteLength: 3,
      digest,
    };
    expect(await hold(() => Response.json(reference))).toEqual({ status: "held" });
    expect((await hold(() => new Response("", { status: 415 }))).status).toBe("refused");
    // An older computer answers a repeat with a conflict; the message settles it.
    expect(await hold(() => new Response("", { status: 409 }))).toEqual({ status: "unclear" });
    expect(await hold(() => new Response("", { status: 409 }), "chat")).toEqual({
      status: "unclear",
    });
    expect(
      await hold(() => {
        throw new Error("offline");
      }),
    ).toEqual({ status: "unreachable" });
  });

  it("offers what the mode takes while the computer's models are not read", () => {
    for (const mode of ["chat", "work", "code"] as const)
      expect(mobileModeAttachmentOffer(mode)).toEqual({
        sources: ["camera", "library", "file"],
        mediaTypes: ["*/*"],
      });
  });
});
