import { decodeScriptedWorkflowRouteCommand } from "@octant/contracts/scripted-workflow-routes";
import { describe, expect, it, vi } from "vitest";
import {
  ScriptedWorkflowClientFailure,
  createScriptedWorkflowClient,
} from "./scriptedWorkflowClient";

const RUN = "0b6f3a52-5d0e-4c8e-9d5e-1f2a3b4c5d6e";
const PROJECT = "1c7a4b63-6e1f-4d9f-8e6f-2a3b4c5d6e7f";

const runAnswer = {
  status: "found",
  run: {
    runId: RUN,
    workflow: "triage",
    definitionId: "d",
    revisionId: "r",
    status: "running",
    overlay: "none",
    level: "ask-first",
    origin: "person",
    startedAt: "2026-12-14T10:00:00.000Z",
    steps: 1,
    label: null,
    aFieldFromANewerHost: true,
  },
  steps: { items: [] },
  waits: [],
  log: [],
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function clientOver(fetch: typeof globalThis.fetch) {
  return createScriptedWorkflowClient({
    baseUrl: "http://host.test",
    fetch,
    windowCapability: "capability-1",
  });
}

describe("workflow client", () => {
  it("reads a run with the window capability and decodes it", async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      json(runAnswer),
    );
    const answer = await clientOver(fetch).run({ runId: RUN });
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      `http://host.test/api/workflows/run?runId=${RUN}`,
    );
    expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({
      "x-octant-window-capability": "capability-1",
    });
    expect(answer).toMatchObject({ status: "found", run: { runId: RUN } });
  });

  it("answers a refusal as a value with its reason, at any status", async () => {
    const conflict = clientOver(async () =>
      json({ status: "refused", reason: "pause-changed" }, 409),
    );
    await expect(conflict.run({ runId: RUN })).resolves.toEqual({
      status: "refused",
      reason: "pause-changed",
    });
    const off = clientOver(async () =>
      json({ status: "refused", reason: "workflows-unavailable" }, 503),
    );
    await expect(off.definitions({ projectId: PROJECT })).resolves.toMatchObject({
      status: "refused",
      reason: "workflows-unavailable",
    });
  });

  it("an answer that breaks the contract fails as contract, and a network error as network", async () => {
    const broken = clientOver(async () => json({ status: "found", run: 3 }));
    await expect(broken.run({ runId: RUN })).rejects.toMatchObject({
      name: "ScriptedWorkflowClientFailure",
      category: "contract",
    });
    const notJson = clientOver(async () => new Response("<html>", { status: 502 }));
    await expect(notJson.run({ runId: RUN })).rejects.toMatchObject({
      category: "http",
      status: 502,
    });
    const down = clientOver(async () => {
      throw new TypeError("fetch failed");
    });
    const failure = await down.run({ runId: RUN }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ScriptedWorkflowClientFailure);
    expect(failure).toMatchObject({ category: "network" });
  });

  it("sends a command as JSON once and returns the host's answer", async () => {
    const command = decodeScriptedWorkflowRouteCommand({
      kind: "cancel",
      runId: RUN,
      commandId: "command-1",
    });
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      json({
        status: "done",
        repeated: false,
        outcome: { aggregateType: "t", aggregateId: "a", aggregateVersion: 2 },
      }),
    );
    await expect(clientOver(fetch).command(command)).resolves.toMatchObject({ status: "done" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]?.[0])).toBe("http://host.test/api/workflows/commands");
    expect(fetch.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual(command);

    const lost = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(clientOver(lost).command(command)).rejects.toMatchObject({ category: "network" });
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it("asks who owns a turn and sends the sheet's choices as JSON", async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      json({ status: "not-owned" }),
    );
    const client = clientOver(fetch);
    await expect(
      client.turnOwner({ mode: "work", threadId: "thread-1", turnId: "turn-1" }),
    ).resolves.toEqual({ status: "not-owned" });
    const owner = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(owner.pathname).toBe("/api/workflows/turn-owner");
    expect(Object.fromEntries(owner.searchParams)).toEqual({
      mode: "work",
      threadId: "thread-1",
      turnId: "turn-1",
    });

    const model = { providerInstanceId: "p", model: "m" };
    const choices = { level: "ask-first", defaultModel: model, models: { review: model } } as const;
    await client.definition({ projectId: PROJECT, name: "triage", choices }).catch(() => undefined);
    const definition = new URL(String(fetch.mock.calls[1]?.[0]));
    expect(JSON.parse(definition.searchParams.get("choices") ?? "null")).toEqual(choices);
  });
});

it("sends a person’s trigger repair and reads the reconciled generation", async () => {
  const command = decodeScriptedWorkflowRouteCommand({
    kind: "repair-triggers",
    projectId: PROJECT,
    name: "triage",
    expectedGeneration: 2,
  });
  const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    json({
      status: "changed",
      triggers: { generation: 2, items: [], incomplete: false, bindings: [] },
    }),
  );
  expect(await clientOver(fetch).command(command)).toMatchObject({
    status: "changed",
    triggers: { generation: 2, incomplete: false },
  });
  expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual(command);
  expect(fetch.mock.calls[0]?.[1]?.headers).toMatchObject({
    "x-octant-window-capability": "capability-1",
  });
});
