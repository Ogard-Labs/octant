import type { AgentMentionCatalog } from "@octant/contracts/agent-mentions";
import type { ReadAgentMentions } from "@octant/client-runtime/agent-mentions";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { OctantCommandProvider } from "../palette/CommandRegistry";
import type { OctantCommand } from "../palette/commandModel";
import {
  ComposerSlashTypeahead,
  providerCommandEntries,
  slashCommandRows,
  useComposerSlashCommands,
  type ComposerProviderCommands,
} from "./useComposerSlashCommands";
import {
  ComposerAtTypeahead,
  useComposerAtMenu,
  useThreadProviderMentions,
  type AtMenuFiles,
  type ComposerProviderMentions,
} from "./useComposerAtMenu";
import { ThreadNativeSetupProvider } from "../providers/ThreadNativeSetupControl";
import {
  decodeAggregateVersion,
  decodeProviderInstanceId,
  decodeProviderModel,
  decodeUtcTimestamp,
} from "@octant/contracts";
import { ComposerInput, type ComposerInputElement } from "./ComposerInput";
import type { PickerGroup } from "@octant/domain";
import {
  serverConnectorReach,
  type ServerConnectorReach,
} from "../folderless/useServerConnectorReach";

const COMMANDS: ReadonlyArray<OctantCommand> = [
  {
    id: "skill:review",
    title: "Review",
    group: "Skills",
    detail: "Skill",
    keywords: ["review"],
    action: { kind: "address", reference: "$review" },
  },
  {
    id: "plugin:@docs/search",
    title: "Docs search",
    group: "Plugins",
    detail: "MCP server · Docs",
    keywords: ["mcp"],
    action: { kind: "address", reference: "@docs/search" },
  },
  {
    id: "connector:@notes/server",
    title: "Notes",
    group: "Connectors",
    detail: "Connector",
    keywords: ["connector"],
    action: { kind: "address", reference: "@notes/server" },
  },
  {
    id: "settings:open",
    title: "Open Settings",
    group: "Settings",
    action: { kind: "run", run: () => undefined },
  },
];

function Harness(props: {
  readonly resolve: (reference: string) => Promise<boolean>;
  readonly files?: AtMenuFiles;
  readonly provider?: ComposerProviderCommands;
  readonly mentions?: ComposerProviderMentions;
  readonly serverReach?: ServerConnectorReach;
}) {
  const [draft, setDraft] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const at = useComposerAtMenu({
    draft,
    onDraftChange: setDraft,
    onResolveExtensionReference: props.resolve,
    textarea: () => textarea.current,
    ...(props.files === undefined ? {} : { files: props.files }),
    provider: props.mentions,
    serverReach: props.serverReach,
  });
  const slash = useComposerSlashCommands({
    draft,
    onDraftChange: setDraft,
    onResolveExtensionReference: props.resolve,
    textarea: () => textarea.current,
    provider: props.provider,
    providerMentions: props.mentions,
    serverReach: props.serverReach,
  });
  return (
    <>
      <textarea
        aria-label="Message"
        ref={textarea}
        value={draft}
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          at.sync(event.currentTarget.value, event.currentTarget.selectionStart);
          slash.sync(event.currentTarget.value, event.currentTarget.selectionStart);
        }}
        onKeyDown={(event) => {
          if (!at.handleKeyDown(event)) slash.handleKeyDown(event);
        }}
        onKeyUp={(event) => {
          at.sync(event.currentTarget.value, event.currentTarget.selectionStart);
          slash.sync(event.currentTarget.value, event.currentTarget.selectionStart);
        }}
      />
      <ComposerAtTypeahead controller={at} />
      <ComposerSlashTypeahead controller={slash} />
      <button disabled={at.resolving || slash.resolving}>Send</button>
    </>
  );
}

function renderComposer(resolve: (reference: string) => Promise<boolean>, files?: AtMenuFiles) {
  return render(
    <OctantCommandProvider commands={COMMANDS}>
      <Harness resolve={resolve} {...(files === undefined ? {} : { files })} />
    </OctantCommandProvider>,
  );
}

