import { decodePaneId } from "@octant/contracts/shell";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { CodeCheckoutBar } from "./CodeCheckoutBar";
import { CodeCheckoutProvider, type CodeCheckoutFacts } from "../environment/CodeCheckoutContext";
import { PaneDockToolsContext, type PaneDockTools } from "../shell/PaneDockTools";

const PANE_ID = decodePaneId("10000000-0000-4000-8000-000000000002");

function facts(overrides: Partial<CodeCheckoutFacts> = {}): CodeCheckoutFacts {
  return {
    status: "ready",
    projectId: "10000000-0000-4000-8000-000000000001",
    projectName: "octant",
    repositoryRoot: "/Users/example/Dev/Repos/octant",
    worktreeRoot: "/Users/example/Dev/Repos/octant",
    branch: { kind: "named", name: "fix/shell-polish" },
    changes: "dirty",
    observedAt: "2026-09-05T00:00:00.000Z",
    ...overrides,
  } as CodeCheckoutFacts;
}

/** A thread's pane whose window can show Environment, drawn once it is asked for. */
function withEnvironment(onPress: PaneDockTools["onPress"], children: ReactNode) {
  const tools: PaneDockTools = {
    model: {
      buttons: [],
      more: [],
      environment: {
        id: "environment",
        label: "Environment",
        pressed: false,
        open: false,
        press: { kind: "open" },
        tabIds: [],
        menu: [],
      },
    },
    activePaneId: PANE_ID,
    sidePanelShown: false,
    onPress,
    onMenuAction: vi.fn(),
    onTogglePanel: vi.fn(),
  };
  return <PaneDockToolsContext.Provider value={tools}>{children}</PaneDockToolsContext.Provider>;
}

describe("CodeCheckoutBar", () => {
  it("says nothing until the host has read the checkout", () => {
    const { container } = render(<CodeCheckoutBar onCreatePullRequest={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("names the branch, and its press shows Environment with the keyboard on its Git", async () => {
    const group = document.createElement("div");
    group.dataset["environmentGroup"] = "branch";
    group.appendChild(document.createElement("button")).textContent = "Switch branch";
    const onPress = vi.fn(() => void document.body.appendChild(group));
    render(
      withEnvironment(
        onPress,
        <CodeCheckoutProvider observation={facts()}>
          <CodeCheckoutBar />
        </CodeCheckoutProvider>,
      ),
    );
    const place = screen.getByRole("button", {
      name: "Branch fix/shell-polish, show in Environment",
    });
    expect(place).toHaveTextContent("fix/shell-polish");

    await userEvent.click(place);
    // As from a pane at rest: it shows the panel and never closes one that is open.
    expect(onPress).toHaveBeenCalledWith(PANE_ID, "environment", place, true);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Switch branch" })).toHaveFocus(),
    );
    group.remove();
  });

  it("tells a worktree from the Project's own folder, and names where it is", () => {
    render(
      <CodeCheckoutProvider
        observation={facts({ worktreeRoot: "/Users/example/.octant/worktrees/shell-polish" })}
      >
        <CodeCheckoutBar />
      </CodeCheckoutProvider>,
    );
    expect(
      screen.getByRole("img", { name: "Worktree on branch fix/shell-polish" }),
    ).toHaveAttribute("title", "/Users/example/.octant/worktrees/shell-polish");
  });

  it("names a detached checkout by its commit", () => {
    render(
      <CodeCheckoutProvider
        observation={facts({
          branch: { kind: "detached", oid: "0123456789abcdef0123456789abcdef01234567" },
        } as Partial<CodeCheckoutFacts>)}
      >
        <CodeCheckoutBar />
      </CodeCheckoutProvider>,
    );
    expect(screen.getByText("Detached 0123456")).toBeVisible();
  });

  it("is plain text where the thread has no Environment to show", () => {
    render(
      <CodeCheckoutProvider observation={facts()}>
        <CodeCheckoutBar />
      </CodeCheckoutProvider>,
    );
    expect(screen.getByRole("img", { name: "Branch fix/shell-polish" })).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("names where a server Project's thread runs instead of a branch, with its Git and its pull request", async () => {
    const user = userEvent.setup();
    const openGit = vi.fn();
    const createPullRequest = vi.fn();
    render(
      <CodeCheckoutProvider observation={facts()}>
        <CodeCheckoutBar
          onCreatePullRequest={createPullRequest}
          onOpenServerGit={openGit}
          serverLocation="devbox:/home/build/service"
        />
      </CodeCheckoutProvider>,
    );
    expect(screen.getByText("devbox:/home/build/service")).toBeVisible();
    expect(screen.queryByText("fix/shell-polish")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Git" }));
    expect(openGit).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Create pull request" }));
    expect(createPullRequest).toHaveBeenCalledOnce();
  });

  it("offers a server thread no Git and no pull request it cannot have", () => {
    render(<CodeCheckoutBar serverLocation="devbox:/home/build/service" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
