import { decodeThreadTouchedIssues, type ThreadLinkedIssue } from "@octant/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TrackerReferenceProvider } from "../tracker/TrackerReferenceContext";
import type { TrackerReferenceResolvePorts } from "../tracker/trackerReferenceResolve";
import { EnvironmentThreadIssues } from "./EnvironmentThreadIssues";

const issues = decodeThreadTouchedIssues({
  items: [
    {
      forge: "linear",
      identifier: "ENG-991",
      url: "https://linear.app/ogard/issue/ENG-991/hover-card",
      title: "Hover card",
      state: "In Progress",
      observedAt: "2026-11-24T09:00:00.000Z",
    },
    {
      forge: "linear",
      identifier: "ENG-12",
      title: "No address given",
      observedAt: "2026-11-24T08:30:00.000Z",
    },
    {
      forge: "github",
      owner: "acme",
      repository: "site",
      number: 3,
      title: "Docs are stale",
      state: "closed",
      observedAt: "2026-11-24T08:00:00.000Z",
    },
  ],
  hiddenCount: 0,
});

/** The state, reference and place read together under an issue's title. */
function meta(text: string): HTMLElement {
  return screen.getByText(
    (_, element) =>
      element?.classList.contains("environment-thread-pr__meta") === true &&
      element.textContent === text,
  );
}

function linked(...entries: ReadonlyArray<ThreadLinkedIssue["issue"]>) {
  return entries.map((issue) => ({
    issue,
    source: "person",
    linkedAt: "2026-11-24T07:00:00.000Z",
  })) as unknown as ReadonlyArray<ThreadLinkedIssue>;
}

const linear = (identifier: string) =>
  ({ forge: "linear", identifier, issueId: identifier }) as unknown as ThreadLinkedIssue["issue"];
const github = (number: number, host?: string) =>
  ({
    forge: "github",
    owner: "acme",
    repository: "site",
    number,
    ...(host === undefined ? {} : { host }),
  }) as unknown as ThreadLinkedIssue["issue"];

const ports: TrackerReferenceResolvePorts = {
  linear: {
    available: true,
    getIssue: async (key) => ({
      kind: "resolved",
      title: `Title of ${key}`,
      url: `https://linear.app/ogard/issue/${key}`,
      state: "open",
      issueState: "open",
      stateName: "In Review",
    }),
  },
  github: {
    available: true,
    readIssue: async ({ number }) => ({
      kind: "resolved",
      title: `Issue ${String(number)}`,
      url: `https://github.com/acme/site/issues/${String(number)}`,
      state: "closed",
      issueState: number === 3 ? "completed" : "not-planned",
    }),
  },
};

