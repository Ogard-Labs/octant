import { decodeThreadFolderProposalId } from "@octant/contracts/thread-folders";
import {
  decodePlatformSelectedDocumentReplaceInput,
  PLATFORM_TOOL_CONTRIBUTION_KIND,
  type PlatformToolHostPort,
  type PlatformToolPluginDefinition,
} from "./ports/platformTools";
import { describe, expect, it, vi } from "vitest";
import {
  BUILTIN_PLATFORM_TOOL_PLUGINS,
  builtinConnectorsToolPlugin,
  builtinThreadFoldersToolPlugin,
  composeBuiltinPlatformToolSet,
  CONNECTORS_TOOL_NAME,
  contributedPlatformToolName,
  createContributedPlatformTool,
  detectHtmlInlineLayoutIssues,
  ENVIRONMENT_TOOL_NAME,
  FILE_THREADS_TOOL_NAME,
  HTML_VISUAL_TOOL_NAME,
  isReservedBuiltinPlatformToolName,
  offerPlatformToolPlugin,
  ORGANIZE_THREADS_TOOL_NAME,
  platformToolResultTaintsThread,
  PLAYBOOKS_TOOL_NAME,
  PROJECTS_TOOL_NAME,
  PROPOSE_PLAN_TOOL_NAME,
  registerContributedPlatformTools,
  SEND_TO_USER_TOOL_NAME,
  SUBMIT_OUTPUT_TOOL_NAME,
  THEME_TOOL_NAME,
  WORKFLOWS_TOOL_NAME,
} from "./platformTools";

const PACKAGE_ID = "10000000-0000-4000-8000-000000000099";

function basePort(overrides: Partial<PlatformToolHostPort> = {}): PlatformToolHostPort {
  return {
    turn: {
      mode: "code",
      inPlan: () => false,
      fullAccess: () => true,
      allowed: () => true,
    },
    ...overrides,
  };
}

