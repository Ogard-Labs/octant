// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNewThreadAttachments } from "./useNewThreadAttachments";

const { pick, discard, read, uploadAll } = vi.hoisted(() => ({
  pick: vi.fn(),
  discard: vi.fn(),
  read: vi.fn(),
  uploadAll: vi.fn(),
}));
vi.mock("./thread/pickAttachment", () => ({
  pickAttachment: pick,
  discardPickedCopy: discard,
  pasteClipboardImage: async () => ({ status: "empty" }),
}));
vi.mock("./thread/imageBytes", () => ({ readUriBytes: read }));
vi.mock("./thread/uploadThreadAttachment", () => ({
  TURN_ATTACHMENT_LIMITS: { chat: 2, work: 2, code: 2 },
  uploadStagedThreadAttachments: uploadAll,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const transport: MobileRemoteTransport = {
  hostId: "11111111-1111-4111-8111-111111111111",
  authenticatedFetch: vi.fn(),
};
const offer = { sources: ["library", "file"] as const, mediaTypes: ["*/*"] };

let files: ReturnType<typeof useNewThreadAttachments>;
const errors: string[] = [];
let root: ReturnType<typeof createRoot>;
function Holder() {
  files = useNewThreadAttachments({
    mode: "chat",
    offer,
    onError: (message) => errors.push(message),
  });
  return null;
}
beforeEach(async () => {
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Holder)));
});
afterEach(() => {
  act(() => root.unmount());
  errors.length = 0;
  vi.clearAllMocks();
});

const photo = (name: string) => ({
  status: "picked",
  uri: `file:///cache/${name}`,
  fileName: name,
  mediaType: "image/jpeg",
});

it("holds a chosen file until the thread exists, then sends it there and keeps no copy", async () => {
  pick.mockResolvedValueOnce(photo("error.jpg"));
  await act(async () => files.pick("library"));
  expect(files.held.map((file) => file.displayName)).toEqual(["error.jpg"]);
  // Nothing reaches a computer before there is a thread to hold it.
  expect(uploadAll).not.toHaveBeenCalled();

  read.mockResolvedValueOnce({ status: "ok", bytes: new Uint8Array([1, 2]) });
  uploadAll.mockResolvedValueOnce({
    status: "ok",
    uploaded: [{ id: "attachment-1", displayName: "error.jpg" }],
  });
  await act(async () => {
    await expect(files.upload(transport, "thread-1")).resolves.toEqual(["attachment-1"]);
  });
  expect(uploadAll).toHaveBeenCalledWith({
    onProgress: expect.any(Function),
    mode: "chat",
    transport,
    threadId: "thread-1",
    items: [{ displayName: "error.jpg", mediaType: "image/jpeg", bytes: new Uint8Array([1, 2]) }],
  });

  await act(async () => files.sent());
  expect(files.held).toEqual([]);
  expect(discard).toHaveBeenCalledWith("file:///cache/error.jpg");
});

it("keeps a file added while a send is on its way, which that send never carried", async () => {
  pick.mockResolvedValueOnce(photo("error.jpg"));
  await act(async () => files.pick("library"));
  read.mockResolvedValueOnce({ status: "ok", bytes: new Uint8Array([1]) });
  uploadAll.mockResolvedValueOnce({
    status: "ok",
    uploaded: [{ id: "attachment-1", displayName: "error.jpg" }],
  });
  await act(async () => {
    await files.upload(transport, "thread-1");
  });

  pick.mockResolvedValueOnce(photo("late.jpg"));
  await act(async () => files.pick("library"));
  await act(async () => files.sent());
  expect(files.held.map((file) => file.displayName)).toEqual(["late.jpg"]);
  expect(discard).toHaveBeenCalledWith("file:///cache/error.jpg");
  expect(discard).not.toHaveBeenCalledWith("file:///cache/late.jpg");
});

