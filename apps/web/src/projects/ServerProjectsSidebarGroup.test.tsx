import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectId } from "@octant/contracts/projects";
import { ServerProjectsSidebarGroup } from "./ServerProjectsSidebarGroup";

const serviceId = "77777777-7777-4777-8777-777777777777" as ProjectId;

describe("ServerProjectsSidebarGroup", () => {
  beforeEach(() => localStorage.clear());

  const service = {
    projectId: serviceId,
    name: "Service",
    location: "devbox:/home/build/service",
  } as const;
  const login = {
    threadId: "10000000-0000-4000-8000-000000000001",
    title: "Fix the login flow",
    projectId: String(serviceId),
  };

  it("lists a Project on a server with where it is and its threads, and opens a new thread in it", async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn();
    const onSelectThread = vi.fn();
    render(
      <ServerProjectsSidebarGroup
        onOpenProject={onOpenProject}
        onSelectThread={onSelectThread}
        projects={[service]}
        threads={[
          login,
          {
            threadId: "10000000-0000-4000-8000-000000000002",
            title: "A local thread",
            projectId: "20000000-0000-4000-8000-000000000001",
          },
        ]}
      />,
    );

    const group = screen.getByRole("region", { name: "On your servers" });
    expect(
      within(group).getByRole("button", {
        name: "Collapse Service on devbox:/home/build/service",
      }),
    ).toHaveTextContent("devbox:/home/build/service");
    expect(within(group).queryByText("A local thread")).toBeNull();

    await user.click(within(group).getByRole("button", { name: "New thread in Service" }));
    expect(onOpenProject).toHaveBeenCalledWith(serviceId);
    await user.click(within(group).getByText("Fix the login flow"));
    expect(onSelectThread).toHaveBeenCalledWith("10000000-0000-4000-8000-000000000001");
  });

  it("leaves the Project conversation out of a server Project's thread count", () => {
    const { container } = render(
      <ServerProjectsSidebarGroup
        onOpenProject={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[service]}
        threads={[
          login,
          {
            threadId: "10000000-0000-4000-8000-000000000009",
            title: "Service",
            projectId: String(serviceId),
            coordinator: true,
            projectConversation: true,
            projectConversationUsed: true,
          },
        ]}
      />,
    );
    expect(container.querySelector(".sidebar-fold__count")).toHaveTextContent(/^1$/);
  });

  it("folds a server Project's threads, says what waits in it, keeps the open one, and stays folded on the next start", async () => {
    const user = userEvent.setup();
    const group = (activeThreadId?: string) => (
      <ServerProjectsSidebarGroup
        {...(activeThreadId === undefined ? {} : { activeThreadId })}
        onOpenProject={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[service]}
        threads={[
          login,
          {
            threadId: "10000000-0000-4000-8000-000000000003",
            title: "Rotate the keys",
            projectId: String(serviceId),
            activity: "attention",
            awaitingKind: "approval",
          },
        ]}
      />
    );
    const { rerender, unmount } = render(group());
    await user.click(screen.getByRole("button", { name: /^Collapse Service/ }));
    const row = screen.getByRole("button", { name: /^Expand Service/ });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(row).toHaveTextContent("2");
    expect(screen.queryByText("Fix the login flow")).toBeNull();
    expect(screen.getByRole("img", { name: "Service: Needs you" })).toBeVisible();

    rerender(group(login.threadId));
    expect(screen.getByText("Fix the login flow")).toBeVisible();
    expect(screen.queryByText("Rotate the keys")).toBeNull();

    unmount();
    render(group());
    expect(screen.getByRole("button", { name: /^Expand Service/ })).toBeVisible();
  });

  it("opens a new thread from the whole row of a server Project with none", async () => {
    const onOpenProject = vi.fn();
    render(
      <ServerProjectsSidebarGroup
        onOpenProject={onOpenProject}
        onSelectThread={vi.fn()}
        projects={[service]}
        threads={[]}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: "Service on devbox:/home/build/service. New thread",
      }),
    );
    expect(onOpenProject).toHaveBeenCalledWith(serviceId);
  });

  it("shows nothing when no Project is bound on a server", () => {
    const { container } = render(
      <ServerProjectsSidebarGroup
        onOpenProject={vi.fn()}
        onSelectThread={vi.fn()}
        projects={[]}
        threads={[]}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
