import { useEffect, useId, useMemo, useState } from "react";
import type { TriagePreview } from "@octant/contracts/support-bundle";
import {
  DIAGNOSTIC_PROBLEM,
  DIAGNOSTIC_SECTIONS,
  diagnosticBrief,
  diagnosticBuild,
  diagnosticFacts,
  sanitizeDiagnosticDraft,
  type DiagnosticSection,
  type DiagnosticFacts,
  type ModelPickerSelection,
  type PickerGroup,
} from "@octant/domain";
import {
  isEndpointLoopbackHostname,
  normalizeOpenAiCompatibleBaseUrl,
  resolveToolsOffDirectRoute,
  toolsOffDirectDestination,
} from "@octant/domain/provider-policy";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import {
  OctantField,
  OctantFieldLabel,
  OctantFieldGroup,
  OctantFieldDescription,
} from "../ui/base/OctantField";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import "../styles/settings-specialty.css";
import "./troubleshoot.css";

interface TroubleshootProps {
  readonly bridge?: Pick<OctantHostBridge, "readDiagnosticBuild"> | undefined;
  readonly read: () => Promise<TriagePreview>;
  /** Only the local Tools off choices. Never probe or fall back to another model. */
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly onClose: () => void;
  readonly onSend: (
    prompt: string,
    selection: ModelPickerSelection,
    reviewed: ReviewedDestination,
  ) => Promise<boolean>;
}

interface ReviewedDestination {
  readonly digest: string | undefined;
  readonly changed: () => void;
}

function destinationOf({ instance }: PickerGroup) {
  if (instance.driverKind === "ollama") {
    // The host permits one exact local address, with no digest on that thread.
    if (instance.configuration.baseUrl !== "http://127.0.0.1:11434") return undefined;
    return { host: "127.0.0.1:11434", binding: undefined };
  }
  if (instance.driverKind !== "openai-compatible" && instance.driverKind !== "anthropic-compatible")
    return undefined;
  const config = instance.configuration;
  try {
    const base = normalizeOpenAiCompatibleBaseUrl(config.baseUrl);
    const url = new URL(base);
    const route = resolveToolsOffDirectRoute(config, url);
    if (
      route.status !== "ready" ||
      (config.authentication === "none" && !isEndpointLoopbackHostname(url.hostname))
    )
      return undefined;
    return { host: url.host, binding: toolsOffDirectDestination(instance, base, route.protocol) };
  } catch {
    return undefined;
  }
}

async function destinationDigest(binding: string | undefined) {
  if (binding === undefined) return undefined;
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(binding));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function destinations(groups: ReadonlyArray<PickerGroup>) {
  return groups.flatMap((group) => {
    const route = destinationOf(group);
    if (!route) return [];
    return group.sections.flatMap((section) =>
      section.models.flatMap(({ model, unavailableReason }) => {
        const selection = { providerInstanceId: group.instance.id, modelId: model.id };
        if (unavailableReason !== undefined || group.hiddenCurrent?.model.id === model.id)
          return [];
        return [
          {
            selection,
            id: JSON.stringify([group.instance.id, model.id]),
            label: model.displayName + " · " + group.instance.displayName,
            ...route,
          },
        ];
      }),
    );
  });
}

async function readFacts({ read, bridge }: TroubleshootProps) {
  const [preview, desktop] = await Promise.all([
    read().catch(() => ({})),
    bridge?.readDiagnosticBuild?.().catch(() => undefined),
  ]);
  return diagnosticFacts({ ...preview, desktop: diagnosticBuild(desktop?.version, desktop) });
}

