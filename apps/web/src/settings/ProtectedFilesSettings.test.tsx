import {
  decodeProtectedFilesSettings,
  type ProtectedFilesResult,
  type ProtectedFilesSettings as ProtectedFilesSnapshot,
} from "@octant/contracts/protected-files";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  PROTECTED_FILES_FACT,
  ProtectedFilesSettings,
  shownProtectedPaths,
} from "./ProtectedFilesSettings";

function snapshot(overrides: Readonly<Record<string, unknown>> = {}): ProtectedFilesSnapshot {
  return decodeProtectedFilesSettings({
    kind: "protected-files-settings",
    builtIns: [
      {
        id: "ssh-private-keys",
        label: "SSH private keys",
        paths: ["~/.ssh/id_* (not .pub)"],
        channel: "ssh-agent",
        removed: false,
      },
      {
        id: "cluster-configuration",
        label: "Cluster configuration",
        paths: ["~/.kube/config"],
        channel: "credential-broker",
        removed: false,
      },
    ],
    added: [],
    version: 2,
    ...overrides,
  });
}

function client(initial: ProtectedFilesSnapshot, answer?: () => ProtectedFilesResult) {
  const change = vi.fn(
    async (): Promise<ProtectedFilesResult> =>
      answer?.() ?? { kind: "protected-files-settings", settings: initial },
  );
  return { change, fake: { settings: vi.fn(async () => initial), change } };
}

