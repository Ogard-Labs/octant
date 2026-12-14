import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ThreadUsageLimitHandoff } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import { ThreadAccountControl } from "./ThreadAccountControl";

const work = "84000000-0000-4000-8000-0000000000b1" as never;
const personal = "84000000-0000-4000-8000-0000000000b2" as never;

function account(id: string, displayName: string): PickerGroup {
  return {
    instance: { id, displayName, driverKind: "claude", enabled: true },
    readiness: "ready",
    sections: [{ models: [{ model: { id: "model-a" } }] }],
  } as never;
}

const groups = [account(work, "Work"), account(personal, "Personal")];

describe("choosing a thread's account from its info panel", () => {
  it("sets the usage-limit hand-off to the account the person picks", async () => {
    const user = userEvent.setup();
    const onUsageLimitHandoffChange = vi.fn(async () => undefined);
    render(
      <ThreadAccountControl
        groups={groups}
        modelId={"model-a" as never}
        onUsageLimitHandoffChange={onUsageLimitHandoffChange}
        providerInstanceId={work}
        usageLimitHandoff={undefined}
      />,
    );
    await user.click(screen.getByRole("button", { name: "This thread's account" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Hand off to Personal" }));
    expect(onUsageLimitHandoffChange).toHaveBeenCalledWith(personal);
  });

  it("offers And continue there once an account is named and sends it with the choice", async () => {
    const user = userEvent.setup();
    const onUsageLimitHandoffChange = vi.fn(async () => undefined);
    const control = (usageLimitHandoff: ThreadUsageLimitHandoff | undefined) => (
      <ThreadAccountControl
        groups={groups}
        modelId={"model-a" as never}
        onUsageLimitHandoffChange={onUsageLimitHandoffChange}
        providerInstanceId={work}
        usageLimitHandoff={usageLimitHandoff}
      />
    );
    const unnamed = render(control(undefined));
    expect(screen.queryByRole("switch", { name: "And continue there" })).toBeNull();
    unnamed.unmount();

    const named = render(control({ providerInstanceId: personal }));
    expect(screen.getByText("Sends the stopped message once on Personal")).toBeVisible();
    await user.click(screen.getByRole("switch", { name: "And continue there" }));
    expect(onUsageLimitHandoffChange).toHaveBeenCalledWith(personal, true);
    named.unmount();

    render(
      control({
        providerInstanceId: personal,
        continuesTurn: true,
        last: {
          kind: "handed-off",
          stopId: "stop",
          fromProviderInstanceId: work,
          toProviderInstanceId: personal,
          at: "2026-12-13T12:00:00.000Z",
          continuation: { kind: "continued", at: "2026-12-13T12:00:01.000Z" },
        },
      } as never),
    );
    expect(screen.getByRole("switch", { name: "And continue there" })).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Work hit its usage limit; handed off to Personal. Continued there.",
    );
  });

  it("promises a copied session only when another account of the thread's provider holds one the host could copy", async () => {
    const user = userEvent.setup();
    const codex = "84000000-0000-4000-8000-0000000000b3" as never;
    const control = (sessionAccountId: string | undefined) => (
      <ThreadAccountControl
        groups={[
          ...groups,
          {
            instance: { id: codex, displayName: "Codex", driverKind: "codex", enabled: true },
            readiness: "ready",
            sections: [{ models: [{ model: { id: "model-a" } }] }],
          } as never,
        ]}
        modelId={"model-a" as never}
        onMove={vi.fn(async () => undefined)}
        onUsageLimitHandoffChange={vi.fn(async () => undefined)}
        providerInstanceId={work}
        sessionAccountId={sessionAccountId as never}
        usageLimitHandoff={undefined}
      />
    );
    const dialogSentence = async () => {
      await user.click(screen.getByRole("button", { name: "This thread's account" }));
      await user.click(await screen.findByRole("menuitem", { name: "Move to account…" }));
      return screen.findByText(/handed over as text/);
    };

    // The thread's last turn ran on this account: its session may come along.
    const own = render(control(work));
    expect(await dialogSentence()).toHaveTextContent(
      "The provider's own session is copied there when it can be",
    );
    own.unmount();

    // A fork that has run no turn of its own, a thread rewound since its last
    // turn, or one in a Project on a server holds no session the host copies.
    const none = render(control(undefined));
    const text = await dialogSentence();
    expect(text).toHaveTextContent(
      "Your next message starts a new session on the account you pick",
    );
    expect(text).not.toHaveTextContent("copied");
    none.unmount();

    // The last reply ran on Codex and the person then picked this account:
    // there is no Claude Code session to take to the next one.
    render(control(codex));
    expect(await dialogSentence()).not.toHaveTextContent("copied");
  });

  it("says which listed account already holds the session, beside what a move to the others does", async () => {
    // The last turn ran on Personal and the thread is now on Work: moving back
    // continues that session, while a third account gets a copy of it.
    const user = userEvent.setup();
    const third = "84000000-0000-4000-8000-0000000000b4" as never;
    render(
      <ThreadAccountControl
        continuableSession={{ providerInstanceId: personal, modelId: "model-a" }}
        groups={[...groups, account(third, "Team")]}
        modelId={"model-a" as never}
        onMove={vi.fn(async () => undefined)}
        onUsageLimitHandoffChange={vi.fn(async () => undefined)}
        providerInstanceId={work}
        sessionAccountId={personal}
        usageLimitHandoff={undefined}
      />,
    );
    await user.click(screen.getByRole("button", { name: "This thread's account" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to account…" }));
    const dialog = await screen.findByRole("dialog", { name: "Move to account" });
    expect(dialog).toHaveTextContent("The provider's own session is copied there when it can be");
    expect(dialog).toHaveTextContent(
      "Personal already holds this conversation's session: your next message continues it there, and nothing is handed over.",
    );
  });

  it("offers Move to account and moves the thread to the account picked", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn(async () => undefined);
    render(
      <ThreadAccountControl
        groups={groups}
        modelId={"model-a" as never}
        onMove={onMove}
        onUsageLimitHandoffChange={vi.fn(async () => undefined)}
        providerInstanceId={work}
        usageLimitHandoff={undefined}
      />,
    );
    await user.click(screen.getByRole("button", { name: "This thread's account" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to account…" }));
    await user.click(await screen.findByRole("button", { name: "Personal" }));
    expect(onMove).toHaveBeenCalledWith(personal);
  });

  it("says when the last usage limit could not hand off, and why", () => {
    render(
      <ThreadAccountControl
        groups={groups}
        modelId={"model-a" as never}
        onUsageLimitHandoffChange={vi.fn(async () => undefined)}
        providerInstanceId={work}
        usageLimitHandoff={{
          providerInstanceId: personal,
          last: {
            kind: "stopped",
            stopId: "turn-1",
            fromProviderInstanceId: work,
            toProviderInstanceId: personal,
            at: "2026-11-15T10:00:00.000Z" as never,
            detail: "Personal is turned off.",
          },
        }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Work hit its usage limit; did not hand off to Personal. Personal is turned off.",
    );
  });
});
