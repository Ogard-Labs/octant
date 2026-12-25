import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { WindowNoticeContext } from "../shell/windowNotice";
import { useConnectAcceptDialog } from "./ConnectAcceptDialog";
import {
  JOIN,
  PHONE_KIND,
  connectHub,
  connectStatus,
  phoneAsks,
  signedInAs,
} from "./connectHub.test-support";
import { connectHostOf, useConnectHost } from "./useConnectHost";

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const PHONE_ASKS = phoneAsks("2026-12-22T11:58:00.000Z");
const ASKED = connectStatus({ signedIn: signedInAs(), asking: [PHONE_ASKS] });
const ANSWERED = connectStatus({ signedIn: signedInAs() });

/** A place that asks, as the window's notice and the row in Settings are. */
function Place(props: { readonly hub: HubAdministrationBridge; readonly onLater: () => void }) {
  const connect = useConnectHost(props.hub);
  const accept = useConnectAcceptDialog(connect, { now: () => NOW, onLater: props.onLater });
  return (
    <>
      <button onClick={() => accept.open(PHONE_ASKS)} type="button">
        Ask
      </button>
      {accept.dialog}
    </>
  );
}

async function openDialog(options: Partial<Parameters<typeof connectHub>[0]> = {}) {
  const host = connectHub({ status: ASKED, ...options });
  const say = vi.fn();
  const onLater = vi.fn();
  render(
    <WindowNoticeContext.Provider value={say}>
      <Place hub={host.hub} onLater={onLater} />
    </WindowNoticeContext.Provider>,
  );
  await waitFor(() => expect(connectHostOf(host.hub).current().status).toBeDefined());
  await userEvent.click(screen.getByRole("button", { name: "Ask" }));
  const dialog = await screen.findByRole("dialog", { name: "Accept a new iPhone or iPad?" });
  return {
    ...host,
    dialog,
    field: within(dialog).getByLabelText("Code on its screen"),
    say,
    onLater,
  };
}

const accepts = (code: string, as: { readonly name: string; readonly computer: boolean }) =>
  ((command, status: ConnectHostStatus) =>
    command.kind !== "accept"
      ? { status: "ok", connect: ANSWERED }
      : command.code === code
        ? { status: "ok", connect: ANSWERED, accepted: as }
        : { status: "refused", kind: "wrong-code", connect: status }) satisfies Parameters<
    typeof connectHub
  >[0]["answer"];

