import { describe, expect, it } from "vitest";
import {
  allDockToolButtons,
  buildDockToolButtons,
  type DockToolButtonsInput,
} from "./dockToolButtonsModel";

const tool = (id: DockToolButtonsInput["surfaces"][number]["id"]) => ({
  id,
  label: id.charAt(0).toUpperCase() + id.slice(1),
});

function input(overrides: Partial<DockToolButtonsInput> = {}): DockToolButtonsInput {
  return {
    surfaces: [
      tool("environment"),
      tool("files"),
      tool("browser"),
      tool("review"),
      tool("terminal"),
      tool("plan"),
      tool("tests"),
    ],
    tabs: [],
    shownTabIds: [],
    dockOpen: true,
    dockPresentedOpen: true,
    bottomHeld: [],
    bottomPresentedOpen: false,
    ...overrides,
  };
}

const byId = (model: ReturnType<typeof buildDockToolButtons>, id: string) =>
  allDockToolButtons(model).find((button) => button.id === id);

describe("moving a tool between the side and the bottom panel by menu", () => {
  const shownReview = {
    tabs: [{ id: "review", surface: "review" as const }],
    shownTabIds: ["review"],
  };

  it("offers Move to bottom panel on a shown tool the panel accepts", () => {
    const model = buildDockToolButtons(input({ ...shownReview, bottomAccepts: ["review"] }));
    expect(byId(model, "review")?.menu.map((item) => item.value)).toContain("to-bottom");
    expect(byId(model, "review")?.menu.find((item) => item.value === "to-bottom")?.label).toBe(
      "Move to bottom panel",
    );
  });

  it("does not offer it where the drag is not available or the panel does not take the tool", () => {
    const refused = buildDockToolButtons(input({ ...shownReview, bottomAccepts: ["files"] }));
    expect(byId(refused, "review")?.menu.map((item) => item.value)).not.toContain("to-bottom");
    const none = buildDockToolButtons(input(shownReview));
    expect(byId(none, "review")?.menu.map((item) => item.value)).not.toContain("to-bottom");
    const narrow = buildDockToolButtons(
      input({ ...shownReview, bottomAccepts: ["review"], narrow: true }),
    );
    expect(byId(narrow, "review")?.menu.map((item) => item.value)).not.toContain("to-bottom");
  });

  it("moves only a tool's own first tab below, and never the Browser", () => {
    // The panel holds one of each tool: from a second Terminal the move would
    // start another shell below and close the first one beside.
    const second = buildDockToolButtons(
      input({
        tabs: [{ id: "second-shell", surface: "terminal" as const }],
        shownTabIds: ["second-shell"],
        bottomAccepts: ["terminal", "browser"],
      }),
    );
    expect(byId(second, "terminal")?.menu.map((item) => item.value)).not.toContain("to-bottom");
    // Closing the Browser's tab beside ends the thread's session.
    const browser = buildDockToolButtons(
      input({
        tabs: [{ id: "browser", surface: "browser" as const }],
        shownTabIds: ["browser"],
        bottomAccepts: ["terminal", "browser"],
      }),
    );
    expect(byId(browser, "browser")?.menu.map((item) => item.value)).not.toContain("to-bottom");
  });

  it("offers Move to the side on a tool the bottom panel holds", () => {
    const model = buildDockToolButtons(
      input({ bottomHeld: ["terminal"], bottomActive: "terminal", bottomPresentedOpen: true }),
    );
    expect(byId(model, "terminal")?.menu.find((item) => item.value === "to-side")?.label).toBe(
      "Move to the side",
    );
  });
});

