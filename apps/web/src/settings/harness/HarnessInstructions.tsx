import type { OctantInstructionsClient } from "@octant/client-runtime/octant-instructions-client";
import {
  decodeOctantInstructionsCommand,
  type HarnessInstructionsView,
} from "@octant/contracts/octant-instructions";
import { useCallback, useEffect, useState } from "react";
import { InstructionsField } from "../OctantInstructionsSettings";
import { SettingAnchor, SettingsSection, SettingsState } from "../primitives";

const SETTING = "harness-instructions";

/** Octant Harness › Instructions: what the person tells the harness and no other provider. */
export function HarnessInstructions(props: {
  readonly client: OctantInstructionsClient;
  readonly focused: boolean;
}) {
  const { client } = props;
  const [view, setView] = useState<HarnessInstructionsView>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setProblem(undefined);
    try {
      const result = await client.readHarness();
      if (result.kind === "harness-instructions") {
        setView(result);
      } else if (result.kind === "octant-instructions-refused") {
        setProblem(result.message);
      }
    } catch {
      setProblem("Couldn't read these instructions.");
    }
  }, [client]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(instructions: string) {
    if (view === undefined) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await client.change(
        decodeOctantInstructionsCommand({
          kind: "change-harness-instructions",
          expectedVersion: view.version,
          instructions,
        }),
      );
      if (result.kind === "harness-instructions") {
        setView(result);
      } else if (result.kind === "octant-instructions-refused") {
        // The reread clears the problem when it succeeds, so the refusal is
        // said after it, beside the draft the person still has.
        if (result.reason === "stale-version") await load();
        setProblem(result.message);
      }
    } catch {
      setProblem("Couldn't save these instructions.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsSection title="Instructions">
      <div className="setgroup">
        {view === undefined ? (
          <SettingAnchor focused={props.focused} settingId={SETTING}>
            {problem === undefined ? (
              <SettingsState kind="loading">Reading the instructions…</SettingsState>
            ) : (
              <SettingsState kind="error" onRetry={() => void load()}>
                {problem}
              </SettingsState>
            )}
          </SettingAnchor>
        ) : (
          <InstructionsField
            busy={busy}
            canChange={view.canChange}
            example={
              "For example:\nRun the tests before you say something is done.\nKeep your answers short."
            }
            focused={props.focused}
            label="Instructions for Octant Harness"
            labelledBySection
            onSave={(value) => void save(value)}
            problem={problem}
            purpose="How you want it to work and answer, sent with every new turn it runs."
            purposeMore="No other provider gets these. Your own instructions, under Threads › Instructions, still go to every thread. A repository's AGENTS.md or CLAUDE.md comes first on how that repository works."
            scope="host"
            settingId={SETTING}
            text="harness"
            value={view.instructions}
          />
        )}
      </div>
    </SettingsSection>
  );
}
