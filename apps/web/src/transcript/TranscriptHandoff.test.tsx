// @vitest-environment jsdom
import type { ProviderInstance } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HostProviderAccountsContext } from "../providers/hostProviderAccounts";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import {
  PendingHandoffAnnouncement,
  TranscriptHandoff,
  handoffEndpointLabel,
  pendingTranscriptHandoff,
  resolveTranscriptHandoff,
} from "./TranscriptHandoff";

const codexId = "10000000-0000-4000-8000-000000000001";
const claudeId = "10000000-0000-4000-8000-000000000002";
const claudeWorkId = "10000000-0000-4000-8000-000000000003";
const codexWorkId = "10000000-0000-4000-8000-000000000006";

function group(
  id: string,
  driverKind: string,
  displayName: string,
  models: ReadonlyArray<{ readonly id: string; readonly displayName: string }>,
): PickerGroup {
  return {
    instance: { id, driverKind, displayName },
    sections: [{ models: models.map((model) => ({ model })) }],
  } as unknown as PickerGroup;
}

const groups: ReadonlyArray<PickerGroup> = [
  group(codexId, "codex", "Codex", [{ id: "gpt-5.3", displayName: "GPT-5.3" }]),
  group(claudeId, "claude", "Claude Personal", [
    { id: "claude-sonnet-4", displayName: "Sonnet 4" },
    { id: "claude-opus-4", displayName: "Opus 4" },
  ]),
  group(claudeWorkId, "claude", "Claude Work", [
    { id: "claude-sonnet-4", displayName: "Sonnet 4" },
  ]),
];

