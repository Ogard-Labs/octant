import { describe, expect, it, vi } from "vitest";
import { checkFirstSend, type FirstSendReceipt } from "./firstSend";

const hostId = "host";
const threadId = crypto.randomUUID();
const projectId = crypto.randomUUID();
const providerInstanceId = crypto.randomUUID();
const submissionId = crypto.randomUUID();
const requestId = crypto.randomUUID();
const turnId = crypto.randomUUID();
const operationId = crypto.randomUUID();
const binding = crypto.randomUUID();
const base = {
  hostId,
  threadId,
  projectId,
  providerInstanceId,
  phase: "sending",
  revision: crypto.randomUUID(),
} as const;
const chat = { ...base, mode: "chat", submissionId } as const;
const work = {
  ...base,
  mode: "work",
  requestId,
  turnId,
  binding,
  authorityHostId: "local",
} as const;
const code = { ...base, mode: "code", operationId, binding } as const;
function clients(matched = true) {
  const thread = {
    id: threadId,
    projectId,
    title: "Same title",
    providerInstanceId,
    bindingRevisionId: binding,
    checkoutId: binding,
  };
  return {
    host: vi.fn(async () => hostId),
    chat: {
      thread: vi.fn(async () => ({
        thread,
        turns: [{ threadId, submissionId: matched ? submissionId : crypto.randomUUID() }],
      })),
    },
    work: { thread: vi.fn(async () => thread) },
    turns: {
      lookupFirstTurn: vi.fn(async () =>
        matched
          ? {
              kind: "accepted",
              turn: {
                threadId,
                requestId,
                turnId,
                projectId,
                authority: { hostId: "local", providerInstanceId, bindingRevisionId: binding },
              },
            }
          : { kind: "not-created", requestId },
      ),
    },
    code: {
      thread: vi.fn(async () => ({ thread, checkout: { id: binding } })),
      conversationWindow: vi.fn(async () => ({
        threadId,
        turns: matched ? [{ operationId, checkoutId: binding, providerInstanceId }] : [],
      })),
    },
  } as const;
}
function check(receipt: FirstSendReceipt, api: ReturnType<typeof clients>) {
  return checkFirstSend(receipt, api as never);
}
describe("interrupted first sends", () => {
  it.each([chat, work, code])(
    "distinguishes an interrupted upload from an uncertain dispatch and exact acceptance in $mode",
    async (receipt) => {
      const api = clients(false);
      expect((await check({ ...receipt, phase: "created" }, api)).kind).toBe("unsent");
      expect(
        (await check({ ...receipt, providerInstanceId: crypto.randomUUID() }, clients())).kind,
      ).toBe("unknown");
      expect((await check({ ...receipt, projectId: crypto.randomUUID() }, clients())).kind).toBe(
        "unknown",
      );
      expect((await check(receipt, api)).kind).toBe("unknown");
      expect((await check(receipt, clients())).kind).toBe("accepted");
      expect((await check({ ...receipt, phase: "refused" }, api)).kind).toBe("unsent");
    },
  );
  it("offers Saved drafts for a verified Chat created under the default account before dispatch", async () => {
    const receipt = { ...chat, providerInstanceId: crypto.randomUUID() };
    for (const phase of ["creating", "created"] as const) {
      expect(await check({ ...receipt, phase }, clients(false))).toEqual({
        kind: "saved-only",
        title: "Same title",
      });
      expect(
        (await check({ ...receipt, phase, threadId: crypto.randomUUID() }, clients())).kind,
      ).toBe("unknown");
    }
    expect((await check(receipt, clients(false))).kind).toBe("unknown");
  });

  it("does not follow a different computer or treat lost access as non-delivery", async () => {
    const api = clients();
    api.host.mockResolvedValueOnce("other");
    expect((await check(chat, api)).kind).toBe("unknown");
    expect(api.chat.thread).not.toHaveBeenCalled();
    api.chat.thread.mockRejectedValueOnce(new Error("Offline"));
    expect((await check(chat, api)).kind).toBe("unknown");
  });
  it("needs the Work request and turn and uses a single anchored Code read", async () => {
    const api = clients();
    expect((await check({ ...work, turnId: crypto.randomUUID() }, api)).kind).toBe("unknown");
    expect(api.turns.lookupFirstTurn).toHaveBeenCalledWith(requestId);
    expect((await check({ ...work, authorityHostId: "other-computer" }, api)).kind).toBe("unknown");
    await check(code, api);
    expect(api.code.conversationWindow).toHaveBeenCalledWith(threadId, {
      through: operationId,
      limit: 1,
    });
    expect((await check({ ...code, binding: crypto.randomUUID() }, api)).kind).toBe("unknown");
  });
});