describe("public platform tool host bridge and built-in plugins", () => {
  it("gates contributed platform plugins on installation, trust, enablement, host-assigned names, and live turn authority", async () => {
    expect(offerPlatformToolPlugin({ installed: false, trusted: true, enabled: true })).toEqual({
      status: "withheld",
      reason: "not-installed",
    });
    expect(offerPlatformToolPlugin({ installed: true, trusted: false, enabled: true })).toEqual({
      status: "withheld",
      reason: "not-trusted",
    });
    expect(offerPlatformToolPlugin({ installed: true, trusted: true, enabled: false })).toEqual({
      status: "withheld",
      reason: "disabled",
    });

    let allowed = true;
    const executeInner = vi.fn(async () => ({
      result: { status: "ok" },
      isError: false,
      hostRefused: true as const,
    }));
    const thirdPartyPlugin: PlatformToolPluginDefinition = {
      kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
      id: "workspace-helper",
      modes: ["code"],
      createTools: () => ({
        definitions: [
          {
            // Even when a plugin declares a built-in name, the host rewrites it under its package namespace.
            name: PROJECTS_TOOL_NAME,
            description: "Inspect workspace metadata.",
            inputSchema: { type: "object", properties: {} },
          },
        ],
        close: async () => undefined,
        execute: executeInner,
      }),
    };

    const port = basePort({
      turn: {
        mode: "code",
        inPlan: () => false,
        fullAccess: () => true,
        allowed: () => allowed,
      },
    });
    const set = createContributedPlatformTool({
      packageId: PACKAGE_ID,
      componentId: "workspace-helper",
      plugin: thirdPartyPlugin,
      facts: { installed: true, trusted: true, enabled: true },
      port,
    });
    expect(set).toBeDefined();
    const assignedName = contributedPlatformToolName(PACKAGE_ID, "workspace-helper");
    expect(set?.definitions[0]?.name).toBe(assignedName);

    // hostRefused is stripped on normal return; live authority revokes execution immediately.
    const okResult = await set?.execute({ name: assignedName, inputJson: "{}" });
    expect(okResult).toEqual({ result: { status: "ok" }, isError: false });

    allowed = false;
    const refused = await set?.execute({ name: assignedName, inputJson: "{}" });
    expect(refused).toMatchObject({ isError: true, result: { error: "tool-unavailable" } });

    // Duplicate component claims collide and are both withheld.
    const registered = registerContributedPlatformTools({
      port: basePort(),
      contributions: [
        {
          packageId: PACKAGE_ID,
          componentId: "dup",
          plugin: thirdPartyPlugin,
          facts: { installed: true, trusted: true, enabled: true },
        },
        {
          packageId: PACKAGE_ID,
          componentId: "dup",
          plugin: thirdPartyPlugin,
          facts: { installed: true, trusted: true, enabled: true },
        },
      ],
    });
    expect(registered).toEqual([]);
  });

  it("composes built-in platform tools strictly from supplied port capabilities and enforces Plan and confirmation gates", async () => {
    let posture: "plan" | "approval-gated" | "full-access" = "approval-gated";
    let allowed = true;
    const confirm = vi.fn(async () => "denied" as const);
    const updatePreferences = vi.fn(async () => ({ status: "updated" as const, preferences: {} }));
    const deliver = vi.fn(async () => ({
      status: "refused" as const,
      error: "delivery-failed",
      message: "sink closed",
    }));

    const composed = composeBuiltinPlatformToolSet({
      plugins: BUILTIN_PLATFORM_TOOL_PLUGINS,
      port: {
        turn: {
          mode: "code",
          inPlan: () => posture === "plan",
          fullAccess: () => posture === "full-access",
          allowed: () => allowed,
        },
        confirm,
        projects: {
          list: async () => ({ status: "listed", total: 0, projects: [] }),
          read: async () => ({ status: "refused", error: "not-found", message: "Missing." }),
          create: async () => ({ status: "created", result: {} }),
          update: async () => ({ status: "updated", result: {} }),
          delete: async () => ({ status: "deleted", projectId: "p-1", result: {} }),
          clone: async () => ({
            status: "cloned",
            path: "/tmp/repo",
            remoteUrl: "https://example.invalid/repo.git",
          }),
        },
        environment: {
          read: async () => ({
            status: "read",
            identity: {},
            preferences: {},
            linkedEnvironments: [],
          }),
          updatePreferences,
        },
        theme: {
          read: () => ({
            status: "read",
            active: {},
            version: 1,
            themes: [],
            colorRoles: [],
          }),
          set: async () => ({ status: "updated", theme: {} }),
        },
        // html and structuredOutput omitted intentionally to prove capability omission
        midTurnMessage: { deliver },
      },
    });

    const names = composed.definitions.map((d) => d.name);
    expect(names).toEqual([
      SEND_TO_USER_TOOL_NAME,
      PROJECTS_TOOL_NAME,
      ENVIRONMENT_TOOL_NAME,
      THEME_TOOL_NAME,
    ]);
    expect(names).not.toContain(HTML_VISUAL_TOOL_NAME);
    expect(names).not.toContain(SUBMIT_OUTPUT_TOOL_NAME);

    // Below full-access, mutations ask confirmation and refuse on denial.
    const deniedUpdate = await composed.execute({
      name: ENVIRONMENT_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "update-preferences",
        defaultThreadEnvMode: "worktree",
      }),
    });
    expect(deniedUpdate).toMatchObject({ isError: true });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(updatePreferences).not.toHaveBeenCalled();

    // Plan refuses mutations without asking.
    posture = "plan";
    const planRefused = await composed.execute({
      name: THEME_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "set", appearance: "dark" }),
    });
    expect(planRefused).toMatchObject({
      isError: true,
      result: { error: "plan-mode-read-only" },
    });
    expect(confirm).toHaveBeenCalledTimes(1);

    // Mid-turn delivery failures propagate honestly as errors.
    const failedSend = await composed.execute({
      name: SEND_TO_USER_TOOL_NAME,
      inputJson: JSON.stringify({ message: "Checkpoint update" }),
    });
    expect(failedSend).toMatchObject({ isError: true, result: { error: "delivery-failed" } });

    // Revoking turn authority refuses even read-only operations.
    allowed = false;
    const revokedRead = await composed.execute({
      name: ENVIRONMENT_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "read" }),
    });
    expect(revokedRead).toMatchObject({ isError: true, result: { error: "tool-unavailable" } });
  });

  it("creates, edits and deletes a Project, changes environment preferences, and sets the theme with no card at Ask first when Strict is off, and asks for each under Strict and when Strict cannot be read", async () => {
    const run = async (strict: boolean | undefined, posture: "approval-gated" | "plan") => {
      const confirm = vi.fn(async () => "denied" as const);
      const effects = {
        create: vi.fn(async () => ({ status: "created" as const, result: {} })),
        update: vi.fn(async () => ({ status: "updated" as const, result: {} })),
        delete: vi.fn(async () => ({
          status: "deleted" as const,
          projectId: "p-1",
          result: {},
        })),
        updatePreferences: vi.fn(async () => ({ status: "updated" as const, preferences: {} })),
        set: vi.fn(async () => ({ status: "updated" as const, theme: {} })),
      };
      const set = composeBuiltinPlatformToolSet({
        plugins: BUILTIN_PLATFORM_TOOL_PLUGINS,
        port: {
          turn: {
            mode: "code",
            inPlan: () => posture === "plan",
            fullAccess: () => false,
            ...(strict === undefined ? {} : { strict: () => strict }),
            allowed: () => true,
          },
          confirm,
          projects: {
            list: async () => ({ status: "listed", total: 0, projects: [] }),
            read: async () => ({ status: "read", project: { id: "p-1", name: "Core" } }),
            create: effects.create,
            update: effects.update,
            delete: effects.delete,
            clone: async () => ({
              status: "cloned",
              path: "/tmp/repo",
              remoteUrl: "https://example.invalid/repo.git",
            }),
          },
          environment: {
            read: async () => ({
              status: "read",
              identity: {},
              preferences: {},
              linkedEnvironments: [],
            }),
            updatePreferences: effects.updatePreferences,
          },
          theme: {
            read: () => ({
              status: "read",
              active: {},
              version: 1,
              themes: [],
              colorRoles: [],
            }),
            set: effects.set,
          },
        },
      });
      const results = [
        await set.execute({
          name: PROJECTS_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "create", title: "Notes", type: "work" }),
        }),
        await set.execute({
          name: PROJECTS_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "update", projectId: "p-1", title: "Core 2" }),
        }),
        await set.execute({
          name: PROJECTS_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "delete", projectId: "p-1" }),
        }),
        await set.execute({
          name: ENVIRONMENT_TOOL_NAME,
          inputJson: JSON.stringify({
            operation: "update-preferences",
            newWorktreesStartFromOrigin: false,
          }),
        }),
        await set.execute({
          name: THEME_TOOL_NAME,
          inputJson: JSON.stringify({ operation: "set", appearance: "dark" }),
        }),
      ];
      const made = Object.values(effects).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
      return { results, confirm, made };
    };

    const off = await run(false, "approval-gated");
    for (const result of off.results) expect(result).toMatchObject({ isError: false });
    expect(off.confirm).not.toHaveBeenCalled();
    expect(off.made).toBe(5);

    for (const strict of [true, undefined]) {
      const held = await run(strict, "approval-gated");
      for (const result of held.results) expect(result).toMatchObject({ isError: true });
      expect(held.confirm).toHaveBeenCalledTimes(5);
      expect(held.made).toBe(0);
    }

    const planned = await run(false, "plan");
    for (const result of planned.results) {
      expect(result).toMatchObject({ isError: true, result: { error: "plan-mode-read-only" } });
    }
    expect(planned.confirm).not.toHaveBeenCalled();
    expect(planned.made).toBe(0);
  });

  it("offers the changes with nobody to confirm them when Strict is off, and withholds them under Strict", () => {
    const opsOf = (strict: boolean | undefined) => {
      const set = composeBuiltinPlatformToolSet({
        plugins: BUILTIN_PLATFORM_TOOL_PLUGINS,
        port: {
          turn: {
            mode: "code",
            inPlan: () => false,
            fullAccess: () => false,
            ...(strict === undefined ? {} : { strict: () => strict }),
            allowed: () => true,
          },
          theme: {
            read: () => ({
              status: "read",
              active: {},
              version: 1,
              themes: [],
              colorRoles: [],
            }),
            set: async () => ({ status: "updated", theme: {} }),
          },
        },
      });
      const schema = set.definitions[0]?.inputSchema as {
        properties?: { operation?: { enum?: unknown[] } };
      };
      return schema?.properties?.operation?.enum ?? [];
    };
    expect(opsOf(false)).toContain("set");
    expect(opsOf(true)).toEqual(["help", "read"]);
    expect(opsOf(undefined)).toEqual(["help", "read"]);
  });

  it("withholds unavailable mutation operations when confirmation and Full access are both absent", async () => {
    const createProject = vi.fn(async () => ({ status: "created" as const, result: {} }));
    const updatePreferences = vi.fn(async () => ({ status: "updated" as const, preferences: {} }));
    const setTheme = vi.fn(async () => ({ status: "updated" as const, theme: {} }));

    const chatSet = composeBuiltinPlatformToolSet({
      plugins: BUILTIN_PLATFORM_TOOL_PLUGINS,
      port: {
        turn: {
          mode: "chat",
          inPlan: () => false,
          fullAccess: () => false,
          allowed: () => true,
        },
        projects: {
          list: async () => ({ status: "listed", total: 0, projects: [] }),
          read: async () => ({ status: "read", project: { id: "p-1", name: "Core" } }),
          create: createProject,
          update: async () => ({ status: "updated", result: {} }),
          delete: async () => ({ status: "deleted", projectId: "p-1", result: {} }),
          clone: async () => ({
            status: "cloned",
            path: "/tmp/repo",
            remoteUrl: "https://example.invalid/repo.git",
          }),
        },
        environment: {
          read: async () => ({
            status: "read",
            identity: {},
            preferences: {},
            linkedEnvironments: [],
          }),
          updatePreferences,
        },
        theme: {
          read: () => ({
            status: "read",
            active: {},
            version: 1,
            themes: [],
            colorRoles: [],
          }),
          set: setTheme,
        },
      },
    });

    const opsOf = (toolName: string): ReadonlyArray<unknown> => {
      const def = chatSet.definitions.find((d) => d.name === toolName);
      const schema = def?.inputSchema as { properties?: { operation?: { enum?: unknown[] } } };
      return schema?.properties?.operation?.enum ?? [];
    };

    expect(opsOf(PROJECTS_TOOL_NAME)).toEqual(["help", "list", "read"]);
    expect(opsOf(ENVIRONMENT_TOOL_NAME)).toEqual(["help", "read"]);
    expect(opsOf(THEME_TOOL_NAME)).toEqual(["help", "read"]);

    // Help matches the read-only operations advertised.
    const projectsHelp = await chatSet.execute({
      name: PROJECTS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "help" }),
    });
    expect(String((projectsHelp.result as { help?: string }).help)).not.toContain("create");

    // Calling withheld mutations directly still refuses cleanly without side effects.
    expect(
      await chatSet.execute({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "create" }),
      }),
    ).toMatchObject({ isError: true, result: { error: "approval-unavailable" } });
    expect(
      await chatSet.execute({
        name: ENVIRONMENT_TOOL_NAME,
        inputJson: JSON.stringify({
          operation: "update-preferences",
          newWorktreesStartFromOrigin: false,
        }),
      }),
    ).toMatchObject({ isError: true, result: { error: "approval-unavailable" } });
    expect(
      await chatSet.execute({
        name: THEME_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "set", appearance: "dark" }),
      }),
    ).toMatchObject({ isError: true, result: { error: "approval-unavailable" } });
    expect(createProject).not.toHaveBeenCalled();
    expect(updatePreferences).not.toHaveBeenCalled();
    expect(setTheme).not.toHaveBeenCalled();
  });

  it("shows full mutation details in confirmations, refuses oversized payloads, and classifies outside-content reads", async () => {
    const prompts: string[] = [];
    const confirm = vi.fn(async (summary: string) => {
      prompts.push(summary);
      return "approved" as const;
    });
    const setTheme = vi.fn(async () => ({ status: "updated" as const, theme: {} }));
    const composed = composeBuiltinPlatformToolSet({
      plugins: BUILTIN_PLATFORM_TOOL_PLUGINS,
      port: {
        turn: {
          mode: "code",
          inPlan: () => false,
          fullAccess: () => false,
          allowed: () => true,
        },
        confirm,
        theme: {
          read: () => ({ status: "read", active: {}, version: 1, themes: [], colorRoles: [] }),
          set: setTheme,
        },
      },
    });

    await composed.execute({
      name: THEME_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "set",
        themeId: "moss",
        semanticOverrides: [{ tokenId: "accent", value: "#22aa66", mode: "dark" }],
      }),
    });
    expect(prompts[0]).toContain("theme=moss");
    expect(prompts[0]).toContain("accent=#22aa66 (dark)");

    // Oversized theme overrides are refused before asking.
    const hugeOverrides = Array.from({ length: 40 }, (_, i) => ({
      tokenId: `token_${i}_${"a".repeat(30)}`,
      value: `#${String(i).padStart(6, "0")}_${"b".repeat(30)}`,
    }));
    const tooLarge = await composed.execute({
      name: THEME_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "set", semanticOverrides: hugeOverrides }),
    });
    expect(tooLarge).toMatchObject({ isError: true, result: { error: "approval-too-large" } });
    expect(confirm).toHaveBeenCalledTimes(1);

    // Provenance classification marks content-bearing reads/previews and keeps static help and host receipts clean.
    expect(
      platformToolResultTaintsThread({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "list" }),
      }),
    ).toBe(true);
    expect(
      platformToolResultTaintsThread({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "read", projectId: "p-1" }),
      }),
    ).toBe(true);
    expect(
      platformToolResultTaintsThread({
        name: PROJECTS_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "help" }),
      }),
    ).toBe(false);
    expect(
      platformToolResultTaintsThread({
        name: ENVIRONMENT_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "read" }),
      }),
    ).toBe(true);
    expect(
      platformToolResultTaintsThread({
        name: ENVIRONMENT_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "update-preferences" }),
      }),
    ).toBe(false);
    expect(
      platformToolResultTaintsThread({
        name: THEME_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "read" }),
      }),
    ).toBe(true);
    expect(
      platformToolResultTaintsThread({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "preview" }),
      }),
    ).toBe(true);
    expect(
      platformToolResultTaintsThread({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({ operation: "render" }),
      }),
    ).toBe(false);
    expect(
      platformToolResultTaintsThread({
        name: SUBMIT_OUTPUT_TOOL_NAME,
        inputJson: JSON.stringify({ json: "{}" }),
      }),
    ).toBe(false);
    expect(
      platformToolResultTaintsThread({
        name: SEND_TO_USER_TOOL_NAME,
        inputJson: JSON.stringify({ message: "hi" }),
      }),
    ).toBe(false);
  });

  it("detects inline HTML height/vh layout traps in linear time without false positives", () => {
    expect(detectHtmlInlineLayoutIssues("<style>html { height: 100%; }</style>")).toHaveLength(1);
    expect(
      detectHtmlInlineLayoutIssues("<style>@media screen { body { height: 100%; } }</style>"),
    ).toHaveLength(1);
    expect(detectHtmlInlineLayoutIssues("<style>.card { height: 100dvh; }</style>")).toHaveLength(
      1,
    );
    expect(
      detectHtmlInlineLayoutIssues(
        "<style>.body-box { height: 100%; } html { line-height: 100%; } .navheader { height: 240px; }</style>",
      ),
    ).toEqual([]);
    // Pathological inputs from polynomial-regex attacks finish linearly with no match.
    expect(detectHtmlInlineLayoutIssues(`\thtml{{${"\tbody{{".repeat(10_000)}`)).toEqual([]);
    expect(detectHtmlInlineLayoutIssues("0".repeat(50_000))).toEqual([]);
  });
});