describe("EnvironmentThreadIssues", () => {
  it("lists every issue a thread touched in its Environment tool and opens each one's page", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<EnvironmentThreadIssues issues={issues} onOpen={onOpen} />);

    expect(screen.getByRole("group", { name: "Issues" })).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(meta("In Progress · ENG-991")).toBeVisible();
    expect(screen.getByText("In Progress")).toHaveAttribute("data-forge-state", "open");
    expect(meta("ENG-12")).toBeVisible();
    expect(meta("Closed · #3 · site")).toBeVisible();
    expect(screen.getByText("Closed")).toHaveAttribute("data-forge-state", "closed");

    await user.click(
      screen.getByRole("button", { name: "Linear issue ENG-991, Hover card, In Progress" }),
    );
    expect(onOpen).toHaveBeenCalledWith("https://linear.app/ogard/issue/ENG-991/hover-card");

    await user.click(
      screen.getByRole("button", { name: "GitHub issue #3, Docs are stale, acme/site, Closed" }),
    );
    expect(onOpen).toHaveBeenLastCalledWith("https://github.com/acme/site/issues/3");

    // A Linear issue whose call gave no address is a fact, not a dead link.
    expect(
      screen.getByRole("group", { name: "Linear issue ENG-12, No address given" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /ENG-12/ })).toBeNull();
  });

  it("lists the linked issues first with the title and state their trackers give", async () => {
    render(
      <TrackerReferenceProvider ports={ports}>
        <EnvironmentThreadIssues
          issues={issues}
          linkedIssues={linked(linear("OCT-7"), github(3), github(9))}
          onOpen={vi.fn()}
        />
      </TrackerReferenceProvider>,
    );
    await screen.findByText("Title of OCT-7");
    expect(meta("In Review · OCT-7 · Linked")).toBeVisible();
    // Linked and written to is one row, and the tracker's word is the newer one.
    expect(meta("Closed · #3 · site · Linked")).toBeVisible();
    expect(screen.queryByText("Docs are stale")).toBeNull();
    expect(meta("Not planned · #9 · site · Linked")).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    // GitHub's own colours: finished purple, given up grey.
    const states = [...document.querySelectorAll(".environment-thread-pr__state")].map((mark) =>
      mark.getAttribute("data-forge-state"),
    );
    expect(states).toEqual(["open", "completed", "not-planned", "open", "unknown"]);
    expect(
      screen.getByRole("button", {
        name: "Linear issue OCT-7, Title of OCT-7, In Review, linked to this thread",
      }),
    ).toBeVisible();
  });

  it("names a linked issue by its reference where no tracker answers, and never asks github.com for another host's", async () => {
    const user = userEvent.setup();
    const onManageLinked = vi.fn();
    const readIssue = vi.fn(ports.github!.readIssue);
    render(
      <TrackerReferenceProvider ports={{ github: { available: true, readIssue } }}>
        <EnvironmentThreadIssues
          linkedIssues={linked(linear("OCT-7"), github(9, "github.acme.example"))}
          onManageLinked={onManageLinked}
          onOpen={vi.fn()}
        />
      </TrackerReferenceProvider>,
    );
    expect(
      screen.getByRole("group", { name: "Linear issue OCT-7, linked to this thread" }),
    ).toHaveTextContent("OCT-7");
    expect(
      screen.getByRole("button", { name: "GitHub issue #9, acme/site, linked to this thread" }),
    ).toBeVisible();
    expect(readIssue).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "More for Linear issue OCT-7" }));
    await user.click(await screen.findByRole("menuitem", { name: "Linked issues…" }));
    expect(onManageLinked).toHaveBeenCalledOnce();
  });

  it("reads a linked issue again once a tool call wrote to it", async () => {
    let stateName = "In Progress";
    const getIssue = vi.fn(async () => ({
      kind: "resolved" as const,
      title: "Hover card",
      url: "https://linear.app/ogard/issue/ENG-991",
      state: "open" as const,
      issueState: "open" as const,
      stateName,
    }));
    const links = linked(linear("ENG-991"));
    const livePorts = { linear: { available: true, getIssue } };
    const list = (written: string) => (
      <TrackerReferenceProvider ports={livePorts}>
        <EnvironmentThreadIssues
          issues={decodeThreadTouchedIssues({
            items: [{ ...issues.items[0], observedAt: written }],
            hiddenCount: 0,
          })}
          linkedIssues={links}
        />
      </TrackerReferenceProvider>
    );
    const { rerender } = render(list("2026-11-24T09:00:00.000Z"));
    await waitFor(() => expect(getIssue).toHaveBeenCalledTimes(1));
    stateName = "In Review";
    rerender(list("2026-11-24T10:00:00.000Z"));
    await waitFor(() => expect(meta("In Review · ENG-991 · Linked")).toBeVisible());
    expect(getIssue).toHaveBeenCalledTimes(2);
  });

  it("asks once for a linked issue while each streamed event hands over a new list of the same links", async () => {
    const answer = Promise.withResolvers<void>();
    const getIssue = vi.fn(async (key: string) => {
      await answer.promise;
      return {
        kind: "resolved" as const,
        title: `Title of ${key}`,
        url: `https://linear.app/ogard/issue/${key}`,
        state: "open" as const,
      };
    });
    const asking: TrackerReferenceResolvePorts = { linear: { available: true, getIssue } };
    const view = () => (
      <TrackerReferenceProvider ports={asking}>
        <EnvironmentThreadIssues linkedIssues={linked(linear("ENG-7"))} />
      </TrackerReferenceProvider>
    );
    const { rerender } = render(view());
    await waitFor(() => expect(getIssue).toHaveBeenCalled());
    rerender(view());
    rerender(view());
    answer.resolve();
    expect(await screen.findByText("Title of ENG-7")).toBeVisible();
    expect(getIssue).toHaveBeenCalledTimes(1);
  });

  it("draws nothing for a thread that touched no issues", () => {
    const { container } = render(
      <EnvironmentThreadIssues issues={{ items: [], hiddenCount: 0 }} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
