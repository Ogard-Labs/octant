import type { GithubClient } from "@octant/client-runtime/github-client";
import { decodeProjectId } from "@octant/contracts/projects";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { HomeSectionsView } from "../home/sections/HomeSectionsView";
import { homeSources, NOW } from "../home/sections/HomeSectionsView.test-fixtures";
import { useHomeIssues, type HomePageContainerProps, type HomePageRows } from "./HomePageContainer";

/** New issues on a Home of its own, read from what the window hands the page. */
function NewIssues(props: {
  readonly rows: HomePageRows;
  readonly onStartThread: HomePageContainerProps["onStartThread"];
}) {
  const issues = useHomeIssues(props.rows, props.onStartThread);
  return (
    <HomeSectionsView
      counts={{ needYou: 0, working: 0, finished: 0 }}
      generation={0}
      onRefresh={vi.fn()}
      sections={[{ id: "new-issues", column: "main" }]}
      sources={homeSources(issues === undefined ? {} : { issues })}
    />
  );
}

function githubIssues(): GithubClient {
  return {
    readCatalogue: vi.fn(async (request: { readonly kind: string }) => {
      if (request.kind === "recent-repositories") {
        return { kind: "recent-repositories", rows: [{ owner: "octant", name: "octant" }] };
      }
      return {
        kind: "issues",
        page: {
          rows: [
            {
              number: 42,
              title: "Fix the flaky login test",
              state: "open",
              author: "ada",
              createdAt: new Date(NOW - 60_000).toISOString(),
              updatedAt: new Date(NOW - 60_000).toISOString(),
              url: "https://github.com/octant/octant/issues/42",
            },
          ],
          hasNextPage: false,
          freshness: { status: "fresh" },
        },
      };
    }),
  } as unknown as GithubClient;
}

describe("Home's issue rows", () => {
  it("keeps a failed issue read distinct from an empty list", async () => {
    render(
      <NewIssues
        onStartThread={vi.fn()}
        rows={{ loadOpenLinearIssues: vi.fn().mockRejectedValue(new Error("offline")) }}
      />,
    );
    expect(await screen.findByText("Octant could not read new issues.")).toBeVisible();
    expect(screen.queryByText("No new issues.")).toBeNull();
  });

  it("hand an open issue to New thread, issue and all", async () => {
    const user = userEvent.setup();
    const onStartThread = vi.fn();
    render(
      <NewIssues
        onStartThread={onStartThread}
        rows={{
          githubClient: githubIssues(),
          loadOpenLinearIssues: vi.fn().mockRejectedValue(new Error("offline")),
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /Fix the flaky login test/ }));

    expect(onStartThread).toHaveBeenCalledWith({
      kind: "issue",
      issue: expect.objectContaining({
        owner: "octant",
        name: "octant",
        number: 42,
        title: "Fix the flaky login test",
      }),
    });
  });

  it("hand a Linear issue to New thread with the Project its team is bound to", async () => {
    const user = userEvent.setup();
    const onStartThread = vi.fn();
    const projectId = decodeProjectId("00000000-0000-4000-8000-0000000000a1");
    render(
      <NewIssues
        onStartThread={onStartThread}
        rows={{
          loadOpenLinearIssues: async () => ({
            rows: [
              {
                id: "issue-1",
                identifier: "ENG-7",
                title: "Draw the board",
                url: "https://linear.app/team/issue/ENG-7",
                state: { name: "Todo", type: "unstarted" },
                teamId: "team-1",
                teamKey: "ENG",
              },
            ] as never,
          }),
          checkoutProjects: [
            {
              id: projectId,
              type: "code",
              name: "Octant",
              lifecycle: "active",
              linearTarget: { teamId: "team-1", teamKey: "ENG", teamName: "Engineering" },
            } as never,
          ],
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /Draw the board/ }));

    expect(onStartThread).toHaveBeenCalledWith({
      kind: "prompt",
      prompt: "Work on ENG-7: Draw the board",
      createFrom: { kind: "linear", request: { id: "issue-1" }, label: "ENG-7" },
      projectId,
    });
  });
});
