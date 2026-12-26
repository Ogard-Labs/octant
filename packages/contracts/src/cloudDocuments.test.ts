import { describe, expect, it } from "vitest";
import {
  decodeCloudDocumentRequest,
  CloudDocumentOpenResult,
  CloudDocumentRoots,
} from "./cloudDocuments";
import { decodeHostAnswer } from "./hostAnswer";

const projectId = "655c083c-de98-4c8d-a150-121c19e99d81";
const threadId = "f8ca41fa-b3f1-43d4-bb91-1b5fb43a1191";
const context = { mode: "work", projectId, threadId };
const selection = { opaqueRef: "current-file", revision: "d51907ff-9ef7-47e3-88f7-b362286bf81b" };
const save = {
  kind: "save",
  ...selection,
  operationId: "97784614-556a-4ca8-ab45-7fe86edffcd0",
  edit: { kind: "paragraph", anchor: "paragraph-1", text: "An edit" },
};

describe("cloud document requests", () => {
  it("accepts only an operation ID to continue a copy check on reopen", () => {
    const command = { kind: "open", opaqueRef: selection.opaqueRef, checkCopyId: save.operationId };
    expect(decodeCloudDocumentRequest({ context, command }).command).toEqual(command);
    expect(() =>
      decodeCloudDocumentRequest({ context, command: { ...command, checkCopyId: "other" } }),
    ).toThrow();
  });

  it("reports an Office copy comparison without exposing provider versions", () => {
    const content = { kind: "bytes", base64: "AQID" };
    const answer = {
      outcome: "opened",
      revision: selection.revision,
      content,
      canSave: false,
      canCopy: true,
      draft: {
        operationId: save.operationId,
        revision: selection.revision,
        edit: content,
        outcome: "conflict",
        sourceChanged: true,
      },
    };
    const decode = decodeHostAnswer(CloudDocumentOpenResult);
    expect(decode({ ...answer, draft: { ...answer.draft, eTag: "private" } })).toEqual(answer);
    expect(() =>
      decode({ ...answer, draft: { ...answer.draft, sourceChanged: "private" } }),
    ).toThrow();
  });
  it("decodes only the creation operation ID for destination recovery", () => {
    const location = { opaqueRef: "place", label: "Drive", account: "A", formats: ["docs"] };
    const answer = (pendingCreationId: string) => ({
      roots: [],
      destinations: [{ ...location, pendingCreationId }],
    });
    const decode = decodeHostAnswer(CloudDocumentRoots);
    expect(decode(answer(save.operationId))).toEqual(answer(save.operationId));
    expect(() => decode(answer("other"))).toThrow();
    expect(decode({ roots: [], destinations: [location] }).destinations).toEqual([location]);
  });
  it("limits edits to scoped references and leaves the acting account and current access to the host", () => {
    const request = { context, command: save };
    expect(decodeCloudDocumentRequest(request)).toEqual(request);
    for (const overrides of [
      { mode: "chat" },
      { mode: "code" },
      { actor: "person" },
      { plan: false },
      { account: "override" },
    ]) {
      expect(() =>
        decodeCloudDocumentRequest({ context: { ...context, ...overrides }, command: save }),
      ).toThrow();
    }
    for (const overrides of [
      { opaqueRef: "https://provider.example/file" },
      { revision: "latest" },
      { operationId: "" },
      { destinationRef: "other" },
      { edit: { ...save.edit, text: "a".repeat(65537) } },
      { edit: { ...save.edit, token: "override" } },
    ]) {
      expect(() =>
        decodeCloudDocumentRequest({ context, command: { ...save, ...overrides } }),
      ).toThrow();
    }
  });
  it("requires the current checkout in Code and an explicit destination for a copy", () => {
    const code = { ...context, mode: "code", checkoutId: "34c24a5e-785f-4df1-8f88-b7ac6e60e8bd" };
    const command = { ...save, kind: "save-copy", name: "New copy", format: "docs" };
    expect(() => decodeCloudDocumentRequest({ context: code, command })).toThrow();
    const request = { context: code, command: { ...command, destinationRef: "folder-2" } };
    expect(decodeCloudDocumentRequest(request)).toEqual(request);
  });
  it("keeps mail out of mutation inputs and rejects malformed file bodies", () => {
    const content = { kind: "message", text: "Plain text" };
    const answer = {
      outcome: "opened",
      revision: selection.revision,
      canSave: false,
      canCopy: false,
      content,
    };
    expect(decodeHostAnswer(CloudDocumentOpenResult)(answer)).toEqual(answer);
    for (const edit of [
      content,
      { kind: "bytes", base64: "a===" },
      { kind: "bytes", base64: "" },
      { kind: "bytes", base64: "AQID=bad" },
    ]) {
      expect(() => decodeCloudDocumentRequest({ context, command: { ...save, edit } })).toThrow();
    }
  });
});
