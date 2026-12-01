import type { NavigatorAssistantSnapshot } from "@octant/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { OctantButton } from "../ui/base/OctantButton";
import {
  navigatorConversation,
  navigatorSnapshot,
  noNavigatorProposals,
} from "./navigatorConversation.test-fixture";
import { NavigatorPopover } from "./NavigatorPopover";
import { useNavigatorAssistant } from "./useNavigatorAssistant";

// The popover loads its panel when it opens, and the panel loads the thread
// workspace when it has a conversation. Loading both here keeps a cold
// transform on a busy runner from counting against the wait for either.
beforeAll(async () => {
  await import("./NavigatorPanel");
  await import("../chat/ChatWorkspace");
});

const conversation = navigatorConversation();

function Harness(props: {
  readonly onClose: () => void;
  readonly onOpenSettings: (target: { readonly section: string }) => void;
  readonly open: boolean;
  readonly restoreFocus?: React.RefObject<HTMLButtonElement | null>;
  readonly snapshot?: NavigatorAssistantSnapshot;
}) {
  const controller = useNavigatorAssistant({
    ...noNavigatorProposals,
    snapshot: async () => props.snapshot ?? navigatorSnapshot(),
    execute: async () => ({
      kind: "conversation-opened",
      snapshot: props.snapshot ?? navigatorSnapshot(),
    }),
  });
  return (
    <NavigatorPopover
      controller={controller}
      conversation={conversation}
      onClose={props.onClose}
      onOpenSettings={props.onOpenSettings}
      open={props.open}
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
    />
  );
}

describe("NavigatorPopover", () => {
  it("opens as an app-wide dialog with the caret in its composer and restores focus on close", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const opener = createRef<HTMLButtonElement>();
    const { rerender } = render(
      <>
        <OctantButton ref={opener} type="button">
          Profile
        </OctantButton>
        <Harness onClose={onClose} onOpenSettings={vi.fn()} open restoreFocus={opener} />
      </>,
    );

    expect(await screen.findByRole("dialog", { name: "Navigator" })).toHaveAttribute(
      "id",
      "navigator-popover",
    );
    expect(await screen.findByRole("textbox", { name: "Message" })).toBeVisible();
    // Opening Navigator is asking to type to it.
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus());

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    rerender(
      <>
        <OctantButton ref={opener} type="button">
          Profile
        </OctantButton>
        <Harness onClose={onClose} onOpenSettings={vi.fn()} open={false} restoreFocus={opener} />
      </>,
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Profile" })).toHaveFocus());
    expect(screen.queryByRole("dialog", { name: "Navigator" })).not.toBeInTheDocument();
  });

  it("offers the Settings fix when Navigator has no default model", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(
      <Harness
        onClose={vi.fn()}
        onOpenSettings={onOpenSettings}
        open
        snapshot={navigatorSnapshot({
          status: "unconfigured",
          defaultProvider: null,
          threadId: null,
        })}
      />,
    );

    expect(await screen.findByText("Choose a model for Navigator")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open Navigator settings" }));
    expect(onOpenSettings).toHaveBeenCalledWith({
      section: "harness",
      setting: "default-model",
    });
  });
});
