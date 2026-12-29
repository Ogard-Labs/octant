// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeBrowserCredentialGrant,
  decodeBrowserCredentialResult,
  decodeBrowserCredentialTarget,
  type BrowserCredentialCommand,
} from "@octant/contracts/browser-credential-use";
import { BrowserCredentialBindingControl } from "./BrowserCredentialBindingControl";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const item = {
  store: "onepassword",
  accountId: "a".repeat(26),
  vaultId: "v".repeat(26),
  itemId: "i".repeat(26),
};
const target = decodeBrowserCredentialTarget({
  contextId: id(1),
  threadId: id(2),
  mode: "code",
  projectId: id(3),
  profile: { kind: "project", projectId: id(3) },
  topOrigin: "https://login.example:8443",
  frame: { kind: "top", origin: "https://login.example:8443" },
});
const metadata = {
  item,
  title: "Fixture login",
  version: 1,
  websiteOrigins: [target.topOrigin],
  storeRevision: "fixture-link",
};
const review = decodeBrowserCredentialResult({
  kind: "browser-credential-review",
  reviewId: id(4),
  metadata,
  target,
  expiresAt: "2026-11-03T10:03:00.000Z",
});
const grant = decodeBrowserCredentialGrant({
  kind: "browser-credential-grant",
  grantId: id(5),
  hostSessionId: id(6),
  metadata,
  target,
  scope: { kind: "project", projectId: target.projectId },
  createdAt: "2026-11-03T10:00:00.000Z",
  expiresAt: "2026-11-03T18:00:00.000Z",
});
afterEach(cleanup);

