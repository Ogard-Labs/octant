import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { AgentGrantClient } from "@octant/client-runtime/agent-grant-client";
import {
  DEFAULT_AGENT_GRANT_LIMITS,
  decodeAgentGrant,
  AgentOAuthConnectionId,
  AgentOAuthSignIn,
  type AgentAccessCommand,
  type AgentGrantView,
  type MessageSender,
} from "@octant/contracts";
import { SidebarThreadRowContent } from "../projects/SidebarThreadRowContent";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import type { AgentAccessAdministrationBridge } from "../shell/hostBridge";
import { AgentAccessSettingsSection } from "./AgentAccessSettingsSection";
import { AgentThreadAttributionProvider, useTurnSenders } from "./agentThreadAttribution";

const grantId = "63000000-0000-4000-8000-000000000001";
const projectId = "63000000-0000-4000-8000-000000000002";
const fingerprint = "a".repeat(64);
const projectNames = new Map([[projectId, "repo"]]);

const grant = decodeAgentGrant({
  grantId,
  scopeId: "63000000-0000-4000-8000-000000000003",
  name: "Home bot",
  scope: {
    projects: [projectId],
    modes: ["code"],
    highestLevel: "ask-first",
    threads: "own",
    tools: ["start_work", "read_thread"],
    limits: DEFAULT_AGENT_GRANT_LIMITS,
    direct: false,
  },
  state: "active",
  generation: 1,
  keys: [],
  createdAt: "2026-11-11T10:00:00.000Z",
  expiresAt: "2026-12-11T10:00:00.000Z",
});

const view: AgentGrantView = {
  grant,
  pendingClaims: [
    { grantId: grant.grantId, fingerprint, label: "laptop", claimedAt: grant.createdAt },
  ],
  directKey: false,
  threadsStarted: 2,
  turnsToday: 3,
};

function administration(answers: (command: AgentAccessCommand) => unknown, listed = view) {
  const commands: AgentAccessCommand[] = [];
  const bridge: AgentAccessAdministrationBridge = {
    agentAccessRequest: vi.fn(async (request) => {
      if (request.kind === "list")
        return { status: 200, body: { kind: "grants", grants: [listed] } };
      commands.push(request.command);
      return { status: 200, body: answers(request.command) };
    }),
  };
  return { bridge, commands };
}

