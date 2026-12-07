import { describe, expect, it } from "vitest";
import {
  decodeWorkRequest,
  decodeWorkRequestCommand,
  decodeWorkRequestCommandResult,
  decodeWorkRequestDetail,
  decodeWorkRequestFailure,
  decodeWorkRequestFrame,
  decodeWorkRequestList,
  decodeWorkRequestRecordInput,
  decodeWorkRequestResolution,
} from "./workRequests";
import { MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS } from "./threadMessageQueue";

const ids = {
  request: "11111111-1111-4111-8111-111111111111",
  otherRequest: "77777777-7777-4777-8777-777777777777",
  project: "22222222-2222-4222-8222-222222222222",
  thread: "33333333-3333-4333-8333-333333333333",
  provider: "44444444-4444-4444-8444-444444444444",
  session: "55555555-5555-4555-8555-555555555555",
} as const;

const requestedAt = "2026-08-10T08:00:00.000Z";
const settledAt = "2026-08-10T08:05:00.000Z";

const approvalDetail = {
  kind: "approval",
  action: "run-terminal-command",
  description: "Run `bun install` to refresh dependencies.",
} as const;

const userInputDetail = {
  kind: "user-input",
  prompt: "Which export format do you want?",
  options: ["PDF", "DOCX"],
} as const;

const pendingApproval = {
  requestId: ids.request,
  projectId: ids.project,
  threadId: ids.thread,
  providerInstanceId: ids.provider,
  providerSessionId: ids.session,
  providerRequestId: "provider-req-1",
  detail: approvalDetail,
  status: "pending",
  requestedAt,
  version: 1,
} as const;

describe("a Work question that asks for a secret", () => {
  it("settles only as a secret answer that holds no value, and only it settles that way", () => {
    const secretDetail = { kind: "user-input", prompt: "Credential?", options: [], secret: true };
    const settled = (detail: object, resolution: object) => () =>
      decodeWorkRequest({ ...pendingApproval, detail, status: "resolved", resolution, settledAt });
    expect(settled(secretDetail, { kind: "user-input", secret: true })()).toMatchObject({
      resolution: { kind: "user-input", secret: true },
    });
    expect(settled(secretDetail, { kind: "user-input", answer: "hunter2" })).toThrow();
    expect(settled(userInputDetail, { kind: "user-input", secret: true })).toThrow();
    expect(() =>
      decodeWorkRequestResolution({ kind: "user-input", secret: true, answer: "hunter2" }),
    ).toThrow();
  });
});

describe("Work questionnaire privacy", () => {
  it("keeps structured multiple selections without admitting paths, URLs or unsafe identities", () => {
    const questionnaire = {
      allowComment: false,
      questions: [
        {
          id: "q0",
          prompt: "Formats?",
          selection: "multiple",
          options: [
            { id: "pdf", label: "PDF" },
            { id: "text", label: "Text" },
          ],
        },
      ],
    };
    expect(
      decodeWorkRequestDetail({ kind: "user-input", prompt: "Choose", options: [], questionnaire }),
    ).toMatchObject({ questionnaire });
    const answer = {
      version: 1,
      answers: [{ questionId: "q0", selectedOptionIds: ["pdf", "text"] }],
    };
    expect(decodeWorkRequestResolution({ kind: "user-input", answer })).toMatchObject({ answer });
    const request = decodeWorkRequest({
      ...pendingApproval,
      detail: { kind: "user-input", prompt: "Choose", options: [], questionnaire },
      status: "resolved",
      resolution: { kind: "user-input", answer },
      settledAt,
    });
    expect(
      decodeWorkRequestFrame(JSON.parse(JSON.stringify({ kind: "resolved", request }))),
    ).toMatchObject({ request: { resolution: { kind: "user-input", answer } } });
    for (const customAnswer of ["/private/secret", "https://private.example", "folder\\secret"]) {
      expect(() =>
        decodeWorkRequestResolution({
          kind: "user-input",
          answer: {
            version: 1,
            answers: [{ questionId: "q0", selectedOptionIds: [], customAnswer }],
          },
        }),
      ).toThrow();
    }
    expect(() =>
      decodeWorkRequestDetail({
        kind: "user-input",
        prompt: "Choose",
        options: [],
        questionnaire: { questions: [{ ...questionnaire.questions[0], id: "/private/id" }] },
      }),
    ).toThrow();
  });
});