async function enterItem() {
  fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
  await waitFor(() => expect(screen.queryByText("Checking current login permissions…")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Type item IDs instead" }));
  fireEvent.change(screen.getByLabelText("1Password account ID"), {
    target: { value: item.accountId },
  });
  fireEvent.change(screen.getByLabelText("Vault ID"), { target: { value: item.vaultId } });
  fireEvent.change(screen.getByLabelText("Item ID"), { target: { value: item.itemId } });
}

describe("Browser selected-item consent", () => {
  it("reviews the exact form and SSO submission site before separate fill and submit approvals", async () => {
    const manageCredentialUse = vi.fn(async (command: BrowserCredentialCommand) =>
      decodeBrowserCredentialResult(
        command.kind === "prepare-browser-credential-fill"
          ? {
              kind: "browser-credential-fill-review",
              planId: id(8),
              grantId: grant.grantId,
              metadata,
              target,
              usernameLabel: "Email",
              passwordLabel: "Current password",
              submissionOrigin: "https://identity.example",
              expiresAt: "2026-11-03T10:03:00.000Z",
            }
          : command.kind === "confirm-browser-credential-fill"
            ? {
                kind: "browser-credential-fill-outcome",
                planId: id(8),
                status: "filled",
                effect: "completed",
                message: "The selected fields were filled. Sign-in is not confirmed.",
              }
            : command.kind === "submit-browser-credential-fill"
              ? {
                  kind: "browser-credential-fill-outcome",
                  planId: id(8),
                  status: "authentication-required",
                  effect: "completed",
                  message: "Complete MFA or CAPTCHA in the page. Sign-in is not confirmed.",
                }
              : { kind: "browser-credential-grants", grants: [grant] },
      ),
    );
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse }}
        context={target}
        profile={target.profile}
        held
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    fireEvent.click(await screen.findByRole("button", { name: "Review login form" }));
    expect(await screen.findByText("Submit to: https://identity.example")).toBeTruthy();
    expect(screen.getByText(`Return site: ${target.topOrigin}`)).toBeTruthy();
    expect(
      manageCredentialUse.mock.calls.some(
        ([command]) => command.kind === "confirm-browser-credential-fill",
      ),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Fill selected fields" }));
    expect(
      await screen.findByText("The selected fields were filled. Sign-in is not confirmed."),
    ).toBeTruthy();
    expect(
      manageCredentialUse.mock.calls.some(
        ([command]) => command.kind === "submit-browser-credential-fill",
      ),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Submit sign-in form" }));
    expect(
      await screen.findByText("Complete MFA or CAPTCHA in the page. Sign-in is not confirmed."),
    ).toBeTruthy();
  });

  it("does not keep an earlier permission visible when reopening finds the store unlinked", async () => {
    let reads = 0;
    const manageCredentialUse = vi.fn(async (command: BrowserCredentialCommand) =>
      decodeBrowserCredentialResult(
        command.kind === "list-browser-credential-candidates"
          ? {
              kind: "browser-credential-candidates",
              topOrigin: target.topOrigin,
              candidates: [],
              truncated: false,
            }
          : ++reads === 1
            ? { kind: "browser-credential-grants", grants: [grant] }
            : {
                kind: "browser-credential-refused",
                reason: "not-linked",
                message: "Link the password manager again.",
              },
      ),
    );
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse }}
        context={target}
        profile={target.profile}
        held
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    expect(await screen.findByRole("button", { name: "Revoke permission" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    expect(await screen.findByText("Link the password manager again.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Revoke permission" })).toBeNull();
  });

  it("reviews the account, item, exact port and frame before sending explicit Project consent", async () => {
    const manageCredentialUse = vi.fn(async (command: BrowserCredentialCommand) =>
      command.kind === "review-browser-credential"
        ? review
        : decodeBrowserCredentialResult({
            kind: "browser-credential-grants",
            grants: command.kind === "allow-browser-credential" ? [grant] : [],
          }),
    );
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse }}
        context={target}
        profile={target.profile}
        held
        offersTypedIds
      />,
    );
    await enterItem();
    fireEvent.click(screen.getByRole("button", { name: "Review item" }));
    expect(await screen.findByText("Selected item: Fixture login")).toBeTruthy();
    expect(screen.getByText(`Exact site: ${target.topOrigin}`)).toBeTruthy();
    expect(screen.getByText("Top frame only. Iframes are not included.")).toBeTruthy();
    expect(
      manageCredentialUse.mock.calls.some(
        ([command]) => command.kind === "allow-browser-credential",
      ),
    ).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Allow selected item" }));
    expect(
      await screen.findByText(
        "Login permission recorded. It must be checked again before use. Review the login form to approve a fill.",
      ),
    ).toBeTruthy();
    expect(manageCredentialUse).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "allow-browser-credential",
        reviewId: id(4),
        scope: "project",
      }),
      expect.any(AbortSignal),
    );
  });

  it("keeps selected IDs after a locked-store refusal and sends no permission", async () => {
    const manageCredentialUse = vi.fn(async (command: BrowserCredentialCommand) =>
      decodeBrowserCredentialResult(
        command.kind === "review-browser-credential"
          ? {
              kind: "browser-credential-refused",
              reason: "locked",
              message: "Unlock the selected account, then retry.",
            }
          : { kind: "browser-credential-grants", grants: [] },
      ),
    );
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse }}
        context={target}
        profile={target.profile}
        held
        offersTypedIds
      />,
    );
    await enterItem();
    fireEvent.click(screen.getByRole("button", { name: "Review item" }));
    expect(await screen.findByText("Unlock the selected account, then retry.")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("1Password account ID").value).toBe(
      item.accountId,
    );
    expect(
      manageCredentialUse.mock.calls.some(
        ([command]) => command.kind === "allow-browser-credential",
      ),
    ).toBe(false);
  });

  it("lets the person revoke existing permission but holds new consent until the page is theirs", async () => {
    const manageCredentialUse = vi.fn(async (command: BrowserCredentialCommand) =>
      decodeBrowserCredentialResult({
        kind: "browser-credential-grants",
        grants: command.kind === "revoke-browser-credential" ? [] : [grant],
      }),
    );
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse }}
        context={target}
        profile={target.profile}
        held={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    fireEvent.click(await screen.findByRole("button", { name: "Revoke permission" }));
    expect(await screen.findByText("Login permission revoked.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Review item" }).disabled).toBe(
      true,
    );
    expect(manageCredentialUse).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "revoke-browser-credential", grantId: id(5) }),
      expect.any(AbortSignal),
    );
  });
});

const grantReads = (manage: { mock: { calls: ReadonlyArray<ReadonlyArray<unknown>> } }) =>
  manage.mock.calls.filter(
    ([command]) =>
      typeof command === "object" &&
      command !== null &&
      "kind" in command &&
      command.kind === "list-browser-credential-grants",
  ).length;

