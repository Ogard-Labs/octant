import type { ConnectHostStatus, ConnectLeaving } from "@octant/contracts/octant-connect";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WindowNoticeContext } from "../shell/windowNotice";
import {
  THIS_ENTRY,
  connectHub,
  connectStatus,
  libraryStatus,
  signedInAs,
} from "./connectHub.test-support";
import ConnectInWindow from "./ConnectInWindow";
import { OctantConnect } from "./OctantConnectSettings";
import { connectHostOf } from "./useConnectHost";

const PAGES = {
  terms: "https://octant.example.com/terms",
  privacy: "https://octant.example.com/privacy",
};
const octant = vi.hoisted(() => ({ address: undefined as string | undefined }));
vi.mock("@octant/domain/public-octant-connect", () => ({
  get PUBLIC_OCTANT_CONNECT() {
    return octant.address;
  },
  PUBLIC_OCTANT_CONNECT_PAGES: {
    terms: "https://octant.example.com/terms",
    privacy: "https://octant.example.com/privacy",
  },
}));

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const GOES_AT = "2026-12-29T12:00:00.000Z";
const NEW_TERMS = { ...PAGES, from: "2027-02-01" };
const SAYS = /^By signing in you accept the/;
const NOT_FROM_HERE =
  "This sign-in may not do that. Accept this computer on another one of yours first, or sign in here again with a passkey.";

type Options = Omit<Parameters<typeof connectHub>[0], "status">;
type SignedIn = NonNullable<ConnectHostStatus["signedIn"]>;

const signedIn = (
  change: Partial<SignedIn> = {},
  standing: ConnectHostStatus["standing"] = { kind: "in" },
) => connectStatus({ signedIn: signedInAs(change), standing });
const account = () => ({
  status: "ok",
  email: "ada@example.com",
  providerLinks: [],
  accepted: [{ entryId: THIS_ENTRY, at: "2026-12-22T10:00:00.000Z" }],
  removedHere: [],
  leftBehind: [],
  entries: [],
});