describe("WorkRequestDetail", () => {
  it("decodes an approval detail", () => {
    expect(decodeWorkRequestDetail(approvalDetail).kind).toBe("approval");
  });

  it("decodes a user-input detail", () => {
    expect(decodeWorkRequestDetail(userInputDetail).kind).toBe("user-input");
  });

  it("rejects a description that looks like a host path", () => {
    expect(() =>
      decodeWorkRequestDetail({
        kind: "approval",
        action: "read-file",
        description: "/Users/example/secret/file.txt",
      }),
    ).toThrow();
  });

  it("rejects a prompt that carries a file: URL", () => {
    expect(() =>
      decodeWorkRequestDetail({
        kind: "user-input",
        prompt: "Open file:///etc/passwd instead?",
        options: [],
      }),
    ).toThrow();
  });

  it("keeps the paths a plan names whole on a level change, while its request text stays sanitized", () => {
    const plan = "1. Edit src/app/main.ts\n2. Run the tests in packages/core";
    expect(
      decodeWorkRequestDetail({ ...approvalDetail, levelChange: { to: "auto", plan } }),
    ).toMatchObject({ levelChange: { to: "auto", plan } });
    expect(() =>
      decodeWorkRequestDetail({
        ...approvalDetail,
        description: "Edit src/app/main.ts",
        levelChange: { to: "auto", plan },
      }),
    ).toThrow();
  });

  it("records how an approved level change applied only on that approval", () => {
    const resolved = {
      ...pendingApproval,
      detail: { ...approvalDetail, levelChange: { to: "plan" } },
      status: "resolved",
      resolution: { kind: "approval", approved: true },
      settledAt,
      version: 2,
      levelChangeApplied: "in-place",
    } as const;
    expect(decodeWorkRequest(resolved)).toMatchObject({ levelChangeApplied: "in-place" });
    // Not on an ordinary approval, a declined change, or a request still pending.
    expect(() => decodeWorkRequest({ ...resolved, detail: approvalDetail })).toThrow();
    expect(() =>
      decodeWorkRequest({ ...resolved, resolution: { kind: "approval", approved: false } }),
    ).toThrow();
    expect(() =>
      decodeWorkRequest({ ...pendingApproval, levelChangeApplied: "next-turn" }),
    ).toThrow();
  });

  it("refuses a level change to Full access, or a plan handed over on the way into Plan", () => {
    expect(() =>
      decodeWorkRequestDetail({ ...approvalDetail, levelChange: { to: "full-access" } }),
    ).toThrow();
    expect(() =>
      decodeWorkRequestDetail({ ...approvalDetail, levelChange: { to: "plan", plan: "Do it." } }),
    ).toThrow();
    expect(() =>
      decodeWorkRequestDetail({
        ...approvalDetail,
        levelChange: { to: "ask-first", plan: "Step\u0000one" },
      }),
    ).toThrow();
  });

  it("rejects more than 20 user-input options", () => {
    expect(() =>
      decodeWorkRequestDetail({
        kind: "user-input",
        prompt: "Pick one",
        options: Array.from({ length: 21 }, (_, index) => `option-${index}`),
      }),
    ).toThrow();
  });
});

