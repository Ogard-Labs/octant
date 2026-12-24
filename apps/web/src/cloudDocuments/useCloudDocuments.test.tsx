import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeWorkThreadId } from "@octant/contracts/work-threads";
import { beforeEach, expect, it, vi } from "vitest";
import { CloudDocumentsView } from "./CloudDocumentsView";
import { useCloudDocuments } from "./useCloudDocuments";

const { create, setup } = vi.hoisted(() => ({ create: vi.fn(), setup: vi.fn() }));
vi.mock("@octant/client-runtime/cloud-documents", () => ({
  createCloudDocumentClient: create,
  createCloudDocumentSetupClient: setup,
}));

const context = {
  mode: "work",
  projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
  threadId: decodeWorkThreadId("30000000-0000-4000-8000-000000000003"),
} as const;
const scope: Parameters<typeof useCloudDocuments>[0] = {
  scopeKey: "pane-1",
  baseUrl: "http://localhost",
  windowCapability: "test-window",
  context,
};
const grants = {
  roots: [
    {
      opaqueRef: "a",
      label: "Personal files",
      account: "Lea",
      service: "files",
      route: "Personal",
      access: "read-write",
    },
  ],
  destinations: [],
} as const;

beforeEach(() => {
  create.mockReset();
  setup.mockReset().mockReturnValue({ list: vi.fn() });
});

it("loads local grants only in the active pane and retires old roots synchronously on a setup change", async () => {
  const first = Promise.withResolvers<typeof grants>();
  const client = {
    roots: vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(grants)
      .mockResolvedValue({ roots: [], destinations: [] }),
    browse: vi.fn(),
  };
  create.mockReturnValue(client);
  const { result, rerender } = renderHook(useCloudDocuments, { initialProps: scope });
  await waitFor(() => expect(client.roots).toHaveBeenCalledTimes(1));
  const earlier = setup.mock.calls[0]?.[0];
  expect(earlier.context).toEqual(context);
  rerender({ ...scope, scopeKey: "pane-2" });
  expect(result.current.setup).toBeUndefined();
  expect(client.roots.mock.calls[0]?.[0].aborted).toBe(true);
  await waitFor(() => expect(result.current.documents?.roots).toEqual(grants.roots));
  const current = setup.mock.calls[1]?.[0];
  act(() => earlier.onChange());
  expect(client.roots).toHaveBeenCalledTimes(2);
  act(() => current.onChange());
  expect(result.current.documents).toBeUndefined();
  await act(async () => first.resolve(grants));
  expect(client.roots).toHaveBeenCalledTimes(3);
  expect(result.current.documents).toBeUndefined();
  expect(client.browse).not.toHaveBeenCalled();
  rerender({ ...scope, context: undefined });
  expect(result.current.setup).toBeUndefined();
});

function ActiveView() {
  const { documents } = useCloudDocuments(scope);
  return documents ? (
    <CloudDocumentsView key={documents.scopeKey} documents={documents} localKey={undefined}>
      {null}
    </CloudDocumentsView>
  ) : null;
}

it("preserves the edit across host-only rechecks, then clears it when the selected grant retires", async () => {
  const earlier = Promise.withResolvers<typeof grants>();
  const client = {
    roots: vi.fn().mockResolvedValue(grants),
    browse: vi.fn().mockResolvedValue({
      outcome: "listed",
      items: [{ kind: "document", title: "Letter", opaqueRef: "doc" }],
    }),
    open: vi.fn().mockResolvedValue({
      outcome: "opened",
      revision: "30000000-0000-4000-8000-000000000003",
      content: { kind: "paragraph", anchor: "1", text: "Original" },
      canSave: true,
      canCopy: false,
    }),
  };
  create.mockReturnValue(client);
  render(<ActiveView />);
  fireEvent.click(await screen.findByRole("button", { name: /Personal files/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Letter" }));
  fireEvent.change(await screen.findByDisplayValue("Original"), { target: { value: "Draft" } });
  client.roots
    .mockResolvedValueOnce(structuredClone(grants))
    .mockResolvedValueOnce({
      roots: [...grants.roots, { ...grants.roots[0], opaqueRef: "other" }],
      destinations: [],
    })
    .mockReturnValueOnce(earlier.promise);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(client.roots).toHaveBeenCalledTimes(2);
  expect(screen.getByDisplayValue("Draft")).toBeVisible();
  await act(async () => create.mock.calls[0]?.[0].onAccessLost());
  expect(screen.getByDisplayValue("Draft")).toBeVisible();
  fireEvent(document, new Event("visibilitychange"));
  expect(client.roots).toHaveBeenCalledTimes(4);
  expect(screen.getByDisplayValue("Draft")).toBeVisible();
  client.roots.mockResolvedValueOnce({
    roots: [{ ...grants.roots[0], opaqueRef: "new", label: "Business files" }],
    destinations: [],
  });
  await act(async () => create.mock.calls[0]?.[0].onAccessLost());
  expect(client.roots.mock.calls[3]?.[0].aborted).toBe(true);
  expect(screen.queryByDisplayValue("Draft")).toBeNull();
  await act(async () => earlier.resolve(grants));
  expect(screen.getByRole("button", { name: /Business files/ })).toBeVisible();
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  expect(screen.getByRole("button", { name: /Personal files/ })).toBeVisible();
  expect(client.browse).toHaveBeenCalledTimes(1);
  expect(client.open).toHaveBeenCalledTimes(1);
});

it("checks local roots on another window’s notification and broadcasts no account or document data", async () => {
  const channels = new Set<Channel>();
  const post = vi.fn();
  class Channel extends EventTarget {
    constructor() {
      super();
      channels.add(this);
    }
    postMessage(data: unknown) {
      post(data);
      for (const other of channels) {
        if (other !== this) other.dispatchEvent(new MessageEvent("message", { data }));
      }
    }
    close() {
      channels.delete(this);
    }
  }
  vi.stubGlobal("BroadcastChannel", Channel);
  try {
    const roots = vi.fn().mockResolvedValue(grants);
    create.mockReturnValue({ roots });
    const first = renderHook(useCloudDocuments, { initialProps: scope });
    await waitFor(() => expect(first.result.current.documents).toBeDefined());
    const second = renderHook(useCloudDocuments, {
      initialProps: { ...scope, windowCapability: "other" },
    });
    await waitFor(() => expect(second.result.current.documents).toBeDefined());
    const previous = second.result.current.documents;
    await act(async () => create.mock.calls[0]?.[0].onAccessLost());
    expect(second.result.current.documents).toBe(previous);
    roots.mockResolvedValue({ roots: [], destinations: [] });
    await act(async () => setup.mock.calls[0]?.[0].onChange());
    expect(second.result.current.documents).toBeUndefined();
    expect(post.mock.calls).toEqual([[null], [null]]);
    expect(roots).toHaveBeenCalledTimes(6);
    first.unmount();
    second.unmount();
    expect(channels.size).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