describe("the tool buttons at the sheet's corner", () => {
  it("lists the dedicated tools in the row's order and leaves the rest to More", () => {
    const model = buildDockToolButtons(input());
    expect(model.buttons.map((button) => button.id)).toEqual([
      "environment",
      "terminal",
      "review",
      "browser",
      "files",
    ]);
    expect(model.more.map((button) => button.id)).toEqual(["plan", "tests"]);
  });

  it("lists a tool that has no use here as a disabled button with its reason", () => {
    const model = buildDockToolButtons(
      input({
        surfaces: [tool("environment"), tool("ios-simulator")],
        unavailable: { "ios-simulator": "This Project has no iOS app" },
      }),
    );
    const simulator = byId(model, "ios-simulator");
    expect(simulator?.disabledReason).toBe("This Project has no iOS app");
    expect(simulator?.press).toEqual({ kind: "refused" });
    expect(byId(model, "environment")?.disabledReason).toBeUndefined();
    const enabled = buildDockToolButtons(
      input({ surfaces: [tool("environment"), tool("ios-simulator")] }),
    );
    expect(byId(enabled, "ios-simulator")?.disabledReason).toBeUndefined();
    expect(byId(enabled, "ios-simulator")?.press).not.toEqual({ kind: "refused" });
  });

  it("leaves out a tool the thread cannot use", () => {
    const model = buildDockToolButtons(
      input({ surfaces: [tool("environment"), tool("files"), tool("side-chat")] }),
    );
    expect(model.buttons.map((button) => button.id)).toEqual(["environment", "files"]);
    expect(model.more.map((button) => button.id)).toEqual(["side-chat"]);
  });

  it("offers nothing when no tool is available", () => {
    expect(buildDockToolButtons(input({ surfaces: [] }))).toEqual({ buttons: [], more: [] });
  });

  it("gives Environment a button of its own, apart from the tool row, while it is a card", () => {
    const model = buildDockToolButtons(input({ environmentSection: true }));
    expect(model.environment?.id).toBe("environment");
    expect(model.buttons.map((button) => button.id)).toEqual([
      "terminal",
      "review",
      "browser",
      "files",
    ]);
    expect(model.more.map((button) => button.id)).not.toContain("environment");
    // The drawer of a narrow window has no card: Environment is one of its tools.
    const drawer = buildDockToolButtons(input({ narrow: true, environmentSection: false }));
    expect(drawer.environment).toBeUndefined();
    expect(drawer.buttons[0]?.id).toBe("environment");
  });

  it("opens and closes Environment as a card of its own, with nothing to arrange", () => {
    const closed = byId(buildDockToolButtons(input({ environmentSection: true })), "environment");
    expect(closed?.press).toEqual({ kind: "open-section" });
    expect(closed?.pressed).toBe(false);
    // Open, it reads pressed whatever tool is in front and whatever the tiles hold.
    const open = byId(
      buildDockToolButtons(
        input({
          environmentSection: true,
          tabs: [
            { id: "environment", surface: "environment" },
            { id: "files", surface: "files" },
          ],
          shownTabIds: ["files"],
          activeTabId: "files",
        }),
      ),
      "environment",
    );
    expect(open?.pressed).toBe(true);
    expect(open?.press).toEqual({ kind: "close", tabIds: ["environment"] });
    expect(open?.menu).toEqual([{ value: "close", label: "Close Environment" }]);
  });

  it("never refuses Environment for want of room: it floats over the stage and takes none", () => {
    const beside = byId(
      buildDockToolButtons(
        input({
          environmentSection: true,
          tabs: [
            { id: "environment", surface: "environment" },
            { id: "files", surface: "files" },
          ],
          shownTabIds: ["files"],
          activeTabId: "files",
        }),
      ),
      "environment",
    );
    expect(beside?.press).toEqual({ kind: "close", tabIds: ["environment"] });
    expect(beside?.disabledReason).toBeUndefined();
    const closed = byId(buildDockToolButtons(input({ environmentSection: true })), "environment");
    expect(closed?.disabledReason).toBeUndefined();
  });

  it("opens an unopened tool as a tab in front", () => {
    const files = byId(buildDockToolButtons(input()), "files");
    expect(files).toMatchObject({ pressed: false, open: false, press: { kind: "open" } });
  });

  it("reads a shown tool in an open panel as pressed and closes it on a press", () => {
    const model = buildDockToolButtons(
      input({ tabs: [{ id: "files", surface: "files" }], shownTabIds: ["files"] }),
    );
    expect(byId(model, "files")).toMatchObject({
      pressed: true,
      press: { kind: "close", tabIds: ["files"] },
    });
  });

  it("brings a hidden panel back instead of closing a tool it still shows", () => {
    const model = buildDockToolButtons(
      input({
        tabs: [{ id: "files", surface: "files" }],
        shownTabIds: ["files"],
        dockOpen: false,
        dockPresentedOpen: false,
      }),
    );
    expect(byId(model, "files")).toMatchObject({ pressed: false, press: { kind: "open-dock" } });
  });

  it("brings a held-back panel beside Environment's card instead of closing a tool it holds", () => {
    const model = buildDockToolButtons(
      input({
        tabs: [
          { id: "environment", surface: "environment" },
          { id: "files", surface: "files" },
        ],
        shownTabIds: ["environment", "files"],
        environmentSection: true,
        panelShown: false,
      }),
    );
    expect(byId(model, "files")).toMatchObject({ pressed: false, press: { kind: "open-dock" } });
    expect(byId(model, "environment")).toMatchObject({
      pressed: true,
      press: { kind: "close", tabIds: ["environment"] },
    });
  });

  it("brings a tool's tab that is open but not on screen to the front", () => {
    const model = buildDockToolButtons(
      input({
        tabs: [
          { id: "files", surface: "files" },
          { id: "review", surface: "review" },
        ],
        shownTabIds: ["review"],
        activeTabId: "review",
      }),
    );
    expect(byId(model, "files")).toMatchObject({
      pressed: false,
      open: true,
      press: { kind: "select", tabId: "files" },
    });
  });

  it("closes only the Browser page or shell on screen, since each is a tab of its own", () => {
    const model = buildDockToolButtons(
      input({
        tabs: [
          { id: "b1", surface: "browser" },
          { id: "b2", surface: "browser" },
          { id: "t1", surface: "terminal" },
          { id: "t2", surface: "terminal" },
        ],
        shownTabIds: ["b2", "t1"],
      }),
    );
    expect(byId(model, "browser")?.press).toEqual({ kind: "close", tabIds: ["b2"] });
    expect(byId(model, "terminal")?.press).toEqual({ kind: "close", tabIds: ["t1"] });
  });

  it("reads a tool the open bottom panel holds as pressed and closes it there", () => {
    const model = buildDockToolButtons(
      input({ bottomHeld: ["terminal"], bottomPresentedOpen: true }),
    );
    expect(byId(model, "terminal")).toMatchObject({
      pressed: true,
      press: { kind: "close-bottom" },
    });
  });

  it("reads only the bottom panel's active tool as pressed and brings a tool behind it forward", () => {
    const model = buildDockToolButtons(
      input({
        bottomHeld: ["terminal", "files"],
        bottomActive: "files",
        bottomPresentedOpen: true,
      }),
    );
    expect(byId(model, "files")).toMatchObject({ pressed: true, press: { kind: "close-bottom" } });
    expect(byId(model, "terminal")).toMatchObject({
      pressed: false,
      open: true,
      press: { kind: "select-bottom" },
    });
  });

  it("still reveals a bottom panel that a reader hides or that is closed, from its active tool", () => {
    const model = buildDockToolButtons(
      input({ bottomHeld: ["terminal"], bottomActive: "terminal", bottomPresentedOpen: false }),
    );
    expect(byId(model, "terminal")).toMatchObject({ pressed: false, press: { kind: "reveal" } });
  });

  it("offers a new shell or page on the repeatable tools, and Close for an open tool", () => {
    const open = {
      tabs: [
        { id: "files", surface: "files" as const },
        { id: "review", surface: "review" as const },
        { id: "environment", surface: "environment" as const },
      ],
      shownTabIds: ["review"],
      activeTabId: "review",
    };
    const model = buildDockToolButtons(input(open));
    const items = (id: string) => byId(model, id)?.menu.map((item) => item.label);
    expect(items("files")).toEqual(["Close Files"]);
    expect(items("review")).toEqual(["Close Review"]);
    expect(items("environment")).toEqual(["Close Environment"]);
    expect(items("terminal")).toEqual(["New Terminal"]);
    expect(items("browser")).toEqual(["New Browser page"]);
    expect(byId(model, "files")?.tabId).toBe("files");
  });
});
