// @vitest-environment jsdom
import type { ProviderInstance } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HostProviderAccountsContext } from "../providers/hostProviderAccounts";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import {
  TranscriptHandoff,
  pendingTranscriptHandoff,
  resolveTranscriptHandoff,
} from "./TranscriptHandoff";

const codexId = "10000000-0000-4000-8000-000000000001";
const claudeId = "10000000-0000-4000-8000-000000000002";
const claudeWorkId = "10000000-0000-4000-8000-000000000003";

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

  it("draws the boundary a next message will cross with both ends and a status the person hears", () => {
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
    // Nothing has been handed over yet, so the note is a status, not a record.
    // The status is what is announced, so it names both ends before the sentence.
    expect(screen.getByRole("status")).toHaveTextContent(
      "Context handoff from Codex — GPT-5.3 to Claude Personal — Sonnet 4. Your next message starts a new session. Recent messages go as text; hidden reasoning and the previous session do not carry over.",
    );
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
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
    // The host copies the session on that turn when it can, so the status
    // must not promise a text handoff.
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(
      "Your next message continues on the new account. The provider's own session is copied there when it can be; otherwise recent messages go as text.",
    );
    expect(status).not.toHaveTextContent("starts a new session");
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
    expect(screen.getByRole("status")).toHaveTextContent("continues on the new account");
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
    const pendingSeparator = screen.getByRole("separator", {
      name: "Context handoff from Claude Personal — claude-sonnet-4 to Claude Work — Sonnet 4",
    });
    expect(pendingSeparator).toHaveTextContent("Claude Personal · claude-sonnet-4");
    expect(pendingSeparator).toHaveTextContent("Claude Work · Sonnet 4");
    expect(pending.container.querySelectorAll(".provider-glyph")).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("continues on the new account");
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
    expect(screen.getByRole("separator")).toHaveTextContent("Claude Personal · claude-sonnet-4");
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
    expect(screen.getByRole("separator")).toHaveTextContent("Claude Personal · claude-sonnet-4");
    expect(screen.getByRole("status")).toHaveTextContent("continues on the new account");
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
    expect(screen.getByRole("status")).toHaveTextContent("starts a new session");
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

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("starts a new session");
    expect(status).toHaveTextContent("Recent messages go as text");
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
    expect(screen.getByRole("status")).toHaveTextContent("Recent messages go as text");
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
    expect(screen.getByRole("status")).toHaveTextContent(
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