describe("ProtectedFilesSettings", () => {
  it("folds the protected groups into one row that opens to every path each guards", async () => {
    const { fake } = client(snapshot());
    const user = userEvent.setup();
    render(<ProtectedFilesSettings client={fake} />);
    const fold = await screen.findByText("Built-in protections");
    // Closed, the row still says how much is protected.
    expect(screen.getByText("2 protected")).toBeVisible();
    expect(screen.getByText("SSH private keys")).not.toBeVisible();
    await user.click(fold);
    expect(screen.getByText("SSH private keys")).toBeVisible();
    // The paths are the row's sentence, each whole in its tooltip.
    expect(screen.getByTitle("~/.ssh/id_* (not .pub)")).toBeVisible();
    expect(screen.getByText(PROTECTED_FILES_FACT)).toBeVisible();
  });

  it("names whole only the paths that share one line, never two that read alike, and keeps the count with its word", () => {
    expect(
      shownProtectedPaths(["~/.npmrc", "~/.pypirc", "~/.gem/credentials"]).map(
        (shown) => shown.label,
      ),
    ).toEqual(["~/.npmrc", "~/.pypirc"]);
    // Two browser stores differ only past their shared start: one is named, whole.
    expect(
      shownProtectedPaths([
        "~/Library/Application Support/…/cookie and login stores",
        "~/Library/Application Support/Firefox/Profiles/…/cookie and login stores",
        "~/Library/Cookies",
      ]).map((shown) => shown.label),
    ).toEqual(["~/Library/Application Support/…/cookie and login stores"]);
    // A lone path longer than the line is cut in the middle, whole in its tooltip.
    const long = `~/Library/Group Containers/${"x".repeat(80)}/Data`;
    const [lone] = shownProtectedPaths([long]);
    expect(lone?.path).toBe(long);
    expect(lone?.label.length).toBe(64);
  });

  it("names the paths of a long group that fit its line and counts the rest, listed whole behind More", async () => {
    const paths = [
      "~/Library/Keychains/* (not the login keychain)",
      "~/Library/Application Support/1Password/Data",
      "~/Library/Application Support/1Password",
      "~/Library/Application Support/Bitwarden",
    ];
    const { fake } = client(
      snapshot({
        builtIns: [
          {
            id: "keychains-and-vaults",
            label: "Keychains and password vaults",
            paths,
            channel: "keychain-api",
            removed: false,
          },
        ],
      }),
    );
    const user = userEvent.setup();
    render(<ProtectedFilesSettings client={fake} />);
    await user.click(await screen.findByText("Built-in protections"));

    const row = screen.getByRole("group", { name: "Keychains and password vaults setting" });
    const sentence = row.querySelector(".setrow-hint");
    // Each path is one unit on its line, so the sentence breaks only between paths.
    expect(sentence?.querySelectorAll(".protected-files__path")).toHaveLength(1);
    expect(within(row).getByTitle(paths[0] ?? "")).toBeVisible();
    expect(sentence?.textContent).toContain(", +3\u00a0more");
    await user.click(within(row).getByLabelText(/^More about/));
    const all = within(row).getByRole("list", {
      name: "Paths Keychains and password vaults covers",
    });
    expect(
      within(all)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(paths);
  });

  it("shows a path outside the home folder by its last folders, whole in its tooltip", async () => {
    const data = "/Volumes/Data/Octant/data/remote";
    const { fake } = client(
      snapshot({
        builtIns: [
          {
            id: "octant-credentials",
            label: "Octant credentials and key files",
            paths: [data],
            channel: "credential-broker",
            removed: false,
          },
        ],
      }),
    );
    render(<ProtectedFilesSettings client={fake} />);
    expect(await screen.findByTitle(data)).toHaveTextContent("…/data/remote");
    expect(screen.queryByText(data)).toBeNull();
  });

  it("shows a long added path in full, since the row has no detail to open", async () => {
    const first =
      "~/Library/Application Support/Some Vendor/Some Product/profiles/work/tokens.json";
    const second =
      "~/Library/Application Support/Some Vendor/Some Product/profiles/home/tokens.json";
    const { fake } = client(snapshot({ added: [first, second] }));
    render(<ProtectedFilesSettings client={fake} />);

    const row = (await screen.findByText(first)).closest(".crow");
    expect(screen.getByText(second)).toBeVisible();
    // The name wraps: cut with an ellipsis, these two could not be told apart.
    expect(row).toHaveAttribute("data-label", "wrap");
    const css = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    expect(css).toMatch(
      /\.crow\[data-label="wrap"\] \.crow__name \{[^}]*white-space: normal;[^}]*\}/,
    );
    // What the row says about it is not cut to make room: it read "A…".
    expect(css).toMatch(/\.crow\[data-label="wrap"\] \.crow__meta \{\s*flex-shrink: 0;\s*\}/);
  });

  it("asks before removing a built-in group and sends the confirmation", async () => {
    const user = userEvent.setup();
    const { fake, change } = client(snapshot());
    render(<ProtectedFilesSettings client={fake} />);
    const row = (await screen.findByText("Cluster configuration")).closest("[data-setting-id]");
    if (!(row instanceof HTMLElement)) throw new Error("expected the group's row");
    await user.click(within(row).getByRole("button", { name: "Remove" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Every agent on this computer/u)).toBeVisible();
    expect(change).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Stop protecting" }));

    await waitFor(() =>
      expect(change).toHaveBeenCalledWith({
        kind: "remove-built-in-protected-files",
        id: "cluster-configuration",
        confirmed: true,
        expectedVersion: 2,
      }),
    );
  });

  it("removes nothing when the person cancels", async () => {
    const user = userEvent.setup();
    const { fake, change } = client(snapshot());
    render(<ProtectedFilesSettings client={fake} />);
    const row = (await screen.findByText("SSH private keys")).closest("[data-setting-id]");
    if (!(row instanceof HTMLElement)) throw new Error("expected the group's row");
    await user.click(within(row).getByRole("button", { name: "Remove" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }),
    );
    expect(change).not.toHaveBeenCalled();
  });

  it("adds a path from the version the person read and refuses a relative one", async () => {
    const user = userEvent.setup();
    const { fake, change } = client(snapshot(), () => ({
      kind: "protected-files-settings",
      settings: snapshot({ added: ["~/secrets"], version: 3 }),
    }));
    render(<ProtectedFilesSettings client={fake} />);
    const input = await screen.findByRole("textbox", { name: "Path to protect" });

    await user.type(input, "secrets");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(change).not.toHaveBeenCalled();
    // The refusal is the field's own line, gone once the person edits the path.
    const refusal = await screen.findByText(/start with ~\/ for your home folder\.$/u, {
      selector: "[id$='-error']",
    });
    expect(refusal).toBeVisible();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(refusal.textContent ?? "");

    await user.clear(input);
    expect(refusal).not.toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "false");
    await user.type(input, "~/secrets");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(change).toHaveBeenCalledWith({
        kind: "add-protected-path",
        path: "~/secrets",
        expectedVersion: 2,
      }),
    );
    expect(await screen.findByText("~/secrets")).toBeVisible();
    expect(input).toHaveValue("");
  });

  it("offers to protect a removed group again", async () => {
    const user = userEvent.setup();
    const removed = snapshot({
      builtIns: [
        {
          id: "cluster-configuration",
          label: "Cluster configuration",
          paths: ["~/.kube/config"],
          channel: "credential-broker",
          removed: true,
        },
      ],
    });
    const { fake, change } = client(removed);
    render(<ProtectedFilesSettings client={fake} />);
    await user.click(await screen.findByRole("button", { name: "Protect again" }));
    expect(change).toHaveBeenCalledWith({
      kind: "restore-built-in-protected-files",
      id: "cluster-configuration",
      expectedVersion: 2,
    });
  });
});