describe("TranscriptHandoff", () => {
  it("renders a context handoff divider with both provider marks and the disclosure note", () => {
    const entry = resolveTranscriptHandoff({
      previous: { providerInstanceId: codexId, modelId: "gpt-5.3" },
      current: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      handoff: {
        reason: "provider-switch",
        previousProviderInstanceId: codexId,
        previousModelId: "gpt-5.3",
      },
      disclosure: "Handed over 4 recent messages from Codex — GPT-5.3 as text.",
    });

    expect(entry).toBeDefined();
    const { container } = render(<TranscriptHandoff entry={entry!} providerGroups={groups} />);

    const separator = screen.getByRole("separator", {
      name: "Context handoff from Codex — GPT-5.3 to Claude Personal — Sonnet 4",
    });
    expect(separator).toHaveTextContent("Context handoff");
    expect(separator).toHaveTextContent("GPT-5.3");
    expect(separator).toHaveTextContent("Sonnet 4");
    expect(container.querySelectorAll(".provider-glyph")).toHaveLength(2);
    expect(screen.getByRole("note")).toHaveTextContent(
      "Handed over 4 recent messages from Codex — GPT-5.3 as text.",
    );
  });

  it("draws the boundary a next message will cross with both ends and the sentence under it", () => {
    const entry = pendingTranscriptHandoff({
      kind: "context-handoff",
      from: { providerInstanceId: codexId, modelId: "gpt-5.3" },
      to: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
    });

    const { container } = render(<TranscriptHandoff entry={entry} providerGroups={groups} />);

    const separator = screen.getByRole("separator", {
      name: "Context handoff from Codex — GPT-5.3 to Claude Personal — Sonnet 4",
    });
    expect(separator).toHaveTextContent("GPT-5.3");
    expect(separator).toHaveTextContent("Sonnet 4");
    expect(container.querySelectorAll(".provider-glyph")).toHaveLength(2);
    expect(screen.getByRole("note")).toHaveTextContent(
      "Your next message starts a new session. Recent messages go as text; hidden reasoning and the previous session do not carry over.",
    );
    // The composer says it through its own status region; a second status
    // here, mounted with its text, was not announced and read the ends twice.
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("gives the composer both ends and the sentence to say when the boundary appears", () => {
    const { container } = render(
      <PendingHandoffAnnouncement
        entry={pendingTranscriptHandoff({
          kind: "context-handoff",
          from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
          to: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
        })}
        providerGroups={groups}
      />,
    );

    expect(container).toHaveTextContent(
      "Context handoff from Claude Personal — Sonnet 4 to Claude Work — Sonnet 4. Your next message continues on the new account. The provider's own session is copied there when it can be; otherwise recent messages go as text.",
    );
  });

  it("promises no copied session between two accounts of a provider that cannot copy one", () => {
    // Only Claude Code's driver copies a session between accounts; the host
    // answers every other move with a new session started from text.
    const codexAccounts = [
      ...groups,
      group(codexWorkId, "codex", "Codex Work", [{ id: "gpt-5.3", displayName: "GPT-5.3" }]),
    ];

    render(
      <TranscriptHandoff
        entry={pendingTranscriptHandoff({
          kind: "context-handoff",
          from: { providerInstanceId: codexId, modelId: "gpt-5.3" },
          to: { providerInstanceId: codexWorkId, modelId: "gpt-5.3" },
        })}
        providerGroups={codexAccounts}
      />,
    );

    // Both wear one mark, so each account is still named.
    const separator = screen.getByRole("separator");
    expect(separator).toHaveTextContent("Codex · GPT-5.3");
    expect(separator).toHaveTextContent("Codex Work · GPT-5.3");
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Your next message starts a new session");
    expect(note).not.toHaveTextContent("copied");
  });

  it("says a pending move to another account of the same provider may keep its session, and names both accounts", () => {
    const entry = pendingTranscriptHandoff({
      kind: "context-handoff",
      from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      to: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
    });

    const { container } = render(<TranscriptHandoff entry={entry} providerGroups={groups} />);

    const separator = screen.getByRole("separator", {
      name: "Context handoff from Claude Personal — Sonnet 4 to Claude Work — Sonnet 4",
    });
    expect(separator).toHaveTextContent("Claude Personal · Sonnet 4");
    expect(separator).toHaveTextContent("Claude Work · Sonnet 4");
    expect(container.querySelectorAll(".provider-glyph")).toHaveLength(2);
    // The host copies the session on that turn when it can, so the sentence
    // must not promise a text handoff.
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent(
      "Your next message continues on the new account. The provider's own session is copied there when it can be; otherwise recent messages go as text.",
    );
    expect(note).not.toHaveTextContent("starts a new session");
  });

  it("promises no copied session where the host copies none, even between two accounts that could", () => {
    // A thread in a Project on a server keeps its session there, out of reach
    // of the copy between this computer's account folders.
    render(
      <TranscriptHandoff
        entry={pendingTranscriptHandoff({
          kind: "context-handoff",
          from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
          to: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
          noSessionCopy: true,
        })}
        providerGroups={groups}
      />,
    );

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("Your next message starts a new session");
    expect(note).not.toHaveTextContent("copied");
  });

  it("names both accounts of one provider even when they run different models", () => {
    const pending = render(
      <TranscriptHandoff
        entry={pendingTranscriptHandoff({
          kind: "context-handoff",
          from: { providerInstanceId: claudeId, modelId: "claude-opus-4" },
          to: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
        })}
        providerGroups={groups}
      />,
    );
    const pendingSeparator = screen.getByRole("separator");
    expect(pendingSeparator).toHaveTextContent("Claude Personal · Opus 4");
    expect(pendingSeparator).toHaveTextContent("Claude Work · Sonnet 4");
    expect(screen.getByRole("note")).toHaveTextContent("continues on the new account");
    pending.unmount();

    // The recorded boundary names them the same way.
    const recorded = resolveTranscriptHandoff({
      previous: { providerInstanceId: claudeId, modelId: "claude-opus-4" },
      current: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
      handoff: {
        reason: "account-move",
        previousProviderInstanceId: claudeId,
        previousModelId: "claude-opus-4",
      },
    });
    expect(recorded).toBeDefined();
    render(<TranscriptHandoff entry={recorded!} providerGroups={groups} />);
    const recordedSeparator = screen.getByRole("separator");
    expect(recordedSeparator).toHaveTextContent("Claude Personal · Opus 4");
    expect(recordedSeparator).toHaveTextContent("Claude Work · Sonnet 4");
  });

  it("still says the session may be kept, and names the account, when the one the conversation is held on is signed out", () => {
    // The picker drops an account that cannot answer now; the window's own
    // account list still holds it, as the host's does when it copies the session.
    const signedOut = {
      id: claudeId,
      driverKind: "claude",
      displayName: "Claude Personal",
      enabled: true,
    } as unknown as ProviderInstance;
    const offered = groups.filter((candidate) => String(candidate.instance.id) !== claudeId);
    const selection = {
      from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      to: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
    };

    const pending = render(
      <PlanUsageProvider instances={[signedOut]}>
        <TranscriptHandoff
          entry={pendingTranscriptHandoff({ kind: "context-handoff", ...selection })}
          providerGroups={offered}
        />
      </PlanUsageProvider>,
    );
    // The picker no longer names the signed-out account's model; the other
    // account of the same provider lists the same one, so its name is used.
    const pendingSeparator = screen.getByRole("separator", {
      name: "Context handoff from Claude Personal — Sonnet 4 to Claude Work — Sonnet 4",
    });
    expect(pendingSeparator).toHaveTextContent("Claude Personal · Sonnet 4");
    expect(pendingSeparator).toHaveTextContent("Claude Work · Sonnet 4");
    expect(pending.container.querySelectorAll(".provider-glyph")).toHaveLength(2);
    expect(screen.getByRole("note")).toHaveTextContent("continues on the new account");
    pending.unmount();

    // The recorded boundary names the account the same way.
    const recorded = resolveTranscriptHandoff({
      previous: selection.from,
      current: selection.to,
      handoff: {
        reason: "account-move-native-session",
        previousProviderInstanceId: claudeId,
        previousModelId: "claude-sonnet-4",
      },
    });
    expect(recorded).toBeDefined();
    render(
      <PlanUsageProvider instances={[signedOut]}>
        <TranscriptHandoff entry={recorded!} providerGroups={offered} />
      </PlanUsageProvider>,
    );
    expect(screen.getByRole("separator")).toHaveTextContent("Claude Personal · Sonnet 4");
  });

  it("reads a thread on another computer from that computer's accounts, never from this window's own", () => {
    const signedOut = {
      id: claudeId,
      driverKind: "claude",
      displayName: "Claude Personal",
      enabled: true,
    } as unknown as ProviderInstance;
    const offered = groups.filter((candidate) => String(candidate.instance.id) !== claudeId);
    const entry = pendingTranscriptHandoff({
      kind: "context-handoff",
      from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      to: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
    });

    // The other computer still has the signed-out account, so its session may be kept.
    const known = render(
      <HostProviderAccountsContext value={[signedOut]}>
        <TranscriptHandoff entry={entry} providerGroups={offered} />
      </HostProviderAccountsContext>,
    );
    expect(screen.getByRole("separator")).toHaveTextContent("Claude Personal · Sonnet 4");
    expect(screen.getByRole("note")).toHaveTextContent("continues on the new account");
    known.unmount();

    // An account only this window has says nothing about the other computer's thread.
    render(
      <PlanUsageProvider instances={[signedOut]}>
        <HostProviderAccountsContext value={[]}>
          <TranscriptHandoff entry={entry} providerGroups={offered} />
        </HostProviderAccountsContext>
      </PlanUsageProvider>,
    );
    expect(screen.getByRole("separator")).not.toHaveTextContent("Claude Personal");
    expect(screen.getByRole("note")).toHaveTextContent("starts a new session");
  });

  it("keeps the text handoff sentence when the account the conversation is held on is no longer set up", () => {
    // The host hands over as text from an account it no longer has.
    render(
      <TranscriptHandoff
        entry={pendingTranscriptHandoff({
          kind: "context-handoff",
          from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
          to: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
        })}
        providerGroups={groups.filter((candidate) => String(candidate.instance.id) !== claudeId)}
      />,
    );

    const note = screen.getByRole("note");
    expect(note).toHaveTextContent("starts a new session");
    expect(note).toHaveTextContent("Recent messages go as text");
  });

  it("promises no kept session between two endpoints that hold none of their own", () => {
    const localId = "10000000-0000-4000-8000-000000000004";
    const gatewayId = "10000000-0000-4000-8000-000000000005";
    const endpoints = [
      group(localId, "openai-compatible", "Local", [{ id: "glm", displayName: "GLM" }]),
      group(gatewayId, "openai-compatible", "Gateway", [{ id: "kimi", displayName: "Kimi" }]),
    ];

    render(
      <TranscriptHandoff
        entry={pendingTranscriptHandoff({
          kind: "context-handoff",
          from: { providerInstanceId: localId, modelId: "glm" },
          to: { providerInstanceId: gatewayId, modelId: "kimi" },
        })}
        providerGroups={endpoints}
      />,
    );

    // Both wear one mark, so each is still named.
    const separator = screen.getByRole("separator");
    expect(separator).toHaveTextContent("Local · GLM");
    expect(separator).toHaveTextContent("Gateway · Kimi");
    expect(screen.getByRole("note")).toHaveTextContent("Recent messages go as text");
  });

  it("never names an endpoint's model from another endpoint that merely shares its driver", () => {
    // Two endpoints of one driver are unrelated services. The one the
    // conversation is held on is turned off, so the picker lists only the
    // other, which names the same model id for a different model.
    const offId = "10000000-0000-4000-8000-000000000007";
    const gatewayId = "10000000-0000-4000-8000-000000000008";
    const turnedOff = {
      id: offId,
      driverKind: "openai-compatible",
      displayName: "Local",
      enabled: false,
    } as unknown as ProviderInstance;

    render(
      <PlanUsageProvider instances={[turnedOff]}>
        <TranscriptHandoff
          entry={pendingTranscriptHandoff({
            kind: "context-handoff",
            from: { providerInstanceId: offId, modelId: "default" },
            to: { providerInstanceId: gatewayId, modelId: "default" },
          })}
          providerGroups={[
            group(gatewayId, "openai-compatible", "Gateway", [
              { id: "default", displayName: "Kimi K2" },
            ]),
          ]}
        />
      </PlanUsageProvider>,
    );

    const separator = screen.getByRole("separator", {
      name: "Context handoff from Local — Default to Gateway — Kimi K2",
    });
    expect(separator).toHaveTextContent("Local · Default");
    expect(separator).toHaveTextContent("Gateway · Kimi K2");
  });

  it("names one end for the sentence under a recorded boundary the way the route names it, also once its account is signed out", () => {
    const signedOut = {
      id: claudeId,
      driverKind: "claude",
      displayName: "Claude Personal",
    } as unknown as ProviderInstance;
    const offered = groups.filter((candidate) => String(candidate.instance.id) !== claudeId);
    const end = { providerInstanceId: claudeId, modelId: "claude-sonnet-4" };

    expect(handoffEndpointLabel(groups, [], end)).toBe("Claude Personal — Sonnet 4");
    // The picker no longer lists the account: the computer's own list names
    // it, and another account of its provider names the model.
    expect(handoffEndpointLabel(offered, [signedOut], end)).toBe("Claude Personal — Sonnet 4");
    // An account nobody knows any more keeps its id. Its model reads as the
    // composer reads a model nobody named.
    expect(handoffEndpointLabel(offered, [], end)).toBe(`${claudeId} — Claude Sonnet 4`);
  });

  it("draws a branch that has not run yet as branched context, with a route only onto another model", () => {
    const sameModel = render(
      <TranscriptHandoff
        entry={pendingTranscriptHandoff({
          kind: "branch",
          from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
          to: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
        })}
        providerGroups={groups}
      />,
    );
    expect(screen.getByRole("separator", { name: "Branched context" })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(
      "Your next message starts a new session. The branched conversation goes as text; hidden reasoning and the original session do not carry over.",
    );
    sameModel.unmount();

    render(
      <TranscriptHandoff
        entry={pendingTranscriptHandoff({
          kind: "branch",
          from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
          to: { providerInstanceId: claudeId, modelId: "claude-opus-4" },
        })}
        providerGroups={groups}
      />,
    );
    expect(
      screen.getByRole("separator", { name: "Branched context from Sonnet 4 to Opus 4" }),
    ).toBeInTheDocument();
  });

  it("draws a fork that has not run yet as forked context, and promises no copied session even onto another account", () => {
    // A fork's turns ran in its source, so the host has no session of the
    // fork's to copy, whichever account it is moved to before its first message.
    render(
      <TranscriptHandoff
        entry={pendingTranscriptHandoff({
          kind: "fork",
          from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
          to: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
        })}
        providerGroups={groups}
      />,
    );

    expect(
      screen.getByRole("separator", {
        name: "Forked context from Claude Personal — Sonnet 4 to Claude Work — Sonnet 4",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(
      "Your next message starts a new session. The forked conversation goes as text; hidden reasoning and the source's session do not carry over.",
    );
  });

  it("draws a pending same-provider switch that cannot carry its session as a context handoff", () => {
    const entry = pendingTranscriptHandoff({
      kind: "context-handoff",
      from: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      to: { providerInstanceId: claudeId, modelId: "claude-opus-4" },
    });

    const { container } = render(<TranscriptHandoff entry={entry} providerGroups={groups} />);

    expect(
      screen.getByRole("separator", { name: "Context handoff from Sonnet 4 to Opus 4" }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll(".provider-glyph")).toHaveLength(1);
  });

  it("names both accounts when moving to another account running the same model", () => {
    const entry = resolveTranscriptHandoff({
      previous: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      current: { providerInstanceId: claudeWorkId, modelId: "claude-sonnet-4" },
      handoff: {
        reason: "account-move-native-session",
        previousProviderInstanceId: claudeId,
        previousModelId: "claude-sonnet-4",
      },
    });

    expect(entry).toBeDefined();
    const { container } = render(<TranscriptHandoff entry={entry!} providerGroups={groups} />);

    const separator = screen.getByRole("separator", {
      name: "Context handoff from Claude Personal — Sonnet 4 to Claude Work — Sonnet 4",
    });
    expect(separator).toHaveTextContent("Claude Personal · Sonnet 4");
    expect(separator).toHaveTextContent("Claude Work · Sonnet 4");
    expect(container.querySelectorAll(".provider-glyph")).toHaveLength(2);
  });

  it("distinguishes an in-session model switch from a context handoff and draws one provider mark", () => {
    const entry = resolveTranscriptHandoff({
      previous: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      current: { providerInstanceId: claudeId, modelId: "claude-opus-4" },
    });

    expect(entry?.kind).toBe("model-switch");
    const { container } = render(<TranscriptHandoff entry={entry!} providerGroups={groups} />);

    const separator = screen.getByRole("separator", {
      name: "Model switch from Sonnet 4 to Opus 4",
    });
    expect(separator).toHaveTextContent("Model switch");
    expect(separator).toHaveTextContent("Sonnet 4");
    expect(separator).toHaveTextContent("Opus 4");
    expect(container.querySelectorAll(".provider-glyph")).toHaveLength(1);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });

  it("marks a same-provider model change as a context handoff when a text handoff was recorded", () => {
    const entry = resolveTranscriptHandoff({
      previous: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      current: { providerInstanceId: claudeId, modelId: "claude-opus-4" },
      handoff: {
        reason: "provider-switch",
        previousProviderInstanceId: claudeId,
        previousModelId: "claude-sonnet-4",
      },
      disclosure: "Handed over 2 recent messages.",
    });

    expect(entry?.kind).toBe("context-handoff");
    render(<TranscriptHandoff entry={entry!} providerGroups={groups} />);
    expect(
      screen.getByRole("separator", {
        name: "Context handoff from Sonnet 4 to Opus 4",
      }),
    ).toBeVisible();
  });

  it("prefers the recorded handoff source when a stopped handoff repeats on the destination provider", () => {
    const entry = resolveTranscriptHandoff({
      previous: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      current: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      handoff: {
        reason: "provider-switch",
        previousProviderInstanceId: codexId,
        previousModelId: "gpt-5.3",
      },
      disclosure: "Handed over 4 recent messages from Codex — GPT-5.3 as text.",
    });

    expect(entry?.kind).toBe("context-handoff");
    expect(entry?.from).toEqual({ providerInstanceId: codexId, modelId: "gpt-5.3" });
    expect(entry?.to).toEqual({ providerInstanceId: claudeId, modelId: "claude-sonnet-4" });
    render(<TranscriptHandoff entry={entry!} providerGroups={groups} />);
    expect(
      screen.getByRole("separator", {
        name: "Context handoff from Codex — GPT-5.3 to Claude Personal — Sonnet 4",
      }),
    ).toBeVisible();
  });

  it("keeps an explicit fork label when the fork opens on a different model of the same provider", () => {
    const entry = resolveTranscriptHandoff({
      previous: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      current: { providerInstanceId: claudeId, modelId: "claude-opus-4" },
      handoff: { reason: "fork" },
      disclosure: "Forked with 2 recent messages of the source conversation as text.",
    });

    expect(entry?.kind).toBe("fork");
    expect(entry?.from).toEqual({ providerInstanceId: claudeId, modelId: "claude-sonnet-4" });
    expect(entry?.to).toEqual({ providerInstanceId: claudeId, modelId: "claude-opus-4" });
    render(<TranscriptHandoff entry={entry!} providerGroups={groups} />);
    const separator = screen.getByRole("separator", {
      name: "Forked context from Sonnet 4 to Opus 4",
    });
    expect(separator).toHaveTextContent("Forked context");
    expect(separator).toHaveTextContent("Sonnet 4");
    expect(separator).toHaveTextContent("Opus 4");
  });

  it("recovers the source model from a recorded handoff when earlier turns are not loaded", () => {
    const entry = resolveTranscriptHandoff({
      current: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      handoff: {
        reason: "provider-switch",
        previousProviderInstanceId: codexId,
        previousModelId: "gpt-5.3",
      },
    });

    expect(entry?.kind).toBe("context-handoff");
    expect(entry?.from).toEqual({ providerInstanceId: codexId, modelId: "gpt-5.3" });
    expect(entry?.to).toEqual({ providerInstanceId: claudeId, modelId: "claude-sonnet-4" });
  });

  it("labels a fork, branch, or rewind on the same model without inventing a model transition", () => {
    const entry = resolveTranscriptHandoff({
      previous: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      current: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      handoff: { reason: "rewind" },
      disclosure: "After the rewind, a fresh session started.",
    });

    expect(entry?.kind).toBe("rewind");
    expect(entry?.from).toBeUndefined();
    render(<TranscriptHandoff entry={entry!} providerGroups={groups} />);
    expect(screen.getByRole("separator", { name: "Rewound context" })).toHaveTextContent(
      "Rewound context",
    );
    expect(screen.getByRole("note")).toHaveTextContent("After the rewind");
  });

  it("returns nothing when neither the provider nor the model changed and no handoff occurred", () => {
    expect(
      resolveTranscriptHandoff({
        previous: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
        current: { providerInstanceId: claudeId, modelId: "claude-sonnet-4" },
      }),
    ).toBeUndefined();
  });
});