describe("WorkRequest", () => {
  it("decodes a pending request with no resolution or settledAt", () => {
    const request = decodeWorkRequest(pendingApproval);
    expect(request.status).toBe("pending");
    expect(request.resolution).toBeUndefined();
    expect(request.settledAt).toBeUndefined();
  });

  it("persists the originating provider session identity", () => {
    const request = decodeWorkRequest({ ...pendingApproval, providerSessionId: ids.session });
    expect(request.providerSessionId).toBe(ids.session);
  });

  it("rejects an oversized renderer-facing provider surrogate", () => {
    expect(() =>
      decodeWorkRequest({ ...pendingApproval, providerRequestId: "x".repeat(257) }),
    ).toThrow();
  });

  it("rejects private provider option values on the renderer-facing request", () => {
    expect(() =>
      decodeWorkRequest({
        ...pendingApproval,
        providerOptionValues: ["file:///private/source"],
      }),
    ).toThrow();
  });

  it("rejects a pending request that already carries a resolution", () => {
    expect(() =>
      decodeWorkRequest({
        ...pendingApproval,
        resolution: { kind: "approval", approved: true },
        settledAt,
      }),
    ).toThrow();
  });

  it("decodes a resolved approval request with a matching resolution kind", () => {
    const request = decodeWorkRequest({
      ...pendingApproval,
      status: "resolved",
      resolution: { kind: "approval", approved: true },
      settledAt,
      version: 2,
    });
    expect(request.status).toBe("resolved");
  });

  it("rejects a resolved request whose resolution kind does not match its detail kind", () => {
    expect(() =>
      decodeWorkRequest({
        ...pendingApproval,
        status: "resolved",
        resolution: { kind: "user-input", answer: "PDF" },
        settledAt,
        version: 2,
      }),
    ).toThrow();
  });

  it("rejects a resolved request with no settledAt", () => {
    expect(() =>
      decodeWorkRequest({
        ...pendingApproval,
        status: "resolved",
        resolution: { kind: "approval", approved: true },
        version: 2,
      }),
    ).toThrow();
  });

  it("decodes a cancelled request with no resolution", () => {
    const request = decodeWorkRequest({
      ...pendingApproval,
      status: "cancelled",
      settledAt,
      version: 2,
    });
    expect(request.status).toBe("cancelled");
  });

  it("rejects a cancelled request that carries a resolution", () => {
    expect(() =>
      decodeWorkRequest({
        ...pendingApproval,
        status: "cancelled",
        resolution: { kind: "approval", approved: true },
        settledAt,
        version: 2,
      }),
    ).toThrow();
  });
});

describe("WorkRequestResolution", () => {
  it("decodes an approval resolution", () => {
    expect(decodeWorkRequestResolution({ kind: "approval", approved: false }).kind).toBe(
      "approval",
    );
  });

  it("decodes a user-input resolution", () => {
    expect(decodeWorkRequestResolution({ kind: "user-input", answer: "PDF" }).kind).toBe(
      "user-input",
    );
  });

  it("rejects an answer that carries a path separator", () => {
    expect(() =>
      decodeWorkRequestResolution({ kind: "user-input", answer: "../etc/passwd" }),
    ).toThrow();
  });
});

describe("WorkRequestCommand", () => {
  it("decodes a resolve command", () => {
    const command = decodeWorkRequestCommand({
      kind: "resolve-work-request",
      requestId: ids.request,
      expectedVersion: 1,
      resolution: { kind: "approval", approved: true },
    });
    expect(command.kind).toBe("resolve-work-request");
  });

  it("refuses a reason on an approval, or one longer than a message may be", () => {
    const resolve = (approved: boolean, declineReason: string) => ({
      kind: "resolve-work-request",
      requestId: ids.request,
      expectedVersion: 1,
      resolution: { kind: "approval", approved },
      declineReason,
    });
    expect(decodeWorkRequestCommand(resolve(false, "Use the staging bucket."))).toMatchObject({
      declineReason: "Use the staging bucket.",
    });
    expect(() => decodeWorkRequestCommand(resolve(true, "Go ahead."))).toThrow();
    expect(() => decodeWorkRequestCommand(resolve(false, " padded "))).toThrow();
    expect(
      decodeWorkRequestCommand(
        resolve(false, "a".repeat(MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS)),
      ),
    ).toMatchObject({ kind: "resolve-work-request" });
    expect(() =>
      decodeWorkRequestCommand(
        resolve(false, "a".repeat(MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS + 1)),
      ),
    ).toThrow();
  });

  it("keeps an answer for the session only on an allow", () => {
    const resolve = (approved: boolean) => ({
      kind: "resolve-work-request",
      requestId: ids.request,
      expectedVersion: 1,
      resolution: { kind: "approval", approved },
      keepForSession: true,
    });
    expect(decodeWorkRequestCommand(resolve(true))).toMatchObject({ keepForSession: true });
    expect(() => decodeWorkRequestCommand(resolve(false))).toThrow();
  });

  it("decodes a cancel command", () => {
    const command = decodeWorkRequestCommand({
      kind: "cancel-work-request",
      requestId: ids.request,
      expectedVersion: 1,
    });
    expect(command.kind).toBe("cancel-work-request");
  });

  it("rejects a command that supplies an unknown property", () => {
    expect(() =>
      decodeWorkRequestCommand({
        kind: "cancel-work-request",
        requestId: ids.request,
        expectedVersion: 1,
        windowId: "sneaky",
      }),
    ).toThrow();
  });
});