describe("Settings › Agent access", () => {
  it("keeps the exact tools of a restricted grant when only its name changes", async () => {
    const user = userEvent.setup();
    const { bridge, commands } = administration(() => ({ kind: "grant", grant: view }));
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    await user.type(screen.getByLabelText("Name"), " renamed");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(commands[0]).toMatchObject({
      kind: "change",
      name: "Home bot renamed",
      scope: grant.scope,
    });
  });

  it("shows a read-only subset and preserves it when saving the grant", async () => {
    const user = userEvent.setup();
    const reader = {
      ...view,
      grant: {
        ...grant,
        scope: { ...grant.scope, tools: ["read_thread"], threads: "project", highestLevel: "auto" },
      },
    } satisfies AgentGrantView;
    const { bridge, commands } = administration(() => ({ kind: "grant", grant: reader }), reader);
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    expect(await screen.findByText(/read only · every thread in its Projects/i)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Change…" }));
    expect(screen.getByRole("checkbox", { name: "Read only" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(commands[0]).toMatchObject({ kind: "change", scope: reader.grant.scope });
  });

  it("starts at Ask first when enabling writes on a saved reader", async () => {
    const user = userEvent.setup();
    const reader = {
      ...view,
      grant: {
        ...grant,
        scope: { ...grant.scope, tools: ["list_threads"], highestLevel: "full-access" },
      },
    } satisfies AgentGrantView;
    const { bridge, commands } = administration(() => ({ kind: "grant", grant: reader }), reader);
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    await user.click(screen.getByRole("checkbox", { name: "Read only" }));
    expect(screen.getByRole("combobox", { name: "Highest access level" })).toHaveTextContent(
      "Ask first",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(commands[0]).toMatchObject({
      kind: "change",
      scope: {
        ...reader.grant.scope,
        highestLevel: "ask-first",
        tools: ["list_threads", "start_work", "send_message", "stop_turn"],
      },
    });
  });

  it("cannot silently give a write-only grant access to read work", async () => {
    const user = userEvent.setup();
    const writer = {
      ...view,
      grant: { ...grant, scope: { ...grant.scope, tools: ["send_message"] } },
    } satisfies AgentGrantView;
    const { bridge, commands } = administration(() => ({ kind: "grant", grant: writer }), writer);
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await user.click(await screen.findByRole("button", { name: "Change…" }));
    await user.click(screen.getByRole("checkbox", { name: "Read only" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Read only" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(commands[0]).toMatchObject({ kind: "change", scope: writer.grant.scope });
  });

  it("makes a read-only grant without carrying over write tools or changing thread visibility", async () => {
    const user = userEvent.setup();
    const { bridge, commands } = administration(() => ({ kind: "grant", grant: view }));
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await user.click(await screen.findByRole("button", { name: "New agent grant…" }));
    await user.type(screen.getByLabelText("Name"), "Dashboard");
    await user.click(screen.getByRole("checkbox", { name: "repo" }));
    await user.click(screen.getByRole("checkbox", { name: /Let it answer/ }));
    await user.click(screen.getByRole("checkbox", { name: "Read only" }));
    expect(screen.queryByRole("checkbox", { name: /Let it answer/ })).toBeNull();
    const threads = screen.getByRole("combobox", { name: "Threads it may read" });
    expect(threads).toHaveTextContent("Only threads it started");
    await chooseSelectFieldOption(user, threads, "Every thread in its Projects");
    await user.click(screen.getByRole("button", { name: "Make grant" }));
    expect(commands[0]).toMatchObject({
      kind: "create",
      draft: {
        scope: {
          projects: [projectId],
          threads: "project",
          highestLevel: "ask-first",
          tools: ["read_thread", "list_projects", "list_threads", "list_waiting"],
        },
      },
    });
  });

  it("lists what a grant allows and confirms a key that claimed its code", async () => {
    const { bridge, commands } = administration(() => ({ kind: "grant", grant: view }));
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    expect(
      await screen.findByText(/General threads in repo · up to Ask first · only its own threads/),
    ).toBeTruthy();
    expect(screen.getByText(/2 threads started · 3 turns today/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Confirm key" }));
    await waitFor(() => expect(commands).toEqual([{ kind: "confirm-key", grantId, fingerprint }]));
  });

  it("makes a grant, then shows the join command once", async () => {
    const { bridge, commands } = administration((command) =>
      command.kind === "create"
        ? { kind: "grant", grant: view }
        : {
            kind: "ticket",
            connectionCode: "octant-agent-1.abc",
            expiresAt: "2026-11-11T10:05:00.000Z",
          },
    );
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await userEvent.click(await screen.findByRole("button", { name: "New agent grant…" }));
    await userEvent.type(screen.getByLabelText("Name"), "Laptop agent");
    await userEvent.click(screen.getByRole("checkbox", { name: "repo" }));
    await userEvent.click(screen.getByRole("button", { name: "Make grant" }));
    expect(
      await screen.findByDisplayValue("octant agent-access join octant-agent-1.abc"),
    ).toBeTruthy();
    expect(commands.map((command) => command.kind)).toEqual(["create", "issue-ticket"]);
    expect(commands[0]).toMatchObject({
      draft: {
        name: "Laptop agent",
        days: 30,
        scope: { projects: [projectId], highestLevel: "ask-first" },
      },
    });
  });

  it("says why Make grant waits beside it, and a wrong number of days under its field", async () => {
    const { bridge } = administration(() => ({ kind: "grant", grant: view }));
    const user = userEvent.setup();
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await user.click(await screen.findByRole("button", { name: "New agent grant…" }));
    const makeGrant = screen.getByRole("button", { name: "Make grant" });
    expect(makeGrant).toBeDisabled();
    expect(makeGrant).toHaveAccessibleDescription("Add a name for this grant.");
    await user.type(screen.getByLabelText("Name"), "Laptop agent");
    expect(makeGrant).toHaveAccessibleDescription(
      "Choose a Project for general or folder threads.",
    );
    await user.click(screen.getByRole("checkbox", { name: "repo" }));
    expect(makeGrant).toBeEnabled();

    const days = screen.getByLabelText("Days until it ends (at most 90)");
    await user.clear(days);
    await user.type(days, "120");
    // A number, so nothing is said while the person is still typing it.
    expect(days).not.toHaveAttribute("aria-invalid");
    expect(makeGrant).toHaveAccessibleDescription("Fix the number of days.");
    await user.tab();
    expect(days).toHaveAttribute("aria-invalid", "true");
    expect(days).toHaveAccessibleDescription("Enter a whole number of days from 1 to 90.");
    await user.clear(days);
    await user.type(days, "45");
    expect(days).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByText("Enter a whole number of days from 1 to 90.")).toBeNull();
    expect(makeGrant).toBeEnabled();
  });

  it("a new grant does not include archive_thread or set_thread_model until the person ticks them", async () => {
    const { bridge, commands } = administration((command) =>
      command.kind === "create"
        ? { kind: "grant", grant: view }
        : {
            kind: "ticket",
            connectionCode: "octant-agent-1.abc",
            expiresAt: "2026-11-11T10:05:00.000Z",
          },
    );
    const user = userEvent.setup();
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    const makeGrant = async (name: string, tick: ReadonlyArray<string>) => {
      await user.click(await screen.findByRole("button", { name: "New agent grant…" }));
      await user.type(screen.getByLabelText("Name"), name);
      await user.click(screen.getByRole("checkbox", { name: "repo" }));
      for (const label of tick) await user.click(screen.getByRole("checkbox", { name: label }));
      await user.click(screen.getByRole("button", { name: "Make grant" }));
      await screen.findByDisplayValue("octant agent-access join octant-agent-1.abc");
      await user.click(screen.getByRole("button", { name: "Done" }));
    };
    await makeGrant("Plain", []);
    await makeGrant("Tidy", [
      "Let it archive and restore its threads",
      "Let it change the model of its threads",
    ]);
    const toolsOf = (index: number) => {
      const command = commands.filter((entry) => entry.kind === "create")[index];
      return command?.kind === "create" ? command.draft.scope.tools : [];
    };
    expect(toolsOf(0)).not.toContain("archive_thread");
    expect(toolsOf(0)).not.toContain("set_thread_model");
    expect(toolsOf(0)).not.toContain("answer_question");
    expect(toolsOf(1)).toEqual(expect.arrayContaining(["archive_thread", "set_thread_model"]));
    expect(toolsOf(1)).not.toContain("answer_question");
  });

  it("does not render an empty credential card when issuing the connection code is refused", async () => {
    const { bridge } = administration((command) =>
      command.kind === "create"
        ? { kind: "grant", grant: view }
        : {
            kind: "refused",
            reason: "listener-off",
            message:
              "Remote access is off. Turn it on in Settings › Computers & devices (or run octant listener enable on a headless host) first.",
          },
    );
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await userEvent.click(await screen.findByRole("button", { name: "New agent grant…" }));
    await userEvent.type(screen.getByLabelText("Name"), "Offline bot");
    await userEvent.click(screen.getByRole("checkbox", { name: "repo" }));
    await userEvent.click(screen.getByRole("button", { name: "Make grant" }));

    expect(
      await screen.findByText(
        /Remote access is off\. Turn it on in Settings › Computers & devices/,
      ),
    ).toBeVisible();
    expect(screen.queryByText("Connect Offline bot")).not.toBeInTheDocument();
  });

  it("surfaces a direct-key refusal even when issuing the connection code succeeded", async () => {
    const { bridge } = administration((command) => {
      if (command.kind === "create") return { kind: "grant", grant: view };
      if (command.kind === "issue-ticket") {
        return {
          kind: "ticket",
          connectionCode: "octant-agent-1.abc",
          expiresAt: "2026-11-11T10:05:00.000Z",
        };
      }
      return {
        kind: "refused",
        reason: "invalid",
        message: "Direct key could not be issued for this grant.",
      };
    });
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await userEvent.click(await screen.findByRole("button", { name: "New agent grant…" }));
    await userEvent.type(screen.getByLabelText("Name"), "Direct bot");
    await userEvent.click(screen.getByRole("checkbox", { name: "repo" }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Also allow a direct key/ }));
    await userEvent.click(screen.getByRole("button", { name: "Make grant" }));

    expect(
      await screen.findByDisplayValue("octant agent-access join octant-agent-1.abc"),
    ).toBeVisible();
    expect(await screen.findByText("Direct key could not be issued for this grant.")).toBeVisible();
  });

  it("warns once before the first Full access pick for a grant, and gives the grant Full access once confirmed", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
    try {
      const { bridge, commands } = administration((command) =>
        command.kind === "create"
          ? { kind: "grant", grant: view }
          : {
              kind: "ticket",
              connectionCode: "octant-agent-1.abc",
              expiresAt: "2026-11-11T10:05:00.000Z",
            },
      );
      const user = userEvent.setup();
      render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
      await user.click(await screen.findByRole("button", { name: "New agent grant…" }));
      await user.type(screen.getByLabelText("Name"), "Laptop agent");
      await user.click(screen.getByRole("checkbox", { name: "repo" }));
      const level = () => screen.getByRole("combobox", { name: "Highest access level" });

      // Cancelling leaves the level where it was.
      await chooseSelectFieldOption(user, level(), "Full access");
      const warning = await screen.findByRole("dialog", { name: "Use Full access?" });
      expect(warning).toHaveTextContent("without asking, with no sandbox");
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      expect(level()).toHaveTextContent("Ask first");

      await chooseSelectFieldOption(user, level(), "Full access");
      await user.click(await screen.findByRole("button", { name: "Use Full access" }));
      expect(level()).toHaveTextContent("Full access");

      // Seen once on this machine, it does not ask again.
      await chooseSelectFieldOption(user, level(), "Auto");
      await chooseSelectFieldOption(user, level(), "Full access");
      expect(screen.queryByRole("dialog", { name: "Use Full access?" })).toBeNull();

      await user.click(screen.getByRole("button", { name: "Make grant" }));
      await waitFor(() =>
        expect(commands[0]).toMatchObject({
          draft: { scope: { highestLevel: "full-access" } },
        }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lets a paired device revoke a grant and stop its turns, and offers nothing else", async () => {
    const revoke = vi.fn(async () => ({ kind: "done" as const }));
    const client: AgentGrantClient = {
      grants: async () => ({ kind: "grants", grants: [view] }),
      threads: async () => ({ threads: [] }),
      revoke,
      command: vi.fn(),
    };
    render(<AgentAccessSettingsSection client={client} projectNames={projectNames} />);
    await userEvent.click(await screen.findByRole("button", { name: "Revoke Home bot" }));
    expect(screen.queryByRole("button", { name: "New agent grant…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirm key" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Revoke Home bot?" })).toHaveAccessibleDescription(
      /keep running unless you stop them\.$/,
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Also stop its running turns" }));
    await userEvent.click(screen.getByRole("button", { name: "Revoke grant" }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith({ grantId, stopRunningTurns: true }));
  });

  it("lets a Read only device revoke a grant without offering to stop its running turns", async () => {
    const revoke = vi.fn(async () => ({ kind: "done" as const }));
    const client: AgentGrantClient = {
      grants: async () => ({ kind: "grants", grants: [view] }),
      threads: async () => ({ threads: [] }),
      revoke,
      command: vi.fn(),
    };
    render(
      <AgentAccessSettingsSection
        canStopTurns={false}
        client={client}
        projectNames={projectNames}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Revoke Home bot" }));
    expect(screen.queryByRole("checkbox", { name: "Also stop its running turns" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Revoke grant" }));
    await waitFor(() => expect(revoke).toHaveBeenCalledWith({ grantId, stopRunningTurns: false }));
  });
});

const connectionId = "a".repeat(32);
const decodeAgentOAuthConnectionId = Schema.decodeUnknownSync(AgentOAuthConnectionId);
const decodeSignIn = Schema.decodeUnknownSync(AgentOAuthSignIn);
const signedInView: AgentGrantView = {
  ...view,
  pendingClaims: [],
  signIns: [
    decodeSignIn({
      connectionId,
      clientName: "Claude Code",
      returnHost: "127.0.0.1",
      originKind: "this-computer",
      signedInAt: "2026-11-12T09:00:00.000Z",
      expiresAt: "2026-12-12T09:00:00.000Z",
      lastUsedAt: "2026-11-13T09:00:00.000Z",
      lastSourceClass: "loopback",
    }),
  ],
};

function administrationFor(
  list: AgentGrantView,
  answers: (command: AgentAccessCommand) => unknown,
) {
  const commands: AgentAccessCommand[] = [];
  const bridge: AgentAccessAdministrationBridge = {
    agentAccessRequest: vi.fn(async (request) => {
      if (request.kind === "list") return { status: 200, body: { kind: "grants", grants: [list] } };
      commands.push(request.command);
      return { status: 200, body: answers(request.command) };
    }),
  };
  return { bridge, commands };
}

describe("Settings › Agent access › Sign in an app", () => {
  it("makes a sign-in code for a grant, says how long it works, and copies it", async () => {
    const { bridge, commands } = administrationFor(view, () => ({
      kind: "sign-in-code",
      grantId,
      code: "K7QM-4TZP-2WXR",
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    }));
    const user = userEvent.setup();
    render(
      <AgentAccessSettingsSection
        administration={bridge}
        endpoints={{ loopbackUrl: "http://127.0.0.1:4310" }}
        projectNames={projectNames}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Sign in an app" }));
    expect(await screen.findByDisplayValue("K7QM-4TZP-2WXR")).toBeVisible();
    expect(screen.getByText(/Works once, only for Home bot, for [45]:\d\d more/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy On this computer address" })).toBeVisible();
    expect(commands).toEqual([{ kind: "issue-sign-in-code", grantId }]);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(await navigator.clipboard.readText()).toBe("K7QM-4TZP-2WXR");
  });

  it("offers Sign in an app as the last step after making a grant", async () => {
    const { bridge, commands } = administrationFor(view, (command) =>
      command.kind === "create"
        ? { kind: "grant", grant: view }
        : command.kind === "issue-ticket"
          ? {
              kind: "ticket",
              connectionCode: "octant-agent-1.abc",
              expiresAt: "2026-11-11T10:05:00.000Z",
            }
          : {
              kind: "sign-in-code",
              grantId,
              code: "K7QM-4TZP-2WXR",
              expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            },
    );
    const user = userEvent.setup();
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await user.click(await screen.findByRole("button", { name: "New agent grant…" }));
    await user.type(screen.getByLabelText("Name"), "Laptop agent");
    await user.click(screen.getByRole("checkbox", { name: "repo" }));
    await user.click(screen.getByRole("button", { name: "Make grant" }));
    await screen.findByDisplayValue("octant agent-access join octant-agent-1.abc");
    const buttons = screen.getAllByRole("button", { name: "Sign in an app" });
    await user.click(buttons[0] as HTMLElement);
    expect(await screen.findByDisplayValue("K7QM-4TZP-2WXR")).toBeVisible();
    expect(commands.at(-1)).toEqual({ kind: "issue-sign-in-code", grantId });
  });

  it("lists the apps signed in under a grant and signs one out", async () => {
    const { bridge, commands } = administrationFor(signedInView, () => ({ kind: "done" }));
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    expect(await screen.findByText(/Calls itself Claude Code/)).toBeVisible();
    expect(screen.getByText(/last used .* on this computer/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Sign out Claude Code" }));
    await waitFor(() =>
      expect(commands).toEqual([
        {
          kind: "sign-out-app",
          grantId,
          connectionId: decodeAgentOAuthConnectionId(connectionId),
        },
      ]),
    );
    expect(await screen.findByText("Signed out Claude Code.")).toBeVisible();
  });

  it("shows nothing extra for a grant no app has signed in to", async () => {
    const { bridge } = administrationFor(view, () => ({ kind: "done" }));
    render(<AgentAccessSettingsSection administration={bridge} projectNames={projectNames} />);
    await screen.findByText(/2 threads started/);
    expect(screen.queryByText(/Calls itself/)).toBeNull();
  });
});

describe("Settings › Agent access › Connect an app", () => {
  const endpoint = "http://127.0.0.1:4310/api/agent-access/mcp";
  const setups: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
    [
      "Claude Code",
      [`claude mcp add --transport http octant ${endpoint}`, "claude mcp login octant"],
    ],
    ["Codex", [`codex mcp add octant --url ${endpoint}`, "codex mcp login octant"]],
    ["OpenCode", [`"url": "${endpoint}"`, "opencode mcp auth octant"]],
    [
      "Hermes Agent",
      [`hermes mcp add octant --url ${endpoint} --auth oauth`, "hermes mcp login octant"],
    ],
    [
      "OpenClaw",
      [
        `openclaw mcp set octant '{"url":"${endpoint}","transport":"streamable-http","auth":"oauth"}'`,
        "openclaw mcp login octant",
      ],
    ],
    ["Other MCP client", [endpoint]],
    [
      "Bridge (no OAuth)",
      [
        "octant agent-access join <connection code>",
        "octant agent mcp --connection octant-agent.json",
      ],
    ],
  ];

  it.each(setups)("shows the right setup for %s and copies it", async (label, texts) => {
    const { bridge } = administrationFor(view, () => ({ kind: "done" }));
    const user = userEvent.setup();
    render(
      <AgentAccessSettingsSection
        administration={bridge}
        endpoints={{ loopbackUrl: "http://127.0.0.1:4310" }}
        projectNames={projectNames}
      />,
    );
    await screen.findByText(/2 threads started/);
    await user.click(screen.getByRole("button", { name: "Set up an app…" }));
    await chooseSelectFieldOption(user, screen.getByRole("combobox", { name: "App" }), label);
    for (const text of texts) {
      expect(
        screen
          .getAllByRole("textbox")
          .some((box) => (box as HTMLTextAreaElement).value.includes(text)),
      ).toBe(true);
    }
    const copies = screen.getAllByRole("button", { name: /^Copy / });
    await user.click(copies[0] as HTMLElement);
    expect(await navigator.clipboard.readText()).toContain(texts[0]);
  });

  it("offers this computer's address and the Tailscale one when Tailscale HTTPS is on", async () => {
    const { bridge } = administrationFor(view, () => ({ kind: "done" }));
    const user = userEvent.setup();
    render(
      <AgentAccessSettingsSection
        administration={bridge}
        endpoints={{
          loopbackUrl: "http://127.0.0.1:4310",
          pairedOrigin: "https://mac.tail1234.ts.net:8443",
        }}
        projectNames={projectNames}
      />,
    );
    await screen.findByText(/2 threads started/);
    await user.click(screen.getByRole("button", { name: "Set up an app…" }));
    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Address" }),
      "Over Tailscale",
    );
    expect(
      screen
        .getAllByRole("textbox")
        .some((box) =>
          (box as HTMLTextAreaElement).value.includes(
            "claude mcp add --transport http octant https://mac.tail1234.ts.net:8443/api/agent-access/mcp",
          ),
        ),
    ).toBe(true);
  });

  it("keeps the setup but says agents connect only while Remote access is on, when it is off", async () => {
    const listener = (state: "disabled" | "ready") => async () => ({
      enabled: state === "ready",
      state,
      hostname: null,
      port: null,
      origin: null,
      exposureClass: null,
      certificateFingerprint: null,
      certificateReady: false,
      certificateSource: null,
      tlsPin: null,
    });
    const note = "Agents can connect only while Remote access is on.";
    const { bridge } = administrationFor(view, () => ({ kind: "done" }));
    const user = userEvent.setup();
    const shown = render(
      <AgentAccessSettingsSection
        administration={bridge}
        endpoints={{ loopbackUrl: "http://127.0.0.1:4310", readListener: listener("disabled") }}
        projectNames={projectNames}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Set up an app…" }));
    expect(await screen.findByText(note)).toBeVisible();
    expect(
      screen.getByDisplayValue(`claude mcp add --transport http octant ${endpoint}`),
    ).toBeVisible();
    shown.unmount();
    render(
      <AgentAccessSettingsSection
        administration={bridge}
        endpoints={{ loopbackUrl: "http://127.0.0.1:4310", readListener: listener("ready") }}
        projectNames={projectNames}
      />,
    );
    await screen.findByText(/2 threads started/);
    await user.click(screen.getByRole("button", { name: "Set up an app…" }));
    await waitFor(() => expect(screen.queryByText(note)).toBeNull());
  });
});

describe("Started by", () => {
  it("names the outside agent on the sidebar row of a thread it started, and nothing on others", async () => {
    const client: AgentGrantClient = {
      grants: async () => ({ kind: "grants", grants: [] }),
      revoke: async () => ({ kind: "done" }),
      command: async () => ({ kind: "done" }),
      threads: async () => ({
        threads: [
          { threadId: "t-agent", grantId: view.grant.grantId, agentName: "Home bot", mode: "code" },
        ],
      }),
    };
    render(
      <AgentThreadAttributionProvider client={client}>
        <SidebarThreadRowContent threadId="t-agent" title="Fix the failing test" />
        <SidebarThreadRowContent threadId="t-mine" title="My own thread" />
      </AgentThreadAttributionProvider>,
    );
    expect(await screen.findByText("Started by Home bot")).toBeTruthy();
    expect(screen.getAllByText(/Started by/)).toHaveLength(1);
  });
});

describe("the sender of a turn an outside agent sent", () => {
  function Prompt(props: {
    readonly threadId: string;
    readonly turnKey: string;
    readonly copied?: boolean;
    readonly recorded?: MessageSender;
  }) {
    const sender = useTurnSenders()(
      props.recorded,
      props.threadId,
      props.turnKey,
      undefined,
      props.copied,
    );
    return sender === undefined ? null : <p>{`${sender.kind}: ${String(sender.name)}`}</p>;
  }

  it("is the outside agent for each turn it sent, by the id the turn keeps, also once copied into a branch, and nothing under others", async () => {
    const agentTurn = "64000000-0000-4000-8000-000000000001";
    const personTurn = "64000000-0000-4000-8000-000000000002";
    const client: AgentGrantClient = {
      grants: async () => ({ kind: "grants", grants: [] }),
      revoke: async () => ({ kind: "done" }),
      command: async () => ({ kind: "done" }),
      threads: async () => ({
        threads: [],
        turns: [{ threadId: "t-project", turnKey: agentTurn, agentName: "Home bot" }],
      }),
    };
    render(
      <AgentThreadAttributionProvider client={client}>
        <Prompt threadId="t-project" turnKey={agentTurn} />
        <Prompt threadId="t-project" turnKey={personTurn} />
        <Prompt threadId="t-other" turnKey={agentTurn} />
        <Prompt threadId="t-branch" turnKey={agentTurn} copied />
        <Prompt threadId="t-branch" turnKey={personTurn} copied />
      </AgentThreadAttributionProvider>,
    );
    expect(await screen.findAllByText("outside-agent: Home bot")).toHaveLength(2);
    expect(screen.getAllByText(/outside-agent/)).toHaveLength(2);
  });

  it("names the agent as its grant is now, keeps the recorded name past the list, and leaves another sender alone", async () => {
    const turn = (n: number) => `64000000-0000-4000-8000-00000000000${String(n)}`;
    const client: AgentGrantClient = {
      grants: async () => ({ kind: "grants", grants: [] }),
      revoke: async () => ({ kind: "done" }),
      command: async () => ({ kind: "done" }),
      threads: async () => ({
        threads: [],
        turns: [1, 3].map((n) => ({ threadId: "t", turnKey: turn(n), agentName: "New name" })),
      }),
    };
    const agent: MessageSender = { kind: "outside-agent", name: "Old name" };
    render(
      <AgentThreadAttributionProvider client={client}>
        <Prompt recorded={agent} threadId="t" turnKey={turn(1)} />
        <Prompt recorded={agent} threadId="t" turnKey={turn(2)} />
        <Prompt recorded={{ kind: "thread", threadId: turn(9) }} threadId="t" turnKey={turn(3)} />
      </AgentThreadAttributionProvider>,
    );
    expect(await screen.findByText("outside-agent: New name")).toBeVisible();
    expect(screen.getByText("outside-agent: Old name")).toBeVisible();
    expect(screen.getByText("thread: undefined")).toBeVisible();
  });
});