/** The dialog's fade has no end here: jsdom runs none, and a dialog waits for the ones it has. */
function fadesFromNowOn() {
  Object.defineProperty(Element.prototype, "getAnimations", {
    configurable: true,
    value(this: Element) {
      const finished = new Promise<never>(() => {});
      return this.hasAttribute("data-ending-style") ? [{ finished }] : [];
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(Element.prototype, "getAnimations");
});

describe("accepting a device by its code", () => {
  it("sends each typed code once, by itself, and stays for another try", async () => {
    const { commands, dialog, field, say } = await openDialog({
      answer: accepts("482 915", { name: "Android device", computer: false }),
    });
    expect(field).toHaveFocus();
    // The code lets a device in, so Settings never keeps it as unsaved text.
    expect(field).toHaveAttribute("data-secret");
    expect(within(dialog).getByText("It asked 2 minutes ago.")).toBeVisible();
    await userEvent.type(field, "48291");
    expect(commands).toEqual([]);
    await userEvent.type(field, "4");
    expect(await within(dialog).findByText("That is not the code on its screen.")).toBeVisible();
    // Tries are few, so neither the button, the key nor the same digits spend another.
    await userEvent.click(within(dialog).getByRole("button", { name: "Accept" }));
    await userEvent.type(field, "{Enter}{Backspace}4");
    expect(commands).toEqual([{ kind: "accept", code: "482 914" }]);
    await userEvent.type(field, "{Backspace}5");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(commands.slice(1)).toEqual([{ kind: "accept", code: "482 915" }]);
    // The code says who was let in, whatever the row was called.
    expect(say).toHaveBeenCalledExactlyOnceWith({
      title: "The new Android device is accepted",
      detail: "It can now use all your computers.",
      tone: "success",
    });
  });

  it("waits half a second for another digit, so the code from the mail spends no try", async () => {
    const { commands, dialog, field } = await openDialog({
      answer: accepts("000 000", { name: PHONE_KIND, computer: false }),
    });
    vi.useFakeTimers();
    const type = (value: string) => fireEvent.change(field, { target: { value } });
    const wait = async (ms: number) => await act(async () => vi.advanceTimersByTimeAsync(ms));
    // Typed by hand, the eight digits pass six on their way.
    for (const typed of ["1234 56", "1234 567", "1234 5678"]) {
      type(typed);
      await wait(499);
    }
    await wait(5_000);
    expect(within(dialog).getByText(/That is the code from the mail/)).toBeVisible();
    expect(commands).toEqual([]);
    type("482 914");
    await wait(499);
    expect(commands).toEqual([]);
    await wait(1);
    expect(commands).toEqual([{ kind: "accept", code: "482 914" }]);
    // The person who says it is all of it waits for nothing, and sends it once.
    type("482 915");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(commands.slice(1)).toEqual([{ kind: "accept", code: "482 915" }]);
    await wait(5_000);
    expect(commands).toHaveLength(2);
  });

  it("sends nothing by itself once the person said that it is not theirs", async () => {
    const { commands, dialog, field } = await openDialog({
      answer: (_command, status) => ({ status: "refused", kind: "unreachable", connect: status }),
    });
    vi.useFakeTimers();
    fireEvent.change(field, { target: { value: "482 915" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Not mine" }));
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(commands).toEqual([{ kind: "decline", joinId: JOIN }]);
    expect(within(dialog).getByText(/^Octant Connect did not answer/)).toBeVisible();
  });

  it.each(["Not now", "Escape", "a press outside"])(
    "sends nothing once it is put away and only fades: %s",
    async (how) => {
      const { commands, dialog, field, onLater } = await openDialog();
      fadesFromNowOn();
      vi.useFakeTimers();
      fireEvent.change(field, { target: { value: "482 915" } });
      await act(async () => vi.advanceTimersByTimeAsync(499));
      if (how === "Not now") {
        fireEvent.click(within(dialog).getByRole("button", { name: how }));
      } else if (how === "Escape") {
        fireEvent.keyDown(field, { key: how });
      } else {
        const outside = screen.getByTestId("octant-dialog-backdrop");
        fireEvent.pointerDown(outside, { pointerType: "mouse" });
        fireEvent.mouseDown(outside);
        fireEvent.click(outside);
      }
      expect(onLater).toHaveBeenCalledOnce();
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(dialog).toBeInTheDocument();
      fireEvent.keyDown(field, { key: "Enter" });
      expect(commands).toEqual([]);
    },
  );

  it("tells who only hears the field where the code is shown, and why one was refused", async () => {
    const { field } = await openDialog({
      answer: accepts("482 915", { name: PHONE_KIND, computer: false }),
    });
    const where = /^Once accepted, .* Only the Octant app on that device shows this code\./;
    expect(field).toHaveAccessibleDescription(where);
    await userEvent.type(field, "482914{Enter}");
    await waitFor(() =>
      expect(field).toHaveAccessibleDescription(
        /^That is not the code on its screen\. Once accepted, .* choose Not mine\.$/,
      ),
    );
  });

  it("sends the person back to a computer that was accepted, where they say yes", async () => {
    const { field, say } = await openDialog({
      answer: accepts("482 915", { name: "Linux computer", computer: true }),
    });
    await userEvent.type(field, "482 915{Enter}");
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "The new Linux computer is accepted",
          detail: "Go back to it and choose Yes. Then it can use all your computers.",
        }),
      ),
    );
  });

  it("knows the code from the mail by its eight digits, and sends no part of it", async () => {
    const { commands, dialog, field } = await openDialog();
    await userEvent.click(field);
    await userEvent.paste("1234 5678");
    expect(within(dialog).getByText(/That is the code from the mail/)).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Accept" }));
    expect(commands).toEqual([]);
    // An unfinished code is no mistake until the person says it is all of it.
    await userEvent.clear(field);
    await userEvent.type(field, "48");
    expect(within(dialog).queryByText("Type the six digits.")).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Accept" }));
    expect(within(dialog).getByText("Type the six digits.")).toBeVisible();
    expect(commands).toEqual([]);
  });

  it("signs out a device that is not the person's, and says what to check", async () => {
    const { commands, dialog, say } = await openDialog({
      answer: () => ({ status: "ok", connect: ANSWERED }),
    });
    await userEvent.click(within(dialog).getByRole("button", { name: "Not mine" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(commands).toEqual([{ kind: "decline", joinId: JOIN }]);
    expect(say).toHaveBeenCalledExactlyOnceWith({
      title: "The new iPhone or iPad is signed out",
      detail: "If you never signed it in, someone else did. Check who can open your mail.",
      tone: "warning",
    });
  });

  it("leaves the device asking when it is put off", async () => {
    const { commands, dialog, onLater } = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onLater).toHaveBeenCalledOnce();
    expect(commands).toEqual([]);
  });

  it("offers nothing to answer once the request is gone, whatever ended it", async () => {
    const { change, dialog, hub, onLater } = await openDialog();
    change(ANSWERED);
    await act(async () => void (await connectHostOf(hub).refresh()));
    expect(
      within(dialog).getByText(
        "It no longer asks here. If it still shows a code, close this and answer its new question.",
      ),
    ).toBeVisible();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Accept" })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onLater).not.toHaveBeenCalled();
  });
});
