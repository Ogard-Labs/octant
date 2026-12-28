import { decodeProjectSummary } from "@octant/contracts/projects";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  GuardrailDefaultsContext,
  guardrailDefaultsOf,
  ThreadGuardrailLevel,
} from "./GuardrailLevelIndicator";

const PROJECT = "80000000-0000-4000-8000-000000000001";

function workProject(extra: object = {}) {
  return decodeProjectSummary({
    id: PROJECT,
    type: "work",
    name: "Notes",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: "2026-10-27T10:00:00.000Z",
    updatedAt: "2026-10-27T10:00:00.000Z",
    binding: { canonicalRoot: "/notes" },
    bindingRevisionId: "80000000-0000-4000-8000-000000000002",
    ...extra,
  });
}

afterEach(cleanup);

function renderLevel(
  mode: "auto" | "ask-first" | "full-access",
  defaults: ReturnType<typeof guardrailDefaultsOf> | undefined,
) {
  render(
    <GuardrailDefaultsContext.Provider value={defaults}>
      <ThreadGuardrailLevel autoSupported mode={mode} projectId={PROJECT} surface="work" />
    </GuardrailDefaultsContext.Provider>,
  );
}

describe("thread guardrail level", () => {
  it("names the level and says it comes from the Project when the Project sets it", () => {
    renderLevel(
      "auto",
      guardrailDefaultsOf({
        checkoutSettings: { defaultExecutionPolicy: "approval-gated" },
        folderSettings: { defaultAccess: "ask-first" },
        projects: [workProject({ defaultPermissionMode: "auto" })],
      }),
    );
    expect(screen.getByText("Auto")).toBeVisible();
    expect(screen.getByText(/Set by this Project/)).toBeVisible();
  });

  it("says a level comes from the Project when its highest level holds the person's default", () => {
    const defaults = (accessLimit: "no-full-access" | "ask-first") =>
      guardrailDefaultsOf({
        checkoutSettings: { defaultExecutionPolicy: "approval-gated" },
        folderSettings: { defaultAccess: "auto" },
        projects: [workProject({ accessLimit })],
      });
    renderLevel("ask-first", defaults("ask-first"));
    expect(screen.getByText(/Set by this Project/)).toBeVisible();
    cleanup();
    // A default the Project allows is still the person's.
    renderLevel("auto", defaults("no-full-access"));
    expect(screen.getByText(/Set by your default/)).toBeVisible();
  });

  it("says the level is the person's default when no Project sets one", () => {
    renderLevel(
      "auto",
      guardrailDefaultsOf({
        checkoutSettings: { defaultExecutionPolicy: "approval-gated" },
        folderSettings: { defaultAccess: "auto" },
        projects: [workProject()],
      }),
    );
    expect(screen.getByText(/Set by your default/)).toBeVisible();
  });

  it("says the thread set its own level when it differs from the defaults", () => {
    renderLevel(
      "full-access",
      guardrailDefaultsOf({
        checkoutSettings: { defaultExecutionPolicy: "approval-gated" },
        folderSettings: { defaultAccess: "ask-first" },
        projects: [workProject()],
      }),
    );
    expect(screen.getByText("Full access")).toBeVisible();
    expect(screen.getByText(/Set by this thread/)).toBeVisible();
  });

  it("names Ask first for a thread stored at Auto when no reviewer can run", () => {
    render(
      <ThreadGuardrailLevel autoSupported={false} mode="auto" projectId={PROJECT} surface="code" />,
    );
    expect(screen.getByText("Ask first")).toBeVisible();
    expect(screen.queryByText("Auto")).toBeNull();
  });

  it("names only the level where the defaults are unknown", () => {
    renderLevel("ask-first", undefined);
    expect(screen.getByText("Ask first")).toBeVisible();
    expect(screen.queryByText(/set by/)).toBeNull();
  });
});
