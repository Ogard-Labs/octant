import type {
  ConnectLibraryHostRoom,
  ConnectLibraryHostStatus,
} from "@octant/contracts/connect-library-host";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { connectHub, connectStatus, libraryStatus, signedInAs } from "./connectHub.test-support";
import { ConnectLibrarySection } from "./ConnectLibrarySection";
import { useConnectLibrary } from "./useConnectLibrary";

const MEGABYTE = 1024 ** 2;
type Artifact = ConnectLibraryHostRoom["artifacts"][number];
type Answers = NonNullable<Parameters<typeof connectHub>[0]["libraryAnswer"]>;

const canvas = (number: number) =>
  `10000000-0000-4000-8000-${String(number).padStart(12, "0")}` as Artifact["canvasId"];
const LAUNCH: Artifact = {
  canvasId: canvas(1),
  title: "Launch review",
  versions: 3,
  mark: "three",
  bytes: 14 * MEGABYTE,
};
const NOTES: Artifact = {
  canvasId: canvas(2),
  title: "Notes",
  versions: 1,
  mark: "one",
  bytes: 2 * MEGABYTE,
};
const GONE: Artifact = {
  canvasId: canvas(3),
  isPurged: true,
  versions: 2,
  mark: "two",
  bytes: 8_192,
};
const roomWith = (
  artifacts: ReadonlyArray<Artifact>,
  more: Partial<ConnectLibraryHostRoom> = {},
): ConnectLibraryHostRoom => ({
  artifacts,
  ownBytes: 24 * 1024,
  goingBytes: 0,
  shutBytes: 0,
  ...more,
});

const on = (space: Partial<NonNullable<ConnectLibraryHostStatus["space"]>> = {}) =>
  libraryStatus({
    standing: "in-step",
    space: { bytes: 20 * MEGABYTE, mostBytes: 100 * MEGABYTE, ...space },
    code: { kind: "unread" },
  });

function Section(props: { readonly hub: ReturnType<typeof connectHub>["hub"] }) {
  const library = useConnectLibrary(props.hub);
  return library === undefined ? null : <ConnectLibrarySection hub={props.hub} library={library} />;
}
function show(library: ConnectLibraryHostStatus, libraryAnswer: Answers) {
  const fake = connectHub({
    status: connectStatus({ signedIn: signedInAs() }),
    library,
    libraryAnswer,
  });
  render(<Section hub={fake.hub} />);
  return fake;
}
/** Answers with what is there, and takes an artifact off it when that is deleted. */
function keeps(artifacts: ReadonlyArray<Artifact>, deletion: "done" | "waits" = "done"): Answers {
  let kept = artifacts;
  return (command) => {
    if (command.kind === "delete-artifact") {
      kept = kept.filter(({ canvasId }) => canvasId !== command.canvasId);
      return { deletion };
    }
    return command.kind === "list-room" ? { room: roomWith(kept) } : undefined;
  };
}
const opens = async () => {
  const button = await screen.findByRole("button", { name: "What takes room…" });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
  return await screen.findByRole("dialog", { name: "What takes room" });
};
const listed = (dialog: HTMLElement) =>
  within(dialog)
    .queryAllByRole("group")
    .map((row) => row.textContent);

