import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type {
  ClaudeCompactionSettings,
  RuntimeCompactionDefaults,
} from "@octant/contracts/extension-rpc";
import { useEffect, useState } from "react";
import { compactTokenCount } from "../context/contextInspectorModel";

/** Claude Code keeps this much of its auto-compact window free (2.1.287, measured live). */
const CLAUDE_AUTO_COMPACT_RESERVE_TOKENS = 33_000;

/**
 * What each runtime does on its own, from the person's own files, said as the
 * Settings row's second sentence: one clause for each Claude account, or one
 * for Claude Code where the host names no account. These are the runtime's
 * points; a share picked in Octant is passed to the sessions Octant starts and
 * changes neither file.
 */
export function runtimeCompactionDefaultsText(defaults: RuntimeCompactionDefaults): string {
  const { claude, claudeAccounts, codex } = defaults;
  const claudeText =
    claudeAccounts === undefined || claudeAccounts.length === 0
      ? claudeCompactionText("Claude Code", claude)
      : claudeAccounts.map((account) => claudeCompactionText(account.name, account)).join("; ");
  const codexText =
    codex.autoCompactTokenLimit === undefined
      ? "Codex at its model's own limit"
      : `Codex at ${compactTokenCount(codex.autoCompactTokenLimit)}`;
  return `Your own settings: ${claudeText}; ${codexText}. Octant leaves those files as they are.`;
}

/** The point Claude Code compacts at for an auto-compact window of this size. */
function claudePoint(window: number): string {
  return compactTokenCount(Math.max(0, window - CLAUDE_AUTO_COMPACT_RESERVE_TOKENS));
}

function claudeCompactionText(name: string, settings: ClaudeCompactionSettings): string {
  const { autoCompact, autoCompactWindow, modelWindows, backgroundSummary, idleCompaction } =
    settings;
  const clauses = !autoCompact
    ? [`${name} has auto-compact off`]
    : [
        autoCompactWindow === undefined
          ? `${name} compacts by itself near a full window`
          : `${name} compacts by itself at ${claudePoint(autoCompactWindow)}`,
        ...(modelWindows ?? []).map(({ model, window }) =>
          window === "auto" ? `${model} at its tuned window` : `${model} at ${claudePoint(window)}`,
        ),
        // Claude Code prepares a summary only while auto-compact is on.
        ...(backgroundSummary === undefined
          ? []
          : [`background summary ${backgroundSummary ? "on" : "off"}`]),
      ];
  if (idleCompaction !== undefined) {
    clauses.push(`idle compaction ${idleCompaction ? "on" : "off"}`);
  }
  return clauses.join(", ");
}

/** Reads the runtimes' own compaction settings once; undefined until known, or where unreadable. */
export function useRuntimeCompactionDefaults(
  client: Pick<ExtensionClient, "runtimeCompactionDefaults"> | undefined,
): RuntimeCompactionDefaults | undefined {
  const [defaults, setDefaults] = useState<RuntimeCompactionDefaults | undefined>(undefined);
  useEffect(() => {
    if (client === undefined) return;
    let live = true;
    client.runtimeCompactionDefaults().then(
      (read) => {
        if (live) setDefaults(read);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client]);
  return defaults;
}
