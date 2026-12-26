import { decodeProjectSummary, type ProjectSummary } from "@octant/contracts/projects";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectAccessLimitSection } from "./ProjectAccessLimitSection";

type BoundSummary = Extract<ProjectSummary, { readonly type: "code" | "work" }>;

function project(extra: object = {}): BoundSummary {
  const summary = decodeProjectSummary({
    id: "80000000-0000-4000-8000-000000000001",
    type: "work",
    name: "Notes",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 3,
    createdAt: "2026-10-27T10:00:00.000Z",
    updatedAt: "2026-10-27T10:00:00.000Z",
    binding: { canonicalRoot: "/repositories/notes" },
    bindingRevisionId: "80000000-0000-4000-8000-000000000002",
    ...extra,
  });
  if (summary.type === "chat") throw new Error("Expected a bound Project.");
  return summary;
}

const choice = () => screen.getByRole("combobox", { name: "Highest access for this Project" });

afterEach(cleanup);

describe("a Project's highest access", () => {
  it("starts with no limit, offers three steps and says what happens to threads above one", async () => {
    const onChange = vi.fn(async () => true);
    render(<ProjectAccessLimitSection onChange={onChange} project={project()} />);
    expect(choice()).toHaveTextContent("Any level");
    expect(choice()).toHaveAccessibleDescription(/Threads above it move to Ask first/);

    await userEvent.click(choice());
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Any level",
      "Auto or Accept edits",
      "Ask first",
    ]);
    await userEvent.click(screen.getByRole("option", { name: "Ask first" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("ask-first");
  });

  it("lifts a limit, and waits for one change before it takes the next", async () => {
    const saved = Promise.withResolvers<boolean>();
    const onChange = vi.fn(() => saved.promise);
    render(
      <ProjectAccessLimitSection
        onChange={onChange}
        project={project({ accessLimit: "no-full-access" })}
      />,
    );
    expect(choice()).toHaveTextContent("Auto or Accept edits");
    await userEvent.click(choice());
    await userEvent.click(await screen.findByRole("option", { name: "Any level" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(choice()).toBeDisabled();
    saved.resolve(true);
    await vi.waitFor(() => expect(choice()).toBeEnabled());
  });
});
