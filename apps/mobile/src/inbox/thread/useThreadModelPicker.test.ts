// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { decodeAggregateVersion, decodeThreadWithFolderGrant } from "@octant/contracts";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, expect, it, vi } from "vitest";
import { usePlacementHostModels } from "../../session/usePlacementHostModels";
import { createSelectedThreadGuard } from "./selectedThreadGuard";
import { useThreadModelPicker } from "./useThreadModelPicker";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const now = "2026-12-16T09:00:00.000Z";
const thread = decodeThreadWithFolderGrant({
  id: "10000000-0000-4000-8000-000000000001",
  projectId: "20000000-0000-4000-8000-000000000001",
  providerInstanceId: "30000000-0000-4000-8000-000000000001",
  title: "Check the report",
  lifecycle: "active",
  modelId: "first",
  modelOptionValues: { effort: "high" },
  version: 7,
  createdAt: now,
  updatedAt: now,
});

function catalog(modelSwitch: "supported" | "unsupported") {
  return {
    defaults: { permissionPersistence: "current-session", version: 1 },
    instances: [
      {
        id: thread.providerInstanceId,
        displayName: "Account",
        driverKind: "codex",
        configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: now,
        updatedAt: now,
      },
    ],
    observedStates: [
      {
        instanceId: thread.providerInstanceId,
        readiness: "ready",
        processState: "running",
        models: ["first", "second", "unverified"].map((id) => ({
          id,
          displayName: id,
          source: "manual",
          verification: id === "unverified" ? "unverified" : "verified",
          reasoning: "supported",
          inputModalities: ["text"],
          options: [
            { kind: "selection", id: "effort", displayName: "Effort", values: ["low", "high"] },
          ],
        })),
        capabilities: {
          modelSwitch,
          streaming: "supported",
          resume: "supported",
          interruption: "supported",
          approvals: "supported",
          userQuestions: "supported",
          reasoning: "supported",
          usage: "supported",
          toolActivity: "supported",
          fileChanges: "supported",
          diffs: "supported",
          taskProgress: "supported",
          nativeChildAgents: "unavailable",
          harnessAutoReview: "unsupported",
          nativeAttachments: "supported",
          nativeWebResearch: "unsupported",
          appManagedTools: "supported",
          citations: "supported",
        },
        observedAt: now,
      },
    ],
  };
}

let root: ReturnType<typeof createRoot>;
let picker: ReturnType<typeof useThreadModelPicker>;
afterEach(() => act(() => root.unmount()));

function harness(modelSwitch: "supported" | "unsupported" = "supported") {
  root = createRoot(document.createElement("div"));
  const guard = createSelectedThreadGuard();
  const identity = `host:${thread.id}`;
  guard.select(identity);
  const ui = { setBusy: vi.fn(), setError: vi.fn() };
  const refresh = vi.fn(async () => "changed" as const);
  const posts: unknown[] = [];
  const transport: MobileRemoteTransport = {
    hostId: "host",
    authenticatedFetch: async (request) => {
      if (request.method === "GET") return Response.json(catalog(modelSwitch));
      posts.push(JSON.parse(String(request.body)));
      return Response.json({ message: "This thread changed elsewhere." }, { status: 409 });
    },
  };
  function Harness(props: {
    readonly version?: number;
    readonly enabled?: boolean;
    readonly done?: boolean;
    readonly unknownPlacement?: boolean;
  }) {
    const models = usePlacementHostModels(transport);
    picker = useThreadModelPicker({
      transport,
      identity,
      guard,
      ui,
      refresh,
      enabled: props.enabled ?? true,
      gate: { allowProductMutations: true, message: "" },
      subject: {
        mode: "work",
        started: true,
        thread: {
          ...thread,
          version: decodeAggregateVersion(props.version ?? thread.version),
          completionConfirmed: props.done === true,
        },
      },
      onServer: props.unknownPlacement ? undefined : false,
      options: models.options,
      catalog: models.catalog,
    });
    return null;
  }
  const render = (props: Parameters<typeof Harness>[0] = {}) =>
    act(async () => {
      root.render(createElement(Harness, props));
    });
  return { render, posts, ui, refresh };
}

