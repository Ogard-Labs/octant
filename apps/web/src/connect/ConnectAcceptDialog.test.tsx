import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { WindowNoticeContext } from "../shell/windowNotice";
import { useConnectAcceptDialog } from "./ConnectAcceptDialog";
import { JOIN, connectHub, connectStatus, phoneAsks, signedInAs } from "./connectHub.test-support";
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
  const dialog = await screen.findByRole("dialog", { name: "Accept Ada's phone?" });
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

describe("accepting a device by its code", () => {
  it("sends each typed code once, at its sixth digit, and stays for another try", async () => {
    const { commands, dialog, field, say } = await openDialog({
      answer: accepts("482 915", { name: "Ada's new phone", computer: false }),
    });
    expect(field).toHaveFocus();
    expect(within(dialog).getByText("iPhone or iPad. Asked 2 minutes ago.")).toBeVisible();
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
      title: "Ada's new phone is accepted",
      detail: "It can now use all your computers.",
      tone: "success",
    });
  });

  it("sends the person back to a computer that was accepted, where they say yes", async () => {
    const { field, say } = await openDialog({
      answer: accepts("482 915", { name: "Workshop", computer: true }),
    });
    await userEvent.type(field, "482 915");
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith(
        expect.objectContaining({
          detail: "It can now use all your computers. Go back to it and choose Yes.",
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
      title: "Ada's phone is signed out",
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

  it("offers nothing to answer once the request was answered elsewhere", async () => {
    const { change, dialog, hub, onLater } = await openDialog();
    change(ANSWERED);
    await act(async () => void (await connectHostOf(hub).refresh()));
    expect(within(dialog).getByText("You already answered this.")).toBeVisible();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Accept" })).toBeNull();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onLater).not.toHaveBeenCalled();
  });
});