it("fails the send with the computer's reason and keeps the files for the next try", async () => {
  pick.mockResolvedValueOnce(photo("big.jpg"));
  await act(async () => files.pick("library"));
  read.mockResolvedValueOnce({ status: "ok", bytes: new Uint8Array([1]) });
  uploadAll.mockResolvedValueOnce({
    status: "failed",
    message: "That file is too large.",
    rejected: true,
  });
  await act(async () => {
    await expect(files.upload(transport, "thread-1")).rejects.toThrow("That file is too large.");
  });
  expect(files.held).toHaveLength(1);
  expect(discard).not.toHaveBeenCalled();
});

it("retries only missing files on the same checkout thread and keeps the original order", async () => {
  pick.mockResolvedValueOnce(photo("map.jpg")).mockResolvedValueOnce(photo("hotel.jpg"));
  await act(async () => files.pick("library"));
  await act(async () => files.pick("library"));
  read.mockResolvedValue({ status: "ok", bytes: new Uint8Array([1]) });
  uploadAll.mockResolvedValueOnce({
    status: "failed",
    rejected: false,
    message: "Offline",
    uploaded: [{ id: "map" }],
  });
  await act(async () => {
    await expect(files.upload(transport, "trip", files.held, "code")).rejects.toThrow("Offline");
  });
  expect(files.held).toHaveLength(2);
  const current = uploadAll.mock.calls.at(-1)?.[0] as {
    onProgress: (index: number, state: string) => void;
  };
  await act(async () => {
    current.onProgress(0, "uploaded");
    current.onProgress(1, "uploading");
  });
  expect(files.held.map(({ id }) => files.progress.get(id))).toEqual(["uploaded", "uploading"]);
  await act(async () => {
    current.onProgress(1, "failed");
  });
  expect(files.held.map(({ id }) => files.progress.get(id))).toEqual(["uploaded", "failed"]);
  uploadAll.mockResolvedValueOnce({ status: "ok", uploaded: [{ id: "hotel" }] });
  await act(async () => {
    await expect(files.upload(transport, "trip", files.held, "code")).resolves.toEqual([
      "map",
      "hotel",
    ]);
  });
  expect(uploadAll).toHaveBeenLastCalledWith(
    expect.objectContaining({
      mode: "code",
      existingCount: 1,
      items: [expect.objectContaining({ displayName: "hotel.jpg" })],
    }),
  );
  uploadAll.mockResolvedValueOnce({ status: "ok", uploaded: [{ id: "a" }, { id: "b" }] });
  await act(async () => {
    await expect(
      files.upload({ ...transport, hostId: "another-host" }, "trip", files.held, "code"),
    ).resolves.toEqual(["a", "b"]);
  });
  expect(uploadAll).toHaveBeenLastCalledWith(expect.objectContaining({ existingCount: 0 }));
  await act(async () => {
    current.onProgress(1, "uploaded");
  });
  expect(files.progress.size).toBe(0);
});

it("deletes the copy of a file taken off the message, and takes no more than a message carries", async () => {
  pick.mockResolvedValue(photo("a.jpg"));
  await act(async () => files.pick("library"));
  await act(async () => files.pick("library"));
  await act(async () => files.pick("library"));
  expect(files.held).toHaveLength(2);
  expect(errors).toEqual([
    "A message carries at most 2 attachments. Send the rest in a follow-up message.",
  ]);

  const [first] = files.held;
  await act(async () => files.remove(first?.id ?? ""));
  expect(files.held).toHaveLength(1);
  expect(discard).toHaveBeenCalledWith("file:///cache/a.jpg");
});

it("keeps the copies while they are sealed, though the page closes, and lets them go after", async () => {
  pick.mockResolvedValueOnce(photo("error.jpg"));
  await act(async () => files.pick("library"));
  let sealed!: (answer: string) => void;
  const keeping = files.whileKept(
    () =>
      new Promise<string>((resolve) => {
        sealed = resolve;
      }),
  );
  act(() => root.unmount());
  expect(discard).not.toHaveBeenCalled();
  sealed("kept");
  await expect(keeping).resolves.toBe("kept");
  expect(discard).toHaveBeenCalledExactlyOnceWith("file:///cache/error.jpg");
  root = createRoot(document.createElement("div"));
});
