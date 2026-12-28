// @vitest-environment jsdom
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import { SHELL_SETTINGS_PATH } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { createMockThreadFolders } from "../dev/mobileMockThreadFolders";
import { sampleClock } from "../dev/sampleClock";
import { FolderSheet } from "./FolderSheet";
import { MoveToFolderSheet } from "./MoveToFolderSheet";
import {
  ThreadFoldersContext,
  usePairedThreadFolders,
  type ThreadFolders,
} from "./useThreadFolders";

const state = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  return {
    own: [] as unknown[],
    /** With those asleep; the same as `own` until a test puts one to sleep. */
    held: [] as unknown[],
    hosts: [] as unknown[],
    confirm: true,
  };
});
vi.mock("./useOwnComputers", () => ({
  useOwnComputers: (options?: { readonly asleep?: boolean }) =>
    options?.asleep === true ? state.held : state.own,
}));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({ hosts: state.hosts }),
}));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/askFirst", () => ({
  askFirst: (question: { readonly onConfirm: () => void }) => {
    if (state.confirm) question.onConfirm();
  },
}));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: {
    readonly children: ReactNode;
    readonly visible: boolean;
    readonly onGone: () => void;
  }) => {
    const { visible, onGone } = props;
    useEffect(() => {
      if (!visible) onGone();
    }, [visible, onGone]);
    return props.children;
  },
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

const FOLDER = "50000000-0000-4000-8000-000000000001";
const CHECKOUT = "60000000-0000-4000-8000-000000000001";
const LOOSE = "60000000-0000-4000-8000-000000000002";
const row = (threadId: string, mode: ThreadRoute, hostId = "studio"): MobileInboxRow => ({
  hostId,
  mode,
  threadId,
  title: threadId,
  status: "active",
  freshness: "2026-12-17T10:00:00.000Z",
});

/** A sample computer; while `refuses` it turns every change down. */
function computer(hostId: string, options: { refuses?: boolean } = {}) {
  let settings = { ...defaultShellSettings(), threadFoldersEnabled: true };
  const answer = createMockThreadFolders({
    clock: sampleClock(),
    on: () => settings.threadFoldersEnabled,
    filed: { folder: FOLDER, checkout: CHECKOUT },
  });
  let version = 1;
  const commands: Array<{ readonly kind: string }> = [];
  const authenticatedFetch: MobileRemoteTransport["authenticatedFetch"] = async (request) => {
    if (request.path === "/api/thread-folders/commands") {
      commands.push(JSON.parse(String(request.body)));
      if (options.refuses === true) {
        return Response.json({ category: "conflict", message: "x" }, { status: 409 });
      }
    }
    if (request.path === SHELL_SETTINGS_PATH) {
      if (request.method === "POST") {
        settings = JSON.parse(String(request.body)).settings;
        version += 1;
      }
      return Response.json({ kind: "settings-replaced", settings, version });
    }
    return answer(request) ?? new Response(null, { status: 404 });
  };
  return { hostId, authenticatedFetch, commands };
}

let host: HTMLElement;
let root: Root;
let folders: ThreadFolders;
const onClose = vi.fn();
const onMoved = vi.fn();

function Paired(props: { readonly children?: ReactNode }) {
  folders = usePairedThreadFolders();
  return createElement(ThreadFoldersContext.Provider, { value: folders }, props.children);
}
const show = (sheet?: ReactNode) =>
  act(async () =>
    root.render(createElement(ThemeProvider, null, createElement(Paired, null, sheet))),
  );
const move = (rows: ReadonlyArray<MobileInboxRow>) =>
  show(createElement(MoveToFolderSheet, { key: rows.length, rows, onClose, onMoved }));
const find = (testId: string) => host.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const press = (testId: string) =>
  act(async () => {
    const found = find(testId);
    if (found === null) throw new Error(`Missing ${testId}`);
    found.click();
  });
