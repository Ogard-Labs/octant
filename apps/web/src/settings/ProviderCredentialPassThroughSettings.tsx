import { ACP_AGENT_KINDS, acpAgentProfile } from "@octant/contracts/acp-agent-profiles";
import { hostCredentialPassThroughRefusal } from "@octant/domain";
import { useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import {
  SettingRow,
  SettingsAddField,
  SettingsCompactRow,
  SettingsSection,
  SettingsState,
} from "./primitives";

export type ProviderCredentialPassThrough = Readonly<Record<string, ReadonlyArray<string>>>;

export interface ProviderCredentialPassThroughSettingsProps {
  readonly value: ProviderCredentialPassThrough;
  readonly onChange: (next: ProviderCredentialPassThrough) => void;
  readonly focusedSetting?: string | undefined;
}

/**
 * The providers whose Strict launch adds the listed names to its fixed
 * environment list, by driver kind.
 */
const PROVIDERS: ReadonlyArray<{ readonly id: string; readonly label: string }> = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "opencode", label: "OpenCode" },
  { id: "pi", label: "Pi" },
  ...ACP_AGENT_KINDS.map((kind) => ({ id: kind, label: acpAgentProfile(kind).name })),
  { id: "acp-agent", label: "Added ACP agents" },
];

const LABEL: ReadonlyMap<string, string> = new Map(PROVIDERS.map(({ id, label }) => [id, label]));

/** What the section says the list does, in the person's words. */
export const PROVIDER_CREDENTIAL_PASS_THROUGH_FACT =
  "Outside Strict, a provider already gets your environment. Under Strict it gets a short fixed list. Name a variable here, such as GH_TOKEN, to add it to that list for one provider. A model provider's key can never be added. Applies from the next turn. A provider terminal also runs your shell's startup files, which may set credentials again.";

/**
 * Settings › Providers & Models › Let through under Strict. Empty until the
 * person adds a name; only names are kept, never values.
 */
export function ProviderCredentialPassThroughSettings(
  props: ProviderCredentialPassThroughSettingsProps,
) {
  const ids = useId();
  const [provider, setProvider] = useState("claude");
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string>();

  const entries = Object.entries(props.value).flatMap(([id, names]) =>
    names.map((name) => ({ id, name })),
  );
  // A search for the list lands on its first row, or on the add row while the
  // list is empty and has no row to focus.
  const addFocused =
    props.focusedSetting === "provider-credential-pass-through-add" ||
    (props.focusedSetting === "provider-credential-pass-through" && entries.length === 0);
  const problemId = `${ids}-problem`;

  function change(id: string, names: ReadonlyArray<string>) {
    const next: Record<string, ReadonlyArray<string>> = { ...props.value };
    if (names.length === 0) delete next[id];
    else next[id] = names;
    props.onChange(next);
  }

  function add() {
    const name = draft.trim();
    if (name === "") return;
    const current = props.value[provider] ?? [];
    const refusal = hostCredentialPassThroughRefusal(name, current);
    if (refusal !== undefined) {
      setProblem(refusal);
      return;
    }
    setProblem(undefined);
    if (!current.includes(name)) change(provider, [...current, name]);
    setDraft("");
  }

  return (
    <SettingsSection
      className="provider-credentials"
      description={PROVIDER_CREDENTIAL_PASS_THROUGH_FACT}
      title="Let through under Strict"
    >
      {/* A quiet sentence on the page ground, not a row inside the card
          (DESIGN.md "Depth and material"); the card holds only the add row. */}
      {entries.length === 0 ? (
        <SettingsState kind="empty">
          Nothing is added. Under Strict, each provider gets only its fixed list.
        </SettingsState>
      ) : null}
      <div className="setgroup">
        {entries.map((entry, index) => {
          const label = LABEL.get(entry.id) ?? entry.id;
          return (
            <SettingsCompactRow
              focused={props.focusedSetting === "provider-credential-pass-through" && index === 0}
              key={`${entry.id}:${entry.name}`}
              label={entry.name}
              labelWraps
              meta={`${label} · Let through`}
              settingId="provider-credential-pass-through"
            >
              <OctantButton
                aria-label={`Stop letting ${entry.name} through to ${label}`}
                onClick={() =>
                  change(
                    entry.id,
                    (props.value[entry.id] ?? []).filter((name) => name !== entry.name),
                  )
                }
                size="sm"
                type="button"
                variant="secondary"
              >
                Remove
              </OctantButton>
            </SettingsCompactRow>
          );
        })}
        <SettingRow
          description="Its name as your environment has it."
          focused={addFocused}
          htmlFor={`${ids}-name`}
          label="Let a credential through"
          scope="host"
          settingId="provider-credential-pass-through-add"
        >
          {/* The shared add row: the name, the provider and the button on one
              line at the row's end. A full-width select over a short field
              over a button read as a staircase dropped into the list. */}
          <SettingsAddField
            error={
              problem === undefined ? undefined : (
                <OctantFieldError id={problemId}>{problem}</OctantFieldError>
              )
            }
          >
            <OctantInput
              aria-label="Variable to let through"
              {...(problem === undefined
                ? {}
                : { "aria-describedby": problemId, "aria-invalid": true })}
              id={`${ids}-name`}
              onChange={(event) => {
                setDraft(event.currentTarget.value);
                setProblem(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                add();
              }}
              placeholder="GH_TOKEN"
              type="text"
              value={draft}
            />
            <OctantSelectField
              aria-label="Provider"
              id={`${ids}-provider`}
              onValueChange={(value) => {
                if (LABEL.has(value)) setProvider(value);
              }}
              options={PROVIDERS}
              value={provider}
            />
            <OctantButton disabled={draft.trim() === ""} onClick={add} type="button">
              Let through
            </OctantButton>
          </SettingsAddField>
        </SettingRow>
      </div>
    </SettingsSection>
  );
}