describe("composer / menu", () => {
  const run = { kind: "run", run: () => undefined } as const;
  const sources = {
    thread: [{ id: "babysit-pr", title: "/babysit", group: "Actions", action: run }],
    window: [
      { id: "destination:reports", title: "Reports", group: "Go to", action: run },
      { id: "thread:chat:1", title: "Rename the docs", group: "Threads", action: run },
      { id: "thread:front:pin", title: "Pin", group: "Threads", action: run },
      { id: "thread:front:snooze:today", title: "Snooze · Today", group: "Threads", action: run },
      { id: "thread:reply-detail:high", title: "Show high", group: "Threads", action: run },
      {
        id: "skill:docs",
        title: "Docs skill",
        group: "Skills",
        action: { kind: "address", reference: "$docs" },
      },
    ],
    artifacts: [
      {
        id: "artifact-command:doc",
        title: "/doc",
        rankedTitle: "doc",
        group: "Artifacts",
        action: { kind: "address", reference: "/doc " },
      },
    ],
    provider: [
      {
        id: "provider-command:review",
        title: "/review",
        rankedTitle: "review",
        group: "Provider commands",
        action: { kind: "address", reference: "/review " },
      },
    ],
    prompts: [],
  } satisfies Parameters<typeof slashCommandRows>[0];
  const listed = (query: string, from: Parameters<typeof slashCommandRows>[0] = sources) =>
    slashCommandRows(from, query).map(({ group, commands }) => [
      group,
      ...commands.map(({ title }) => title),
    ]);

  it("opens on the thread's, the artifact and the provider's commands, with no pages or threads", () => {
    expect(listed("")).toEqual([
      ["This thread", "/babysit", "Pin"],
      ["Artifacts", "/doc"],
      ["Provider commands", "/review"],
    ]);
  });

  it("adds pages, threads and the thread's finer choices once the query names them", () => {
    expect(listed("rep")).toEqual([["Go to", "Reports"]]);
    expect(listed("snooze")).toEqual([["This thread", "Snooze · Today"]]);
    // A command that starts with the query stands before a thread that holds it.
    expect(listed("doc")).toEqual([
      ["Artifacts", "/doc"],
      ["Threads", "Rename the docs"],
    ]);
  });

  it("lists what there is where a composer has no commands of its own", () => {
    const window = sources.window.filter(({ group }) => group === "Go to");
    expect(listed("", { thread: [], window, artifacts: [], provider: [], prompts: [] })).toEqual([
      ["Go to", "Reports"],
    ]);
  });

  const provider: ComposerProviderCommands = {
    label: "Claude Code",
    commands: [{ name: "review", description: "Review a pull request", argumentHint: "<pr>" }],
  };

  it("lists the provider's own commands beside Octant's skills and writes the chosen one into the message", async () => {
    const user = userEvent.setup();
    render(
      <OctantCommandProvider commands={COMMANDS}>
        <Harness resolve={vi.fn(async () => true)} provider={provider} />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "/");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "ReviewSkill",
      "/reviewClaude Code's own · <pr> · Review a pull request",
    ]);
    // Each group's name is said once, as the label over its rows.
    expect(screen.getByRole("group", { name: "Provider commands" })).toContainElement(
      screen.getByRole("option", { name: /\/review/ }),
    );
    await user.click(screen.getByRole("option", { name: /\/review/ }));
    expect(message).toHaveValue("/review ");
  });

  it("deduplicates Claude slash-invoked skills out of Provider commands and keeps them under Skills", async () => {
    const user = userEvent.setup();
    render(
      <OctantCommandProvider commands={[]}>
        <Harness
          resolve={vi.fn(async () => true)}
          provider={{
            label: "Claude Code",
            commands: [
              { name: "deploy", description: "Deploy the app" },
              { name: "compact", description: "Compact the conversation" },
            ],
          }}
          mentions={{
            label: "Claude Code",
            mentions: [
              {
                kind: "skill",
                name: "deploy",
                invocation: "/",
                scope: "project",
                description: "Deploy the app",
              },
            ],
          }}
        />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "/");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "/deployProject · Claude Code's own skill · Deploy the app",
      "/compactClaude Code's own · Compact the conversation",
    ]);
    await user.click(screen.getByRole("option", { name: /\/deploy/ }));
    expect(message).toHaveValue("/deploy ");
  });

  it("opens Skills mid-sentence on $ and stays closed when no skill matches", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn(async (_reference: string) => true);
    render(
      <OctantCommandProvider commands={COMMANDS}>
        <Harness
          resolve={resolve}
          mentions={{
            label: "Codex",
            mentions: [
              { kind: "skill", name: "tidy", description: "Tidy the code" },
              { kind: "plugin", name: "docs", description: "Search the docs" },
            ],
          }}
        />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "Cost is $50");
    expect(screen.queryByRole("listbox", { name: "Skills you can use" })).toBeNull();

    await user.clear(message);
    await user.type(message, "Please run $ti");
    const list = screen.getByRole("listbox", { name: "Skills you can use" });
    expect(
      within(list)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["$tidyCodex's own skill · Tidy the code"]);
    await user.click(within(list).getByRole("option", { name: /\$tidy/ }));
    expect(message).toHaveValue("Please run $tidy ");
    expect(resolve).not.toHaveBeenCalled();

    await user.type(message, "and $rev");
    await user.click(screen.getByRole("option", { name: /Review/ }));
    expect(resolve).toHaveBeenCalledExactlyOnceWith("$review");
    expect(message).toHaveValue("Please run $tidy and ");
  });

  it("leaves out a provider's command that Octant's own artifact command would always take", () => {
    const rows = providerCommandEntries({
      label: "Claude Code",
      commands: ["doc", "sheet", "deck", "design", "Deck", "docs", "review"].map((name) => ({
        name,
      })),
    });
    expect(rows.map((row) => row.title)).toEqual(["/Deck", "/docs", "/review"]);
  });

  it("says no commands match a word none of them start with", async () => {
    const user = userEvent.setup();
    render(
      <OctantCommandProvider commands={COMMANDS}>
        <Harness resolve={vi.fn(async () => true)} provider={provider} />
      </OctantCommandProvider>,
    );
    await user.type(screen.getByRole("textbox", { name: "Message" }), "/zzq");
    expect(screen.getByText("No commands match. Leaving this as ordinary text.")).toHaveAttribute(
      "role",
      "status",
    );
  });
});

