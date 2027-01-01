import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeStorageCommand, decodeStorageResult, StorageCommand } from "./storage";

const threadId = "00000000-0000-4000-8000-000000000001";
const linkId = "00000000-0000-4000-8000-000000000002";
const choiceId = "00000000-0000-4000-8000-000000000003";
const profileId = "00000000-0000-4000-8000-000000000004";
const link = { threadId, linkId };
const setup = { provider: "jottacloud", mount: "Sync", root: "", token: "example-setup-token" };
const profile = {
  id: profileId,
  provider: "jottacloud",
  name: "Sync",
  writable: false,
  online: true,
};

describe("storage commands", () => {
  it("requires a thread, file and the right approval for each write", () => {
    const save = { kind: "save", ...link, proposalId: choiceId, remember: false };
    const restore = { kind: "restore", ...link, restoreId: choiceId };
    expect(decodeStorageCommand(save)).toEqual(save);
    expect(decodeStorageCommand(restore)).toEqual(restore);
    for (const command of [
      { kind: "save", ...link, proposalId: choiceId },
      { ...save, threadId: "all" },
      { ...save, linkId: "/reports/file.txt" },
      { ...save, remember: "false" },
      { ...save, kind: "restore" },
      { ...restore, remember: true },
      { ...restore, restoreId: "current" },
      { kind: "refresh", ...link },
    ])
      expect(() => decodeStorageCommand(command)).toThrow();
  });

  it("takes opaque choices and rejects raw paths or nested extra authority", () => {
    const target = { threadId, provider: profileId, model: "test-model" };
    const preview = { kind: "preview", profileId, ref: choiceId, target };
    const attach = { kind: "link", threadId, choiceId };
    expect(decodeStorageCommand(preview)).toEqual(preview);
    expect(decodeStorageCommand(attach)).toEqual(attach);
    for (const command of [
      { ...preview, target: { ...target, allowWrite: true } },
      { ...attach, path: "/elsewhere" },
      { ...attach, choiceId: "provider/path" },
      { kind: "list", profileId, query: "x".repeat(257) },
      { kind: "add-picked-folder", writable: true, label: "Sync", path: "/elsewhere" },
      { kind: "save-copy", profileId, name: "Report", base64: "bad!" },
    ])
      expect(() => decodeStorageCommand(command)).toThrow();
  });

  it("keeps setup credentials specific to their provider and out of subsequent commands", () => {
    const connect = { kind: "connect", setup, remember: false };
    expect(decodeStorageCommand(connect)).toEqual(connect);
    for (const command of [
      { ...connect, setup: { ...setup, token: "" } },
      { ...connect, setup: { ...setup, token: "x".repeat(16_385) } },
      { ...connect, setup: { ...setup, password: "extra" } },
      {
        ...connect,
        setup: { provider: "dropbox", clientId: "client", write: false, token: "extra" },
      },
      {
        ...connect,
        setup: {
          provider: "webdav",
          endpoint: "http://example.invalid",
          username: "test",
          password: "test",
        },
      },
      { kind: "finish", attemptId: choiceId, token: "extra" },
      { kind: "profiles", setup },
    ])
      expect(() => decodeStorageCommand(command)).toThrow();
  });
  it("accepts only canonical base64 for copies and previews, including trailing bits", () => {
    const copy = { kind: "save-copy", profileId, name: "Report" };
    const preview = { outcome: "preview", name: "Report", canEdit: false };
    for (const base64 of ["AA==", "AAA=", "AAAA", "+/8="]) {
      expect(decodeStorageCommand({ ...copy, base64 })).toEqual({ ...copy, base64 });
      expect(decodeStorageResult({ ...preview, base64 })).toEqual({ ...preview, base64 });
    }
    for (const base64 of ["A", "A=", "YQ=", "AB==", "AAB=", "AA==AA==", "AAAA\n"]) {
      expect(() => decodeStorageCommand({ ...copy, base64 })).toThrow();
      expect(() => decodeStorageResult({ ...preview, base64 })).toThrow();
    }
  });
  it("counts decoded bytes when the last base64 quartet crosses the 8 MiB limit", () => {
    const accepts = Schema.is(StorageCommand);
    const copy = { kind: "save-copy", profileId, name: "Report" };
    const prefix = "AAAA".repeat(Math.floor((8 * 1024 * 1024) / 3));
    expect(accepts({ ...copy, base64: prefix + "AAA=" })).toBe(true);
    expect(accepts({ ...copy, base64: prefix + "AAAA" })).toBe(false);
  });
});

describe("storage replies", () => {
  it("accepts public profile details but rejects credentials and unexpected fields at any depth", () => {
    const result = { outcome: "profiles", profiles: [profile] };
    expect(decodeStorageResult(result)).toEqual(result);
    for (const reply of [
      { ...result, token: "extra" },
      { ...result, profiles: [{ ...profile, setup }] },
      { ...result, profiles: [{ ...profile, password: "extra" }] },
      { outcome: "ok", accessToken: "extra" },
      { outcome: "unavailable", message: "raw provider failure" },
    ])
      expect(() => decodeStorageResult(reply)).toThrow();
  });

  it("restricts comparison and history responses to bounded text and version metadata", () => {
    const compare = { outcome: "compare", before: "", after: "draft", restoreId: choiceId };
    const entry = { id: choiceId, createdAt: 1, expiresAt: 2, actor: "person", size: 10 };
    const history = { outcome: "history", entries: [entry] };
    expect(decodeStorageResult(compare)).toEqual(compare);
    expect(decodeStorageResult(history)).toEqual(history);
    for (const reply of [
      { ...compare, before: "a".repeat(512 * 1024 + 1) },
      { ...compare, restoreId: "current" },
      { ...history, entries: [{ ...entry, size: -1 }] },
      { ...history, entries: [{ ...entry, bytes: "previous content" }] },
      { ...history, entries: [{ ...entry, actor: "unknown" }] },
    ])
      expect(() => decodeStorageResult(reply)).toThrow();
  });
});
