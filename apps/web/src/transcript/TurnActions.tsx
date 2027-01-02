import { Check, Copy, GitFork, Pause, Play, RotateCcw, Sparkles, Stop, Volume2 } from "../ui/icons";
import { useEffect, useRef, useState } from "react";
import type { PickerGroup } from "@octant/domain";

import { useHostProviderAccounts } from "../providers/hostProviderAccounts";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { resolvedModelName } from "../providers/providerModelLabel";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { useReadAloudOrigin } from "../voice/ReadAloudContext";
import { useReadAloud } from "../voice/useReadAloud";
import {
  handoffAccountOf,
  handoffModelNameOf,
  type TranscriptProviderSelection,
} from "./TranscriptHandoff";
import { copyText } from "./TurnActionMenu";
import { turnTimeLabel, turnTimeTitle, type TurnHeaderOutcome } from "./TurnHeader";

/** How a turn can have ended: its reply says nothing more. */
export const FINISHED_OUTCOMES: ReadonlySet<TurnHeaderOutcome> = new Set<TurnHeaderOutcome>([
  "completed",
  "failed",
  "interrupted",
  "cancelled",
]);

export interface TurnActionsProps {
  readonly outcome: TurnHeaderOutcome;
  /** Whether this is the thread's last reply: its row stays visible at rest. */
  readonly latest: boolean;
  /** The provider account and model that answered. Absent where the turn did not record them. */
  readonly answeredBy?: TranscriptProviderSelection | undefined;
  /** The picker's groups, which name the model as the picker does. */
  readonly providerGroups?: ReadonlyArray<PickerGroup> | undefined;
  /** When the turn last changed, ISO 8601. */
  readonly at?: string | undefined;
  /** "Worked for 12s", which only a completed turn has. */
  readonly workedFor?: string | undefined;
  readonly copyValue?: string | undefined;
  /** Runs the attempt again; offered only when the host exposes the command. */
  readonly onRegenerate?: (() => void) | undefined;
  readonly onFork?: (() => void) | undefined;
  readonly forkDisabled?: boolean | undefined;
  /** Identifies this reply for the window's foreground read-aloud bar and Return action. */
  readonly readAloudOrigin?:
    | {
        readonly id?: string | undefined;
        readonly label?: string | undefined;
        readonly onReturn?: (() => void) | undefined;
      }
    | undefined;
}

/**
 * The one line that ends a finished agent reply, the same in Chat, Work and
 * Code: who answered, when and how long it took, then the reply's actions at
 * its end (copy, fork from here, read aloud where voice is available, run
 * again where the host supports it). The words always show. The actions show
 * at rest on the thread's last reply and on hover or focus on an older one, in
 * room the line keeps for them, so nothing moves. A reply still working has no
 * line.
 */
