import {
  loadMobileNativeHarnessSession,
  answerMobileNativeHarnessQuestion,
} from "./mobileNativeHarnessClient";
import { describe, expect, it } from "vitest";
import { createNativeHarnessClient, NativeHarnessClientFailure } from "./nativeHarnessClient";

const baseUrl = "http://127.0.0.1:4100";

function client(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  return createNativeHarnessClient({
    baseUrl,
    fetch: handler as typeof globalThis.fetch,
    windowCapability: "capability",
  });
}

describe("native harness client", () => {
  it("takes only the steering notes the host assigned to this caller", async () => {
    const note = {
      id: "00000000-0000-4000-8000-000000000021",
      text: "Check the small fix",
      status: "queued",
      at: "2026-10-16T12:06:00.000Z",
    };
    const subject = client(async (input, init) => {
      expect(String(input)).toBe(`${baseUrl}/api/native-harness/sessions/thread/steering`);
      expect(JSON.parse(String(init?.body))).toEqual({ kind: "take" });
      expect(new Headers(init?.headers).get("x-octant-window-capability")).toBe("capability");
      return Response.json({ view: null, taken: [note] });
    });
    expect(await subject.takeSteering("thread")).toEqual({ taken: [note] });
  });

  it("refuses a take response that does not identify the claimed notes", async () => {
    const subject = client(async () => Response.json({ view: null }));
    await expect(subject.takeSteering("thread")).rejects.toThrow();
  });

  it("reads the routing table with the window capability and decodes it", async () => {
    const seen: string[] = [];
    const subject = client(async (input, init) => {
      const headers = new Headers(init?.headers);
      seen.push(`${init?.method} ${String(input)} ${headers.get("x-octant-window-capability")}`);
      return Response.json({
        settings: {
          configuration: { slots: [], jobSlots: [{ job: "lead", slotId: "default" }] },
          version: 2,
          updatedAt: "2026-09-05T12:00:00.000Z",
        },
      });
    });
    const settings = await subject.routing();
    expect(settings.version).toBe(2);
    expect(seen).toEqual([`GET ${baseUrl}/api/native-harness/routing capability`]);
  });

  it("returns a refused update as a value rather than throwing", async () => {
    const subject = client(async () =>
      Response.json(
        { kind: "routing-refused", reason: "stale-version", message: "Reload first." },
        { status: 409 },
      ),
    );
    const result = await subject.updateRouting({
      configuration: { slots: [], jobSlots: [] },
      expectedVersion: 0,
    });
    expect(result).toMatchObject({ kind: "routing-refused", reason: "stale-version" });
  });

  it("sends the choice for helpers of started threads only with a change that makes it, and reads it back", async () => {
    const sent: unknown[] = [];
    const subject = client(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { helpersOfStartedThreads?: string };
      sent.push(body);
      return Response.json({
        kind: "routing-settings",
        settings: {
          configuration: { slots: [], jobSlots: [] },
          helpersOfStartedThreads: body.helpersOfStartedThreads ?? "model-roles",
          version: sent.length,
          updatedAt: "2026-09-05T12:00:00.000Z",
        },
      });
    });
    const configuration = { slots: [], jobSlots: [] };
    expect(
      await subject.updateRouting({
        configuration,
        helpersOfStartedThreads: "model-roles",
        expectedVersion: 0,
      }),
    ).toMatchObject({
      kind: "routing-settings",
      settings: { helpersOfStartedThreads: "model-roles", version: 1 },
    });
    expect(await subject.updateRouting({ configuration, expectedVersion: 1 })).toMatchObject({
      kind: "routing-settings",
      settings: { helpersOfStartedThreads: "model-roles", version: 2 },
    });
    expect(sent).toEqual([
      { configuration, helpersOfStartedThreads: "model-roles", expectedVersion: 0 },
      { configuration, expectedVersion: 1 },
    ]);
  });

  it("sends the switch for a thread's own choice of its agents' model only with a change that makes it, and reads it back", async () => {
    const sent: unknown[] = [];
    const subject = client(async (_input, init) => {
      const body = JSON.parse(String(init?.body)) as { helperModelsPerThread?: boolean };
      sent.push(body);
      return Response.json({
        kind: "routing-settings",
        settings: {
          configuration: { slots: [], jobSlots: [] },
          helperModelsPerThread: body.helperModelsPerThread ?? true,
          version: sent.length,
          updatedAt: "2026-09-05T12:00:00.000Z",
        },
      });
    });
    const configuration = { slots: [], jobSlots: [] };
    expect(
      await subject.updateRouting({
        configuration,
        helperModelsPerThread: true,
        expectedVersion: 0,
      }),
    ).toMatchObject({
      kind: "routing-settings",
      settings: { helperModelsPerThread: true, version: 1 },
    });
    expect(await subject.updateRouting({ configuration, expectedVersion: 1 })).toMatchObject({
      kind: "routing-settings",
      settings: { helperModelsPerThread: true, version: 2 },
    });
    expect(
      await subject.updateRouting({
        configuration,
        helperModelsPerThread: false,
        expectedVersion: 2,
      }),
    ).toMatchObject({ kind: "routing-settings", settings: { helperModelsPerThread: false } });
    expect(sent).toEqual([
      { configuration, helperModelsPerThread: true, expectedVersion: 0 },
      { configuration, expectedVersion: 1 },
      { configuration, helperModelsPerThread: false, expectedVersion: 2 },
    ]);
  });

  it("reports an unauthorized session read as a typed failure", async () => {
    const subject = client(async () => Response.json({ error: "no" }, { status: 401 }));
    await expect(subject.session("00000000-0000-4000-8000-000000000020")).rejects.toBeInstanceOf(
      NativeHarnessClientFailure,
    );
  });

  it("returns a refused network answer as a value the card can show", async () => {
    let seen = "";
    const subject = client(async (input, init) => {
      seen = `${init?.method} ${String(input)}`;
      return Response.json(
        {
          kind: "tool-egress-refused",
          reason: "needs-local-window",
          message: "A Project rule needs you at this computer.",
        },
        { status: 409 },
      );
    });
    const result = await subject.egressCommand("00000000-0000-4000-8000-000000000020", {
      kind: "grant-rules",
      grants: [
        { host: "registry.npmjs.org", port: 443, choice: { kind: "project", lifetime: "7d" } },
      ],
      declineProposalIds: [],
    });
    expect(result).toMatchObject({ kind: "tool-egress-refused", reason: "needs-local-window" });
    expect(seen).toBe(
      `POST ${baseUrl}/api/native-harness/egress/threads/00000000-0000-4000-8000-000000000020`,
    );
  });

  it("opts into question files and submits the same scoped answer on web and mobile", async () => {
    const threadId = "00000000-0000-4000-8000-000000000020";
    const questionId = "00000000-0000-4000-8000-000000000021";
    const input = {
      questionId,
      answer: "Written answer",
      attachments: [
        {
          threadId,
          requestId: questionId,
          questionId: "layout",
          displayName: "notes.txt",
          mediaType: "text/plain",
          data: "YQ==",
        },
      ],
    };
    const replies = [
      { view: null },
      {
        kind: "question-refused",
        reason: "already-settled",
        questionId,
        message: "Already answered.",
      },
    ];
    const seen: unknown[] = [];
    const subject = client(async (_url, init) => {
      seen.push([new Headers(init?.headers).get("accept"), init?.body]);
      return Response.json(replies[init?.method === "GET" ? 0 : 1]);
    });
    await subject.session(threadId);
    await subject.answerQuestion(threadId, input);
    const transport = {
      hostId: "00000000-0000-4000-8000-000000000099",
      authenticatedFetch: async (request: {
        method: string;
        headers?: Record<string, string>;
        body?: unknown;
      }) => {
        seen.push([request.headers?.accept, request.body]);
        return Response.json(replies[request.method === "GET" ? 0 : 1]);
      },
    };
    await loadMobileNativeHarnessSession({ transport, threadId });
    await answerMobileNativeHarnessQuestion({ transport, threadId, ...input });
    const accept = "application/vnd.octant.question-files+json";
    const pair = [
      [accept, undefined],
      [accept, JSON.stringify(input)],
    ];
    expect(seen).toEqual([...pair, ...pair]);
  });

  it("reads the restricted child request shape without exposing a parent session to either client", async () => {
    const view = { kind: "child-requests", approvals: [], questions: [] };
    const subject = client(async () => Response.json({ view }));
    expect(await subject.childRequests("thread")).toEqual(view);
    expect(await subject.session("thread")).toBeNull();
    expect(
      await loadMobileNativeHarnessSession({
        threadId: "thread",
        transport: {
          hostId: "00000000-0000-4000-8000-000000000099",
          authenticatedFetch: async () => Response.json({ view }),
        },
      }),
    ).toEqual(view);
    const contaminated = client(async () =>
      Response.json({ view: { ...view, tasks: [{ title: "private parent data" }] } }),
    );
    expect(await contaminated.childRequests("thread")).toEqual(view);
  });

  it("keeps the longer answers a full view marks on its children's asks, and works without them", async () => {
    const at = "2026-09-05T12:06:00.000Z";
    const approval = {
      id: "00000000-0000-4000-8000-000000000061",
      toolName: "provider-action",
      summary: "edit: src/app.ts",
      approvalClass: "child-provider-action",
      status: "pending",
      askedAt: at,
      source: {
        runId: "00000000-0000-4000-8000-000000000062",
        providerInstanceId: "00000000-0000-4000-8000-000000000063",
        modelId: "small",
      },
    };
    const full = {
      session: {
        id: "00000000-0000-4000-8000-000000000010",
        threadId: "00000000-0000-4000-8000-000000000020",
        mode: "code",
        leadSlotId: "default",
        lead: {
          hostId: "00000000-0000-4000-8000-0000000000aa",
          providerInstanceId: "00000000-0000-4000-8000-000000000001",
          modelId: "frontier-large",
        },
        status: "running",
        turnsRun: 1,
        cutovers: 0,
        startedAt: at,
        updatedAt: at,
        version: 2,
      },
      routes: [],
      turns: [],
      reductions: [],
      interventions: [],
      activatedFollowUpIds: [],
      questions: [],
      approvals: [approval],
    };
    const approvalAnswers = [{ approvalId: approval.id, session: "only" }];
    const requests = { kind: "child-requests", approvals: [approval], questions: [] };
    expect(
      await client(async () => Response.json({ view: { ...full, approvalAnswers } })).childRequests(
        "thread",
      ),
    ).toEqual({ ...requests, approvalAnswers });
    expect(await client(async () => Response.json({ view: full })).childRequests("thread")).toEqual(
      requests,
    );
  });

  it("treats a thread without a session as null, not a decode failure", async () => {
    const subject = client(async () => Response.json({ view: null }));
    expect(await subject.session("00000000-0000-4000-8000-000000000020")).toBeNull();
  });

  it("sends a follow-up activation with its explicit confirmation", async () => {
    let body: unknown;
    const subject = client(async (_input, init) => {
      body = JSON.parse(String(init?.body));
      return Response.json({
        kind: "follow-up-activated",
        suggestionId: "00000000-0000-4000-8000-000000000041",
        created: { kind: "same-thread", threadId: "00000000-0000-4000-8000-000000000020" },
      });
    });
    const result = await subject.activateFollowUp("00000000-0000-4000-8000-000000000020", {
      turnId: "00000000-0000-4000-8000-000000000031" as never,
      suggestionId: "00000000-0000-4000-8000-000000000041" as never,
      confirmed: true,
    });
    expect(body).toMatchObject({ confirmed: true });
    expect(result.kind).toBe("follow-up-activated");
  });
});
