import { LOCAL_HOST_ID } from "@octant/contracts";
import type { AggregateVersion } from "@octant/contracts/events";
import { decodeWindowId } from "@octant/contracts/shell";
import {
  DEFAULT_ZEN_APPEARANCE,
  DEFAULT_ZEN_VIEWPORT,
  type ZenCommand,
  type ZenElementId,
  type ZenElementPayload,
  type ZenGeometry,
  type ZenSpace,
  type ZenSpaceId,
  type ZenThreadCatalogEntry,
} from "@octant/contracts/zen";
import type { ZenClient } from "@octant/client-runtime/zen-client";
import { processZenCommand } from "@octant/domain";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler, useEffect, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZenSurface } from "./ZenSurface";
import { entry } from "./ZenThreadPicker.test-fixture";
import { useZenController } from "./useZenController";
import type { ZenHeldDesks } from "./zenGeometry";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000951");
const spaceId = "00000000-0000-4000-8000-000000000952" as ZenSpaceId;
const cardId = (last: number) =>
  `00000000-0000-4000-8000-0000000960${String(last).padStart(2, "0")}` as ZenElementId;
const threadId = (last: number) =>
  `00000000-0000-4000-8000-0000000970${String(last).padStart(2, "0")}`;

/** Where the host puts a space's next conversation, and its next note: it knows no window. */
const threadPlace = (onDesk: number): ZenGeometry => ({
  x: 64 + onDesk * 32,
  y: 96 + onDesk * 32,
  width: 520,
  height: 480,
});
const notePlace = (onDesk: number): ZenGeometry => ({
  x: 64 + (onDesk % 2) * 452,
  y: 96 + Math.floor(onDesk / 2) * 292,
  width: 420,
  height: 260,
});

function conversation(last: number, geometry: ZenGeometry): ZenElementPayload {
  return {
    elementId: cardId(last),
    kind: "thread",
    sourceContext: { ...entry.sourceContext, threadId: threadId(last) as never },
    geometry,
    zIndex: last,
    minimized: false,
    locked: false,
  };
}

function note(last: number, title: string, geometry: ZenGeometry): ZenElementPayload {
  return {
    elementId: cardId(last),
    kind: "notes",
    widgetVersion: 0 as AggregateVersion,
    content: "",
    geometry,
    zIndex: last,
    minimized: false,
    locked: false,
    title,
  };
}

/** Conversations as the host put them, the first ones where a person has moved them since. */
const conversations = (count: number, placed: ReadonlyArray<ZenGeometry> = []) =>
  Array.from({ length: count }, (_, index) =>
    conversation(index + 1, placed[index] ?? threadPlace(index)),
  );
const titled: ReadonlyArray<ZenThreadCatalogEntry> = Array.from({ length: 6 }, (_, index) => ({
  ...entry,
  title: `Thread ${String(index + 1)}`,
  threadId: threadId(index + 1) as never,
  sourceContext: { ...entry.sourceContext, threadId: threadId(index + 1) as never },
}));

/** The host of one space, by the policies the real one runs. */
function deskHost(cards: ReadonlyArray<ZenElementPayload>) {
  let space: ZenSpace = {
    spaceId,
    windowId,
    version: 1 as AggregateVersion,
    elements: cards,
    viewport: DEFAULT_ZEN_VIEWPORT,
    appearance: DEFAULT_ZEN_APPEARANCE,
    active: false,
    barCollapsed: false,
    layout: "arrange",
    assistant: null,
    research: null,
    createdAt: "2026-07-26T12:00:00.000Z" as ZenSpace["createdAt"],
    updatedAt: "2026-07-26T12:00:00.000Z" as ZenSpace["updatedAt"],
  };
  const asked: ZenElementPayload[] = [];
  const answers = { refuse: false, hold: undefined as Promise<void> | undefined };
  const run = (command: ZenCommand) => {
    space = processZenCommand(space, command, LOCAL_HOST_ID);
  };
  const add = (card: ZenElementPayload) => {
    const front = Math.max(0, ...space.elements.map(({ zIndex }) => zIndex));
    const element = { ...card, zIndex: front + 1 };
    run({ command: "add-element", spaceId, element, expectedVersion: space.version });
  };
  const unused = vi.fn() as never;
  const client: ZenClient = {
    bootstrap: async () => ({ space, focusZone: null, windowId }),
    command: async (command) => {
      if (command.command === "create-widget") {
        const last = space.elements.length + 1;
        add(note(last, command.kind === "notes" ? "Notes" : "Checklist", notePlace(last - 1)));
        return { result: "mutation", space };
      }
      if (command.command === "update-element") {
        asked.push(command.element);
        await answers.hold;
        if (answers.refuse) throw new Error("This space cannot be changed.");
      }
      run(command);
      return { result: "mutation", space };
    },
    space: unused,
    searchThreads: unused,
    pinThread: unused,
    pinTerminal: unused,
    pinProjectTerminal: unused,
    pinCanvas: unused,
    dockResearch: unused,
    continueThread: unused,
    assistant: unused,
    ensureAssistant: unused,
    uploadBackground: unused,
    readBackground: unused,
  };
  return {
    client,
    add,
    answers,
    /** The cards the window has asked for a place, in order. */
    asked,
    placeOf: (last: number) =>
      space.elements.find(({ elementId }) => elementId === cardId(last))?.geometry,
  };
}