describe("choosing a saved login for the page's site", () => {
  const work = { ...item, accountId: "w".repeat(26), vaultId: "s".repeat(26) };
  const candidates = (truncated = false) =>
    decodeBrowserCredentialResult({
      kind: "browser-credential-candidates",
      topOrigin: target.topOrigin,
      candidates: [
        { item, accountName: "Personal", vaultName: "Private", title: "Fixture login" },
        { item: work, accountName: "Work", vaultName: "Shared", title: "Team login" },
      ],
      truncated,
    });
  const host = (listed = candidates()) =>
    vi.fn(async (command: BrowserCredentialCommand) =>
      command.kind === "list-browser-credential-candidates"
        ? listed
        : command.kind === "review-browser-credential"
          ? decodeBrowserCredentialResult({
              ...review,
              metadata: { ...metadata, item: work, title: "Team login" },
            })
          : decodeBrowserCredentialResult({
              kind: "browser-credential-grants",
              grants: command.kind === "allow-browser-credential" ? [grant] : [],
            }),
    );

  it("lists the saved logins for this site and reviews the chosen one by its names before Allow", async () => {
    const manageCredentialUse = host();
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse }}
        context={target}
        profile={target.profile}
        held
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    expect(await screen.findByText(`Saved logins for ${target.topOrigin}`)).toBeTruthy();
    expect(screen.queryByLabelText("1Password account ID")).toBeNull();
    fireEvent.click(await screen.findByRole("radio", { name: /Team login/ }));
    fireEvent.click(screen.getByRole("button", { name: "Review item" }));
    expect(await screen.findByText("Selected item: Team login")).toBeTruthy();
    expect(screen.getByText("Vault: Shared")).toBeTruthy();
    expect(screen.getByText("Account: Work")).toBeTruthy();
    expect(screen.getByText(`Exact site: ${target.topOrigin}`)).toBeTruthy();
    expect(screen.getByText("Profile: Project")).toBeTruthy();
    expect(
      screen.getByText("Ends eight hours after you allow it, or when Octant restarts."),
    ).toBeTruthy();
    expect(manageCredentialUse).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "review-browser-credential", item: work }),
      expect.any(AbortSignal),
    );
    expect(grantReads(manageCredentialUse)).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Allow selected item" }));
    await waitFor(() =>
      expect(manageCredentialUse).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "allow-browser-credential", reviewId: id(4) }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("says when more saved logins exist than it lists", async () => {
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse: host(candidates(true)) }}
        context={target}
        profile={target.profile}
        held
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    expect(
      await screen.findByText(
        "More saved logins exist for this site than are listed. Correct an item's saved websites in 1Password to narrow them.",
      ),
    ).toBeTruthy();
  });

  it("offers typed item IDs only at a window, and says why a paired browser has no list", async () => {
    const locked = decodeBrowserCredentialResult({
      kind: "browser-credential-refused",
      reason: "locked",
      message: "Unlock 1Password on this computer, then list saved logins again.",
    });
    const view = render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse: host(locked) }}
        context={target}
        profile={target.profile}
        held
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    expect(
      await screen.findByText("Unlock 1Password on this computer, then list saved logins again."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Type item IDs instead" })).toBeNull();
    view.unmount();
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse: host(locked) }}
        context={target}
        profile={target.profile}
        held
        offersTypedIds
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    fireEvent.click(await screen.findByRole("button", { name: "Type item IDs instead" }));
    expect(screen.getByLabelText("1Password account ID")).toBeTruthy();
  });
});

