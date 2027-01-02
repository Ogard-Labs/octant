import type { ShellSettings } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useRemoteShellSettings, type RemoteShellSettingsPort } from "./useRemoteShellSettings";

interface Asked {
  readonly kind: "read" | "save";
  /** What a save named and sent. */
  readonly body?: { readonly expectedVersion: number; readonly settings: ShellSettings };
  readonly answer: (status?: number) => Promise<void>;
}

/** A paired computer that answers when the test says so, and counts its versions as a host does. */
function pairedComputer(name = "studio") {
  let held = { settings: defaultShellSettings(), version: 4 };
  const asked: Array<Asked> = [];
  const port: RemoteShellSettingsPort = {
    baseUrl: `https://${name}.example`,
    fetch: ((_address: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("Aborted")));
        const save = init?.method === "POST";
        const body = save ? (JSON.parse(String(init.body)) as Asked["body"]) : undefined;
        // It reads them as it is asked, however late the answer arrives.
        const read = held;
        asked.push({
          kind: save ? "save" : "read",
          ...(body === undefined ? {} : { body }),
          answer: async (status = 200) => {
            if (status === 200 && body !== undefined) {
              held = { settings: body.settings, version: held.version + 1 };
            }
            await act(async () =>
              resolve(
                status === 200
                  ? Response.json(save ? held : read)
                  : new Response("", { status, headers: {} }),
              ),
            );
          },
        });
      })) as typeof globalThis.fetch,
  };
  return {
    port,
    asked,
    last: () => asked.at(-1)!,
    /** Another window saved first. */
    elsewhere: (patch: Partial<ShellSettings>) => {
      held = { settings: { ...held.settings, ...patch }, version: held.version + 1 };
    },
  };
}

async function opened(computer = pairedComputer()) {
  const view = renderHook(
    ({ port }: { readonly port: RemoteShellSettingsPort | undefined }) =>
      useRemoteShellSettings(port),
    { initialProps: { port: computer.port as RemoteShellSettingsPort | undefined } },
  );
  expect(view.result.current).toMatchObject({ settings: undefined, opening: true });
  await computer.last().answer();
  return { ...view, computer };
}

describe("a paired computer's settings", () => {
  it("shows a change at once and sends the next one after it, on the version it left", async () => {
    const { result, computer } = await opened();
    let second: Promise<boolean> | undefined;
    act(() => void result.current.update({ botsEnabled: true }));
    expect(result.current).toMatchObject({ busy: true, settings: { botsEnabled: true } });
    act(() => {
      second = result.current.update({ threadFoldersEnabled: true });
    });
    expect(result.current.settings).toMatchObject({
      botsEnabled: true,
      threadFoldersEnabled: true,
    });
    await waitFor(() => expect(computer.asked).toHaveLength(2));
    expect(computer.last().body).toMatchObject({
      expectedVersion: 4,
      settings: { botsEnabled: true },
    });

    await computer.last().answer();
    await waitFor(() => expect(computer.asked).toHaveLength(3));
    expect(computer.last().body).toMatchObject({
      expectedVersion: 5,
      settings: { botsEnabled: true, threadFoldersEnabled: true },
    });
    await computer.last().answer();
    await expect(second).resolves.toBe(true);
    expect(result.current).toMatchObject({ busy: false, error: undefined });
  });

  it("drops what waited behind a refused change, and shows what the computer holds", async () => {
    const { result, computer } = await opened();
    const taken: Array<Promise<boolean>> = [];
    act(() => void taken.push(result.current.update({ botsEnabled: true })));
    act(() => void taken.push(result.current.update({ threadFoldersEnabled: true })));
    await waitFor(() => expect(computer.asked).toHaveLength(2));
    await computer.last().answer(409);

    await expect(Promise.all(taken)).resolves.toEqual([false, false]);
    expect(computer.asked).toHaveLength(2);
    expect(result.current).toMatchObject({
      busy: false,
      error: "Settings changed on that computer. Reload them before trying again.",
      settings: { botsEnabled: false, threadFoldersEnabled: false },
    });
  });

  it("keeps the settings on the page while they are read again", async () => {
    const { result, computer } = await opened();
    act(() => void result.current.update({ botsEnabled: true }));
    await waitFor(() => expect(computer.asked).toHaveLength(2));
    await computer.last().answer(500);
    expect(result.current.error).toBe("That computer did not save the setting.");

    computer.elsewhere({ threadFoldersEnabled: true });
    act(() => result.current.retry());
    expect(result.current).toMatchObject({
      error: undefined,
      opening: false,
      settings: { threadFoldersEnabled: false },
    });
    await computer.last().answer();
    expect(result.current.settings).toMatchObject({ threadFoldersEnabled: true });

    act(() => result.current.retry());
    await computer.last().answer(503);
    expect(result.current).toMatchObject({
      error: "Could not read settings from that computer.",
      settings: { threadFoldersEnabled: true },
    });
  });

  it("leaves a change standing when an answer read before it arrives after it", async () => {
    const { result, computer } = await opened();
    act(() => result.current.retry());
    const again = computer.last();
    act(() => void result.current.update({ botsEnabled: true }));
    await waitFor(() => expect(computer.last().kind).toBe("save"));
    // The version the person saw, not one that was on its way.
    expect(computer.last().body?.expectedVersion).toBe(4);
    await computer.last().answer();
    await again.answer();
    expect(result.current).toMatchObject({ error: undefined, settings: { botsEnabled: true } });
  });

  it("says that they can't be read, and that this is no longer the first try", async () => {
    const computer = pairedComputer();
    const { result } = renderHook(() => useRemoteShellSettings(computer.port));
    await computer.last().answer(503);
    expect(result.current).toMatchObject({
      settings: undefined,
      opening: false,
      error: "Could not read settings from that computer.",
    });
    await expect(result.current.update({ botsEnabled: true })).resolves.toBe(false);
    act(() => result.current.retry());
    expect(result.current).toMatchObject({ opening: false, error: undefined });
  });

  it("finishes a computer's changes after the page has gone on to another", async () => {
    const { result, rerender, computer } = await opened();
    let second: Promise<boolean> | undefined;
    act(() => void result.current.update({ botsEnabled: true }));
    act(() => {
      second = result.current.update({ threadFoldersEnabled: true });
    });
    const other = pairedComputer("laptop");
    rerender({ port: other.port });
    expect(result.current).toMatchObject({ settings: undefined, opening: true, busy: false });
    await other.last().answer();

    await computer.last().answer();
    await waitFor(() => expect(computer.asked).toHaveLength(3));
    await computer.last().answer();
    await expect(second).resolves.toBe(true);
    expect(other.asked.map(({ kind }) => kind)).toEqual(["read"]);
    expect(result.current.settings).toMatchObject({ botsEnabled: false });
  });
});
