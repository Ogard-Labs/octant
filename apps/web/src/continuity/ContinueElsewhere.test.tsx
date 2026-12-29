import { useState } from "react";
import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeProviderInstance,
  decodeProviderModel,
  decodeProviderModelId,
} from "@octant/contracts";
import { memberThreadPage, type PickerGroup } from "@octant/domain";
import { DesktopContinuationNotice } from "../host/DesktopContinuationNotice";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import ChoosePhone from "./ChoosePhone";
import { PhoneContinuationContext } from "./PhoneContinuation";
import { ContinueElsewhere } from "./ContinueElsewhere";
import { ContinuityScreenContext } from "./continuityScreen";
import { continuationLink, readContinuationLink } from "./continuationLink";
import { useContinuationInputPolicy } from "./useContinuationInputPolicy";
const id = "11111111-1111-4111-8111-111111111111";
const instance = decodeProviderInstance({
  id,
  displayName: "Fixture endpoint",
  driverKind: "openai-compatible",
  configuration: {
    kind: "openai-compatible-http",
    baseUrl: "http://127.0.0.1:1234/v1",
    authentication: "none",
    protocol: "responses",
    manualModelIds: [],
  },
  enabled: true,
  environmentPolicy: "inherit-host",
  version: 1,
  createdAt: "2026-11-06T00:00:00.000Z",
  updatedAt: "2026-11-06T00:00:00.000Z",
});
const groups: ReadonlyArray<PickerGroup> = [
  {
    instance,
    runtime: "octant-harness",
    readiness: "ready",
    driverLabel: "Fixture",
    endpointHost: "127.0.0.1",
    executionHost: "Execution Mac",
    sections: [
      {
        id: "tool-capable",
        label: "Available",
        models: ["first", "second"].map((name) => ({
          model: decodeProviderModel({
            id: name,
            displayName: `${name} model`,
            inputModalities: ["text"],
            options: [],
            reasoning: "unavailable",
            source: "discovered",
            verification: "verified",
          }),
          badges: [],
          toolCapable: true,
        })),
      },
    ],
  },
];
afterEach(() => {
  composerThreadDrafts.clear("work", id);
  localStorage.clear();
  vi.unstubAllGlobals();
});
describe("continuing the same task elsewhere", () => {
  it("reuses provider selection while leaving the draft unsent and discloses screen and host separately", async () => {
    const user = userEvent.setup();
    const change = vi.fn();
    function Example() {
      const [selected, setSelected] = useState({
        providerInstanceId: instance.id,
        modelId: decodeProviderModelId("first"),
      });
      const choice = useContinuationInputPolicy("work", id);
      return (
        <ContinuityScreenContext.Provider
          value={{
            hostLabel: "Execution Mac",
            screenLabel: "Current browser",
            origin: "https://host.example",
          }}
        >
          <textarea aria-label="Unsent draft" defaultValue="Keep this draft" />
          <ContinueElsewhere
            mode="work"
            threadId={id}
            groups={groups}
            selected={selected}
            policy={choice.policy}
            onPolicyChange={choice.change}
            onProviderChange={(selection) => {
              change(selection);
              setSelected(selection);
            }}
          />
        </ContinuityScreenContext.Provider>
      );
    }
    const offer = vi.fn();
    render(
      <PhoneContinuationContext value={offer}>
        <Example />
      </PhoneContinuationContext>,
    );
    await user.click(screen.getByRole("button", { name: "Continue on phone…" }));
    expect(offer).toHaveBeenCalledWith({ mode: "work", threadId: id });
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Unsent draft" })).toHaveValue("Keep this draft");
    const elsewhere = screen.getByRole("button", { name: "Continue elsewhere" });
    expect(elsewhere).toHaveAccessibleDescription("Use another provider or another screen.");
    await user.click(elsewhere);
    expect((await screen.findAllByText("Execution Mac", { exact: true })).length).toBeGreaterThan(
      0,
    );
    expect(screen.getByText("Current browser")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Text only: omit files and images" }));
    await user.click(await screen.findByRole("option", { name: /second model/ }));
    expect(change).toHaveBeenCalledWith({ providerInstanceId: instance.id, modelId: "second" });
    expect(screen.getByRole("link", { name: "Open thread link" }).getAttribute("href")).toBe(
      `https://host.example/?continueMode=work&continueThread=${id}`,
    );
    expect(screen.getByText(/Unsent drafts and local view state stay on this screen/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Close$/ }));
    expect(screen.getByRole("textbox", { name: "Unsent draft" })).toHaveValue("Keep this draft");
  });
  it("copies only the text of a draft after the person opts into this offer", async () => {
    const user = userEvent.setup();
    const target = { mode: "work" as const, threadId: id };
    composerThreadDrafts.write("work", id, {
      text: "Keep working",
      caretIndex: 0,
      stagedDropped: true,
    });
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json([{ deviceId: id, name: "Phone" }]))
      .mockResolvedValueOnce(Response.json({ status: "offered" }));
    render(
      <ChoosePhone
        port={{ baseUrl: "http://127.0.0.1", windowCapability: "window", fetch }}
        location={target}
        view="conversation"
        onClose={vi.fn()}
      />,
    );
    const include = await screen.findByRole("checkbox", { name: "Include draft text" });
    expect(include).not.toBeChecked();
    await user.click(include);
    await user.click(await screen.findByRole("button", { name: "Phone" }));
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
      kind: "offer",
      deviceId: id,
      target,
      draftText: "Keep working",
    });
    expect(composerThreadDrafts.read("work", id)?.text).toBe("Keep working");
    expect(await screen.findByText(/choose Open with draft/)).toBeVisible();
  });

  it("explains the one-minute window before sending and offers a fresh selection without resending", async () => {
    const user = userEvent.setup();
    const target = { mode: "work" as const, threadId: id };
    composerThreadDrafts.write("work", id, {
      text: "Keep working",
      caretIndex: 0,
      stagedDropped: true,
    });
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_url, init) => {
      const command = JSON.parse(String(init?.body));
      return command.kind === "phones"
        ? Response.json([{ deviceId: id, name: "Phone" }])
        : Response.json({ status: "offered" });
    });
    render(
      <ChoosePhone
        port={{ baseUrl: "http://127.0.0.1", windowCapability: "window", fetch }}
        location={target}
        view="conversation"
        onClose={vi.fn()}
      />,
    );
    const phone = await screen.findByRole("button", { name: "Phone" });
    expect(screen.getByText(/unlocked phone.*one minute/)).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: "Include draft text" }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(async () => {
        phone.click();
      });
      expect(screen.getByText(/Open Octant on Phone/)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Offer again" })).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(fetch.mock.calls).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
    await user.click(screen.getByRole("button", { name: "Offer again" }));
    const phoneAgain = await screen.findByRole("button", { name: "Phone" });
    expect(screen.getByRole("checkbox", { name: "Include draft text" })).not.toBeChecked();
    expect(fetch.mock.calls).toHaveLength(3);
    await user.click(phoneAgain);
    expect(JSON.parse(String(fetch.mock.calls[3]?.[1]?.body))).toEqual({
      kind: "offer",
      deviceId: id,
      target,
    });
    expect(composerThreadDrafts.read("work", id)?.text).toBe("Keep working");
  });

  it("sends a design alone, without the thread's draft", async () => {
    const user = userEvent.setup();
    const target = {
      mode: "work" as const,
      threadId: id,
      canvas: { canvasId: id, blockId: "site" },
    };
    composerThreadDrafts.write("work", id, {
      text: "Keep working",
      caretIndex: 0,
      stagedDropped: true,
    });
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_url, init) => {
      const command = JSON.parse(String(init?.body));
      if (command.kind === "phones") return Response.json([{ deviceId: id, name: "Phone" }]);
      if (command.kind === "offer") return Response.json({ status: "offered" });
      return Response.json({ enabled: false });
    });
    render(
      <ChoosePhone
        port={{ baseUrl: "http://127.0.0.1", windowCapability: "window", fetch }}
        location={target}
        view="conversation"
        onClose={vi.fn()}
        onResume={vi.fn()}
      />,
    );
    expect(await screen.findByText(/Choose a phone to open this design/)).toBeVisible();
    expect(screen.getByText(/The phone shows it from this computer/)).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: "Include draft text" })).toBeNull();
    // A design is a place on a Canvas, so there is no Project and view to remember.
    expect(screen.queryByRole("checkbox", { name: /Remember Project and view/ })).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Phone" }));
    const offered = fetch.mock.calls
      .map(([, init]) => JSON.parse(String(init?.body)))
      .find((command) => command.kind === "offer");
    expect(offered).toEqual({
      kind: "offer",
      deviceId: id,
      target,
    });
    expect(await screen.findByText(/choose Open\./)).toBeVisible();
  });

  it.each([false, true])(
    "accepts unsent text only into an empty composer (typed during offer: %s)",
    async (typed) => {
      const user = userEvent.setup();
      const target = { mode: "work", threadId: id };
      const onOpen = vi.fn();
      const fetch = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValueOnce(
          Response.json({ requestId: id, title: "Notes", destination: "thread", hasDraft: true }),
        )
        .mockResolvedValueOnce(Response.json({ target, title: "Notes", draftText: "From phone" }));
      render(
        <DesktopContinuationNotice
          revision={1}
          port={{ baseUrl: "http://127.0.0.1", windowCapability: "window", fetch }}
          onOpen={onOpen}
        />,
      );
      const accept = await screen.findByRole("button", { name: "Open with draft" });
      expect(composerThreadDrafts.read("work", id)).toBeUndefined();
      if (typed)
        composerThreadDrafts.write("work", id, {
          text: "My text",
          caretIndex: 7,
          stagedDropped: false,
        });
      await user.click(accept);
      expect(onOpen).toHaveBeenCalledWith({ target, title: "Notes" });
      expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).toEqual({
        kind: "open-with-draft",
        requestId: id,
      });
      expect(composerThreadDrafts.read("work", id)?.text).toBe(typed ? "My text" : "From phone");
      if (typed) expect(await screen.findByText("Your existing draft was kept")).toBeVisible();
    },
  );

  it("offers the last participating device and resumes its Project view only on request", async () => {
    const user = userEvent.setup();
    const onResume = vi.fn();
    const target = { mode: "code", threadId: id };
    const location = { title: "Build", target, projectId: id, view: "review" };
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_url, init) => {
      const command = JSON.parse(String(init?.body));
      if (command.kind === "phones") return Response.json([{ deviceId: id, name: "My phone" }]);
      if (command.kind === "resume") return Response.json(location);
      return Response.json(
        command.action === "enable"
          ? {
              enabled: true,
              lastDevice: "My phone",
              recent: {
                title: "Build",
                device: "My phone",
                view: "review",
                mode: "code",
                requestId: id,
              },
            }
          : { enabled: false },
      );
    });
    render(
      <ChoosePhone
        port={{ baseUrl: "http://127.0.0.1", windowCapability: "window", fetch }}
        location={{ mode: "code", threadId: id }}
        view="conversation"
        onClose={vi.fn()}
        onResume={onResume}
      />,
    );
    const memory = await screen.findByRole("checkbox", { name: /Remember Project and view/ });
    expect(memory).not.toBeChecked();
    await user.click(memory);
    expect(await screen.findByText(/Last opened on My phone/)).toBeVisible();
    expect(onResume).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /Resume review from My phone/ }));
    expect(onResume).toHaveBeenCalledWith(location);
  });

  it("retains an explicit next-turn choice through reload and isolates another task, then clears it after admission", () => {
    const first = renderHook(() => useContinuationInputPolicy("code", id, "http://127.0.0.1:3100"));
    act(() => first.result.current.change("text-only"));
    first.unmount();
    const restored = renderHook(
      ({ threadId }) => useContinuationInputPolicy("code", threadId, "http://127.0.0.1:3100"),
      { initialProps: { threadId: id } },
    );
    expect(restored.result.current.policy).toBe("text-only");
    restored.rerender({ threadId: "22222222-2222-4222-8222-222222222222" });
    expect(restored.result.current.policy).toBe("preserve");
    restored.rerender({ threadId: id });
    act(() => restored.result.current.reset());
    expect(restored.result.current.policy).toBe("preserve");
  });
  it("carries only a task identity into an existing authenticated screen and refuses credential-bearing links", () => {
    const link = continuationLink("https://host.example", "code", id);
    expect(readContinuationLink(String(link))).toEqual({ mode: "code", threadId: id });
    expect(continuationLink("https://user:secret@host.example", "code", id)).toBeUndefined();
    expect(
      readContinuationLink("https://host.example/?continueMode=code&continueThread=/private/file"),
    ).toBeUndefined();
  });
  it("opens a moved thread's page on the member it moved to as that member's screen reads a continue link", () => {
    for (const mode of ["chat", "work", "code"] as const) {
      const page = memberThreadPage("https://studio.tail1234.ts.net:8443", { mode, threadId: id });
      expect(page).toBe(continuationLink("https://studio.tail1234.ts.net:8443", mode, id));
      expect(readContinuationLink(String(page))).toEqual({ mode, threadId: id });
    }
  });
});