export function TurnActions(props: TurnActionsProps) {
  const inheritedOrigin = useReadAloudOrigin();
  const readAloud = useReadAloud({
    sourceId: props.readAloudOrigin?.id,
    originLabel: props.readAloudOrigin?.label ?? inheritedOrigin?.label ?? "Reply",
    onReturn: props.readAloudOrigin?.onReturn ?? inheritedOrigin?.onReturn,
  });
  const timestampFormat = useTimestampFormat();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      if (copyTimer.current !== undefined) clearTimeout(copyTimer.current);
    },
    [],
  );
  if (!FINISHED_OUTCOMES.has(props.outcome)) return null;
  const label = turnTimeLabel(props.at, timestampFormat);
  const text = props.copyValue ?? "";
  const handleCopy = () => {
    void copyText(text).then((ok) => {
      if (copyTimer.current !== undefined) clearTimeout(copyTimer.current);
      setCopyState(ok ? "copied" : "failed");
      copyTimer.current = setTimeout(() => {
        copyTimer.current = undefined;
        setCopyState("idle");
      }, 2_000);
    });
  };
  return (
    <div
      className="turn-actions"
      data-latest={props.latest ? "true" : "false"}
      {...(readAloud.active ? { "data-reading": "true" } : {})}
      {...(readAloud.error === undefined ? {} : { "data-error": "true" })}
    >
      <span className="oct-activity-line turn-actions__facts">
        {props.answeredBy === undefined ? null : (
          <AnsweredBy answeredBy={props.answeredBy} groups={props.providerGroups ?? []} />
        )}
        {label === undefined ? null : (
          <time
            className="turn-time"
            dateTime={props.at}
            title={turnTimeTitle(props.at, timestampFormat)}
          >
            {label}
          </time>
        )}
        {props.workedFor === undefined ? null : (
          <span className="turn-actions__worked-for">{props.workedFor}</span>
        )}
      </span>
      <span className="turn-actions__buttons">
        {text.length === 0 ? null : (
          <OctantIconButton
            label={
              copyState === "copied"
                ? "Copied message"
                : copyState === "failed"
                  ? "Could not copy message"
                  : "Copy message"
            }
            onClick={handleCopy}
            size="icon-sm"
            variant="ghost"
          >
            {copyState === "copied" ? (
              <Check aria-hidden="true" size={16} />
            ) : (
              <Copy aria-hidden="true" size={16} />
            )}
          </OctantIconButton>
        )}
        {copyState === "idle" ? null : (
          <span className="visually-hidden" role="status">
            {copyState === "copied" ? "Message copied." : "Could not copy message."}
          </span>
        )}
        {props.onFork === undefined ? null : (
          <OctantIconButton
            disabled={props.forkDisabled}
            label="Fork from here"
            onClick={props.onFork}
            size="icon-sm"
            variant="ghost"
          >
            <GitFork aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
        {text.length === 0 ||
        (readAloud.voice === "none" && !readAloud.active) ? null : readAloud.active ? (
          <>
            {readAloud.paused ? (
              <OctantIconButton
                label="Resume reading"
                onClick={readAloud.resume}
                size="icon-sm"
                variant="ghost"
              >
                <Play aria-hidden="true" size={16} />
              </OctantIconButton>
            ) : (
              <OctantIconButton
                label="Pause reading"
                onClick={readAloud.pause}
                size="icon-sm"
                variant="ghost"
              >
                <Pause aria-hidden="true" size={16} />
              </OctantIconButton>
            )}
            <OctantIconButton
              label="Stop reading"
              onClick={readAloud.stop}
              size="icon-sm"
              variant="ghost"
            >
              <Stop aria-hidden="true" size={16} weight="fill" />
            </OctantIconButton>
          </>
        ) : readAloud.voice === "unavailable" ? (
          <OctantIconButton
            disabled={readAloud.openVoiceSettings === undefined}
            label={`Change voice — ${readAloud.unavailableReason ?? "Saved voice unavailable."}`}
            onClick={() => readAloud.openVoiceSettings?.()}
            size="icon-sm"
            variant="ghost"
          >
            <Volume2 aria-hidden="true" size={16} />
          </OctantIconButton>
        ) : (
          <OctantIconButton
            label="Read aloud"
            onClick={() =>
              void readAloud.speak(text, {
                outcome:
                  props.outcome === "completed" ||
                  props.outcome === "failed" ||
                  props.outcome === "interrupted" ||
                  props.outcome === "cancelled"
                    ? props.outcome
                    : undefined,
              })
            }
            size="icon-sm"
            variant="ghost"
          >
            <Volume2 aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
        {text.length === 0 ||
        readAloud.active ||
        readAloud.expressiveVoice === "unconfigured" ||
        (readAloud.expressiveVoice === "unavailable" && !readAloud.expressiveRepairable) ? null : readAloud.expressiveVoice ===
          "unavailable" ? (
          <OctantIconButton
            disabled={readAloud.openExpressiveSettings === undefined}
            label={`Change expressive playback — ${readAloud.expressiveUnavailableReason ?? "Expressive playback unavailable."}`}
            onClick={() => readAloud.openExpressiveSettings?.()}
            size="icon-sm"
            variant="ghost"
          >
            <Sparkles aria-hidden="true" size={16} />
          </OctantIconButton>
        ) : (
          <OctantIconButton
            label="Expressive playback (may paraphrase)"
            onClick={() =>
              void readAloud.speakExpressive(text, {
                outcome:
                  props.outcome === "completed" ||
                  props.outcome === "failed" ||
                  props.outcome === "interrupted" ||
                  props.outcome === "cancelled"
                    ? props.outcome
                    : undefined,
              })
            }
            size="icon-sm"
            variant="ghost"
          >
            <Sparkles aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
        {props.onRegenerate === undefined ? null : (
          <OctantIconButton
            label="Regenerate response"
            onClick={props.onRegenerate}
            size="icon-sm"
            variant="ghost"
          >
            <RotateCcw aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
      </span>
      {readAloud.error === undefined ? null : (
        <OctantAlert
          action={
            <OctantButton
              onClick={readAloud.clearError}
              size="sm"
              type="button"
              variant="ghost"
            >
              Dismiss
            </OctantButton>
          }
          className="turn-actions__error"
          layout="row"
          tone="danger"
        >
          {readAloud.error}
        </OctantAlert>
      )}
    </div>
  );
}

/** The provider's mark and the model's name, with the account in the tooltip. */
function AnsweredBy(props: {
  readonly answeredBy: TranscriptProviderSelection;
  readonly groups: ReadonlyArray<PickerGroup>;
}) {
  const accounts = useHostProviderAccounts();
  const account = handoffAccountOf(props.groups, accounts, props.answeredBy.providerInstanceId);
  // The composer's own word for it: "Opus 5.6", not the entry it was picked by.
  const model = resolvedModelName(handoffModelNameOf(props.groups, props.answeredBy, account));
  return (
    <span
      className="turn-actions__model"
      title={account === undefined ? model : `${account.displayName} — ${model}`}
    >
      {account === undefined ? null : (
        <ProviderGlyph
          displayName={account.displayName}
          driverKind={account.driverKind}
          size={14}
        />
      )}
      <span>{model}</span>
    </span>
  );
}