beforeEach(() => {
  localStorage.clear();
  octant.address = undefined;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Connect on its Settings page. */
function settings(
  status: ConnectHostStatus,
  { focusedSetting, ...options }: Options & { readonly focusedSetting?: string } = {},
) {
  const host = connectHub({ status, account, ...options });
  const say = vi.fn();
  const openBrowserExternal = vi.fn(async (_url: string) => {});
  render(
    <WindowNoticeContext.Provider value={say}>
      <OctantConnect
        externalUrlHost={{ openBrowserExternal }}
        focusedSetting={focusedSetting}
        hub={host.hub}
        now={() => NOW}
        onSettingsChange={() => undefined}
        settings={defaultShellSettings()}
      >
        {({ list, section }) => (
          <>
            {list?.question}
            {section}
          </>
        )}
      </OctantConnect>
    </WindowNoticeContext.Provider>,
  );
  return { ...host, openBrowserExternal, say };
}

/** Connect in a window that is open on any other page. */
function window(status: ConnectHostStatus, options: Options = {}) {
  const host = connectHub({ status, ...options });
  const say = vi.fn();
  const openBrowserExternal = vi.fn(async (_url: string) => {});
  render(
    <WindowNoticeContext.Provider value={say}>
      <ConnectInWindow
        addComputerThroughConnect={undefined}
        externalUrlHost={{ openBrowserExternal }}
        hub={host.hub}
        onOpenRoom={() => undefined}
        onOpenSettings={() => undefined}
        stack={undefined}
      />
    </WindowNoticeContext.Provider>,
  );
  return { ...host, openBrowserExternal, say };
}

/** A host that does as asked: it accepts, keeps the account, or deletes it now or later. */
const obeys =
  (may: ConnectLeaving): NonNullable<Options["answer"]> =>
  (command, status) => {
    const { signedIn: now, ...rest } = status;
    const left = (change: Partial<SignedIn>) => ({
      status: "ok",
      connect: { ...rest, signedIn: { ...now, ...change } },
    });
    switch (command.kind) {
      case "accept-terms":
        return left({ terms: { ...NEW_TERMS, acceptedAt: "2026-12-22T12:00:00.000Z" } as never });
      case "keep-account":
        return left({ goesAt: undefined });
      case "delete-account":
        return command.when === "now"
          ? { status: "ok", connect: rest }
          : left({ goesAt: GOES_AT as never });
      case "look-at-leaving":
        return { status: "ok", connect: status, leaving: may };
      default:
        return { status: "ok", connect: status };
    }
  };
const refuses =
  (kind: string): NonNullable<Options["answer"]> =>
  (_command, status) => ({ status: "refused", kind, connect: status });
const row = (label: string) => screen.findByRole("group", { name: `${label} setting` });
const press = async (within_: HTMLElement, name: string) =>
  await userEvent.click(within(within_).getByRole("button", { name }));

describe("the terms of an Octant Connect", () => {
  it("are named above the email address, and nobody is asked for them where Octant knows the service", async () => {
    octant.address = "https://connect.octant.example";
    const { openBrowserExternal, operations } = settings(connectStatus());
    await userEvent.click(await screen.findByRole("button", { name: "Octant Cloud" }));
    const says = await screen.findByText(SAYS);
    expect(says).toHaveTextContent(
      "By signing in you accept the terms of connect.octant.example. Its privacy notice says what it keeps about you.",
    );
    const asks = screen.getByLabelText("Email address");
    expect(says.compareDocumentPosition(asks)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await userEvent.click(within(says).getByRole("link", { name: "terms" }));
    await userEvent.click(within(says).getByRole("link", { name: "privacy notice" }));
    expect(openBrowserExternal.mock.calls).toEqual([[PAGES.terms], [PAGES.privacy]]);
    expect(operations.filter((operation) => operation !== "connect-status")).toEqual([]);
  });

  it.each([
    ["its own", { terms: NEW_TERMS as never }, 1],
    ["none", {}, 0],
  ])("are what another server says it has: %s", async (_which, options, times) => {
    octant.address = "https://connect.octant.example";
    settings(connectStatus(), options);
    await userEvent.click(await screen.findByRole("button", { name: "Use your own Connect" }));
    // The other service's terms say nothing about this one's.
    expect(screen.queryByText(SAYS)).toBeNull();
    await userEvent.type(
      screen.getByRole("textbox", { name: "Address" }),
      "octant.example.com{Enter}",
    );
    await screen.findByLabelText("Email address");
    const said = screen.queryAllByText(SAYS);
    expect(said).toHaveLength(times);
    for (const each of said) expect(each).toHaveTextContent("the terms of octant.example.com.");
  });

  it("are accepted in Settings, which then says when", async () => {
    const { commands } = settings(signedIn({ terms: NEW_TERMS as never }), {
      answer: obeys("no"),
    });
    const terms = await row("Terms");
    expect(terms).toHaveTextContent("New terms hold from February 1, 2027.");
    await press(terms, "Accept");
    expect(await within(terms).findByText("Accepted December 22")).toBeVisible();
    expect(terms).toHaveTextContent("You accepted the terms from February 1, 2027.");
    expect(within(terms).queryByRole("button")).toBeNull();
    expect(commands).toEqual([{ kind: "accept-terms", from: "2027-02-01" }]);
  });

  it("are not accepted when others took their place meanwhile", async () => {
    settings(signedIn({ terms: NEW_TERMS as never }), { answer: refuses("terms-changed") });
    await press(await row("Terms"), "Accept");
    expect(
      await screen.findByText("The terms changed just now. Read them again before you accept."),
    ).toBeVisible();
  });

  it("have no row where the service has none", async () => {
    settings(signedIn(), { focusedSetting: "connect-terms" });
    await screen.findByRole("group", { name: "Name of this computer setting" });
    expect(screen.queryByRole("group", { name: "Terms setting" })).toBeNull();
    // A link to them then lands on the sign-in.
    expect(screen.getByRole("group", { name: "ada@example.com setting" })).toHaveAttribute(
      "data-focused",
      "true",
    );
  });

  it("are said once in a window, which opens and accepts them", async () => {
    // A day in another year is said with its year.
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const { commands, openBrowserExternal } = window(signedIn({ terms: NEW_TERMS as never }), {
      answer: obeys("no"),
    });
    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent("octant.example.com has new terms");
    expect(notice).toHaveTextContent("They hold from February 1, 2027.");
    await press(notice, "Read");
    expect(openBrowserExternal).toHaveBeenCalledExactlyOnceWith(PAGES.terms);
    expect(commands).toEqual([]);
    await press(notice, "Accept");
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(commands).toEqual([{ kind: "accept-terms", from: "2027-02-01" }]);
  });

  it("stay away from a window once they were put away, until there are others", async () => {
    const { change, hub } = window(signedIn({ terms: NEW_TERMS as never }));
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("octant.example.com has new terms")).toBeNull();
    change(signedIn({ terms: { ...PAGES, from: "2027-08-01" } as never }));
    await connectHostOf(hub).refresh();
    expect(await screen.findByText("octant.example.com has new terms")).toBeVisible();
  });

  it("say in the window why they were not accepted", async () => {
    const { say } = window(signedIn({ terms: NEW_TERMS as never }), {
      answer: refuses("terms-changed"),
    });
    await press(await screen.findByRole("status"), "Accept");
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith({
        title: "The terms were not accepted",
        detail: "The terms changed just now. Read them again before you accept.",
        tone: "danger",
      }),
    );
  });
});

describe("what an Octant Connect keeps about a person", () => {
  /** What was handed to the window's own download, by name. */
  function saved() {
    const files: Array<{ readonly name: string; readonly content: Blob }> = [];
    let content: Blob | undefined;
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL: (blob: Blob) => {
          content = blob;
          return "blob:copy";
        },
        revokeObjectURL: () => undefined,
      }),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      if (content !== undefined) files.push({ name: this.download, content });
    });
    return { files, stop: () => click.mockRestore() };
  }

  it("is saved as one file", async () => {
    const { files, stop } = saved();
    const { commands } = settings(signedIn(), {
      answer: (_command, status) => ({ status: "ok", connect: status, copy: '{"about":{}}\n' }),
    });
    await press(await row("Your data"), "Download your data");
    expect(await screen.findByText("Saved octant-connect-copy.json.")).toBeVisible();
    stop();
    expect(commands).toEqual([{ kind: "take-copy" }]);
    expect(files.map(({ name }) => name)).toEqual(["octant-connect-copy.json"]);
    expect(await files[0]?.content.text()).toBe('{"about":{}}\n');
  });

  it.each([
    ["not-allowed", NOT_FROM_HERE],
    ["service-older", /Update it where it runs/],
  ])("is not saved when the service refuses: %s", async (kind, words) => {
    settings(signedIn(), { answer: refuses(kind) });
    await press(await row("Your data"), "Download your data");
    expect(await screen.findByText(words)).toBeVisible();
    expect(screen.queryByText(/^Saved/)).toBeNull();
  });
});

