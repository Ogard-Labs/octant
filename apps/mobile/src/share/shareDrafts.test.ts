import { expect, it } from "vitest";
import { newShareDelivery, ShareDrafts } from "./shareDrafts";
import { SHARE_MAX_AGE_MS } from "./shareManifest";

const host = { hostId: "studio", hostKeyFingerprint: "fingerprint", keyId: "phone" };
const share = { id: crypto.randomUUID(), createdAt: new Date().toISOString() };
const draft = {
  ...host,
  ...share,
  composing: true,
  text: "Summarize this.",
  delivery: { ...newShareDelivery(2), attempted: true, typedByPerson: true },
};

function memory() {
  let text: string | null = null;
  return {
    load: async () => text,
    keep: async (next: string | undefined) => {
      text = next ?? null;
    },
  };
}

it("restores the exact draft and retry ids only for this staged share and this pairing", async () => {
  const sealed = memory();
  const first = new ShareDrafts(sealed);
  await first.load();
  first.remember(draft);
  await first.flush();
  const reopened = new ShareDrafts(sealed);
  await reopened.load();
  expect(reopened.read(share, [host])).toEqual(draft);
  expect(reopened.read({ ...share, createdAt: "another" }, [host])).toBeUndefined();
  expect(reopened.read(share, [{ ...host, keyId: "another" }])).toBeUndefined();
  reopened.sweep(undefined, Date.now());
  expect(reopened.read(share, [host])).toEqual(draft);
  reopened.sweep([{ ...host, hostKeyFingerprint: "another" }], Date.now());
  expect(reopened.read(share, [host])).toBeUndefined();
  expect(await sealed.load()).toBeNull();
});

it("keeps a long edit in memory, drops its typed claim on restart, and expires retry ids with the native share", async () => {
  const sealed = memory();
  const first = new ShareDrafts(sealed);
  await first.load();
  const text = "private".repeat(5000);
  first.remember({ ...draft, text });
  await first.flush();
  expect(first.read(share, [host])?.text).toBe(text);
  expect(await sealed.load()).not.toContain("private");
  const reopened = new ShareDrafts(sealed);
  await reopened.load();
  const restored = reopened.read(share, [host]);
  expect(restored?.delivery).toEqual({ ...draft.delivery, typedByPerson: false });
  expect(restored?.text).toBeUndefined();
  reopened.sweep([host], Date.now() + SHARE_MAX_AGE_MS);
  expect(await sealed.load()).toBeNull();
});