it("keeps edits in the sheet until Apply and refreshes on a stale refusal without retrying", async () => {
  const { render, posts, ui, refresh } = harness();
  await render();
  act(() => picker.open?.());
  expect(picker.sheet.visible).toBe(true);
  expect(picker.sheet.applyDisabled).toBe(true);
  expect(picker.sheet.options.map((model) => model.label)).toEqual(["first", "second"]);
  act(() => picker.sheet.onSelect(`${thread.providerInstanceId}::second`));
  expect(picker.sheet.values).toEqual({ effort: "high" });
  act(() => picker.sheet.onChangeValue("effort", "low"));
  expect(posts).toHaveLength(0);
  expect(picker.sheet.visible).toBe(true);
  expect(picker.sheet.applyDisabled).toBe(false);
  await act(async () => {
    expect(await picker.sheet.onApply()).toBe(false);
  });
  expect(posts).toEqual([
    expect.objectContaining({
      expectedVersion: 7,
      modelId: "second",
      modelOptionValues: { effort: "low" },
    }),
  ]);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(ui.setError).toHaveBeenLastCalledWith("This thread changed elsewhere.");
  expect(picker.sheet.visible).toBe(false);
  act(() => picker.open?.());
  expect(picker.sheet.values).toEqual({ effort: "high" });
});

it("keeps effort editable on a bound session but drops its draft on a newer read or loss of access", async () => {
  const { render, posts } = harness("unsupported");
  await render();
  act(() => picker.open?.());
  expect(picker.sheet.options.map((model) => model.label)).toEqual(["first"]);
  expect(picker.sheet.settingsOnly).toBe(true);
  act(() => picker.sheet.onChangeValue("effort", undefined));
  expect(picker.sheet.applyDisabled).toBe(false);
  await render({ version: 8 });
  expect(picker.sheet.visible).toBe(false);
  act(() => picker.open?.());
  await render({ version: 8, enabled: false });
  expect(picker.open).toBeUndefined();
  expect(picker.sheet.visible).toBe(false);
  await render({ version: 8, unknownPlacement: true });
  expect(picker.open).toBeUndefined();
  await render({ version: 8, done: true });
  expect(picker.open).toBeUndefined();
  expect(picker.inactive).toBe(true);
  expect(posts).toHaveLength(0);
});

it("resumes a staged model and effort only on a still eligible thread version", async () => {
  const { render, posts } = harness();
  await render();
  act(() => picker.open?.());
  act(() => picker.sheet.onSelect(`${thread.providerInstanceId}::second`));
  act(() => picker.sheet.onChangeValue("effort", "low"));
  const draft = picker.draft;
  if (!draft) throw new Error("Missing staged model");
  act(() => picker.sheet.onClose());
  act(() => {
    expect(picker.restore(draft)).toBe(true);
  });
  expect(picker.sheet.visible).toBe(true);
  expect(picker.sheet.selectedId).toBe(`${thread.providerInstanceId}::second`);
  expect(picker.sheet.values).toEqual({ effort: "low" });
  await render({ enabled: false });
  act(() => {
    expect(picker.restore(draft)).toBe(false);
  });
  expect(picker.sheet.visible).toBe(false);
  await render({ version: 8 });
  act(() => {
    expect(picker.restore(draft)).toBe(false);
  });
  expect(picker.sheet.visible).toBe(false);
  expect(posts).toHaveLength(0);
});

it("never offers a previous computer's catalog when its read finishes late", async () => {
  const pending = Promise.withResolvers<Response>();
  const first = { hostId: "first", authenticatedFetch: () => pending.promise };
  const second = {
    hostId: "second",
    authenticatedFetch: async () => new Response(null, { status: 403 }),
  };
  function Host(props: { readonly transport: MobileRemoteTransport }) {
    const models = usePlacementHostModels(props.transport);
    return models.error === undefined
      ? models.options.map((model) => model.label).join(" ")
      : "unavailable";
  }
  const container = document.createElement("div");
  root = createRoot(container);
  await act(async () => root.render(createElement(Host, { transport: first })));
  await act(async () => root.render(createElement(Host, { transport: second })));
  await act(async () => pending.resolve(Response.json(catalog("supported"))));
  expect(container.textContent).toBe("unavailable");
});
