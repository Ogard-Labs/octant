import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ProjectSpendCeilingSection } from "./ProjectSpendCeilingSection";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";

describe("ProjectSpendCeilingSection", () => {
  it("keeps a masked money draft out of Project submissions until the amount is visible again", async () => {
    const user = userEvent.setup();
    const snapshot = vi.fn().mockResolvedValue({});
    const execute = vi.fn().mockResolvedValue({ kind: "set" });
    const client = { snapshot, execute };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ProjectSpendCeilingSection
          client={client}
          inSettings
          projectId="00000000-0000-4000-8000-000000000201"
        />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    const money = screen.getByLabelText("Project money ceiling in US dollars");
    await user.type(money, "$372.15");
    rerender(pane(true));
    expect(money).toHaveAttribute("readonly");
    expect(money).toHaveValue("••••");
    expect(document.body.innerHTML).not.toContain("372.15");
    await user.type(screen.getByLabelText("Project turn ceiling"), "16{Enter}");
    const set = screen.getByRole("button", { name: "Set Project ceiling" });
    expect(set).toBeDisabled();
    expect(screen.getByText(/hidden dollar amount/)).toBeVisible();
    fireEvent.submit(set.closest("form")!);
    expect(execute).not.toHaveBeenCalled();
    expect(snapshot).toHaveBeenCalledOnce();

    rerender(pane(false));
    expect(money).toHaveValue("$372.15");
    expect(screen.queryByText(/hidden dollar amount/)).toBeNull();
    expect(money).not.toHaveAttribute("readonly");
    await user.click(set);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "set-spend-ceiling",
        policy: { turnBudget: 16, costBudgetUsdCents: 372_15 },
      }),
    );
  });

  it("masks Project amounts and refusals while allowing a turn raise without changing money", async () => {
    const snapshot = vi.fn().mockResolvedValue({
      project: { version: 4, policy: { turnBudget: 40, costBudgetUsdCents: 27_65 } },
      projectRemaining: {
        window: { kind: "calendar", period: "week", timeZone: "UTC" },
        ceilingTurns: 40,
        remainingTurns: 32,
        ceilingUsdCents: 27_65,
        remainingUsdCents: 11_87,
      },
      refusal: { dimension: "monetary", message: "This request needs $36.78. Open Usage." },
    });
    const execute = vi.fn().mockResolvedValue({
      kind: "refused",
      refusal: { message: "The budget changed to $58.34." },
    });
    const client = { snapshot, execute };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ProjectSpendCeilingSection
          client={client}
          projectId="00000000-0000-4000-8000-000000000201"
        />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(true));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "32 of 40 turns remaining this week · •••• of •••• remaining this week",
    );
    expect(screen.getByRole("alert")).toHaveTextContent("This request needs ••••. Open Usage.");
    expect(screen.getByRole("button", { name: "Clear Project ceiling" })).toBeDisabled();
    expect(screen.getByLabelText("Project money ceiling in US dollars")).toHaveAttribute(
      "readonly",
    );
    await userEvent.type(screen.getByLabelText("Project turn ceiling"), "45");
    await userEvent.click(screen.getByRole("button", { name: "Raise Project ceiling" }));
    expect(execute).toHaveBeenCalledWith({
      kind: "raise-spend-ceiling",
      expectedVersion: 4,
      scope: { kind: "project", projectId: "00000000-0000-4000-8000-000000000201" },
      turnBudget: 45,
    });
    expect(await screen.findByText("The budget changed to ••••.")).toBeVisible();
    expect(document.body.innerHTML).not.toMatch(/11\.87|27\.65|36\.78|58\.34/);
    rerender(pane(false));
    expect(screen.getByRole("status")).toHaveTextContent("$11.87 of $27.65 remaining this week");
    expect(screen.getByText("This request needs $36.78. Open Usage.")).toBeVisible();
    expect(screen.getByText("The budget changed to $58.34.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear Project ceiling" })).toBeEnabled();
    expect(snapshot).toHaveBeenCalledOnce();
  });

  it("sets a monthly Project token ceiling", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({
      kind: "set" as const,
      ceiling: {
        scope: { kind: "project" as const, projectId: "00000000-0000-4000-8000-000000000201" },
        window: { kind: "calendar" as const, period: "month" as const, timeZone: "UTC" },
        policy: { tokenBudget: 50_000 },
        version: 1,
        setAt: "2026-09-17T00:00:00.000Z",
        setBy: { kind: "local-user" as const, actorId: "host" },
      },
    }));
    const snapshot = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        projectRemaining: {
          ceilingTokens: 50_000,
          committedTokens: 0,
          reservedTokens: 0,
          remainingTokens: 50_000,
          window: { kind: "calendar", period: "month", timeZone: "UTC" },
          version: 1,
        },
        project: {
          scope: { kind: "project", projectId: "00000000-0000-4000-8000-000000000201" },
          window: { kind: "calendar", period: "month", timeZone: "UTC" },
          policy: { tokenBudget: 50_000 },
          version: 1,
          setAt: "2026-09-17T00:00:00.000Z",
          setBy: { kind: "local-user", actorId: "host" },
        },
      });
    render(
      <ProjectSpendCeilingSection
        client={{ snapshot, execute } as never}
        projectId="00000000-0000-4000-8000-000000000201"
      />,
    );
    expect(await screen.findByText(/No spend ceiling on this Project/i)).toBeVisible();
    await user.type(screen.getByLabelText("Project token spend ceiling"), "50000");
    await user.click(screen.getByRole("button", { name: "Set Project ceiling" }));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "set-spend-ceiling",
        scope: { kind: "project", projectId: "00000000-0000-4000-8000-000000000201" },
        policy: { tokenBudget: 50_000 },
        window: expect.objectContaining({ kind: "calendar", period: "month" }),
      }),
    );
    expect(await screen.findByText(/50,000 of 50,000 tokens remaining this month/i)).toBeVisible();
  });

  it("sets a daily Project agent run time ceiling without a token budget", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-4000-8000-000000000201";
    const ceiling = {
      scope: { kind: "project" as const, projectId },
      window: { kind: "calendar" as const, period: "day" as const, timeZone: "UTC" },
      policy: { runTimeBudgetSeconds: 7_200 },
      version: 1,
      setAt: "2026-09-17T00:00:00.000Z",
      setBy: { kind: "local-user" as const, actorId: "host" },
    };
    const execute = vi.fn(async () => ({ kind: "set" as const, ceiling }));
    const snapshot = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        project: ceiling,
        projectRemaining: {
          ceilingRunTimeSeconds: 7_200,
          usedRunTimeSeconds: 2_700,
          remainingRunTimeSeconds: 4_500,
          window: ceiling.window,
          version: 1,
        },
      });
    render(
      <ProjectSpendCeilingSection client={{ snapshot, execute } as never} projectId={projectId} />,
    );
    await screen.findByText(/No spend ceiling on this Project/i);
    await user.type(screen.getByLabelText("Project agent run time ceiling in hours"), "2");
    await user.click(screen.getByRole("combobox", { name: "Project ceiling window" }));
    await user.click(await screen.findByRole("option", { name: "Each day" }));
    await user.click(screen.getByRole("button", { name: "Set Project ceiling" }));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "set-spend-ceiling",
        policy: { runTimeBudgetSeconds: 7_200 },
        window: expect.objectContaining({ kind: "calendar", period: "day" }),
      }),
    );
    expect(await screen.findByText("1h 15m of 2h agent run time remaining this day")).toBeVisible();
  });

  it("sets a monthly Project money ceiling in whole cents and says it is checked between turns", async () => {
    const user = userEvent.setup();
    const projectId = "00000000-0000-4000-8000-000000000201";
    const ceiling = {
      scope: { kind: "project" as const, projectId },
      window: { kind: "calendar" as const, period: "month" as const, timeZone: "UTC" },
      policy: { costBudgetUsdCents: 25_40 },
      version: 1,
      setAt: "2026-09-17T00:00:00.000Z",
      setBy: { kind: "local-user" as const, actorId: "host" },
    };
    const execute = vi.fn(async () => ({ kind: "set" as const, ceiling }));
    const snapshot = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        project: ceiling,
        projectRemaining: {
          ceilingUsdCents: 25_40,
          usedUsdCents: 10_80,
          remainingUsdCents: 14_60,
          window: ceiling.window,
          version: 1,
        },
      });
    render(
      <ProjectSpendCeilingSection client={{ snapshot, execute } as never} projectId={projectId} />,
    );
    await screen.findByText(/No spend ceiling on this Project/i);
    await user.type(screen.getByLabelText("Project money ceiling in US dollars"), "$25.40");
    await user.click(screen.getByRole("button", { name: "Set Project ceiling" }));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "set-spend-ceiling",
        policy: { costBudgetUsdCents: 25_40 },
      }),
    );
    expect(await screen.findByText("$14.60 of $25.40 remaining this month")).toBeVisible();
    expect(screen.getByText(/checked between turns/i)).toBeVisible();
  });

  it.each([
    ["25.405", "use at most two decimals"],
    ["25,40", "Use a dot for cents"],
    ["twenty", "must be an amount"],
  ])("refuses a money budget of %s and sets nothing, saying why", async (dollars, reason) => {
    const user = userEvent.setup();
    const execute = vi.fn();
    const snapshot = vi.fn().mockResolvedValue({});
    render(
      <ProjectSpendCeilingSection
        client={{ snapshot, execute } as never}
        projectId="00000000-0000-4000-8000-000000000201"
      />,
    );
    await screen.findByText(/No spend ceiling on this Project/i);
    await user.type(screen.getByLabelText("Project money ceiling in US dollars"), dollars);
    await user.type(screen.getByLabelText("Project turn ceiling"), "10");
    await user.click(screen.getByRole("button", { name: "Set Project ceiling" }));
    expect(execute).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
  });

  it("asks for a budget instead of sending an empty ceiling", async () => {
    const user = userEvent.setup();
    const execute = vi.fn();
    render(
      <ProjectSpendCeilingSection
        client={{ snapshot: vi.fn().mockResolvedValue({}), execute } as never}
        projectId="00000000-0000-4000-8000-000000000201"
      />,
    );
    await screen.findByText(/No spend ceiling on this Project/i);
    await user.click(screen.getByRole("button", { name: "Set Project ceiling" }));
    expect(execute).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter at least one budget.");
  });

  it("says the Project's money cannot be measured and shows why", async () => {
    const projectId = "00000000-0000-4000-8000-000000000201";
    const window = { kind: "calendar" as const, period: "month" as const, timeZone: "UTC" };
    const snapshot = vi.fn().mockResolvedValue({
      project: {
        scope: { kind: "project", projectId },
        window,
        policy: { costBudgetUsdCents: 25_00 },
        version: 1,
        setAt: "2026-09-17T00:00:00.000Z",
        setBy: { kind: "local-user", actorId: "host" },
      },
      projectRemaining: { ceilingUsdCents: 25_00, window, version: 1 },
      refusal: {
        kind: "unknown-spend",
        scopeKind: "project",
        scopeId: projectId,
        dimension: "monetary",
        ceilingUsdCents: 25_00,
        recovery: ["raise-ceiling", "clear-ceiling", "open-usage", "pause-work"],
        message:
          "This Project's money ceiling cannot be checked because some of its usage in this window has no price.",
      },
    });
    render(
      <ProjectSpendCeilingSection
        client={{ snapshot, execute: vi.fn() } as never}
        projectId={projectId}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("has no price");
    expect(screen.getByRole("status")).toHaveTextContent("money cannot be measured");
  });

  it("names the Project's providers that report no usage as not measured", async () => {
    const projectId = "00000000-0000-4000-8000-000000000201";
    const window = { kind: "calendar" as const, period: "month" as const, timeZone: "UTC" };
    const snapshot = vi.fn().mockResolvedValue({
      project: {
        scope: { kind: "project", projectId },
        window,
        policy: { tokenBudget: 50_000 },
        version: 1,
        setAt: "2026-09-17T00:00:00.000Z",
        setBy: { kind: "local-user", actorId: "host" },
      },
      projectRemaining: {
        ceilingTokens: 50_000,
        committedTokens: 900,
        reservedTokens: 0,
        remainingTokens: 49_100,
        notMeasuredProviders: [
          { providerInstanceId: "00000000-0000-4000-8000-000000000301", displayName: "Agent CLI" },
          { providerInstanceId: "00000000-0000-4000-8000-000000000302", displayName: "Pair CLI" },
        ],
        window,
        version: 1,
      },
    });
    render(
      <ProjectSpendCeilingSection
        client={{ snapshot, execute: vi.fn() } as never}
        projectId={projectId}
      />,
    );
    expect(await screen.findByText(/49,100 of 50,000 tokens remaining this month/i)).toBeVisible();
    expect(
      screen.getByText(
        "Not measured: Agent CLI and Pair CLI report no usage, so their turns do not count toward the token or money budget. Turns and run time still count.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