describe("composer @ menu", () => {
  it("lists plugin servers and connectors in @, and moves skills to / and $", async () => {
    const user = userEvent.setup();
    renderComposer(vi.fn(async () => true));
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "@");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Docs searchMCP server · Docs",
      "NotesConnector",
    ]);
    await user.clear(message);
    await user.type(message, "/");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "ReviewSkill",
    ]);
  });

  it("offers only a connector reached over an address on a thread in a server Project, and shows skills and local servers as unavailable", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn(async (_reference: string) => true);
    // Notes is reached over an address; Docs search starts a program here.
    const serverReach = serverConnectorReach(
      {
        packages: [
          {
            packageId: "94000000-0000-4000-8000-000000000012",
            slug: "notes",
            components: [{ component: { id: "server" } }],
          },
          {
            packageId: "94000000-0000-4000-8000-000000000022",
            slug: "docs",
            components: [{ component: { id: "search" } }],
          },
        ],
      } as never,
      {
        servers: [
          {
            packageId: "94000000-0000-4000-8000-000000000012",
            componentId: "server",
            transport: "streamable-http",
          },
          {
            packageId: "94000000-0000-4000-8000-000000000022",
            componentId: "search",
            transport: "stdio",
          },
        ],
      } as never,
    );
    render(
      <OctantCommandProvider commands={COMMANDS}>
        <Harness resolve={resolve} serverReach={serverReach} />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "@");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Docs searchRuns only on this computer",
      "NotesConnector",
    ]);
    expect(screen.getByRole("option", { name: /Docs search/ })).toBeDisabled();
    await user.click(screen.getByRole("option", { name: /Docs search/ }));
    expect(resolve).not.toHaveBeenCalled();
    await user.click(screen.getByRole("option", { name: /Notes/ }));
    expect(resolve).toHaveBeenCalledExactlyOnceWith("@notes/server");

    await user.clear(message);
    await user.type(message, "$");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "ReviewRuns only on this computer",
    ]);
    expect(screen.getByRole("option", { name: /Review/ })).toBeDisabled();
  });

  it("keeps typing available and focus in the message while a chosen skill resolves from $", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<boolean>();
    const resolve = vi.fn((_reference: string) => pending.promise);
    renderComposer(resolve);
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "Use $rev");
    await user.click(screen.getByRole("option", { name: /Review/ }));
    expect(resolve).toHaveBeenCalledExactlyOnceWith("$review");
    expect(message).toHaveFocus();
    expect(message).toHaveValue("Use ");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await user.keyboard("now");
    expect(message).toHaveValue("Use now");
    await act(async () => {
      pending.resolve(true);
      await pending.promise;
    });
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("keeps the arrowed-to row when the key comes back up on the same token", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn(async (_reference: string) => true);
    renderComposer(resolve);
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "@");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(resolve).toHaveBeenCalledExactlyOnceWith("@notes/server");
  });

  it("lists provider plugins in @ and provider skills in / and $, writing each one's own reference", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn(async (_reference: string) => true);
    const mentions: ComposerProviderMentions = {
      label: "Codex",
      mentions: [
        { kind: "skill", name: "tidy", description: "Tidy the code" },
        { kind: "plugin", name: "docs", description: "Search the docs" },
      ],
    };
    render(
      <OctantCommandProvider commands={COMMANDS}>
        <Harness resolve={resolve} mentions={mentions} />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "@");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "Docs searchMCP server · Docs",
      "NotesConnector",
      "@docsCodex's own plugin · Search the docs",
    ]);
    await user.clear(message);
    await user.type(message, "/");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "ReviewSkill",
      "$tidyCodex's own skill · Tidy the code",
    ]);
    await user.clear(message);
    await user.type(message, "Ask $ti");
    await user.click(screen.getByRole("option", { name: /\$tidy/ }));
    // The provider resolves its own reference at send; Octant's resolver is not asked.
    expect(message).toHaveValue("Ask $tidy ");
    expect(message).toHaveFocus();
    expect(resolve).not.toHaveBeenCalled();
    await user.type(message, "@do");
    await user.click(screen.getByRole("option", { name: /@docs/ }));
    expect(message).toHaveValue("Ask $tidy @docs ");
  });

  it("labels Project Codex skills as Project beside account skills in /, inserts $name, and renders no disabled rows when off", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn(async (_reference: string) => true);
    const loadOn = vi.fn(async () => [
      {
        kind: "skill" as const,
        name: "local",
        scope: "project" as const,
        description: "Deploy this Project",
      },
      { kind: "skill" as const, name: "tidy", description: "Tidy the code" },
    ]);
    const loadOff = vi.fn(async () => [
      { kind: "skill" as const, name: "tidy", description: "Tidy the code" },
    ]);
    const accountOnly: ComposerProviderMentions = {
      label: "Codex",
      mentions: [{ kind: "skill", name: "tidy", description: "Tidy the code" }],
      scopeKey: "code:thread-1:on",
      load: loadOn,
    };
    const rendered = render(
      <OctantCommandProvider commands={COMMANDS}>
        <Harness resolve={resolve} mentions={accountOnly} />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "/");
    expect(loadOn).toHaveBeenCalledTimes(1);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "ReviewSkill",
      "$localProject · Codex's own skill · Deploy this Project",
      "$tidyCodex's own skill · Tidy the code",
    ]);

    // Typing to filter the open `/` menu does not re-query the server on each keystroke.
    await user.type(message, "loc");
    expect(loadOn).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "$localProject · Codex's own skill · Deploy this Project",
    ]);
    await user.click(screen.getByRole("option", { name: /\$local/ }));
    expect(message).toHaveValue("$local ");
    expect(resolve).not.toHaveBeenCalled();

    // Turning Project skills off changes the scope: stale Project skills drop and no greyed/disabled row appears.
    rendered.rerender(
      <OctantCommandProvider commands={COMMANDS}>
        <Harness
          resolve={resolve}
          mentions={{
            label: "Codex",
            mentions: [{ kind: "skill", name: "tidy", description: "Tidy the code" }],
            scopeKey: "code:thread-1:off",
            load: loadOff,
          }}
        />
      </OctantCommandProvider>,
    );
    await user.clear(message);
    await user.type(message, "/");
    expect(loadOff).toHaveBeenCalledTimes(1);
    const optionsWhenOff = screen.getAllByRole("option");
    expect(optionsWhenOff.map((option) => option.textContent)).toEqual([
      "ReviewSkill",
      "$tidyCodex's own skill · Tidy the code",
    ]);
    expect(screen.queryByRole("option", { name: /\$local/ })).toBeNull();
    for (const option of optionsWhenOff) {
      expect(option).not.toBeDisabled();
      expect(option).not.toHaveAttribute("aria-disabled", "true");
    }
  });

  it("opens the / and $ menus for a Project Codex skill even when the account has no skills of its own", async () => {
    const user = userEvent.setup();
    const load = vi.fn(async () => [
      { kind: "skill" as const, name: "project-only", scope: "project" as const },
    ]);
    render(
      <OctantCommandProvider commands={[]}>
        <Harness
          resolve={vi.fn(async () => true)}
          mentions={{ label: "Codex", mentions: [], scopeKey: "code:thread-2:on", load }}
        />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "$");
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "$project-onlyProject · Codex's own skill",
    ]);
    await user.click(screen.getByRole("option", { name: /\$project-only/ }));
    expect(message).toHaveValue("$project-only ");
  });

  it("refreshes thread provider mentions through ThreadNativeSetupProvider when setup revision changes", async () => {
    const user = userEvent.setup();
    const instanceId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000099");
    const groups: ReadonlyArray<PickerGroup> = [
      {
        instance: {
          id: instanceId,
          displayName: "Codex",
          driverKind: "codex",
          configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
          enabled: true,
          environmentPolicy: "inherit-host",
          nativeSetup: true,
          version: decodeAggregateVersion(1),
          createdAt: decodeUtcTimestamp("2026-11-19T00:00:00.000Z"),
          updatedAt: decodeUtcTimestamp("2026-11-19T00:00:00.000Z"),
        },
        runtime: { kind: "codex-cli", label: "Codex CLI" } as never,
        readiness: "ready",
        driverLabel: "Codex",
        endpointHost: undefined,
        executionHost: "local",
        sections: [],
        providerMentions: [{ kind: "skill", name: "tidy", description: "Tidy the code" }],
      },
    ];
    const readMentions = vi
      .fn()
      .mockResolvedValueOnce([
        { kind: "skill", name: "local", scope: "project", description: "Deploy" },
        { kind: "skill", name: "tidy", description: "Tidy the code" },
      ])
      .mockResolvedValueOnce([{ kind: "skill", name: "tidy", description: "Tidy the code" }]);

    function ThreadHarness() {
      const mentions = useThreadProviderMentions(groups, {
        kind: "thread",
        mode: "code",
        threadId: "80000000-0000-4000-8000-000000000098",
        providerInstanceId: instanceId,
        executionPolicy: "approval-gated",
      });
      return (
        <Harness
          resolve={vi.fn(async () => true)}
          {...(mentions === undefined ? {} : { mentions })}
        />
      );
    }

    const baseServices = {
      instances: [{ id: instanceId, driverKind: "codex" as const }],
      read: vi.fn(async () => "inherit" as const),
      change: vi.fn(async () => "off" as const),
      readMentions,
    };

    const rendered = render(
      <OctantCommandProvider commands={[]}>
        <ThreadNativeSetupProvider services={{ ...baseServices, revision: 0 }}>
          <ThreadHarness />
        </ThreadNativeSetupProvider>
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "/");
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "$localProject · Codex's own skill · Deploy",
      "$tidyCodex's own skill · Tidy the code",
    ]);
    expect(readMentions).toHaveBeenCalledWith({
      kind: "mentions",
      mode: "code",
      threadId: "80000000-0000-4000-8000-000000000098",
    });

    rendered.rerender(
      <OctantCommandProvider commands={[]}>
        <ThreadNativeSetupProvider services={{ ...baseServices, revision: 1 }}>
          <ThreadHarness />
        </ThreadNativeSetupProvider>
      </OctantCommandProvider>,
    );
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "$tidyCodex's own skill · Tidy the code",
    ]);
    expect(screen.queryByRole("option", { name: /\$local/ })).toBeNull();
  });

  it("restarts a canceled mentions read when load identity changes while a request is in flight", async () => {
    const user = userEvent.setup();
    const first = Promise.withResolvers<
      ReadonlyArray<{
        readonly kind: "skill";
        readonly name: string;
        readonly scope?: "project";
        readonly description?: string;
      }>
    >();
    const load1 = vi.fn(() => first.promise);
    const load2 = vi.fn(async () => [
      {
        kind: "skill" as const,
        name: "local",
        scope: "project" as const,
        description: "Deploy this Project",
      },
      { kind: "skill" as const, name: "tidy", description: "Tidy the code" },
    ]);
    const accountOnly = [{ kind: "skill" as const, name: "tidy", description: "Tidy the code" }];
    const rendered = render(
      <OctantCommandProvider commands={[]}>
        <Harness
          resolve={vi.fn(async () => true)}
          mentions={{
            label: "Codex",
            mentions: accountOnly,
            scopeKey: "code:thread-3:on",
            load: load1,
          }}
        />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "/");
    expect(load1).toHaveBeenCalledTimes(1);

    // Provider groups refresh while `load1` is still pending, rebuilding `load` with the same scopeKey.
    rendered.rerender(
      <OctantCommandProvider commands={[]}>
        <Harness
          resolve={vi.fn(async () => true)}
          mentions={{
            label: "Codex",
            mentions: accountOnly,
            scopeKey: "code:thread-3:on",
            load: load2,
          }}
        />
      </OctantCommandProvider>,
    );
    expect(load2).toHaveBeenCalledTimes(1);
    await screen.findByRole("option", { name: /\$local/ });
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "$localProject · Codex's own skill · Deploy this Project",
      "$tidyCodex's own skill · Tidy the code",
    ]);

    // A late resolution of the canceled first request must not overwrite the newer result.
    await act(async () => {
      first.resolve(accountOnly);
      await first.promise;
    });
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "$localProject · Codex's own skill · Deploy this Project",
      "$tidyCodex's own skill · Tidy the code",
    ]);
  });

  it("offers nothing for an at sign inside a word or an unmatched query", async () => {
    const user = userEvent.setup();
    renderComposer(vi.fn(async () => true));
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "mail me@rev");
    expect(screen.queryByRole("option")).toBeNull();
    await user.clear(message);
    await user.type(message, "@zzz");
    expect(screen.queryByRole("option")).toBeNull();
  });

  it("lists files beside tools and names the chosen file through the file picker", async () => {
    const user = userEvent.setup();
    const choose = vi.fn();
    renderComposer(
      vi.fn(async () => true),
      {
        open: true,
        candidates: [{ path: "src/review.ts", kind: "file" }],
        choose,
      },
    );
    await user.type(screen.getByRole("textbox", { name: "Message" }), "@rev");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "review.tssrc",
    ]);
    const file = screen.getByRole("option", { name: /src\/review.ts/ });
    expect(file.querySelector("[data-file-mark]")).toHaveAttribute("data-file-mark", "typescript");
    await user.click(file);
    expect(choose).toHaveBeenCalledExactlyOnceWith({ path: "src/review.ts", kind: "file" });
  });

  it("does not choose a skill while an IME composition is being committed", async () => {
    const user = userEvent.setup();
    const resolve = vi.fn(async () => true);
    renderComposer(resolve);
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "@review");
    fireEvent.keyDown(message, { key: "Enter", isComposing: true });
    expect(resolve).not.toHaveBeenCalled();
    expect(message).toHaveValue("@review");
  });
});

