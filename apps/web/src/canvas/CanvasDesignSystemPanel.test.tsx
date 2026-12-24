import {
  CANVAS_DESIGN_SYSTEM_SCHEMA_VERSION,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  decodeCanvasId,
  type CanvasDesignSystem,
} from "@octant/contracts/canvas";
import { canvasLookDesignSystem } from "@octant/domain/canvas-looks";
import {
  canvasContributedLookSource,
  canvasSavedLookSource,
} from "@octant/domain/canvas-library-policy";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CanvasDesignSystemPanel } from "./CanvasDesignSystemPanel";
import { CanvasDocument } from "./CanvasDocument";
import { canvasFixture } from "./test-fixtures";

const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
const acme = {
  name: "Acme",
  source: "DESIGN.md",
  brand: { "color-primary": "#1a73e8", "color-chart-2": "#0b8043" },
};

function client(overrides: Record<string, unknown> = {}) {
  return {
    listDesignSystems: vi.fn(async () => ({
      systems: [
        { folder: "/p", path: "DESIGN.md", name: "Acme", tokenCount: 2, primary: true },
        { folder: "/p", path: "apps/site/DESIGN.md", name: "Site", tokenCount: 1, primary: false },
      ],
      truncated: false,
    })),
    applyDesignSystem: vi.fn(async () => ({
      kind: "accepted" as const,
      canvasId,
      versionId: "33333333-3333-4333-8333-333333333333" as never,
      sequence: 2,
    })),
    ...overrides,
  };
}