describe("room on Octant Connect, in Settings", () => {
  it("says how much is used, and from when on little is left", async () => {
    const { changeLibrary } = show(on(), () => undefined);
    const row = await screen.findByRole("group", { name: "Space used setting" });
    expect(row).toHaveTextContent("20.0 MB of 100.0 MB");
    expect(within(row).queryByText("Nearly full")).toBeNull();
    changeLibrary(on({ bytes: 82 * MEGABYTE, level: "low", isSaid: true }));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await within(row).findByText("Nearly full")).toBeVisible();
    expect(row).toHaveTextContent("18.0 MB is left for your artifacts.");
    changeLibrary(on({ bytes: 100 * MEGABYTE, level: "full" }));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await within(row).findByText("Full")).toBeVisible();
    expect(row).toHaveTextContent("Delete an artifact from Octant Connect to make room.");
  });

  it("lists the largest first, with what else is there under them", async () => {
    show(on(), (command) =>
      command.kind === "list-room"
        ? { room: roomWith([LAUNCH, NOTES, GONE], { shutBytes: 3 * MEGABYTE }) }
        : undefined,
    );
    const dialog = await opens();
    expect(dialog).toHaveAccessibleDescription(
      "20.0 MB of 100.0 MB on Octant Connect, with every version and what they show.",
    );
    await within(dialog).findByText("Launch review");
    expect(listed(dialog)).toEqual([
      "Launch review3 versions14.0 MB",
      "Notes1 version2.0 MB",
      "Deleted for good on this computer2 versions8 KB",
    ]);
    expect(within(dialog).getByText("This computer cannot read").nextSibling).toHaveTextContent(
      "3.0 MB",
    );
    expect(within(dialog).getByText(/^Keys, and notes/).nextSibling).toHaveTextContent("24 KB");
    // So few are seen at a glance.
    expect(within(dialog).queryByRole("searchbox")).toBeNull();
  });

  it("deletes one after a question that says what goes and what stays", async () => {
    const { libraryCommands } = show(on(), keeps([LAUNCH, NOTES]));
    const dialog = await opens();
    const name = "Delete Launch review from Octant Connect…";
    await userEvent.click(await within(dialog).findByRole("button", { name }));
    const asks = await screen.findByRole("dialog", {
      name: "Delete “Launch review” from Octant Connect?",
    });
    expect(asks).toHaveTextContent(
      /All 3 versions there go.*which makes 14\.0 MB of room\. Your computers keep what they have/,
    );
    await userEvent.click(within(asks).getByRole("button", { name: "Cancel" }));
    expect(libraryCommands.at(-1)).toEqual({ kind: "list-room" });

    await userEvent.click(await within(dialog).findByRole("button", { name }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete from Octant Connect" }),
    );
    expect(
      await within(dialog).findByText("“Launch review” is deleted from Octant Connect."),
    ).toBeVisible();
    await waitFor(() => expect(listed(dialog)).toEqual(["Notes1 version2.0 MB"]));
    expect(libraryCommands.slice(-2)).toEqual([
      { kind: "delete-artifact", canvasId: LAUNCH.canvasId, mark: "three" },
      { kind: "list-room" },
    ]);
    // Its row is gone, and the keyboard is still in the dialog.
    expect(within(dialog).getByRole("heading", { name: "What takes room" })).toHaveFocus();
  });

  it("says that one goes later, and why another could not go", async () => {
    let refuses = false;
    const answers = keeps([LAUNCH, NOTES], "waits");
    show(on(), (command, library) =>
      refuses && command.kind === "delete-artifact"
        ? { status: "refused", kind: "library-needs-keys" }
        : answers(command, library),
    );
    const dialog = await opens();
    const erase = async (title: string) => {
      await userEvent.click(
        await within(dialog).findByRole("button", { name: `Delete ${title} from Octant Connect…` }),
      );
      await userEvent.click(
        await screen.findByRole("button", { name: "Delete from Octant Connect" }),
      );
    };
    await erase("Launch review");
    expect(await within(dialog).findByText(/as soon as Octant Connect answers/)).toBeVisible();
    await waitFor(() => expect(listed(dialog)).toHaveLength(1));
    refuses = true;
    await erase("Notes");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      /cannot read all that the others sent yet/,
    );
    // What was said before is about another one.
    expect(within(dialog).queryByText(/as soon as Octant Connect answers/)).toBeNull();
    expect(listed(dialog)).toEqual(["Notes1 version2.0 MB"]);
  });

  it("shows what came to one since the list was read, before that can go", async () => {
    let now = LAUNCH;
    const { libraryCommands } = show(on(), (command) => {
      if (command.kind === "list-room") return { room: roomWith([now]) };
      if (command.kind !== "delete-artifact") return undefined;
      return command.mark === now.mark
        ? { deletion: "done" }
        : { status: "refused", kind: "library-artifact-changed" };
    });
    const dialog = await opens();
    const erase = async () => {
      const name = "Delete Launch review from Octant Connect…";
      await userEvent.click(await within(dialog).findByRole("button", { name }));
      const confirm = { name: "Delete from Octant Connect" };
      await userEvent.click(await screen.findByRole("button", confirm));
    };
    await within(dialog).findByText("3 versions");
    now = { ...LAUNCH, versions: 4, mark: "four" };
    await erase();
    expect(await within(dialog).findByText("4 versions")).toBeVisible();
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      /It changed on Octant Connect after the list was read\./,
    );
    await erase();
    expect(await within(dialog).findByText(/is deleted from Octant Connect/)).toBeVisible();
    expect(within(dialog).queryByRole("alert")).toBeNull();
    const marks = libraryCommands.flatMap((each) =>
      each.kind === "delete-artifact" ? [each.mark] : [],
    );
    expect(marks).toEqual(["three", "four"]);
  });

  it.each([
    ["takes a deleted one off", "done", ["Notes1 version2.0 MB"]],
    [
      "leaves one there of which some stays",
      "partly",
      ["Launch review3 versions14.0 MB", "Notes1 version2.0 MB"],
    ],
  ] as const)("%s while the list is still read again", async (_what, deletion, rows) => {
    const first = keeps([LAUNCH, NOTES]);
    let hasDeleted = false;
    show(on(), (command, library) => {
      if (command.kind === "delete-artifact") {
        hasDeleted = true;
        return { deletion };
      }
      // Reading what a slow service has can take a while.
      return hasDeleted ? new Promise<undefined>(() => undefined) : first(command, library);
    });
    const dialog = await opens();
    const name = "Delete Launch review from Octant Connect…";
    await userEvent.click(await within(dialog).findByRole("button", { name }));
    const confirm = { name: "Delete from Octant Connect" };
    await userEvent.click(await screen.findByRole("button", confirm));
    await within(dialog).findByText(/“Launch review” is (deleted|still there)/);
    expect(listed(dialog)).toEqual(rows);
  });

  it("says why there is no list, and asks again", async () => {
    let isBack = false;
    show(on(), (command) => {
      if (command.kind !== "list-room") return undefined;
      return isBack ? { room: roomWith([]) } : { status: "refused", kind: "unreachable" };
    });
    const dialog = await opens();
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/did not answer/);
    isBack = true;
    await userEvent.click(within(dialog).getByRole("button", { name: "Retry" }));
    expect(
      await within(dialog).findByText("None of your artifacts are on Octant Connect."),
    ).toBeVisible();
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("finds one in a long list by its name, and shows the rest in steps", async () => {
    const many = Array.from({ length: 120 }, (_, at) => ({
      ...NOTES,
      canvasId: canvas(at + 10),
      title: `Plan ${String(at + 1)}`,
    }));
    show(on(), keeps([LAUNCH, ...many]));
    const dialog = await opens();
    await within(dialog).findByText("Launch review");
    expect(listed(dialog)).toHaveLength(50);
    await userEvent.click(within(dialog).getByRole("button", { name: "Show more" }));
    expect(listed(dialog)).toHaveLength(100);
    await userEvent.click(within(dialog).getByRole("button", { name: "Show more" }));
    expect(listed(dialog)).toHaveLength(121);
    expect(within(dialog).queryByRole("button", { name: "Show more" })).toBeNull();

    const search = within(dialog).getByRole("searchbox", { name: "Search artifacts" });
    await userEvent.type(search, "LAUNCH");
    expect(listed(dialog)).toEqual(["Launch review3 versions14.0 MB"]);
    await userEvent.type(search, "ed");
    expect(within(dialog).getByText(/No artifacts match\./)).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Clear search" }));
    expect(listed(dialog)).toHaveLength(50);
  });
});
