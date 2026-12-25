import { decodeProjectId } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectGithubLogin } from "./ProjectGithubLogin";
import { writeHideAccountIdentities } from "../privacy/hideAccountIdentities";

const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");
const login = { host: "github.com", login: "work" };

describe("Project GitHub login", () => {
  it("preselects the first reachable login and waits for the person's choice", async () => {
    const choose = vi.fn(async () => true);
    const user = userEvent.setup();
    render(
      <ProjectGithubLogin
        projectId={projectId}
        saved={undefined}
        disabled={false}
        read={async () => ({ profiles: [login], status: "ready" })}
        choose={choose}
      />,
    );
    expect(await screen.findByText("@work")).toBeVisible();
    expect(choose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Use login" }));
    expect(choose).toHaveBeenCalledWith(projectId, login);
  });
  it("shows a masked signed-out login without silently choosing another account and lets the person clear it", async () => {
    writeHideAccountIdentities(true);
    try {
      const choose = vi.fn(async () => true);
      const user = userEvent.setup();
      const { container } = render(
        <ProjectGithubLogin
          projectId={projectId}
          saved={login}
          disabled={false}
          read={async () => ({ profiles: [{ ...login, login: "personal" }], status: "signed-out" })}
          choose={choose}
        />,
      );
      expect(await screen.findByText(/saved login is signed out/)).toBeVisible();
      expect(container.innerHTML).not.toMatch(/@work|personal/);
      expect(screen.getByRole("button", { name: "Use login" })).toBeDisabled();
      await user.click(screen.getByRole("button", { name: "Use CLI default" }));
      expect(choose).toHaveBeenCalledWith(projectId, null);
    } finally {
      writeHideAccountIdentities(false);
    }
  });
});