/** A window in front of its desk, with the controller the app gives it. */
function DeskWindow(props: {
  readonly host: ReturnType<typeof deskHost>;
  readonly heldDesks?: { current: ZenHeldDesks };
  readonly onDraw?: () => void;
}) {
  const zen = useZenController({ client: props.host.client, windowId });
  const { enterZen, refreshTimers } = zen;
  const opened = useRef(false);
  useEffect(() => {
    if (!opened.current) void enterZen();
    opened.current = true;
  }, [enterZen]);
  if (!zen.active || zen.space === null) return null;
  return (
    <Profiler id="desk" onRender={() => props.onDraw?.()}>
      <button onClick={() => void refreshTimers()} type="button">
        Read the space again
      </button>
      <ZenSurface
        barCollapsed={false}
        onCreateWidget={(kind) => void zen.createWidget(kind)}
        onExit={() => undefined}
        onExpandBar={() => undefined}
        onHideBar={() => undefined}
        onRemoveElement={(elementId) => void zen.removeElement(elementId)}
        onUpdateElement={(element) => zen.updateElement(element)}
        onUpdateViewport={() => undefined}
        space={zen.space}
        threadEntries={titled}
        {...(props.heldDesks === undefined ? {} : { heldDesks: props.heldDesks })}
      />
    </Profiler>
  );
}

let size = { width: 0, height: 0 };
/** Gives the window a size, which jsdom never lays out. */
function windowOf(width: number, height: number): void {
  size = { width, height };
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => size.width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => size.height);
}

/** Lets the host answer what the window has asked it. */
const answered = () => act(async () => undefined);
const open = async (window: React.ReactElement) => {
  const view = render(window);
  await answered();
  return view;
};
const resize = async (width: number, height: number) => {
  windowOf(width, height);
  await act(async () => void window.dispatchEvent(new Event("resize")));
};
const press = async (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
  await answered();
};
const addFromSheet = async (kind: "Notes" | "Checklist") => {
  await press("Add");
  await press(`Add ${kind}`);
};
/** Where every card is drawn, by its name. */
const drawn = (): Readonly<Record<string, ZenGeometry>> =>
  Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>(".zen-el")].map((card) => {
      const px = (length: string) => Number.parseFloat(length);
      const { left, top, width, height } = card.style;
      const place = { x: px(left), y: px(top), width: px(width), height: px(height) };
      return [card.getAttribute("aria-label") ?? "", place];
    }),
  );
/** Carries a card so far, and says how to let go of it. */
const carry = (name: string, dx: number, dy: number) => {
  const bar = screen.getByRole("group", { name }).querySelector(".zen-el-head");
  if (bar === null) throw new Error(`${name} has no title bar.`);
  const to = { clientX: 700 + dx, clientY: 90 + dy };
  fireEvent.pointerDown(bar, { clientX: 700, clientY: 90 });
  fireEvent.pointerMove(bar, to);
  return async () => {
    fireEvent.pointerUp(bar, to);
    await answered();
  };
};
const drag = (name: string, dx: number, dy: number) => carry(name, dx, dy)();
const inside = ({ x, y, width, height }: ZenGeometry) =>
  x >= 0 && y >= 0 && x + width <= size.width && y + height <= size.height;