export function TroubleshootDialog(props: TroubleshootProps) {
  const title = useId();
  const field = useId();
  const reason = useId();
  // Freeze one snapshot when the dialog opens. An observation arriving later
  // must never replace a person's edits or alter the reviewed message.
  const [snapshot] = useState(() => () => readFacts(props));
  const [facts, setFacts] = useState<DiagnosticFacts>();
  const [include, setInclude] = useState<ReadonlyArray<DiagnosticSection>>(DIAGNOSTIC_SECTIONS);
  const [problem, setProblem] = useState("");
  const [review, setReview] = useState<{ readonly text: string; readonly report: boolean }>();
  const choices = useMemo(() => destinations(props.groups), [props.groups]);
  const [destination, setDestination] = useState<(typeof choices)[number] | undefined>(choices[0]);
  const selected = choices.find(
    (choice) => choice.id === destination?.id && choice.binding === destination.binding,
  );
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    let open = true;
    void snapshot().then((result) => {
      if (open) setFacts(result);
    });
    return () => {
      open = false;
    };
  }, [snapshot]);
  function prepare(report: boolean) {
    if (!facts) return;
    const text = diagnosticBrief(problem, facts, include, report);
    setStatus(
      sanitizeDiagnosticDraft(problem) !== problem
        ? "Sensitive text was removed. Check the draft before sharing."
        : "",
    );
    setReview({ text, report });
  }
  const sending = review !== undefined && !review.report && selected !== undefined;
  const unsafe = review !== undefined && sanitizeDiagnosticDraft(review.text) !== review.text;
  const held = !facts
    ? "Reading local facts…"
    : review && !review.text.trim()
      ? "Enter some text."
      : unsafe
        ? "Remove sensitive text before sharing."
        : undefined;
  async function share(copy: boolean) {
    if (!review || held || pending) return;
    setPending(true);
    setStatus("");
    try {
      if (copy) {
        await navigator.clipboard.writeText(review.text);
        setStatus("Copied. Nothing was sent.");
      } else if (selected && !review.report) {
        let changed = false;
        const sent = await props.onSend(review.text, selected.selection, {
          digest: await destinationDigest(selected.binding),
          changed: () => {
            changed = true;
          },
        });
        if (changed) {
          setDestination(undefined);
          setStatus(
            "The destination changed. Nothing was sent. Check the account and choose the model again.",
          );
        } else if (sent) props.onClose();
        else setStatus("Tools off could not start. You can still copy your brief.");
      }
    } catch {
      setStatus(
        copy
          ? "Select the draft and copy it manually."
          : "Delivery is uncertain. Check your conversations before trying again.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <OctantDialog
      open
      className="settings-form-dialog troubleshoot-dialog"
      label="Troubleshoot Octant"
      labelledBy={title}
      onClose={() => {
        if (!pending) props.onClose();
      }}
    >
      <OctantDialogHeader
        title="Troubleshoot Octant"
        titleId={title}
        description={
          review
            ? "Edit the exact text you want to share."
            : "Describe the problem, then choose what to include."
        }
      />
      <OctantFieldGroup className="settings-form-dialog__fields">
        {!review ? (
          <>
            <OctantField>
              <OctantFieldLabel htmlFor={field}>Problem</OctantFieldLabel>
              <OctantTextarea
                id={field}
                value={problem}
                placeholder={DIAGNOSTIC_PROBLEM.replaceAll("\n\n", "\n")}
                onChange={(event) => setProblem(event.target.value)}
              />
              <OctantFieldDescription>
                Leave out passwords, source code and raw logs.
              </OctantFieldDescription>
            </OctantField>
            {facts ? (
              <fieldset className="settings-form-dialog__choices">
                <legend>Facts from this computer</legend>
                {DIAGNOSTIC_SECTIONS.map((section) => (
                  <label key={section}>
                    <OctantCheckbox
                      checked={include.includes(section)}
                      onChange={(event) =>
                        setInclude(
                          event.target.checked
                            ? [...include, section]
                            : include.filter((item) => item !== section),
                        )
                      }
                    />
                    <span>{facts[section]}</span>
                  </label>
                ))}
              </fieldset>
            ) : null}
          </>
        ) : (
          <OctantField>
            <OctantFieldLabel htmlFor={field}>
              {review.report ? "Bug report" : "Brief"}
            </OctantFieldLabel>
            <OctantTextarea
              id={field}
              className="troubleshoot-dialog__review"
              value={review.text}
              disabled={pending}
              onChange={(event) => {
                setReview({ ...review, text: event.target.value });
                setStatus("");
              }}
            />
          </OctantField>
        )}
        {review?.report ? (
          <OctantFieldDescription>
            Copy this report to file it yourself. Octant won’t post it.
          </OctantFieldDescription>
        ) : choices.length === 0 ? (
          <OctantFieldDescription>
            No eligible Tools off model on this computer. You can copy the brief.
          </OctantFieldDescription>
        ) : (
          <OctantField>
            <OctantSelectField
              aria-label="Tools off model"
              options={choices}
              value={selected?.id ?? ""}
              placeholder="Choose a model"
              disabled={pending}
              onValueChange={(id) => {
                setDestination(choices.find((choice) => choice.id === id));
                setStatus("");
              }}
            />
            <OctantFieldDescription>
              {selected
                ? "Send starts a new Tools off thread with " +
                  selected.host +
                  ". Provider charges may apply."
                : "Choose a model to send or copy the brief."}
            </OctantFieldDescription>
          </OctantField>
        )}
        {status ? <p role="status">{status}</p> : null}
      </OctantFieldGroup>
      <OctantDialogFooter reason={held} reasonId={reason}>
        <OctantButton type="button" variant="secondary" onClick={props.onClose} disabled={pending}>
          Cancel
        </OctantButton>
        {!review ? (
          <>
            <OctantButton
              type="button"
              variant="secondary"
              disabled={!!held}
              onClick={() => prepare(true)}
            >
              Draft bug report
            </OctantButton>
            <OctantButton
              type="button"
              disabled={!!held}
              aria-describedby={held ? reason : undefined}
              onClick={() => prepare(false)}
            >
              Review brief
            </OctantButton>
          </>
        ) : (
          <>
            <OctantButton
              type="button"
              variant={sending ? "secondary" : "default"}
              disabled={pending || !!held}
              aria-describedby={held ? reason : undefined}
              onClick={() => void share(true)}
            >
              {review.report ? "Copy report" : "Copy brief"}
            </OctantButton>
            {sending ? (
              <OctantButton
                type="button"
                disabled={pending || !!held}
                aria-describedby={held ? reason : undefined}
                onClick={() => void share(false)}
              >
                Send
              </OctantButton>
            ) : null}
          </>
        )}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