describe("Browser login permission asked from the more menu", () => {
  const listed = () =>
    vi.fn(async (_command: BrowserCredentialCommand) =>
      decodeBrowserCredentialResult({ kind: "browser-credential-grants", grants: [] }),
    );
  const control = (
    manageCredentialUse: ReturnType<typeof listed>,
    contextId: string,
    openRequest: number,
  ) => (
    <BrowserCredentialBindingControl
      key={contextId}
      client={{ manageCredentialUse }}
      context={{ ...target, contextId: contextId as typeof target.contextId }}
      held
      openRequest={openRequest}
      profile={target.profile}
    />
  );

  it("opens the review only when the person asks while it is mounted, never on a remount for a new context", async () => {
    const manageCredentialUse = listed();
    const view = render(control(manageCredentialUse, id(1), 0));
    expect(screen.queryByText("Browser login permission")).toBeNull();

    view.rerender(control(manageCredentialUse, id(1), 1));
    expect(await screen.findByText("Browser login permission")).toBeTruthy();
    await waitFor(() => expect(grantReads(manageCredentialUse)).toBe(1));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Browser login permission")).toBeNull());

    // A new page: the control remounts with the old request number still in hand.
    view.rerender(control(manageCredentialUse, id(9), 1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Browser login permission")).toBeNull();
    expect(grantReads(manageCredentialUse)).toBe(1);

    view.rerender(control(manageCredentialUse, id(9), 2));
    expect(await screen.findByText("Browser login permission")).toBeTruthy();
    expect(grantReads(manageCredentialUse)).toBe(2);
  });
});

describe("streamlined 1Password fill outside Strict", () => {
  const candidate = {
    item,
    accountName: "Personal",
    vaultName: "Work",
    title: "Staging",
  };

  it("reviews the form automatically for a single matching login and grants plus fills in one click", async () => {
    const manageCredentialUse = vi.fn(async (command: BrowserCredentialCommand) =>
      decodeBrowserCredentialResult(
        command.kind === "list-browser-credential-candidates"
          ? {
              kind: "browser-credential-candidates",
              topOrigin: target.topOrigin,
              candidates: [candidate],
              truncated: false,
              streamlinedFill: true,
            }
          : command.kind === "review-browser-credential-fill"
            ? {
                kind: "browser-credential-fill-review",
                planId: id(30),
                metadata,
                target,
                usernameLabel: "Email",
                passwordLabel: "Password",
                submissionOrigin: target.topOrigin,
                expiresAt: "2026-11-03T10:03:00.000Z",
              }
            : command.kind === "allow-and-fill-browser-credential"
              ? {
                  kind: "browser-credential-fill-outcome",
                  planId: id(30),
                  status: "filled",
                  effect: "completed",
                  message: "The selected fields were filled.",
                }
              : { kind: "browser-credential-grants", grants: [] },
      ),
    );
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse }}
        context={target}
        profile={target.profile}
        held
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    expect(await screen.findByText("Fields: Email and Password")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fill login" }));
    expect(await screen.findByText("The selected fields were filled.")).toBeTruthy();
    expect(manageCredentialUse).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "allow-and-fill-browser-credential",
        scope: "task",
      }),
      expect.any(AbortSignal),
    );
    expect(screen.getByRole("button", { name: "Submit sign-in form" })).toBeTruthy();
  });

  it("drops out of streamlined mode cleanly when Strict turns on mid-flow", async () => {
    const manageCredentialUse = vi.fn(async (command: BrowserCredentialCommand) =>
      decodeBrowserCredentialResult(
        command.kind === "list-browser-credential-candidates"
          ? {
              kind: "browser-credential-candidates",
              topOrigin: target.topOrigin,
              candidates: [candidate],
              truncated: false,
              streamlinedFill: true,
            }
          : command.kind === "review-browser-credential-fill"
            ? {
                kind: "browser-credential-fill-review",
                planId: id(30),
                metadata,
                target,
                usernameLabel: "Email",
                passwordLabel: "Password",
                submissionOrigin: target.topOrigin,
                expiresAt: "2026-11-03T10:03:00.000Z",
              }
            : command.kind === "allow-and-fill-browser-credential"
              ? {
                  kind: "browser-credential-refused",
                  reason: "unsupported",
                  message: "Strict requires separate item permission and form review.",
                }
              : command.kind === "review-browser-credential"
                ? review
                : { kind: "browser-credential-grants", grants: [] },
      ),
    );
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse }}
        context={target}
        profile={target.profile}
        held
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    expect(await screen.findByText("Fields: Email and Password")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fill login" }));
    expect(
      await screen.findByText("Strict requires separate item permission and form review."),
    ).toBeTruthy();
    // Stale Fill login UI is gone and Strict's Review item button is available instead.
    expect(screen.queryByRole("button", { name: "Fill login" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review item" }));
    expect(await screen.findByRole("button", { name: "Allow selected item" })).toBeTruthy();
  });

  it("offers Allow without filling when no unambiguous password form is visible yet", async () => {
    const manageCredentialUse = vi.fn(async (command: BrowserCredentialCommand) =>
      decodeBrowserCredentialResult(
        command.kind === "list-browser-credential-candidates"
          ? {
              kind: "browser-credential-candidates",
              topOrigin: target.topOrigin,
              candidates: [candidate],
              truncated: false,
              streamlinedFill: true,
            }
          : command.kind === "review-browser-credential-fill"
            ? review
            : { kind: "browser-credential-grants", grants: [] },
      ),
    );
    render(
      <BrowserCredentialBindingControl
        client={{ manageCredentialUse }}
        context={target}
        profile={target.profile}
        held
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Login permission" }));
    expect(await screen.findByRole("button", { name: "Allow without filling" })).toBeTruthy();
  });
});