describe("@model in the composer", () => {
  const instanceId = "80000000-0000-4000-8000-0000000000a1";
  const model = (id: string, displayName: string, values: ReadonlyArray<string>) =>
    decodeProviderModel({
      id,
      displayName,
      source: "discovered",
      verification: "verified",
      reasoning: "supported",
      inputModalities: ["text"],
      options:
        values.length === 0
          ? []
          : [{ id: "effort", displayName: "Effort", kind: "selection", values }],
    });
  const groups: ReadonlyArray<PickerGroup> = [
    {
      instance: {
        id: decodeProviderInstanceId(instanceId),
        displayName: "Team Codex",
        driverKind: "codex",
        configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: decodeAggregateVersion(1),
        createdAt: decodeUtcTimestamp("2026-11-23T00:00:00.000Z"),
        updatedAt: decodeUtcTimestamp("2026-11-23T00:00:00.000Z"),
      },
      runtime: "provider",
      readiness: "ready",
      driverLabel: "Codex",
      endpointHost: undefined,
      executionHost: "local",
      appManagedTools: "supported",
      sections: [
        {
          id: "all-models",
          label: "All models",
          models: [
            { model: model("gpt-5", "GPT-5", ["low", "high"]), badges: [], toolCapable: true },
            { model: model("gpt-5-mini", "GPT-5 mini", []), badges: [], toolCapable: true },
            { model: model("chat-only", "Chat only", []), badges: [], toolCapable: false },
          ],
        },
      ],
    },
  ];

  function ModelHarness(props: {
    readonly initial?: string;
    readonly onSend?: () => void;
    readonly threadId?: string;
    readonly availableGroups?: ReadonlyArray<PickerGroup>;
    readonly files?: AtMenuFiles;
    readonly mentions?: ComposerProviderMentions;
  }) {
    const [draft, setDraft] = useState(props.initial ?? "");
    const prompt = useRef<ComposerInputElement>(null);
    const at = useComposerAtMenu({
      draft,
      onDraftChange: setDraft,
      textarea: () => prompt.current,
      modelGroups: props.availableGroups ?? groups,
      ...(props.mentions === undefined ? {} : { provider: props.mentions }),
      ...(props.threadId === undefined
        ? {}
        : { agentScope: { mode: "code", threadId: props.threadId } }),
      ...(props.files === undefined
        ? {}
        : { files: props.files, onResolveExtensionReference: async () => true }),
    });
    return (
      <>
        <ComposerInput
          aria-label="Message"
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            at.sync(event.currentTarget.value, event.currentTarget.selectionStart);
          }}
          onKeyDown={(event) => {
            if (at.handleKeyDown(event)) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              props.onSend?.();
            }
          }}
          onSelect={(event) => {
            at.sync(event.currentTarget.value, event.currentTarget.selectionStart);
          }}
          ref={prompt}
          renderAgentChip={at.renderAgentChip}
          value={draft}
        />
        {at.open ? <ComposerAtTypeahead controller={at} /> : null}
      </>
    );
  }

  it("names each kind over its first rows and lists a provider's default model once", async () => {
    const [group] = groups;
    const [section] = group!.sections;
    const user = userEvent.setup();
    render(
      <ModelHarness
        availableGroups={[
          {
            ...group!,
            sections: [
              {
                ...section!,
                models: [
                  {
                    model: model("default", "Default (GPT-5)", []),
                    badges: [],
                    toolCapable: true,
                  },
                  ...section!.models,
                ],
              },
            ],
          },
        ]}
        files={{
          open: true,
          candidates: [{ path: "README.md", kind: "file" }] as never,
          choose: vi.fn(),
        }}
      />,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "@");
    const list = await screen.findByRole("listbox");
    expect([...list.children].map((row) => row.textContent)).toEqual([
      "Agents",
      "GPT-5Codex · Team Codex",
      "Team CodexCodex · Provider",
      "GPT-5 miniCodex · Team Codex",
      "Files",
      "README.mdFile",
    ]);
    await user.type(message, "gpt");
    expect(within(list).queryByText("Agents")).not.toBeInTheDocument();
  });

  const member = "db74042e-f9f5-429a-8141-b06961f23a1d";
  const project = "0eca8218-cf17-4ed6-9bca-c52a07db674a";
  const threadId = "be84cdb3-1835-4dd1-b76d-0b35ff351975";
  const host: AgentMentionCatalog = {
    computers: [{ memberId: member, name: "Mac mini" }],
    projects: [],
    targets: [
      {
        providerInstanceId: instanceId,
        displayName: "Team Codex",
        driverKind: "codex",
        modelIds: ["gpt-5", "gpt-5-mini"],
        reasoningByModel: { "gpt-5": ["low", "high"] },
      },
    ],
  };
  const linked: AgentMentionCatalog = {
    computers: [],
    projects: [
      { projectId: project, name: "Library", mode: "code" },
      { projectId: threadId, name: "Research", mode: "work" },
    ],
    targets: [],
  };
  // The destination deliberately uses the same account ID as the source.
  const remote: AgentMentionCatalog = {
    computers: [],
    projects: [],
    targets: [
      {
        providerInstanceId: instanceId,
        displayName: "Build account",
        driverKind: "codex",
        modelIds: ["vendor/atlas"],
        models: [{ id: "vendor/atlas", label: "Atlas" }],
        reasoningByModel: { "vendor/atlas": ["deep"] },
      },
    ],
  };
  const catalog: ReadAgentMentions = async (request) =>
    request.member === undefined
      ? host
      : request.destinationProjectId === undefined
        ? linked
        : remote;

  function connected(
    readAgentMentions: ReadAgentMentions,
    props: Parameters<typeof ModelHarness>[0] = {},
  ) {
    return (
      <ThreadNativeSetupProvider
        services={{
          instances: [],
          readAgentMentions,
          read: async () => "inherit",
          change: async () => "inherit",
        }}
      >
        <OctantCommandProvider commands={COMMANDS}>
          <ModelHarness threadId={threadId} {...props} />
        </OctantCommandProvider>
      </ThreadNativeSetupProvider>
    );
  }

  it("mixes models, provider profiles, computers, files and connectors in @ without searching peers as you type", async () => {
    const read = vi.fn(catalog);
    const choose = vi.fn();
    const file = { path: "src/gpt-5.ts", kind: "file" } as const;
    render(connected(read, { files: { open: true, candidates: [file], choose } }));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "Review @");
    await screen.findByRole("option", { name: /Mac mini/ });
    expect(screen.getByRole("option", { name: /^GPT-5Codex · Team Codex$/ })).toBeVisible();
    expect(screen.getByRole("option", { name: /Team CodexCodex · Provider/ })).toBeVisible();
    expect(screen.getByRole("option", { name: /NotesConnector/ })).toBeVisible();
    expect(screen.queryByRole("option", { name: /ReviewSkill/ })).toBeNull();
    await userEvent.keyboard("gpt-5");
    const filtered = screen.getAllByRole("option").map((option) => option.textContent);
    expect(filtered).toEqual([
      "GPT-5Codex · Team Codex",
      "GPT-5 miniCodex · Team Codex",
      "gpt-5.tssrc",
    ]);
    await userEvent.click(screen.getByRole("option", { name: /src\/gpt-5.ts/ }));
    expect(choose).toHaveBeenCalledWith(file);
    expect(read.mock.calls.map(([request]) => request)).toEqual([{ mode: "code", threadId }]);
  });

  it("keeps all multi-account model matches grouped together above matching files in @", async () => {
    const accounts = ["Claude Gmail", "Claude Aurora", "Claude Desktop", "Claude Octant"].map(
      (displayName, index) => ({
        providerInstanceId: `80000000-0000-4000-8000-0000000000c${index + 1}`,
        displayName,
        driverKind: "claude",
        modelIds: ["claude-opus-5-6", "claude-opus-5-5"],
        models: [
          { id: "claude-opus-5-6", label: "Claude Opus 5.6" },
          { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
        ],
      }),
    );
    const multiGroups: ReadonlyArray<PickerGroup> = accounts.map((acc) => ({
      ...groups[0]!,
      instance: {
        id: decodeProviderInstanceId(acc.providerInstanceId),
        displayName: acc.displayName,
        driverKind: "claude",
        enabled: true,
        environmentPolicy: "inherit-host",
        version: groups[0]!.instance.version,
        createdAt: groups[0]!.instance.createdAt,
        updatedAt: groups[0]!.instance.updatedAt,
        configuration: {
          kind: "claude-agent-sdk",
          binaryPath: "claude",
          authentication: "subscription",
        },
      },
      driverLabel: "Claude Code",
      sections: [
        {
          id: "all-models",
          label: "Models",
          models: acc.models.map((entry) => ({
            model: model(entry.id, entry.label, []),
            badges: [],
            toolCapable: true,
          })),
        },
      ],
    }));
    const read: ReadAgentMentions = async () => ({
      computers: [],
      projects: [],
      targets: accounts,
    });
    const files: AtMenuFiles = {
      open: true,
      candidates: [
        { path: "packages/contracts/src/codeBranchesToPush.test.ts", kind: "file" },
        { path: "packages/contracts/src/codeBranchesToPush.ts", kind: "file" },
      ],
      choose: vi.fn(),
    };
    render(connected(read, { availableGroups: multiGroups, files }));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "@opus");
    await screen.findByRole("option", { name: /Claude Opus 5\.5.*Claude Octant/ });
    const rows = screen.getAllByRole("option").map((option) => option.textContent);
    expect(rows.slice(0, 8)).toEqual([
      "Claude Opus 5.6Claude Code · Claude Gmail",
      "Claude Opus 5.5Claude Code · Claude Gmail",
      "Claude Opus 5.6Claude Code · Claude Aurora",
      "Claude Opus 5.5Claude Code · Claude Aurora",
      "Claude Opus 5.6Claude Code · Claude Desktop",
      "Claude Opus 5.5Claude Code · Claude Desktop",
      "Claude Opus 5.6Claude Code · Claude Octant",
      "Claude Opus 5.5Claude Code · Claude Octant",
    ]);
    expect(rows.slice(8)).toEqual([
      "codeBranchesToPush.test.tspackages/contracts/src",
      "codeBranchesToPush.tspackages/contracts/src",
    ]);
  });

  it("inserts a provider, a model and reasoning directly at the caret without sending", async () => {
    const onSend = vi.fn();
    render(connected(catalog, { onSend }));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "Ask @codex{Tab}");
    await screen.findByRole("button", { name: "Agent provider: Team Codex" }, { timeout: 5_000 });
    await userEvent.keyboard("to check with @gpt-5:codex{Enter}");
    const reasoning = await screen.findByRole("combobox", { name: "Choose reasoning" });
    expect(reasoning).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(prompt).toHaveValue(
      `Ask @provider(${instanceId}) to check with @model(${instanceId}/gpt-5, reasoning=low) `,
    );
    expect(onSend).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Agent provider: Team Codex" }));
    expect(await screen.findByRole("combobox", { name: "Search providers" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(prompt).toHaveFocus();
  });

  it("finds a model beyond a bounded host list without sending a search to a linked computer", async () => {
    const read = vi.fn<ReadAgentMentions>(async (request) =>
      request.search
        ? host
        : {
            ...host,
            targets: host.targets.map((target) => ({
              ...target,
              modelIds: ["gpt-5"],
              omittedModels: 1,
            })),
          },
    );
    render(connected(read));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "@gpt-5-mini");
    await userEvent.click(await screen.findByRole("option", { name: /GPT-5 mini/ }));
    expect(read.mock.calls.map(([request]) => request)).toEqual([
      { mode: "code", threadId },
      { mode: "code", threadId, search: "gpt-5-mini" },
    ]);
    expect(
      await screen.findByRole("button", { name: /Agent model: Team Codex/ }),
    ).not.toHaveAttribute("data-unavailable");
  });

  it("keeps a model available when only the current host access level admits its tools", async () => {
    const availableGroups = groups.map((group) => ({
      ...group,
      appManagedTools: "unsupported" as const,
    }));
    render(connected(catalog, { availableGroups }));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "@gpt-5-mini{Enter}");
    expect(
      await screen.findByRole("button", {
        name: "Agent model: Team Codex, GPT-5 mini, Provider default",
      }),
    ).not.toHaveAttribute("data-unavailable");
    expect(prompt).toHaveValue(`@model(${instanceId}/gpt-5-mini) `);
  });

  it("queries one chosen Project and records its model, account, reasoning and computer together", async () => {
    const read = vi.fn(catalog);
    render(connected(read));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "On @mac{Enter}");
    expect(await screen.findByRole("combobox", { name: "Search Projects" })).toHaveFocus();
    await userEvent.click(await screen.findByRole("option", { name: /Library/ }));
    expect(await screen.findByRole("option", { name: /Use this computer/ })).toBeVisible();
    expect(screen.queryByRole("option", { name: /Team Codex/ })).toBeNull();
    await userEvent.keyboard("atlas{Enter}");
    await userEvent.click(await screen.findByRole("option", { name: "deep" }));
    expect(prompt).toHaveValue(
      `On @model(${instanceId}/vendor/atlas, reasoning=deep, member=${member}, project=${project}) `,
    );
    const chip = await screen.findByRole("button", {
      name: "Agent model: Build account, Atlas, deep, Mac mini, Library",
    });
    expect(read.mock.calls.map(([request]) => request)).toEqual([
      { mode: "code", threadId },
      { mode: "code", threadId, member },
      { mode: "code", threadId, member, destinationProjectId: project },
    ]);
    await userEvent.click(chip);
    await userEvent.click(
      await screen.findByRole("option", { name: /Build accountCodex · Provider/ }),
    );
    expect(prompt).toHaveValue(
      `On @provider(${instanceId}, member=${member}, project=${project}) `,
    );
  });

  it("keeps the reviewer and its account when the remote builder is changed in the same request", async () => {
    const onSend = vi.fn();
    render(connected(catalog, { onSend }));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "Have @gpt-5-mini{Enter}");
    await screen.findByRole("button", { name: /Team Codex, GPT-5 mini/ });
    await userEvent.keyboard("review, then have @mac{Enter}");
    await userEvent.click(await screen.findByRole("option", { name: /Library/ }));
    await userEvent.click(await screen.findByRole("option", { name: /Atlas/ }));
    await userEvent.click(await screen.findByRole("option", { name: "deep" }));
    await userEvent.keyboard("build it.");
    const first = `Have @model(${instanceId}/gpt-5-mini) review, then have `;
    const destination = `member=${member}, project=${project}`;
    expect(prompt).toHaveValue(
      `${first}@model(${instanceId}/vendor/atlas, reasoning=deep, ${destination}) build it.`,
    );
    await userEvent.click(screen.getByRole("button", { name: /Build account, Atlas/ }));
    await userEvent.click(await screen.findByRole("option", { name: /Use this computer/ }));
    expect(prompt).toHaveValue(`${first}@computer(${member}, project=${project}) build it.`);
    expect(screen.getByRole("button", { name: /Team Codex, GPT-5 mini/ })).toBeVisible();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("offers the computer alone only after its sole Project has reported a usable target", async () => {
    render(
      connected(async (request) =>
        request.member && !request.destinationProjectId
          ? { ...linked, projects: linked.projects.slice(0, 1) }
          : catalog(request),
      ),
    );
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "Build on @computer{Enter}");
    await userEvent.click(await screen.findByRole("option", { name: /Library/ }));
    await userEvent.click(await screen.findByRole("option", { name: /Use this computer/ }));
    expect(prompt).toHaveValue(`Build on @computer(${member}, project=${project}) `);
    expect(
      await screen.findByRole("button", { name: "Agent computer: Mac mini, Library" }),
    ).toBeVisible();
  });

  it("does not contact a computer on paste or replace an offline destination with a local model", async () => {
    const read = vi.fn<ReadAgentMentions>(async (request) =>
      request.destinationProjectId ? undefined : catalog(request),
    );
    const initial = `Review @model(${instanceId}/gpt-5, member=${member}, project=${project}) please`;
    render(connected(read, { initial }));
    const chip = await screen.findByRole("button", { name: /Agent model: Provider/ });
    expect(read).not.toHaveBeenCalled();
    await userEvent.click(chip);
    expect(await screen.findByText("Couldn’t load agent choices.")).toBeVisible();
    expect(screen.queryByRole("option")).toBeNull();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue(initial);
  });

  it("keeps keyboard selection on a file when the host adds rows above it", async () => {
    let answer: ((catalog: AgentMentionCatalog) => void) | undefined;
    const read: ReadAgentMentions = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const file = { path: "src/review.ts", kind: "file" } as const;
    const choose = vi.fn();
    render(connected(read, { files: { open: true, candidates: [file], choose } }));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "@{ArrowDown}{ArrowUp}");
    const option = screen.getByRole("option", { name: "File src/review.ts" });
    expect(option).toHaveAttribute("aria-selected", "true");
    await act(async () => answer?.(host));
    await screen.findByRole("option", { name: /Mac mini/ });
    expect(option).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}");
    expect(choose).toHaveBeenCalledWith(file);
  });

  it("ignores a late answer from the previous thread, even for the same draft", async () => {
    let resolveRequest: ((answer: AgentMentionCatalog) => void) | undefined;
    const read = vi.fn<ReadAgentMentions>(async (request) =>
      request.threadId === threadId
        ? new Promise((resolve) => {
            resolveRequest = resolve;
          })
        : undefined,
    );
    const onSend = vi.fn();
    const { rerender } = render(connected(read, { onSend }));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "@mac{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    rerender(connected(read, { threadId: project, onSend }));
    expect(read.mock.calls[0]?.[1]?.aborted).toBe(true);
    await act(async () => resolveRequest?.(host));
    expect(screen.queryByRole("option")).toBeNull();
    expect(prompt).toHaveValue("@mac");
  });

  it("inserts the chosen provider, model and reasoning as a tag the prompt shows as a chip", async () => {
    render(<ModelHarness />);
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "Review with @model{Enter}");
    const search = await screen.findByRole("combobox", { name: "Search models" });
    expect(search).toHaveFocus();
    expect(screen.getByRole("option", { name: /GPT-5 mini/ })).toBeInTheDocument();
    await userEvent.type(search, "gpt-5{Enter}");
    expect(screen.getByRole("option", { name: "Provider default" })).toBeInTheDocument();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(prompt).toHaveValue(`Review with @model(${instanceId}/gpt-5, reasoning=high) `);
    expect(
      await screen.findByRole("button", { name: "Agent model: Team Codex, GPT-5, high" }),
    ).toBeInTheDocument();
  });

  it("replaces the whole @model word when the caret sits inside it", async () => {
    render(<ModelHarness initial="Ask @model now" />);
    const prompt = screen.getByRole<ComposerInputElement>("textbox", { name: "Message" });
    prompt.focus();
    prompt.setSelectionRange(9, 9);
    await userEvent.keyboard("{ArrowLeft}{ArrowRight}");
    fireEvent.keyDown(prompt, { key: "Enter" });
    await screen.findByRole("combobox", { name: "Search models" });
    await userEvent.keyboard("GPT-5 mini{Enter}");
    await waitFor(() => expect(prompt).toHaveValue(`Ask @model(${instanceId}/gpt-5-mini) now`));
  });

  it("keeps a period outside a mention chosen with the caret inside its name", async () => {
    render(<ModelHarness initial="Ask @gpt-5-mini." />);
    const prompt = screen.getByRole<ComposerInputElement>("textbox", { name: "Message" });
    prompt.focus();
    prompt.setSelectionRange(8, 8);
    await userEvent.keyboard("{ArrowLeft}{ArrowRight}{Enter}");
    expect(prompt).toHaveValue(`Ask @model(${instanceId}/gpt-5-mini).`);
  });

  it("returns the caret to where it was when the picker is dismissed from inside @model", async () => {
    render(<ModelHarness initial="Ask @model now" />);
    const prompt = screen.getByRole<ComposerInputElement>("textbox", { name: "Message" });
    prompt.focus();
    prompt.setSelectionRange(9, 9);
    await userEvent.keyboard("{ArrowLeft}{ArrowRight}");
    fireEvent.keyDown(prompt, { key: "Enter" });
    await screen.findByRole("combobox", { name: "Search models" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(prompt).toHaveFocus());
    await waitFor(() => expect(prompt.selectionStart).toBe(9));
    expect(prompt).toHaveValue("Ask @model now");
  });

  it("leaves the draft as typed when the picker is dismissed with Escape", async () => {
    render(<ModelHarness />);
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "Ask @model{Enter}");
    await screen.findByRole("combobox", { name: "Search models" });
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Choose a subagent model" })).toBeNull();
    expect(prompt).toHaveValue("Ask @model");
  });

  it("offers @model as the first row and keeps typing in the prompt for a longer mention", async () => {
    render(<ModelHarness />);
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "@model");
    expect(screen.getByRole("option", { name: /@model/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("combobox", { name: "Search models" })).toBeNull();
    await userEvent.type(prompt, "s/schema.ts");
    expect(prompt).toHaveValue("@models/schema.ts");
    expect(prompt).toHaveFocus();
  });

  it("opens again for a newly typed @model after an earlier one was dismissed", async () => {
    render(<ModelHarness />);
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(prompt, "@model{Enter}");
    await screen.findByRole("combobox", { name: "Search models" });
    await userEvent.keyboard("{Escape}");
    await userEvent.type(prompt, "{Backspace>6/}@model{Enter}");
    expect(await screen.findByRole("combobox", { name: "Search models" })).toHaveFocus();
  });

  it("leaves the caret after an inserted chip when text follows it", async () => {
    render(<ModelHarness initial="Review later" />);
    const prompt = screen.getByRole<ComposerInputElement>("textbox", { name: "Message" });
    prompt.focus();
    prompt.setSelectionRange(6, 6);
    await userEvent.keyboard(" @model{Enter}");
    await screen.findByRole("combobox", { name: "Search models" });
    await userEvent.keyboard("GPT-5 mini{Enter}");
    await waitFor(() => expect(prompt).toHaveFocus());
    await userEvent.keyboard("now ");
    expect(prompt).toHaveValue(`Review @model(${instanceId}/gpt-5-mini) now later`);
  });

  it("lists only models that can run Octant's tools and says why another cannot", async () => {
    render(<ModelHarness initial={`@model(${instanceId}/chat-only) x`} />);
    expect(
      await screen.findByRole("button", {
        name: "Agent model: Team Codex, Chat only, Provider default. Needs attention: Chat only cannot run Octant's tools, so it cannot run an agent.",
      }),
    ).toBeInTheDocument();
  });

  it("reopens the picker from a chip's Enter key without sending the message", async () => {
    const onSend = vi.fn();
    render(<ModelHarness initial={`@model(${instanceId}/gpt-5) b`} onSend={onSend} />);
    const chip = await screen.findByRole("button", { name: /Agent model: Team Codex, GPT-5,/ });
    chip.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("combobox", { name: "Search models" })).toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue(
      `@model(${instanceId}/gpt-5) b`,
    );
  });

  it("says which choice needs attention when a tag's route is gone", async () => {
    render(<ModelHarness initial={`@model(${instanceId}/gpt-5, reasoning=max) please`} />);
    expect(
      await screen.findByRole("button", {
        name: "Agent model: Team Codex, GPT-5, max. Needs attention: GPT-5 does not offer reasoning “max”.",
      }),
    ).toBeInTheDocument();
  });

  it("reopens the picker on a chip's current route and replaces only that tag", async () => {
    render(<ModelHarness initial={`a @model(${instanceId}/gpt-5) b`} />);
    await userEvent.click(
      await screen.findByRole("button", { name: /Agent model: Team Codex, GPT-5,/ }),
    );
    expect(
      await screen.findByRole("option", { name: /^GPT-5Codex · Team Codex$/ }),
    ).toHaveAttribute("aria-selected", "true");
    await userEvent.keyboard("{Enter}{ArrowDown}{Enter}");
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue(
      `a @model(${instanceId}/gpt-5, reasoning=low) b`,
    );
  });

  it("distinguishes Octant skills from native provider skills and deduplicates provider-folder duplicates", async () => {
    const user = userEvent.setup();
    const skillCommands = [
      {
        id: "skill:agents:provider:codex:tidy",
        title: "tidy",
        group: "Skills" as const,
        detail: "Codex folder · Octant skill",
        keywords: ["skill", "tidy", "Codex folder · Octant skill"],
        action: { kind: "address" as const, reference: "$agents:provider:codex:tidy" },
      },
      {
        id: "skill:agents:project:deploy",
        title: "deploy",
        group: "Skills" as const,
        detail: "Project skill",
        keywords: ["skill", "deploy", "Project skill"],
        action: { kind: "address" as const, reference: "$agents:project:deploy" },
      },
    ];
    render(
      <OctantCommandProvider commands={skillCommands}>
        <Harness
          resolve={vi.fn(async () => true)}
          mentions={{
            label: "Codex",
            mentions: [
              { kind: "skill", name: "tidy", description: "Tidy the code" },
              { kind: "skill", name: "deploy", scope: "project", description: "Deploy app" },
            ],
            scopeKey: "code:thread-dedupe:on",
          }}
        />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "/");
    const labels = screen.getAllByRole("option").map((option) => option.textContent);
    // The provider-folder duplicate (`tidy` from Codex folder) is deduplicated in favor of Codex's own skill.
    expect(labels).not.toContain("tidyCodex folder · Octant skill");
    // The distinct Octant Project skill is prefixed with `Octant ·` beside Codex's own skill.
    expect(labels).toEqual([
      "deployOctant · Project skill",
      "$tidyCodex's own skill · Tidy the code",
      "$deployProject · Codex's own skill · Deploy app",
    ]);
  });

  it("keeps $ closed for $HOME, $PATH, $50 and $USER even when a skill description mentions them", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        resolve={vi.fn(async () => true)}
        mentions={{
          label: "Codex",
          mentions: [
            {
              kind: "skill",
              name: "tidy-diffs",
              description: "Runs at home, sets a PATH, or checks 50 issues for a user",
            },
          ],
          scopeKey: "code:thread-prose:on",
        }}
      />,
    );
    const message = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    for (const prose of ["$HOME", "$PATH", "$50", "$USER"]) {
      await user.clear(message);
      await user.type(message, `Check ${prose}`);
      expect(screen.queryByRole("listbox", { name: "Skills you can use" })).not.toBeInTheDocument();
    }
  });

  it("replaces the entire mid-sentence skill token without leaving its suffix or double spaces", async () => {
    const user = userEvent.setup();
    render(
      <Harness
        resolve={vi.fn(async () => true)}
        mentions={{
          label: "Codex",
          mentions: [{ kind: "skill", name: "review", description: "Review code" }],
          scopeKey: "code:thread-mid-token:on",
        }}
      />,
    );
    const message = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    await user.type(message, "Run $review now");
    message.setSelectionRange(8, 8); // caret between "$rev" and "iew"
    await user.click(message);
    message.setSelectionRange(8, 8);
    await user.keyboard("{ArrowRight}{ArrowLeft}");
    await screen.findByRole("option", { name: /\$review/ });
    await user.keyboard("{Enter}");
    expect(message).toHaveValue("Run $review now");
  });

  it("promotes an exact provider plugin match above partial connectors and files with or without matching agents", async () => {
    const user = userEvent.setup();
    const connectorCommands = [
      {
        id: "connector:docs-search",
        title: "docs-search",
        group: "Connectors" as const,
        detail: "Connector",
        keywords: ["connector", "docs-search", "docs"],
        action: { kind: "address" as const, reference: "@connector:docs-search" },
      },
    ];
    const files: AtMenuFiles = {
      open: true,
      candidates: [{ path: "src/docs-helper.ts", kind: "file" }],
      choose: vi.fn(),
    };
    const mentions = {
      label: "Codex",
      mentions: [{ kind: "plugin" as const, name: "docs", description: "Codex docs plugin" }],
      scopeKey: "code:thread-exact-plugin:on",
    };

    // Without matching agents: exact `@docs` plugin still beats partial `docs-helper.ts` file and `docs-search` connector.
    const { unmount } = render(
      <OctantCommandProvider commands={connectorCommands}>
        <Harness resolve={vi.fn(async () => true)} files={files} mentions={mentions} />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "@docs");
    const rowsWithoutAgents = screen.getAllByRole("option").map((option) => option.textContent);
    expect(rowsWithoutAgents[0]).toContain("@docs");
    unmount();

    // With matching agents too: exact `@docs` plugin still wins index 0 above agents, files, and partial connectors.
    const agentCatalog: ReadAgentMentions = async () => ({
      computers: [{ memberId: member, name: "Docs Studio" }],
      projects: [],
      targets: [
        {
          providerInstanceId: String(instanceId),
          displayName: "Docs Team",
          driverKind: "codex",
          modelIds: ["gpt-5"],
          models: [{ id: "gpt-5", label: "GPT-5" }],
        },
      ],
    });
    const docsGroups: ReadonlyArray<PickerGroup> = [
      {
        ...groups[0]!,
        instance: {
          ...groups[0]!.instance,
          displayName: "Docs Team",
        },
      },
    ];
    render(connected(agentCatalog, { availableGroups: docsGroups, files, mentions }));
    const prompt = screen.getByRole("textbox", { name: "Message" });
    await user.type(prompt, "@docs");
    await screen.findByRole("option", { name: /Docs Studio/ });
    const rowsWithAgents = screen.getAllByRole("option").map((option) => option.textContent);
    expect(rowsWithAgents[0]).toContain("@docs");
    expect(rowsWithAgents.some((row) => row?.includes("Docs Studio"))).toBe(true);
    expect(rowsWithAgents.some((row) => row?.includes("Docs Team"))).toBe(true);
  });

  it("promotes an exact plugin or connector match even when more than twelve partial matches precede it", async () => {
    const user = userEvent.setup();
    const partialPlugins = Array.from({ length: 14 }, (_, index) => ({
      kind: "plugin" as const,
      name: `aa-${String(index).padStart(2, "0")}-review`,
      description: `Partial plugin ${index}`,
    }));
    const mentions = {
      label: "Codex",
      mentions: [
        ...partialPlugins,
        { kind: "plugin" as const, name: "review", description: "Exact review plugin" },
      ],
      scopeKey: "code:thread-many-plugins:on",
    };

    render(
      <OctantCommandProvider commands={[]}>
        <Harness resolve={vi.fn(async () => true)} mentions={mentions} />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "@review");
    const rows = screen.getAllByRole("option").map((option) => option.textContent);
    expect(rows[0]).toContain("@reviewCodex's own plugin · Exact review plugin");
  });

  it("promotes an exact connector match even when more than sixty prefix matches precede it", async () => {
    const user = userEvent.setup();
    const partialConnectors = Array.from({ length: 65 }, (_, index) => ({
      id: `connector:docs-${String(index).padStart(2, "0")}`,
      title: `docs-${String(index).padStart(2, "0")}`,
      group: "Connectors" as const,
      detail: "Connector",
      action: {
        kind: "address" as const,
        reference: `@connector:docs-${String(index).padStart(2, "0")}`,
      },
    }));
    const exactConnector = {
      id: "connector:docs",
      title: "docs",
      group: "Connectors" as const,
      detail: "Exact docs connector",
      action: { kind: "address" as const, reference: "@connector:docs" },
    };

    render(
      <OctantCommandProvider commands={[...partialConnectors, exactConnector]}>
        <Harness resolve={vi.fn(async () => true)} />
      </OctantCommandProvider>,
    );
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "@docs");
    const rows = screen.getAllByRole("option").map((option) => option.textContent);
    expect(rows[0]).toContain("docsExact docs connector");
  });
});
