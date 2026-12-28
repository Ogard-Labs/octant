import { decodeProviderInstanceId } from "@octant/contracts";
import type { ProjectId, ProviderInstanceId } from "@octant/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FolderlessWelcome } from "../folderless/FolderlessWelcome";
import { CheckoutComposerAdapter } from "../checkout/composer/CheckoutComposerAdapter";
import { noticePill } from "../composer/composerNotices.test-support";
import { NOW, planUsage } from "../home/sections/HomeSectionsView.test-fixtures";
import { FolderComposerAdapter } from "../folder/composer/FolderComposerAdapter";
import { PlanUsageProvider } from "./PlanUsageContext";

const projectId = "00000000-0000-0000-0000-000000000001" as ProjectId;
const plan = planUsage([
  { name: "Claude Max", resetsAt: "2026-12-04T12:26:00.000Z", spent: true, windows: { week: 1 } },
  { name: "Claude Team", resetsAt: "2026-12-04T12:26:00.000Z", windows: { week: 0.95 } },
  { name: "Codex Pro", spent: true, windows: { week: 1 } },
]);
const accountNamed = (name: string) =>
  decodeProviderInstanceId(
    String(plan.instances.find((instance) => instance.displayName === name)?.id),
  );

const onStart = vi.fn();
const starts: ReadonlyArray<readonly [string, (account: ProviderInstanceId) => ReactElement]> = [
  [
    "Chat's",
    (account) => (
      <FolderlessWelcome onCreateFolderlessThread={onStart} selectedProviderInstanceId={account} />
    ),
  ],
  [
    "Work's",
    (account) => (
      <FolderComposerAdapter
        onCancel={() => {}}
        onCreateThread={onStart}
        onSelectProvider={() => {}}
        projectId={projectId}
        providerGroups={[]}
        selectedProviderInstanceId={account}
      />
    ),
  ],
  [
    "Code's",
    (account) => (
      <CheckoutComposerAdapter
        defaultPermissionMode="ask-first"
        defaultPermissionPersistence="current-session"
        onCancel={() => {}}
        onCreateThread={onStart}
        onSelectProvider={() => {}}
        projectId={projectId}
        projectName="app"
        projectRoot="/tmp/app"
        providerGroups={[]}
        selectedProviderInstanceId={account}
      />
    ),
  ],
];

describe.each(starts)("%s start screen, on an account's plan", (_name, start) => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    onStart.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function open(account: string) {
    return render(
      <PlanUsageProvider client={plan.client} instances={plan.instances}>
        {start(accountNamed(account))}
      </PlanUsageProvider>,
    );
  }

  it("says the account it sends to is at its limit and when it resets, and holds nothing back", async () => {
    const user = userEvent.setup();
    open("Claude Max");
    await waitFor(() =>
      expect(noticePill()).toHaveTextContent("Usage limit reached. Claude Max resets in 2h 26m."),
    );
    // It stood there from the start, so it interrupts nobody.
    expect(screen.queryByRole("alert")).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Hello{Enter}");
    await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
  });

  it("names the account alone when the provider gave no reset", async () => {
    open("Codex Pro");
    await waitFor(() =>
      expect(noticePill()).toHaveTextContent("Codex Pro has no plan usage left."),
    );
  });

  it("says nothing while the account still has some left", async () => {
    open("Claude Team");
    await waitFor(() => expect(plan.list).toHaveBeenCalled());
    expect(document.querySelector(".composer-notices > .thread-pill")).toBeNull();
  });
});
