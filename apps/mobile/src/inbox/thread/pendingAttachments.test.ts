import { describe, expect, it } from "vitest";
import type { MobileModelOption } from "@octant/client-runtime";
import {
  modelOptionForThread,
  pendingAttachmentsReducer,
  releasedPreviews,
} from "./pendingAttachments";

const photo = { id: "att-1", displayName: "photo.png" };

describe("pending attachments", () => {
  it("keeps a picked attachment until the send succeeds", () => {
    const picked = pendingAttachmentsReducer([], { type: "uploaded", attachment: photo });

    expect(picked).toEqual([photo]);
    expect(pendingAttachmentsReducer(picked, { type: "sent" })).toEqual([]);
  });

  it("drops attachments when another thread is opened", () => {
    expect(pendingAttachmentsReducer([photo], { type: "thread-changed" })).toEqual([]);
  });

  it("removes one staged attachment without dropping the others", () => {
    const doc = { id: "att-2", displayName: "spec.pdf" };
    expect(pendingAttachmentsReducer([photo, doc], { type: "remove", id: photo.id })).toEqual([
      doc,
    ]);
  });

  it("releases a picture's copy when it is removed, sent or left behind, and not before", () => {
    const first = { ...photo, mediaType: "image/png", previewUri: "file:///cache/one.png" };
    const second = {
      id: "att-3",
      displayName: "two.png",
      mediaType: "image/png",
      previewUri: "file:///cache/two.png",
    };
    const doc = { id: "att-2", displayName: "spec.pdf", mediaType: "application/pdf" };
    const waiting = [first, doc, second];
    const after = (event: Parameters<typeof pendingAttachmentsReducer>[1]) =>
      releasedPreviews(waiting, pendingAttachmentsReducer(waiting, event));

    expect(after({ type: "staged", attachments: [photo] })).toEqual([]);
    expect(after({ type: "remove", id: doc.id })).toEqual([]);
    expect(after({ type: "remove", id: first.id })).toEqual([first.previewUri]);
    expect(after({ type: "sent" })).toEqual([first.previewUri, second.previewUri]);
    expect(after({ type: "thread-changed" })).toEqual([first.previewUri, second.previewUri]);
  });
});

describe("model option for a thread", () => {
  const options: ReadonlyArray<MobileModelOption> = [
    {
      id: "x",
      providerInstanceId: "p1",
      modelId: "m1",
      label: "One",
      detail: "",
      attachmentModalities: [],
    },
    {
      id: "y",
      providerInstanceId: "p1",
      modelId: "m2",
      label: "Two",
      detail: "",
      attachmentModalities: [],
    },
  ];

  it("selects the option matching the thread's provider and model once the list arrives", () => {
    const thread = { providerInstanceId: "p1", modelId: "m2" };

    expect(modelOptionForThread([], thread)).toBeUndefined();
    expect(modelOptionForThread(options, thread)?.id).toBe("y");
  });
});
