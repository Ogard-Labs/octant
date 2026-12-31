import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThreadComposer } from "../composer/ThreadComposer";
import { ServerThreadPlace } from "./ServerThreadPlace";

/** The place where it stands: in a thread's message box, whose plus holds its actions. */
function box(place: Parameters<typeof ServerThreadPlace>[0]) {
  return (
    <ThreadComposer
      context={<ServerThreadPlace {...place} />}
      input={<textarea aria-label="Message" className="composer-input" />}
      presentation="follow-up"
      row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
    />
  );
}

describe("ServerThreadPlace", () => {
  it("names where a server Project's thread runs, with its Git and its pull request in the plus menu", async () => {
    const user = userEvent.setup();
    const openGit = vi.fn();
    const createPullRequest = vi.fn();
    render(
      box({
        location: "devbox:/home/build/service",
        onCreatePullRequest: createPullRequest,
        onOpenGit: openGit,
      }),
    );
    expect(
      screen.getByRole("img", { name: "On a server: devbox:/home/build/service" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Git on the server" }));
    expect(openGit).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Create pull request" }));
    expect(createPullRequest).toHaveBeenCalledOnce();
  });

  it("offers no Git and no pull request the thread cannot have", () => {
    render(box({ location: "devbox:/home/build/service" }));
    expect(screen.queryByRole("button", { name: "Thread actions" })).not.toBeInTheDocument();
  });
});