describe("WorkRequestCommandResult", () => {
  it("decodes a resolved result", () => {
    const result = decodeWorkRequestCommandResult({
      kind: "work-request-resolved",
      request: {
        ...pendingApproval,
        status: "resolved",
        resolution: { kind: "approval", approved: true },
        settledAt,
        version: 2,
      },
    });
    expect(result.kind).toBe("work-request-resolved");
  });

  it("rejects a resolved result whose request is still pending", () => {
    expect(() =>
      decodeWorkRequestCommandResult({
        kind: "work-request-resolved",
        request: pendingApproval,
      }),
    ).toThrow();
  });
});

describe("WorkRequestFailure", () => {
  it("decodes a failure", () => {
    const failure = decodeWorkRequestFailure({ code: "not-found", message: "missing" });
    expect(failure.code).toBe("not-found");
  });
});

describe("WorkRequestList", () => {
  it("decodes a bounded list of requests", () => {
    const list = decodeWorkRequestList({ requests: [pendingApproval] });
    expect(list.requests).toHaveLength(1);
  });

  it("rejects more than 128 requests", () => {
    const requests = Array.from({ length: 129 }, (_, index) => ({
      ...pendingApproval,
      requestId: index === 0 ? ids.request : ids.otherRequest,
    }));
    expect(() => decodeWorkRequestList({ requests })).toThrow();
  });
});

describe("WorkRequestFrame", () => {
  it("decodes a requested frame whose request is pending", () => {
    const frame = decodeWorkRequestFrame({ kind: "requested", request: pendingApproval });
    expect(frame.kind).toBe("requested");
  });

  it("rejects a requested frame whose request is not pending", () => {
    expect(() =>
      decodeWorkRequestFrame({
        kind: "requested",
        request: { ...pendingApproval, status: "cancelled", settledAt, version: 2 },
      }),
    ).toThrow();
  });

  it("persists private provider option values only with the requested journal frame", () => {
    const frame = decodeWorkRequestFrame({
      kind: "requested",
      request: {
        ...pendingApproval,
        detail: {
          kind: "user-input",
          prompt: "Pick a source",
          options: ["Option 1: [redacted reference]"],
        },
      },
      providerOptionValues: ["file:///private/source"],
    });
    expect(frame.kind).toBe("requested");
    if (frame.kind === "requested") {
      expect(frame.providerOptionValues).toEqual(["file:///private/source"]);
    }
  });

  it("keeps an opaque provider callback only in the private requested frame", () => {
    const providerCallbackId = "postgres://alice:secret@host/request";
    const frame = decodeWorkRequestFrame({
      kind: "requested",
      request: { ...pendingApproval, providerRequestId: ids.request },
      providerCallbackId,
    });
    expect(frame.kind).toBe("requested");
    if (frame.kind === "requested") {
      expect(frame.request.providerRequestId).toBe(ids.request);
      expect(frame.providerCallbackId).toBe(providerCallbackId);
    }
    expect(() => decodeWorkRequest({ ...pendingApproval, providerCallbackId })).toThrow();
  });
});

describe("WorkRequestRecordInput", () => {
  it("decodes a record input", () => {
    const input = decodeWorkRequestRecordInput({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: approvalDetail,
    });
    expect(input.detail.kind).toBe("approval");
  });

  it("accepts bounded private provider option values for server-side recording", () => {
    const input = decodeWorkRequestRecordInput({
      requestId: ids.request,
      projectId: ids.project,
      threadId: ids.thread,
      providerInstanceId: ids.provider,
      providerSessionId: ids.session,
      providerCallbackId: "provider-req-1",
      detail: {
        kind: "user-input",
        prompt: "Pick a source",
        options: ["Option 1: [redacted reference]"],
      },
      providerOptionValues: [" file:///private/source "],
    });
    expect(input.providerOptionValues).toEqual([" file:///private/source "]);
  });
});