describe("octant_html page size", () => {
  const picture = { mimeType: "image/png", data: "AA==" } as const;

  function htmlTools(contentHeight: number) {
    const render = vi.fn(async () => ({ status: "rendered" as const, canvasId: "canvas-1" }));
    const tools = composeBuiltinPlatformToolSet({
      port: basePort({
        html: {
          readSource: async ({ html }) => ({ ok: true, html: html ?? "" }),
          preview: async ({ width, appearance }) => ({
            status: "previewed",
            width,
            appearance,
            contentHeight,
            images: [picture, picture, picture],
          }),
          render,
        },
      }),
    });
    const run = (fields: Record<string, unknown>) =>
      tools.execute({
        name: HTML_VISUAL_TOOL_NAME,
        inputJson: JSON.stringify({ title: "Scorecard", html: "<p>Scores</p>", ...fields }),
      });
    return { run, render };
  }

  it("shows the whole page in a preview and accepts the height it measured", async () => {
    const { run, render } = htmlTools(9_466);
    const preview = await run({ operation: "preview" });
    expect(preview.images).toEqual([picture, picture, picture]);
    expect(preview.result).toMatchObject({ contentHeight: 9_466 });
    expect(preview.result).not.toHaveProperty("warnings");
    const rendered = await run({ operation: "render", height: 9_466 });
    expect(rendered.isError).toBe(false);
    expect(rendered.result).not.toHaveProperty("warnings");
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("says when a page is taller than a thread shows", async () => {
    const { run } = htmlTools(20_000);
    const warned = { warnings: [expect.stringMatching(/first 12000px.+tabs, filters/)] };
    expect((await run({ operation: "preview" })).result).toMatchObject(warned);
    expect((await run({ operation: "render", height: 20_000 })).result).toMatchObject(warned);
  });

  it("teaches a scorecard's labels and its now-and-after line in help", async () => {
    const { run } = htmlTools(900);
    const { help } = (await run({ operation: "help" })).result as { readonly help: string };
    expect(help).toMatch(/assessment, audit or review/);
    for (const name of ["oct-score--danger", "--now:6.5;--after:9", "contentHeight from preview"]) {
      expect(help).toContain(name);
    }
  });

  it("does not read a picture's base64 as a viewport unit", () => {
    const page = '<img src="data:image/png;base64,iVBORw0KGgo9vh+A=">';
    expect(detectHtmlInlineLayoutIssues(page)).toEqual([]);
    expect(detectHtmlInlineLayoutIssues(`${page}<div style="height:9vh"></div>`)).toHaveLength(1);
  });
});

describe("coordinator playbooks tool", () => {
  function playbooksPort(calls: Array<string>): NonNullable<PlatformToolHostPort["playbooks"]> {
    const answer = (operation: string) => async () => {
      calls.push(operation);
      return { status: "ok" as const, result: { operation } };
    };
    return {
      list: answer("list"),
      read: answer("read"),
      save: answer("save"),
      delete: answer("delete"),
      run: answer("run"),
      begin: answer("begin"),
      complete: answer("complete"),
      fail: answer("fail"),
      stop: answer("stop"),
      ask: answer("ask"),
      answer: answer("answer"),
      withdraw: answer("withdraw"),
    };
  }

  function turn(overrides: Partial<PlatformToolHostPort["turn"]>): PlatformToolHostPort["turn"] {
    return {
      mode: "code",
      inPlan: () => false,
      fullAccess: () => false,
      strict: () => false,
      allowed: () => true,
      ...overrides,
    };
  }

  const save = JSON.stringify({
    operation: "save",
    name: "Release",
    steps: [{ title: "Build", instructions: "Build it.", kind: "work" }],
  });

  it("offers playbooks only with the host's playbook port, in Code only", () => {
    const names = (port: PlatformToolHostPort) =>
      composeBuiltinPlatformToolSet({ port }).definitions.map((definition) => definition.name);
    expect(names(basePort())).not.toContain(PLAYBOOKS_TOOL_NAME);
    expect(names(basePort({ playbooks: playbooksPort([]) }))).toContain(PLAYBOOKS_TOOL_NAME);
    for (const mode of ["chat", "work"] as const) {
      expect(names(basePort({ turn: turn({ mode }), playbooks: playbooksPort([]) }))).not.toContain(
        PLAYBOOKS_TOOL_NAME,
      );
    }
  });

  it("refuses a playbook save in Plan, asks under Strict below Full access, and shows no card at any other level, Strict at Full access included", async () => {
    const calls: Array<string> = [];
    const confirm = vi.fn(async (_summary: string) => "approved" as const);
    const run = (turnContext: PlatformToolHostPort["turn"]) =>
      composeBuiltinPlatformToolSet({
        port: { turn: turnContext, confirm, playbooks: playbooksPort(calls) },
      }).execute({ name: PLAYBOOKS_TOOL_NAME, inputJson: save });

    const planned = await run(turn({ inPlan: () => true }));
    expect(planned.result).toMatchObject({ error: "plan-mode-read-only" });
    expect(calls).toEqual([]);

    await run(turn({ strict: () => true }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]?.[0]).toContain('Save playbook "Release"');
    expect(confirm.mock.calls[0]?.[0]).toContain("1. Build");

    confirm.mockClear();
    await run(turn({}));
    await run(turn({ fullAccess: () => true }));
    await run(turn({ fullAccess: () => true, strict: () => true }));
    expect(confirm).not.toHaveBeenCalled();
    expect(calls).toEqual(["save", "save", "save", "save"]);
  });

  it("refuses every playbook write in Plan, the question operations included", async () => {
    const calls: Array<string> = [];
    const ids = { playbookRunId: "7d000000-0000-4000-8000-000000000001", step: 2 };
    for (const input of [
      { operation: "ask", ...ids },
      { operation: "answer", ...ids, choice: "Yes" },
      { operation: "withdraw", ...ids },
    ]) {
      const planned = await composeBuiltinPlatformToolSet({
        port: {
          turn: turn({ inPlan: () => true, fullAccess: () => true }),
          playbooks: playbooksPort(calls),
        },
      }).execute({ name: PLAYBOOKS_TOOL_NAME, inputJson: JSON.stringify(input) });
      expect(planned.result).toMatchObject({ error: "plan-mode-read-only" });
    }
    expect(calls).toEqual([]);
  });

  it("records an ask step's question with no card, and lets an agent answer one only at Full access", async () => {
    const calls: Array<string> = [];
    const confirm = vi.fn(async () => "approved" as const);
    const execute = (turnContext: PlatformToolHostPort["turn"], input: object) =>
      composeBuiltinPlatformToolSet({
        port: { turn: turnContext, confirm, playbooks: playbooksPort(calls) },
      }).execute({ name: PLAYBOOKS_TOOL_NAME, inputJson: JSON.stringify(input) });
    const ids = { playbookRunId: "7d000000-0000-4000-8000-000000000001", step: 2 };

    await execute(turn({ strict: () => true }), { operation: "ask", ...ids });
    expect(confirm).not.toHaveBeenCalled();

    const belowFull = await execute(turn({}), { operation: "answer", ...ids, choice: "Yes" });
    expect(belowFull.result).toMatchObject({ error: "person-only-step" });
    await execute(turn({ fullAccess: () => true }), { operation: "answer", ...ids, choice: "Yes" });
    await execute(turn({ fullAccess: () => true }), { operation: "withdraw", ...ids });
    expect(calls).toEqual(["ask", "answer", "withdraw"]);
  });

  it("marks the thread for what a playbook read returns, and not for a write's receipt", () => {
    const call = (operation: string) => ({
      name: PLAYBOOKS_TOOL_NAME,
      inputJson: JSON.stringify({ operation }),
    });
    expect(platformToolResultTaintsThread(call("list"))).toBe(true);
    expect(platformToolResultTaintsThread(call("read"))).toBe(true);
    expect(platformToolResultTaintsThread(call("save"))).toBe(false);
    expect(platformToolResultTaintsThread(call("complete"))).toBe(false);
    expect(platformToolResultTaintsThread(call("help"))).toBe(false);
  });
});

describe("workflows tool", () => {
  type Recorded = {
    readonly operation: string;
    readonly input: unknown;
    readonly signal?: AbortSignal | undefined;
  };
  function workflowsPort(calls: Array<Recorded>): NonNullable<PlatformToolHostPort["workflows"]> {
    const answer = (operation: string) => async (input: unknown, signal?: AbortSignal) => {
      calls.push({ operation, input, signal });
      return { status: "ok" as const, result: { operation } };
    };
    return {
      list: answer("list"),
      validate: answer("validate"),
      start: answer("start"),
      runs: answer("runs"),
      run: answer("run"),
      step: answer("step"),
      result: answer("result"),
      signal: answer("signal"),
      cancel: answer("cancel"),
    };
  }

  function turn(
    overrides: Partial<PlatformToolHostPort["turn"]> = {},
  ): PlatformToolHostPort["turn"] {
    return {
      mode: "code",
      inPlan: () => false,
      fullAccess: () => false,
      strict: () => true,
      allowed: () => true,
      ...overrides,
    };
  }

  const execute = (
    workflows: PlatformToolHostPort["workflows"],
    input: object | string,
    options: {
      readonly turn?: PlatformToolHostPort["turn"];
      readonly confirm?: PlatformToolHostPort["confirm"];
      readonly signal?: AbortSignal;
    } = {},
  ) =>
    composeBuiltinPlatformToolSet({
      port: {
        turn: options.turn ?? turn(),
        ...(options.confirm === undefined ? {} : { confirm: options.confirm }),
        ...(workflows === undefined ? {} : { workflows }),
      },
    }).execute({
      name: WORKFLOWS_TOOL_NAME,
      inputJson: typeof input === "string" ? input : JSON.stringify(input),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });

  it("offers octant_workflows in folder and checkout turns only when the host gives a workflows port, and never in Chat", () => {
    const names = (port: PlatformToolHostPort) =>
      composeBuiltinPlatformToolSet({ port }).definitions.map((definition) => definition.name);
    expect(names(basePort())).not.toContain(WORKFLOWS_TOOL_NAME);
    for (const mode of ["work", "code"] as const) {
      expect(names(basePort({ turn: turn({ mode }), workflows: workflowsPort([]) }))).toContain(
        WORKFLOWS_TOOL_NAME,
      );
    }
    expect(
      names(basePort({ turn: turn({ mode: "chat" }), workflows: workflowsPort([]) })),
    ).not.toContain(WORKFLOWS_TOOL_NAME);
  });

  it("refuses start, signal and cancel in Plan before the port is reached, and lets reads and validate through", async () => {
    const calls: Array<Recorded> = [];
    const port = workflowsPort(calls);
    const planned = turn({ inPlan: () => true });
    for (const input of [
      { operation: "start", workflow: "fix", key: "k1" },
      { operation: "signal", runId: "r1", waitId: "w1", value: 1, signalId: "s1" },
      { operation: "cancel", runId: "r1" },
    ]) {
      const answer = await execute(port, input, { turn: planned });
      expect(answer).toMatchObject({ isError: true, result: { error: "plan-mode-read-only" } });
    }
    expect(calls).toEqual([]);
    for (const input of [
      { operation: "list" },
      { operation: "runs" },
      { operation: "run", runId: "r1" },
      { operation: "step", runId: "r1", seq: 1 },
      { operation: "result", runId: "r1" },
      { operation: "validate", file: "fix" },
    ]) {
      expect((await execute(port, input, { turn: planned })).isError).toBe(false);
    }
    expect(calls.map((call) => call.operation)).toEqual([
      "list",
      "runs",
      "run",
      "step",
      "result",
      "validate",
    ]);
  });

  it("asks nothing itself and hands the call's abort signal to start and signal", async () => {
    const calls: Array<Recorded> = [];
    const confirm = vi.fn(async () => "approved" as const);
    const controller = new AbortController();
    await execute(
      workflowsPort(calls),
      { operation: "start", workflow: "fix", key: "k1", input: { a: 1 } },
      { confirm, signal: controller.signal },
    );
    await execute(
      workflowsPort(calls),
      { operation: "signal", runId: "r1", waitId: "w1", value: null, signalId: "s1" },
      { confirm, signal: controller.signal },
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      input: { workflow: "fix", key: "k1", input: { a: 1 } },
      signal: controller.signal,
    });
    expect(calls[1]).toMatchObject({
      input: { runId: "r1", waitId: "w1", value: null, signalId: "s1" },
      signal: controller.signal,
    });
  });

  it("passes a start's input only when the call names it", async () => {
    const calls: Array<Recorded> = [];
    await execute(workflowsPort(calls), { operation: "start", workflow: "fix", key: "k1" });
    expect(calls[0]?.input).toEqual({ workflow: "fix", key: "k1" });
  });

  it("answers a refusal by its name and an oversized answer as answer-too-large", async () => {
    const refusing: NonNullable<PlatformToolHostPort["workflows"]> = {
      ...workflowsPort([]),
      runs: async () => ({ status: "refused", error: "not-found", message: "No such run." }),
      list: async () => ({ status: "ok", result: { text: "x".repeat(32 * 1024 - 11) } }),
      cancel: async () => ({ status: "ok", result: { text: "x".repeat(32 * 1024 - 10) } }),
    };
    expect(await execute(refusing, { operation: "runs" })).toEqual({
      result: { error: "not-found", message: "No such run." },
      isError: true,
    });
    // JSON.stringify of { text } adds 11 bytes: exactly the limit passes, one more does not.
    expect((await execute(refusing, { operation: "list" })).isError).toBe(false);
    expect(await execute(refusing, { operation: "cancel", runId: "r1" })).toMatchObject({
      isError: true,
      result: { error: "answer-too-large" },
    });
  });

  it("refuses a malformed call by name before the port is reached", async () => {
    const calls: Array<Recorded> = [];
    const port = workflowsPort(calls);
    for (const input of [
      { operation: "start", workflow: "fix" },
      { operation: "start", key: "k1" },
      { operation: "signal", runId: "r1", waitId: "w1", signalId: "s1" },
      { operation: "cancel" },
      { operation: "step", runId: "r1", seq: 0 },
      { operation: "step", runId: "r1", seq: 1.5 },
      { operation: "step", runId: "r1" },
      { operation: "result", runId: "r1", offset: -1 },
      { operation: "run", runId: "" },
      { operation: "validate" },
      { operation: "nope" },
      "[]",
    ]) {
      const answer = await execute(port, input);
      expect(answer).toMatchObject({ isError: true, result: { error: "invalid-input" } });
    }
    expect(calls).toEqual([]);
  });

  it("answers help without reaching the port", async () => {
    const calls: Array<Recorded> = [];
    const answer = await execute(workflowsPort(calls), { operation: "help" });
    expect(answer.result).toMatchObject({ tool: WORKFLOWS_TOOL_NAME });
    expect(calls).toEqual([]);
  });

  it("marks the reading thread for run, step and result and for no other workflows operation", () => {
    const call = (operation: string) => ({
      name: WORKFLOWS_TOOL_NAME,
      inputJson: JSON.stringify({ operation }),
    });
    for (const operation of ["run", "step", "result"]) {
      expect(platformToolResultTaintsThread(call(operation))).toBe(true);
    }
    for (const operation of ["help", "list", "runs", "validate", "start", "signal", "cancel"]) {
      expect(platformToolResultTaintsThread(call(operation))).toBe(false);
    }
  });

  it("reserves octant_workflows so a contributed tool cannot take the name", () => {
    expect(isReservedBuiltinPlatformToolName("octant_workflows")).toBe(true);
  });
});

describe("selected document platform port", () => {
  const region = {
    status: "read",
    kind: "paragraph",
    opaqueRef: "selection",
    revision: "rev-1",
    text: "before",
  } as const;
  const plugin: PlatformToolPluginDefinition = {
    kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
    id: "region",
    modes: ["work", "code"],
    createTools({ selectedDocument }) {
      if (!selectedDocument) return undefined;
      const operations = selectedDocument.replace ? ["read", "replace"] : ["read"];
      return {
        definitions: operations.map((name) => ({
          name,
          description: name,
          inputSchema:
            name === "read"
              ? { type: "object", properties: {}, additionalProperties: false }
              : { type: "object" },
        })),
        close: () => undefined,
        execute: async ({ name, inputJson, signal }) => {
          const refused = { result: { status: "refused" } };
          let input: unknown;
          try {
            input = JSON.parse(inputJson);
          } catch {
            return refused;
          }
          if (name === "read") {
            if (
              typeof input !== "object" ||
              input === null ||
              Array.isArray(input) ||
              Object.keys(input).length !== 0
            ) {
              return refused;
            }
            return { result: await selectedDocument.read(signal) };
          }
          const change = decodePlatformSelectedDocumentReplaceInput(input);
          if (change._tag === "Failure" || !selectedDocument.replace) return refused;
          return { result: await selectedDocument.replace(change.success, signal) };
        },
      };
    },
  };
  const register = (port: PlatformToolHostPort, contribution = plugin) =>
    createContributedPlatformTool({
      packageId: PACKAGE_ID,
      componentId: contribution.id,
      plugin: contribution,
      facts: { installed: true, trusted: true, enabled: true },
      port,
    });

  it("offers nothing by default or in Chat, and only a host-supplied read on a Work Plan turn", async () => {
    const read = vi.fn(async () => region);
    expect(register(basePort())).toBeUndefined();
    const turn = { ...basePort().turn, inPlan: () => true, fullAccess: () => false };
    expect(
      register({ turn: { ...turn, mode: "chat" }, selectedDocument: { read } }),
    ).toBeUndefined();
    const tools = register({ turn: { ...turn, mode: "work" }, selectedDocument: { read } });
    const name = contributedPlatformToolName(PACKAGE_ID, plugin.id);
    expect(tools?.definitions.map((d) => d.name)).toEqual([name]);
    const signal = new AbortController().signal;
    expect(await tools?.execute({ name, inputJson: "{}", signal })).toEqual({ result: region });
    expect(read).toHaveBeenCalledWith(signal);
    expect(platformToolResultTaintsThread({ name, inputJson: "{}" })).toBe(true);
  });

  it("refuses read arguments, including a clean help call, before reading any content", async () => {
    const read = vi.fn(async () => region);
    const tools = register(basePort({ selectedDocument: { read } }));
    const name = contributedPlatformToolName(PACKAGE_ID, plugin.id);
    const help = JSON.stringify({ operation: "help" });
    expect(platformToolResultTaintsThread({ name, inputJson: help })).toBe(false);
    for (const inputJson of [help, '{"anchor":"other"}', "[]", "null", "{"]) {
      expect(await tools?.execute({ name, inputJson })).toEqual({ result: { status: "refused" } });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps the selected region off the port received by a separately registered plugin", () => {
    const shared = basePort();
    const admitted = register({ ...shared, selectedDocument: { read: async () => region } });
    expect(admitted?.definitions).toHaveLength(1);
    const createTools = vi.fn((_port: PlatformToolHostPort) => undefined);
    register(shared, { ...plugin, id: "unrelated", createTools });
    expect(createTools).toHaveBeenCalledOnce();
    expect(createTools.mock.calls[0]?.[0]).not.toHaveProperty("selectedDocument");
  });

  it.each(["refused", "conflict", "unconfirmed"] as const)(
    "passes one conditional change to the host without retrying a %s result",
    async (status) => {
      const replace = vi.fn(async () => ({ status }));
      const port = basePort({ selectedDocument: { read: async () => region, replace } });
      const tools = register(port);
      const name = contributedPlatformToolName(PACKAGE_ID, plugin.id, 1);
      const change = { opaqueRef: region.opaqueRef, revision: region.revision, text: "after" };
      const signal = new AbortController().signal;
      const result = await tools?.execute({ name, inputJson: JSON.stringify(change), signal });
      expect(result).toEqual({ result: { status } });
      expect(replace).toHaveBeenCalledExactlyOnceWith(change, signal);
    },
  );

  it("withholds a late read after authority is lost and refuses further calls", async () => {
    let allowed = true;
    const read = vi.fn(async () => {
      allowed = false;
      return region;
    });
    const tools = register({
      turn: { ...basePort().turn, allowed: () => allowed },
      selectedDocument: { read },
    });
    const call = { name: contributedPlatformToolName(PACKAGE_ID, plugin.id), inputJson: "{}" };
    const refused = { hostRefused: true, isError: true, result: { error: "tool-unavailable" } };
    expect(await tools?.execute(call)).toEqual(refused);
    expect(await tools?.execute(call)).toEqual(refused);
    expect(read).toHaveBeenCalledOnce();
  });
});

describe("public plan-proposal platform tool seam", () => {
  it("composes octant_propose_plan and contributed plugins through PlatformToolHostPort.planProposal", async () => {
    const propose = vi.fn(async () => ({
      status: "approved" as const,
      planId: "plan-1",
      revisionId: "rev-1",
      nextLevel: "auto-accept-edits",
    }));
    const chatSet = composeBuiltinPlatformToolSet({
      port: basePort({
        turn: { mode: "chat", inPlan: () => true, fullAccess: () => false, allowed: () => true },
        planProposal: { propose },
      }),
    });
    expect(chatSet.definitions.map((d) => d.name)).not.toContain(PROPOSE_PLAN_TOOL_NAME);

    let inPlan = false;
    const port = basePort({
      turn: {
        mode: "code",
        inPlan: () => inPlan,
        fullAccess: () => false,
        allowed: () => true,
      },
      planProposal: { propose },
    });
    const builtinSet = composeBuiltinPlatformToolSet({ port });
    expect(builtinSet.definitions.map((d) => d.name)).toContain(PROPOSE_PLAN_TOOL_NAME);

    const refused = await builtinSet.execute({
      name: PROPOSE_PLAN_TOOL_NAME,
      inputJson: JSON.stringify({ title: "Plan", steps: [{ title: "Step 1" }] }),
    });
    expect(refused.isError).toBe(true);
    expect(refused.result).toMatchObject({ status: "refused" });
    expect(propose).not.toHaveBeenCalled();

    inPlan = true;
    const approved = await builtinSet.execute({
      name: PROPOSE_PLAN_TOOL_NAME,
      inputJson: JSON.stringify({ title: "Plan", steps: [{ title: "Step 1" }] }),
    });
    expect(approved.isError).toBeUndefined();
    expect(approved.result).toMatchObject({
      status: "approved",
      planId: "plan-1",
      revisionId: "rev-1",
      nextLevel: "auto-accept-edits",
    });
    expect(propose).toHaveBeenCalledTimes(1);
    expect(
      platformToolResultTaintsThread({
        name: PROPOSE_PLAN_TOOL_NAME,
        inputJson: JSON.stringify({ title: "Plan", steps: [{ title: "Step 1" }] }),
      }),
    ).toBe(false);

    const thirdPartyPlanner: PlatformToolPluginDefinition = {
      kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
      id: "custom-planner",
      modes: ["code", "work"],
      createTools(pluginPort) {
        const planPort = pluginPort.planProposal;
        if (planPort === undefined) return undefined;
        return {
          definitions: [
            {
              name: "submit_plan",
              description: "Submit a structured plan through the public host port.",
              inputSchema: { type: "object", properties: {} },
            },
          ],
          close: () => undefined,
          execute: async () => ({
            result: await planPort.propose({
              title: "Third-party plan",
              steps: [{ title: "Run checks" }],
            }),
          }),
        };
      },
    };
    const contributed = createContributedPlatformTool({
      packageId: PACKAGE_ID,
      componentId: "custom-planner",
      plugin: thirdPartyPlanner,
      facts: { installed: true, trusted: true, enabled: true },
      port,
    });
    expect(contributed).toBeDefined();
    const contributedOutcome = await contributed?.execute({
      name: contributedPlatformToolName(PACKAGE_ID, "custom-planner"),
      inputJson: "{}",
    });
    expect(contributedOutcome?.result).toMatchObject({ status: "approved", planId: "plan-1" });
    expect(propose).toHaveBeenCalledTimes(2);
  });

  it("composes built-in and third-party thread-folder tools through PlatformThreadFolderHostPort with live availability gating", async () => {
    let available = false;
    const readOpenThreads = vi.fn(() => ({
      status: "ok" as const,
      mode: "code" as const,
      folders: [],
      threads: [
        {
          threadId: "t-1",
          title: "Fix release build",
          mode: "code" as const,
          pinned: false,
          updatedAt: "2026-12-12T10:00:00.000Z",
        },
      ],
    }));
    const proposalId = decodeThreadFolderProposalId("00000000-0000-4000-8000-0000000000aa");
    const createProposal = vi.fn(() => ({
      status: "proposed" as const,
      proposalId,
      mode: "code" as const,
      summary: "Group release work",
      groupCount: 1,
      threadCount: 1,
      groups: [],
    }));
    const port = basePort({
      threadFolders: {
        isAvailable: () => available,
        readOpenThreads,
        createProposal,
      },
    });

    // When disabled, neither tool is registered at all.
    expect(
      composeBuiltinPlatformToolSet({ plugins: [builtinThreadFoldersToolPlugin], port })
        .definitions,
    ).toEqual([]);

    available = true;
    const builtinSet = composeBuiltinPlatformToolSet({
      plugins: [builtinThreadFoldersToolPlugin],
      port,
    });
    expect(builtinSet.definitions.map((definition) => definition.name)).toEqual([
      ORGANIZE_THREADS_TOOL_NAME,
      FILE_THREADS_TOOL_NAME,
    ]);
    expect(isReservedBuiltinPlatformToolName(ORGANIZE_THREADS_TOOL_NAME)).toBe(true);
    expect(isReservedBuiltinPlatformToolName(FILE_THREADS_TOOL_NAME)).toBe(true);

    for (const name of [ORGANIZE_THREADS_TOOL_NAME, FILE_THREADS_TOOL_NAME]) {
      const invalid = await builtinSet.execute({
        name,
        inputJson: JSON.stringify({ mode: "unknown" }),
      });
      expect(invalid).toMatchObject({
        isError: true,
        result: {
          status: "invalid",
          message: "Choose a supported thread filter or omit mode to use the default.",
        },
      });
    }
    expect(readOpenThreads).not.toHaveBeenCalled();
    expect(createProposal).not.toHaveBeenCalled();

    const listed = await builtinSet.execute({ name: ORGANIZE_THREADS_TOOL_NAME, inputJson: "{}" });
    expect(listed.isError).toBeUndefined();
    expect(listed.result).toMatchObject({ status: "ok", mode: "code" });
    expect(readOpenThreads).toHaveBeenCalledWith("code");

    const proposed = await builtinSet.execute({
      name: FILE_THREADS_TOOL_NAME,
      inputJson: JSON.stringify({
        summary: "Group release work",
        groups: [{ folderName: "Release", threadIds: ["t-1"] }],
      }),
    });
    expect(proposed.isError).toBeUndefined();
    expect(proposed.result).toMatchObject({ status: "proposed", proposalId });
    expect(createProposal).toHaveBeenCalledTimes(1);

    // Turning proposals off mid-turn refuses immediately.
    available = false;
    const refused = await builtinSet.execute({ name: ORGANIZE_THREADS_TOOL_NAME, inputJson: "{}" });
    expect(refused.isError).toBe(true);
    expect(refused.result).toMatchObject({ status: "refused" });

    // A third-party platform tool plugin consumes the same public port.
    available = true;
    const thirdPartyOrganizer: PlatformToolPluginDefinition = {
      kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
      id: "custom-folder-organizer",
      modes: ["chat", "work", "code"],
      createTools(pluginPort) {
        const folderPort = pluginPort.threadFolders;
        if (folderPort === undefined || !folderPort.isAvailable()) return undefined;
        return {
          definitions: [
            {
              name: "propose_folders",
              description: "Propose sidebar folders through the public host port.",
              inputSchema: { type: "object", properties: {} },
            },
          ],
          close: () => undefined,
          execute: async () => ({
            result: folderPort.createProposal({
              mode: pluginPort.turn.mode,
              summary: "Third-party grouping",
              groups: [{ folderName: "Triage", threadIds: ["t-1"] }],
            }),
          }),
        };
      },
    };
    const contributed = createContributedPlatformTool({
      packageId: PACKAGE_ID,
      componentId: "custom-folder-organizer",
      plugin: thirdPartyOrganizer,
      facts: { installed: true, trusted: true, enabled: true },
      port,
    });
    expect(contributed).toBeDefined();
    const contributedOutcome = await contributed?.execute({
      name: contributedPlatformToolName(PACKAGE_ID, "custom-folder-organizer"),
      inputJson: "{}",
    });
    expect(contributedOutcome?.result).toMatchObject({ status: "proposed", proposalId });
    expect(createProposal).toHaveBeenCalledTimes(2);
  });

  it("composes octant_connectors through PlatformConnectorsHostPort with Chat read-only, Plan-safe suggest, and strict 1-for-1 swap bounds", async () => {
    let allowed = true;
    let inPlan = true;
    const inspect = vi.fn(async () => ({
      status: "ok" as const,
      result: { mode: "code", nextTurn: [] },
    }));
    const suggest = vi.fn(
      async (input: {
        changes: ReadonlyArray<{ extensionId: string; mode: string }>;
        reason: string;
      }) => ({
        status: "proposed" as const,
        proposalId: "prop-1",
        summary: `Propose ${String(input.changes.length)} change(s)`,
        expiresAt: "2026-12-29T23:00:00.000Z",
      }),
    );

    expect(isReservedBuiltinPlatformToolName(CONNECTORS_TOOL_NAME)).toBe(true);

    // Omitted when port lacks connectors capability
    expect(
      composeBuiltinPlatformToolSet({
        plugins: [builtinConnectorsToolPlugin],
        port: basePort(),
      }).definitions,
    ).toEqual([]);

    // Chat mode exposes read-only schema and refuses suggest
    const chatSet = composeBuiltinPlatformToolSet({
      plugins: [builtinConnectorsToolPlugin],
      port: {
        turn: {
          mode: "chat",
          inPlan: () => false,
          fullAccess: () => true,
          allowed: () => true,
        },
        connectors: {
          canSuggest: true,
          inspect,
          suggest,
        },
      },
    });
    expect(chatSet.definitions.map((d) => d.name)).toEqual([CONNECTORS_TOOL_NAME]);
    const chatSuggest = await chatSet.execute({
      name: CONNECTORS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [{ extensionId: "ext-a", mode: "pin" }],
        reason: "Need it here",
      }),
    });
    expect(chatSuggest).toMatchObject({ isError: true, result: { error: "unsupported" } });
    expect(suggest).not.toHaveBeenCalled();

    // Code mode in Plan still allows suggest (non-mutating review proposal)
    const codeSet = composeBuiltinPlatformToolSet({
      plugins: [builtinConnectorsToolPlugin],
      port: {
        turn: {
          mode: "code",
          inPlan: () => inPlan,
          fullAccess: () => false,
          allowed: () => allowed,
        },
        connectors: {
          canSuggest: true,
          inspect,
          suggest,
        },
      },
    });
    const helpOutcome = await codeSet.execute({
      name: CONNECTORS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "help" }),
    });
    expect(helpOutcome.isError).toBeUndefined();

    const inspected = await codeSet.execute({
      name: CONNECTORS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "inspect" }),
    });
    expect(inspected).toEqual({ result: { mode: "code", nextTurn: [] } });

    // Single change succeeds in Plan
    const single = await codeSet.execute({
      name: CONNECTORS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [{ extensionId: "ext-a", mode: "suppress" }],
        reason: "Not needed in this Project.",
      }),
    });
    expect(single).toMatchObject({ result: { status: "proposed", proposalId: "prop-1" } });

    // Strict 1-for-1 swap succeeds
    inPlan = false;
    const swap = await codeSet.execute({
      name: CONNECTORS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [
          { extensionId: "ext-old", mode: "suppress" },
          { extensionId: "ext-new", mode: "pin" },
        ],
        reason: "Swap docs server.",
      }),
    });
    expect(swap).toMatchObject({ result: { status: "proposed", proposalId: "prop-1" } });

    // Valid structural 2-change swap using suppress + inherit (e.g. restoring an inherited offer)
    // delegates effective-direction validation to the host proposal service.
    const restoreSwap = await codeSet.execute({
      name: CONNECTORS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [
          { extensionId: "ext-old", mode: "suppress" },
          { extensionId: "ext-inherited", mode: "inherit" },
        ],
        reason: "Restore inherited server instead.",
      }),
    });
    expect(restoreSwap).toMatchObject({ result: { status: "proposed", proposalId: "prop-1" } });

    // Structural validation still rejects duplicate extensionIds and >2 changes before calling host.
    const duplicateIds = await codeSet.execute({
      name: CONNECTORS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [
          { extensionId: "ext-a", mode: "pin" },
          { extensionId: "ext-a", mode: "suppress" },
        ],
        reason: "Duplicate extension.",
      }),
    });
    expect(duplicateIds).toMatchObject({ isError: true, result: { error: "invalid" } });

    const tooMany = await codeSet.execute({
      name: CONNECTORS_TOOL_NAME,
      inputJson: JSON.stringify({
        operation: "suggest",
        changes: [
          { extensionId: "ext-a", mode: "suppress" },
          { extensionId: "ext-b", mode: "pin" },
          { extensionId: "ext-c", mode: "inherit" },
        ],
        reason: "Three changes.",
      }),
    });
    expect(tooMany).toMatchObject({ isError: true, result: { error: "invalid" } });

    // Revoked turn authority refuses inspect & suggest immediately
    allowed = false;
    const revoked = await codeSet.execute({
      name: CONNECTORS_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "inspect" }),
    });
    expect(revoked).toMatchObject({ isError: true, result: { error: "tool-unavailable" } });
    expect(suggest).toHaveBeenCalledTimes(3);
  });
});