describe("deleting an Octant Connect account", () => {
  const ask = async () => {
    await press(await row("Delete account"), "Delete my account…");
    return await screen.findByRole("dialog", { name: "Delete your Octant Connect account" });
  };

  it("happens at once where this computer may, after the address was typed", async () => {
    const { commands, say } = settings(signedIn(), {
      answer: obeys("now"),
      library: libraryStatus(),
    });
    const dialog = await ask();
    expect(dialog).toHaveTextContent("Every artifact on your computers stays");
    const deletes = within(dialog).getByRole("button", { name: "Delete account" });
    const address = await within(dialog).findByLabelText("Type ada@example.com to delete it");
    expect(address).toHaveFocus();
    expect(deletes).toBeDisabled();
    await userEvent.type(address, "ada@example.org{Enter}");
    expect(deletes).toBeDisabled();
    await userEvent.clear(address);
    await userEvent.type(address, " Ada@Example.com ");
    expect(commands).toEqual([{ kind: "look-at-leaving" }]);
    await userEvent.click(deletes);
    expect(await screen.findByRole("textbox", { name: "Address" })).toBeVisible();
    expect(commands.at(-1)).toEqual({ kind: "delete-account", when: "now" });
    expect(say).toHaveBeenCalledExactlyOnceWith({
      title: "Your account on octant.example.com is deleted",
      detail: "This computer is signed out of it, and every artifact on it is still here.",
      tone: "success",
    });
  });

  it("takes seven days where this computer may not at once, and can be stopped", async () => {
    const { commands, say } = settings(signedIn(), {
      answer: obeys("later"),
      library: libraryStatus(),
    });
    const dialog = await ask();
    expect(await within(dialog).findByText(/It goes in seven days/)).toHaveTextContent(
      "Your computers go on accepting each other on networks they share, until you sign out on each of them.",
    );
    await userEvent.type(
      within(dialog).getByLabelText("Type ada@example.com to delete it"),
      "ada@example.com{Enter}",
    );
    const goes = await row("Your account will be deleted");
    expect(goes).toHaveTextContent(/Everything kept there goes on December 29 at/);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(say).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "Your account will be deleted" }),
    );
    await press(goes, "Keep my account");
    await waitFor(() => expect(goes).not.toBeInTheDocument());
    expect(commands).toEqual([
      { kind: "look-at-leaving" },
      { kind: "delete-account", when: "later" },
      { kind: "keep-account" },
    ]);
  });

  it("is not for every sign-in, and says who can", async () => {
    const { commands } = settings(signedIn(), {
      answer: obeys("no"),
      library: libraryStatus({ space: { bytes: 5_000_000, mostBytes: 10_000_000 } }),
    });
    const dialog = await ask();
    expect(
      await within(dialog).findByText(/This sign-in may not delete the account/),
    ).toBeVisible();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    // What would be lost is no news to somebody who can delete nothing.
    expect(dialog).not.toHaveTextContent("Whatever is on none of your computers is lost.");
    expect(within(dialog).getByRole("button", { name: "Delete account" })).toBeDisabled();
    await press(dialog, "Cancel");
    expect(commands).toEqual([{ kind: "look-at-leaving" }]);
  });

  it("says when this computer may not have every artifact that goes", async () => {
    settings(signedIn(), {
      answer: obeys("now"),
      library: libraryStatus({ space: { bytes: 5 * 1024 ** 2, mostBytes: 10 * 1024 ** 2 } }),
    });
    expect(
      await within(await ask()).findByText(
        /^5\.0 MB of artifacts is kept there, and artifact sync is off on this computer\./,
      ),
    ).toBeVisible();
  });

  it("waits for what this computer has of the artifacts, also for Enter", async () => {
    let asked = () => {};
    const { commands } = settings(signedIn(), {
      answer: obeys("now"),
      library: libraryStatus(),
      whenLibrary: new Promise<void>((resolve) => {
        asked = resolve;
      }),
    });
    const dialog = await ask();
    const address = await within(dialog).findByLabelText("Type ada@example.com to delete it");
    await userEvent.type(address, "ada@example.com{Enter}");
    expect(within(dialog).getByRole("button", { name: "Delete account" })).toBeDisabled();
    expect(commands).toEqual([{ kind: "look-at-leaving" }]);
    asked();
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Delete account" })).toBeEnabled(),
    );
    await userEvent.type(address, "{Enter}");
    await waitFor(() => expect(commands.at(-1)).toEqual({ kind: "delete-account", when: "now" }));
  });

  it("stays open with the reason when it was not done", async () => {
    const { say } = settings(signedIn(), {
      answer: (command, status) =>
        command.kind === "look-at-leaving"
          ? { status: "ok", connect: status, leaving: "now" }
          : { status: "refused", kind: "unreachable", connect: status },
      library: libraryStatus(),
    });
    const dialog = await ask();
    const address = await within(dialog).findByLabelText("Type ada@example.com to delete it");
    await userEvent.type(address, "ada@example.com{Enter}");
    expect(await within(dialog).findByText(/did not answer/)).toBeVisible();
    expect(address).toHaveAttribute("aria-invalid", "true");
    expect(say).not.toHaveBeenCalled();
  });

  it.each([
    ["one that waits, which gets no copy", "desktop", ["Delete account setting"]],
    ["none that was signed in from the command line", "computer", []],
  ])("is offered on %s", async (_which, role, rows) => {
    settings(signedIn({ role: role as never }, { kind: "waiting", code: "4829 1536" as never }), {
      focusedSetting: "connect-delete-account",
    });
    const email = await screen.findByRole("group", { name: "ada@example.com setting" });
    const offered = screen
      .queryAllByRole("group", { name: /^(Your data|Delete account) setting$/ })
      .map((each) => each.getAttribute("aria-label"));
    expect(offered).toEqual(rows);
    expect(email).toHaveAttribute("data-focused", String(rows.length === 0));
  });

  it("is said in every window until somebody keeps the account", async () => {
    const { commands } = window(signedIn({ goesAt: GOES_AT as never }), { answer: obeys("later") });
    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent("Your account will be deleted");
    expect(notice).toHaveTextContent("Somebody signed in as you asked for it.");
    await press(notice, "Keep my account");
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(commands).toEqual([{ kind: "keep-account" }]);
  });

  it("leaves both notices to Settings while its page is open", async () => {
    const { hub } = connectHub({
      status: signedIn({ goesAt: GOES_AT as never, terms: NEW_TERMS as never }),
    });
    const close = connectHostOf(hub).openPage();
    render(
      <ConnectInWindow
        addComputerThroughConnect={undefined}
        hub={hub}
        onOpenRoom={() => undefined}
        onOpenSettings={() => undefined}
        stack={undefined}
      />,
    );
    await waitFor(() => expect(connectHostOf(hub).current().status).toBeDefined());
    expect(screen.queryAllByRole("status")).toEqual([]);
    close();
    expect(await screen.findAllByRole("status")).toHaveLength(2);
  });
});