const aboveTheBar = ({ y, height }: ZenGeometry) => y + height <= size.height - 88;

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("a card that arrives on a desk that stands whole in its window", () => {
  it("gets a place inside, and the six cards there keep theirs", async () => {
    windowOf(1440, 900);
    const host = deskHost(conversations(6));
    const draws: Array<ReturnType<typeof drawn>> = [];
    await open(<DeskWindow host={host} onDraw={() => draws.push(drawn())} />);
    await drag("Thread 2", 760, -40);
    await drag("Thread 5", 300, -200);
    const before = drawn();
    expect(before["Thread 2"]).toEqual({ x: 856, y: 88, width: 520, height: 480 });
    host.asked.length = 0;
    draws.length = 0;

    await addFromSheet("Notes");
    // The host's own place for a seventh card is 64,972, below the window.
    expect(notePlace(6)).toMatchObject({ x: 64, y: 972 });
    const place = { x: 64, y: 552, width: 420, height: 260 };
    expect(drawn()).toEqual({ ...before, Notes: place });
    expect(host.placeOf(7)).toEqual(place);
    expect(host.asked.map(({ elementId }) => elementId)).toEqual([cardId(7)]);
    // No other card moved on the way there either, and Notes came where it stays.
    for (const draw of draws) expect({ ...before, Notes: place }).toMatchObject(draw);
  });

  it("stores the place a person then drags it to, and moves no other card", async () => {
    windowOf(1440, 900);
    const host = deskHost(conversations(6));
    await open(<DeskWindow host={host} />);
    await addFromSheet("Notes");
    const { Notes: _notes, ...others } = drawn();

    await drag("Notes", 700, -500);
    const place = { x: 764, y: 52, width: 420, height: 260 };
    expect(host.placeOf(7)).toEqual(place);
    await drag("Thread 1", 40, 24);
    const moved = { x: 104, y: 120, width: 520, height: 480 };
    expect(host.placeOf(1)).toEqual(moved);
    expect(drawn()).toEqual({ ...others, Notes: place, "Thread 1": moved });

    // The window kept the card above the Navigator bar's row. A person's own drag
    // goes on to the window's edge.
    await drag("Notes", 0, 900);
    expect(host.placeOf(7)).toEqual({ ...place, y: 640 });
  });

  it("stands clear of the last card's corner when several come after each other", async () => {
    windowOf(1440, 900);
    const host = deskHost(conversations(4));
    await open(<DeskWindow host={host} />);
    for (const kind of ["Notes", "Checklist", "Notes", "Checklist"] as const)
      await addFromSheet(kind);
    const places = [5, 6, 7, 8].map((last) => host.placeOf(last));
    expect(places).toMatchObject([
      { x: 64, y: 552 },
      { x: 516, y: 552 },
      { x: 96, y: 520 },
      { x: 548, y: 520 },
    ]);
  });

  it.each([
    [1280, 800],
    [900, 600],
  ])("stands whole above the Navigator bar's row in a %d by %d window", async (width, height) => {
    windowOf(width, height);
    const host = deskHost(conversations(1));
    await open(<DeskWindow host={host} />);
    const first = drawn()["Thread 1"];
    host.add(conversation(2, threadPlace(4)));
    await press("Read the space again");
    for (let more = 0; more < 4; more += 1) await addFromSheet("Notes");
    expect(drawn()["Thread 1"]).toEqual(first);
    for (const last of [2, 3, 4, 5, 6]) {
      expect(host.placeOf(last)).toSatisfy(inside);
      expect(host.placeOf(last)).toSatisfy(aboveTheBar);
    }
  });

  it("gets its place too when it is added from another window, or while Zen is closed", async () => {
    windowOf(1440, 900);
    const host = deskHost(conversations(5));
    const heldDesks = { current: new Map() as ZenHeldDesks };
    const { unmount } = await open(<DeskWindow heldDesks={heldDesks} host={host} />);
    const before = drawn();
    host.add(note(6, "From elsewhere", { x: 1100, y: 700, width: 420, height: 260 }));
    await press("Read the space again");
    const elsewhere = { x: 1020, y: 552, width: 420, height: 260 };
    expect(drawn()).toEqual({ ...before, "From elsewhere": elsewhere });
    expect(host.placeOf(6)).toEqual(elsewhere);

    unmount();
    host.add(note(7, "While away", notePlace(6)));
    await open(<DeskWindow heldDesks={heldDesks} host={host} />);
    const away = { x: 64, y: 552, width: 420, height: 260 };
    expect(drawn()).toEqual({ ...before, "From elsewhere": elsewhere, "While away": away });
    expect(host.placeOf(7)).toEqual(away);
    expect(host.asked).toHaveLength(2);
  });

  it("is drawn inside while the host has not answered, and follows a person's keys", async () => {
    windowOf(1440, 900);
    const host = deskHost(conversations(6));
    await open(<DeskWindow host={host} />);
    const before = drawn();
    let answer = () => undefined as void;
    host.answers.hold = new Promise((resolve) => (answer = resolve));
    await addFromSheet("Notes");
    expect(drawn()).toEqual({ ...before, Notes: { x: 64, y: 552, width: 420, height: 260 } });

    host.answers.hold = undefined;
    await act(async () => answer());
    fireEvent.keyDown(screen.getByRole("group", { name: "Notes" }), { key: "ArrowUp" });
    await answered();
    expect(host.placeOf(7)).toMatchObject({ x: 64, y: 536 });
    expect(drawn()).toMatchObject({ ...before, Notes: { x: 64, y: 536 } });
  });

  it("is asked for once, and stays where the host put it when the host refuses", async () => {
    windowOf(1440, 900);
    const host = deskHost(conversations(6));
    await open(<DeskWindow host={host} />);
    host.answers.refuse = true;
    await addFromSheet("Notes");
    await press("Read the space again");
    await press("Read the space again");
    expect(host.asked).toHaveLength(1);
    expect(host.placeOf(7)).toEqual(notePlace(6));
    // The desk is fitted to it, as to one arranged in a larger window.
    expect(Object.values(drawn()).every(inside)).toBe(true);
    expect(drawn()["Thread 1"]).not.toEqual(threadPlace(0));
  });

  it("is not asked for again by a drag that began before it came", async () => {
    windowOf(1440, 900);
    const host = deskHost(conversations(6));
    await open(<DeskWindow host={host} />);
    host.answers.refuse = true;
    const letGo = carry("Thread 1", 40, 24);
    host.add(note(7, "Notes", notePlace(6)));
    await press("Read the space again");
    await letGo();
    await press("Read the space again");
    expect(host.asked.map(({ elementId }) => elementId)).toEqual([cardId(7), cardId(1)]);
  });
});