const type = (testId: string, value: string) =>
  act(async () => {
    const input = find(testId);
    if (input === null) throw new Error(`Missing ${testId}`);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
const named = () => folders.current.folders.map(({ name }) => name);
const launch = () => {
  const found = folders.current.folders.find(({ name }) => name === "Launch week");
  if (found === undefined) throw new Error("No sample folder");
  return found;
};

async function pair(...computers: ReadonlyArray<ReturnType<typeof computer>>) {
  state.own = [...computers];
  state.held = state.own;
  state.hosts = computers.map(({ hostId }) => ({ hostId, label: `My ${hostId}` }));
  await show();
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  state.confirm = true;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  onClose.mockReset();
  onMoved.mockReset();
});

describe("filing threads from the phone", () => {
  it("moves a thread into a folder and out again", async () => {
    await pair(computer("studio"));
    expect(folders.current.folderOf(row(CHECKOUT, "code"))).toBe(launch());
    await move([row(LOOSE, "code")]);
    expect(find("mobile-move-out-of-folder")).toBeNull();
    await press(`mobile-move-to-${launch().key}`);
    expect(folders.current.folderOf(row(LOOSE, "code"))).toBe(launch());
    expect(onMoved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();

    await show();
    await move([row(LOOSE, "code")]);
    await press("mobile-move-out-of-folder");
    expect(folders.current.folderOf(row(LOOSE, "code"))).toBeUndefined();
  });

  it("makes a new folder for threads of two kinds on two computers, shown as one", async () => {
    await pair(computer("studio"), computer("laptop"));
    const rows = [row(LOOSE, "code"), row(LOOSE, "chat"), row(LOOSE, "code", "laptop")];
    await move(rows);
    await press("mobile-move-to-new-folder");
    expect(find("mobile-new-folder-create")?.getAttribute("aria-disabled")).toBe("true");
    await type("mobile-new-folder-name", "  Reading ");
    await press("mobile-new-folder-create");
    expect(named()).toEqual(["Launch week", "Reading"]);
    const reading = folders.current.folders[1];
    expect(rows.map((entry) => folders.current.folderOf(entry))).toEqual([
      reading,
      reading,
      reading,
    ]);
  });

  it("keeps the sheet open and names the computer that turned the move down", async () => {
    const laptop = computer("laptop", { refuses: true });
    await pair(computer("studio"), laptop);
    await move([row(LOOSE, "code"), row(LOOSE, "code", "laptop")]);
    await press(`mobile-move-to-${launch().key}`);
    expect(find("mobile-move-to-folder-failure")?.textContent).toMatch(/^My laptop: /);
    expect(onMoved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // The computer that took it keeps it.
    expect(folders.current.folderOf(row(LOOSE, "code"))).toBe(launch());
    expect(laptop.commands).toHaveLength(1);
  });
});

describe("a folder's own sheet", () => {
  const openFolder = () => show(createElement(FolderSheet, { folder: launch(), onClose }));

  it("changes the name, colour and icon wherever the folder is kept", async () => {
    const studio = computer("studio");
    await pair(studio);
    await openFolder();
    expect(find("mobile-folder-save")?.getAttribute("aria-disabled")).toBe("true");
    await type("mobile-folder-name", "Spring launch");
    await press("mobile-folder-colour-teal");
    await press("mobile-folder-icon-flag");
    await press("mobile-folder-save");
    // Its Work share and its Code share.
    expect(studio.commands.map(({ kind }) => kind)).toEqual(["update-folder", "update-folder"]);
    expect(folders.current.folders).toMatchObject([
      { name: "Spring launch", colour: "teal", icon: { kind: "icon", name: "flag" } },
    ]);
  });

  it("refuses the name of another folder", async () => {
    await pair(computer("studio"));
    await act(async () => {
      await folders.file([row(LOOSE, "code")], { kind: "new", name: "Reading" });
    });
    await openFolder();
    await type("mobile-folder-name", "reading");
    expect(find("mobile-folder-failure")?.textContent).toBe("Another group has this name.");
    expect(find("mobile-folder-save")?.getAttribute("aria-disabled")).toBe("true");
  });

  it("tries a half-done rename and a half-done deletion again until every computer took it", async () => {
    const asked = { refuses: true };
    const [studio, laptop] = [computer("studio"), computer("laptop", asked)];
    await pair(studio, laptop);
    await openFolder();
    await type("mobile-folder-name", "Spring launch");
    await press("mobile-folder-save");
    // The computer that refused is named, though the other has the new name by now.
    expect(named().toSorted()).toEqual(["Launch week", "Spring launch"]);
    expect(find("mobile-folder-failure")?.textContent).toMatch(/^My laptop: /);
    asked.refuses = false;
    await press("mobile-folder-save");
    expect(named()).toEqual(["Spring launch"]);
    expect(onClose).toHaveBeenCalled();

    const [spring] = folders.current.folders;
    if (spring === undefined) throw new Error("No folder");
    await show();
    onClose.mockReset();
    asked.refuses = true;
    await show(createElement(FolderSheet, { folder: spring, onClose }));
    await press("mobile-folder-delete");
    expect(find("mobile-folder-failure")?.textContent).toMatch(/^My laptop: /);
    studio.commands.length = 0;
    asked.refuses = false;
    await press("mobile-folder-delete");
    // The computer that already let it go is not asked again.
    expect(studio.commands).toEqual([]);
    expect(named()).toEqual([]);
    expect(onClose).toHaveBeenCalled();
  });

  it("pins it, and deletes it only once the person confirms, leaving its threads in no folder", async () => {
    const studio = computer("studio");
    await pair(studio);
    await openFolder();
    await press("mobile-folder-pin");
    expect(launch().pinned).toBe(true);
    state.confirm = false;
    await show();
    await openFolder();
    await press("mobile-folder-delete");
    expect(named()).toEqual(["Launch week"]);
    state.confirm = true;
    await press("mobile-folder-delete");
    expect(named()).toEqual([]);
    expect(folders.current.folderOf(row(CHECKOUT, "code"))).toBeUndefined();
  });
});

it("turns folders off on one computer and leaves the other's", async () => {
  await pair(computer("studio"), computer("laptop"));
  await act(async () => {
    expect(await folders.turn("laptop", false)).toBeUndefined();
  });
  expect(folders.computers).toEqual([
    { hostId: "studio", label: "My studio", on: true },
    { hostId: "laptop", label: "My laptop", on: false },
  ]);
  expect(folders.canFile(row(LOOSE, "code"))).toBe(true);
  expect(folders.canFile(row(LOOSE, "code", "laptop"))).toBe(false);
});

it("keeps a sleeping computer's folders in the list, and drops an unpaired one's", async () => {
  const [studio, laptop] = [computer("studio"), computer("laptop")];
  await pair(studio, laptop);
  const onLaptop = row(CHECKOUT, "code", "laptop");
  state.own = [studio];
  await show();
  expect(folders.current.folderOf(onLaptop)).toBe(launch());
  expect(folders.canFile(onLaptop)).toBe(false);
  expect(folders.computers.map(({ hostId }) => hostId)).toEqual(["studio"]);
  state.own = [];
  await show();
  expect(folders.on).toBe(true);
  state.held = [studio];
  await show();
  expect(folders.current.folderOf(onLaptop)).toBeUndefined();
  state.held = [];
  await show();
  expect(folders.on).toBe(false);
});