describe("a Canvas's design system", () => {
  it("draws its typed blocks in the design system's colours", () => {
    const definition = decodeCanvasDefinition({
      ...canvasFixture,
      schemaVersion: CANVAS_DESIGN_SYSTEM_SCHEMA_VERSION,
      designSystem: acme,
    });
    render(<CanvasDocument definition={definition} />);
    const article = screen.getByRole("article");
    expect(article.style.getPropertyValue("--oct-series-1")).toBe("#1a73e8");
    expect(article.style.getPropertyValue("--oct-series-2")).toBe("#0b8043");
    expect(article.style.getPropertyValue("--oct-accent")).toBe("#1a73e8");
    expect(article).toHaveAttribute("data-design-system", "Acme");
  });

  it("keeps the workspace colours when the Canvas follows none", () => {
    render(<CanvasDocument definition={decodeCanvasDefinition(canvasFixture)} />);
    expect(screen.getByRole("article").style.getPropertyValue("--oct-series-1")).toBe("");
  });

  it("switches to another of the Project's design systems and back to none", async () => {
    const fake = client();
    const onApplied = vi.fn(async () => undefined);
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={acme}
        expectedSequence={1}
        onApplied={onApplied}
      />,
    );
    const applied = await screen.findByRole("button", { name: "Acme" });
    expect(applied).toHaveAttribute("aria-pressed", "true");
    // The applied one can be chosen again, which is how an edit to the file reaches the Canvas.
    expect(applied).toBeEnabled();
    await userEvent.click(applied);
    await waitFor(() =>
      expect(fake.applyDesignSystem).toHaveBeenLastCalledWith(
        expect.objectContaining({ designSystem: { folder: "/p", path: "DESIGN.md" } }),
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("latest of Acme");
    onApplied.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Site" }));
    await waitFor(() => expect(onApplied).toHaveBeenCalledOnce());
    expect(fake.applyDesignSystem).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "canvas-design-system-apply",
        canvasId,
        expectedSequence: 1,
        designSystem: { folder: "/p", path: "apps/site/DESIGN.md" },
      }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("now follows Site");
    await userEvent.click(screen.getByRole("button", { name: "Use the workspace colours" }));
    await waitFor(() =>
      expect(fake.applyDesignSystem).toHaveBeenLastCalledWith(
        expect.objectContaining({ designSystem: null }),
      ),
    );
  });

  it("draws every typed block in a look, on the look's own ground and scheme", () => {
    const look = canvasLookDesignSystem("technical", "dark");
    const definition = decodeCanvasDefinition({
      ...canvasFixture,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      designSystem: look,
    });
    render(<CanvasDocument definition={definition} />);
    const article = screen.getByRole("article");
    expect(article).toHaveAttribute("data-look", "dark");
    expect(article.style.colorScheme).toBe("dark");
    expect(article.style.getPropertyValue("--oct-bg")).toBe(look?.brand["color-background"]);
    expect(article.style.getPropertyValue("--octant-card")).toBe(look?.brand["color-surface"]);
    expect(article.style.getPropertyValue("--oct-font-heading")).toBe(look?.brand["font-heading"]);
  });

  it("offers the six looks in both schemes and applies one by name", async () => {
    const fake = client();
    const onApplied = vi.fn(async () => undefined);
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={canvasLookDesignSystem("quiet", "light")}
        expectedSequence={1}
        onApplied={onApplied}
      />,
    );
    const looks = screen.getByRole("list", { name: "Looks" });
    expect(looks.children).toHaveLength(6);
    expect(screen.getByRole("button", { name: "Quiet, light" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // The tile is the look's own picture: its ground, its heading face, its series colours.
    const editorial = screen.getByRole("button", { name: "Editorial, dark" });
    const picture = editorial.querySelector<HTMLElement>(".look-picture");
    const drawn = canvasLookDesignSystem("editorial", "dark");
    expect(picture?.style.getPropertyValue("--oct-bg")).toBe(drawn?.brand["color-background"]);
    expect(picture?.style.getPropertyValue("--oct-font-heading")).toBe(
      drawn?.brand["font-heading"],
    );
    expect(picture?.style.getPropertyValue("--oct-series-2")).toBe(drawn?.brand["color-chart-2"]);
    await userEvent.click(editorial);
    await waitFor(() =>
      expect(fake.applyDesignSystem).toHaveBeenLastCalledWith(
        expect.objectContaining({ designSystem: { look: "editorial", scheme: "dark" } }),
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("now wears Editorial, dark");
  });

  it("reads as a dialog: a title with what the Canvas wears, labelled parts, and Done", async () => {
    const onClose = vi.fn();
    const empty = client({
      listDesignSystems: vi.fn(async () => ({ systems: [], truncated: false })),
    });
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={empty}
        current={undefined}
        expectedSequence={1}
        onApplied={vi.fn(async () => undefined)}
        onClose={onClose}
      />,
    );
    // The sentence is the title's line, not the first row of the list under it.
    const title = screen.getByRole("heading", { level: 2, name: "Look" });
    expect(title).toHaveClass("octant-dialog__title");
    const sentence = screen.getByText(/This Canvas wears no look/);
    expect(sentence).toHaveClass("octant-dialog__description");
    expect(title.closest(".octant-dialog__header")).toContainElement(sentence);
    // The Project's part stands under its own label, in the note's type.
    const label = screen.getByRole("heading", { level: 3, name: "Design systems" });
    const note = await screen.findByText(/This Project has no DESIGN\.md/);
    expect(note).toHaveClass("canvas-design-system-panel__note");
    expect(label.parentElement).toContainElement(note);
    // Nothing is worn, so there is nothing to go back to: Done alone.
    expect(screen.queryByRole("button", { name: "Use the workspace colours" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the way back to the workspace colours at the foot, beside Done", async () => {
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={client()}
        current={acme}
        expectedSequence={1}
        onApplied={vi.fn(async () => undefined)}
        onClose={vi.fn()}
      />,
    );
    await screen.findByRole("button", { name: "Acme" });
    const foot = screen.getByRole("button", { name: "Done" }).closest(".octant-dialog__actions");
    expect(foot).toContainElement(
      screen.getByRole("button", { name: "Use the workspace colours" }),
    );
    // A row's choices are 28px buttons like every other row action: none is the small step.
    for (const button of screen.getAllByRole("button")) {
      expect(button).not.toHaveAttribute("data-size", "sm");
    }
  });

  it("offers the looks alone to a Canvas without a Project", () => {
    const fake = client();
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={undefined}
        expectedSequence={1}
        hasProject={false}
        onApplied={vi.fn(async () => undefined)}
      />,
    );
    expect(screen.getByRole("list", { name: "Looks" })).toBeInTheDocument();
    expect(fake.listDesignSystems).not.toHaveBeenCalled();
    expect(screen.queryByText(/DESIGN\.md/)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Design systems" })).toBeNull();
  });

  it("says why a switch was refused and reloads a stale head", async () => {
    const onApplied = vi.fn(async () => undefined);
    const fake = client({
      applyDesignSystem: vi.fn(async () => ({
        kind: "denied" as const,
        denialCode: "stale-version" as const,
        message: "Canvas design system switch targets a stale Canvas sequence.",
      })),
    });
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={undefined}
        expectedSequence={1}
        onApplied={onApplied}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Site" }));
    expect(await screen.findByRole("status")).toHaveTextContent("stale");
    expect(onApplied).toHaveBeenCalledOnce();
  });
});

describe("the person's own looks", () => {
  const lookId = "44444444-4444-4444-8444-444444444444" as never;
  const dusk = {
    ...(canvasLookDesignSystem("studio", "dark") as CanvasDesignSystem),
    name: "Dusk",
  };
  const saved = { lookId, savedAt: "2026-12-01T10:00:00.000Z" as never, designSystem: dusk };
  const library = (looks: ReadonlyArray<typeof saved>) => ({
    kind: "canvas-library" as const,
    library: { looks, templates: [] },
  });
  type LibraryAnswer =
    | ReturnType<typeof library>
    | {
        readonly kind: "canvas-library-refused";
        readonly reason: "check-failed";
        readonly message: string;
      };

  function libraryClient(
    looks: ReadonlyArray<typeof saved> = [saved],
    answer: (command: { readonly kind: string }) => LibraryAnswer = (command) =>
      command.kind === "remove-look" ? library([]) : library([saved]),
  ) {
    return {
      ...client(),
      library: vi.fn(async () => library(looks)),
      changeLibrary: vi.fn(async (command: { readonly kind: string }) => answer(command)),
    };
  }

  it("lists the saved looks and dresses the Canvas in one", async () => {
    const fake = libraryClient();
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={{ ...dusk, source: canvasSavedLookSource(lookId) }}
        expectedSequence={3}
        hasProject={false}
        onApplied={vi.fn(async () => undefined)}
      />,
    );
    const yours = await screen.findByRole("list", { name: "Your looks" });
    expect(yours.children).toHaveLength(1);
    const wear = screen.getByRole("button", { name: "Dusk, dark" });
    expect(wear).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(wear);
    await waitFor(() =>
      expect(fake.applyDesignSystem).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedSequence: 3, designSystem: { savedLook: lookId } }),
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("now wears Dusk");
  });

  it("keeps the look the Canvas wears, and removes a saved one", async () => {
    const fake = libraryClient([]);
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={canvasLookDesignSystem("studio", "dark")}
        expectedSequence={1}
        hasProject={false}
        onApplied={vi.fn(async () => undefined)}
      />,
    );
    await waitFor(() => expect(fake.library).toHaveBeenCalledOnce());
    expect(screen.queryByRole("list", { name: "Your looks" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save this look" }));
    expect(fake.changeLibrary).toHaveBeenLastCalledWith({ kind: "save-look", canvasId });
    expect(await screen.findByRole("list", { name: "Your looks" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Studio is in your looks now");
    await userEvent.click(screen.getByRole("button", { name: "Remove Dusk from your looks" }));
    expect(fake.changeLibrary).toHaveBeenLastCalledWith({ kind: "remove-look", lookId });
    await waitFor(() => expect(screen.queryByRole("list", { name: "Your looks" })).toBeNull());
  });

  it("lists the looks skills offer after the person's own, to use and save as a file but not remove", async () => {
    const offeredId = "55555555-5555-4555-8555-555555555555" as never;
    const harbor = { ...dusk, name: "Harbor" };
    const fake = {
      ...client(),
      library: vi.fn(async () => ({
        kind: "canvas-library" as const,
        library: {
          looks: [saved],
          templates: [],
          contributed: {
            looks: [{ lookId: offeredId, skill: "Brand kit", designSystem: harbor }],
            templates: [],
          },
        },
      })),
      changeLibrary: vi.fn(),
    };
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={{ ...harbor, source: canvasContributedLookSource(offeredId) }}
        expectedSequence={4}
        hasProject={false}
        onApplied={vi.fn(async () => undefined)}
      />,
    );
    const offered = await screen.findByRole("list", { name: "Looks from skills" });
    expect(offered).toHaveTextContent("Harbor");
    expect(offered).toHaveTextContent("Dark, from Brand kit");
    expect(screen.getByRole("list", { name: "Your looks" })).toHaveTextContent("Dusk");
    const wear = screen.getByRole("button", { name: "Harbor, dark" });
    expect(wear).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Dusk, dark" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Save as file: Harbor" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Remove Harbor from your looks" })).toBeNull();
    await userEvent.click(wear);
    await waitFor(() =>
      expect(fake.applyDesignSystem).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedSequence: 4, designSystem: { savedLook: offeredId } }),
      ),
    );
    expect(fake.changeLibrary).not.toHaveBeenCalled();
  });

  it("asks an agent for a new look", async () => {
    const onGenerate = vi.fn();
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={libraryClient([])}
        current={undefined}
        expectedSequence={1}
        hasProject={false}
        onApplied={vi.fn(async () => undefined)}
        onGenerate={onGenerate}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "New look…" }));
    expect(onGenerate).toHaveBeenCalledOnce();
  });

  it("offers no keeping for a Canvas without a look of its own", async () => {
    const fake = libraryClient([]);
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={acme}
        expectedSequence={1}
        onApplied={vi.fn(async () => undefined)}
      />,
    );
    await screen.findByRole("button", { name: "Acme" });
    expect(screen.queryByRole("button", { name: "Save this look" })).toBeNull();
    expect(screen.getByRole("button", { name: "Import a look file…" })).toBeInTheDocument();
  });

  it("saves a look as a file in the window, sending nothing to the host", async () => {
    const fake = libraryClient();
    const saveFile = vi.fn(() => true);
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={canvasLookDesignSystem("quiet", "light")}
        expectedSequence={1}
        hasProject={false}
        onApplied={vi.fn(async () => undefined)}
        saveFile={saveFile}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Save as file: Dusk" }));
    expect(saveFile).toHaveBeenCalledWith("dusk.octant-look.json", expect.any(String));
    const text = (saveFile.mock.calls[0] as unknown as [string, string])[1];
    expect(JSON.parse(text)).toMatchObject({ kind: "octant-look", version: 1, name: "Dusk" });
    expect(screen.getByRole("status")).toHaveTextContent("Dusk was saved as a look file");
    await userEvent.click(screen.getByRole("button", { name: "Save as file…" }));
    expect(saveFile).toHaveBeenLastCalledWith("quiet.octant-look.json", expect.any(String));
    expect(fake.changeLibrary).not.toHaveBeenCalled();
  });

  it("brings in a look file and says what the host's checks found", async () => {
    const fake = libraryClient([], () => ({
      kind: "canvas-library-refused",
      reason: "check-failed",
      message: "This look does not pass Octant's checks: text on the ground is too faint.",
    }));
    render(
      <CanvasDesignSystemPanel
        canvasId={canvasId}
        client={fake}
        current={undefined}
        expectedSequence={1}
        hasProject={false}
        onApplied={vi.fn(async () => undefined)}
      />,
    );
    const input = screen.getByLabelText("Look file to import");
    const text = '{"kind":"octant-look","version":1,"name":"Faint","brand":{}}';
    fireEvent.change(input, {
      target: { files: [new File([text], "faint.octant-look.json", { type: "application/json" })] },
    });
    await waitFor(() =>
      expect(fake.changeLibrary).toHaveBeenCalledWith({ kind: "import-look", text }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("does not pass Octant's checks");
  });
});