describe("a desk arranged in a larger window", () => {
  const large = conversations(6, [
    { x: 40, y: 80, width: 700, height: 600 },
    { x: 760, y: 80, width: 700, height: 600 },
    { x: 1480, y: 80, width: 700, height: 600 },
  ]);

  it("stores no place where it is opened, nor for a card that arrives there", async () => {
    windowOf(1440, 900);
    const host = deskHost([...large, note(7, "Low", notePlace(6))]);
    await open(<DeskWindow host={host} />);
    expect(Object.values(drawn()).every(inside)).toBe(true);
    host.add(note(8, "New", notePlace(7)));
    await press("Read the space again");
    expect(host.asked).toEqual([]);
    expect(host.placeOf(8)).toEqual(notePlace(7));
  });

  it("comes back as it was left when a card was added while the window was small", async () => {
    windowOf(1440, 900);
    const host = deskHost([
      ...conversations(4),
      note(5, "Low", { x: 900, y: 620, width: 420, height: 260 }),
    ]);
    await open(<DeskWindow host={host} />);
    const before = drawn();
    await resize(1100, 700);
    await addFromSheet("Notes");
    expect(Object.values(drawn()).every(inside)).toBe(true);
    expect(host.placeOf(6)).toEqual(notePlace(5));

    // The large window has room for the others, and gives the new one its place.
    await resize(1440, 900);
    const place = { x: 516, y: 552, width: 420, height: 260 };
    expect(drawn()).toEqual({ ...before, Notes: place });
    expect(host.placeOf(6)).toEqual(place);
    await press("Read the space again");
    expect(host.asked.map(({ elementId }) => elementId)).toEqual([cardId(6)]);
  });

  it("stores none when the window becomes smaller, nor when a removal is refused", async () => {
    windowOf(2560, 1440);
    const host = deskHost([...conversations(5), note(6, "Low", notePlace(9))]);
    await open(<DeskWindow host={host} />);
    await resize(1440, 900);
    const before = drawn();
    expect(Object.values(before).every(inside)).toBe(true);

    // The other cards stand whole here, so the desk does while the card is off it.
    vi.spyOn(host.client, "command").mockRejectedValueOnce(new Error("Try again later."));
    await press("Remove Low");
    expect(drawn()).toEqual(before);
    expect(host.asked).toEqual([]);
  });
});
