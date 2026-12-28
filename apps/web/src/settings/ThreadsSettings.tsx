import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { SettingsSettingId } from "@octant/contracts";
import type { ShellSettings } from "@octant/contracts/shell";
import { effectiveThreadSettleRules } from "@octant/domain/thread-completion-policy";
import { FolderlessSettingsView } from "../folderless/FolderlessSettingsView";
import { CheckoutSettingsView } from "../checkout/CheckoutSettingsView";
import type { SettingsViewProps } from "../shell/SettingsView";
import {
  REPLY_DETAIL_DESCRIPTIONS,
  REPLY_DETAIL_LABELS,
  REPLY_DETAIL_LEVELS,
} from "../transcript/replyDetail";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { FolderSettingsView } from "../folder/FolderSettingsView";
import {
  NextMessageSuggestionsModeSetting,
  NextMessageSuggestionsSettings,
} from "./NextMessageSuggestionsSettings";
import {
  SettingGroup,
  SettingRow,
  SettingsFold,
  SettingsSection,
  SettingsState,
} from "./primitives";
import { settingId } from "./registry";
import { TurnSendSettings } from "./TurnSendSettings";

export interface ThreadsSettingsProps extends Pick<
  SettingsViewProps,
  "onSettingsChange" | "settings"
> {
  readonly folderlessThreadController: SettingsViewProps["folderlessThreadController"];
  readonly checkoutThreadController: SettingsViewProps["checkoutThreadController"];
  readonly providerController: SettingsViewProps["providerController"];
  readonly folderSettings: SettingsViewProps["folderSettings"];
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly onOpenProviders: () => void;
}

/**
 * Settings › Threads: how a new thread starts, what sending and answers do,
 * when a thread settles, and visibility and defaults for optional scopes.
 */
export function ThreadsSettings(props: ThreadsSettingsProps) {
  const { focusedSetting } = props;
  return (
    <div className="settings-section-stack" id="settings-code">
      {props.checkoutThreadController?.bootstrap === undefined ? null : (
        <CheckoutSettingsView
          part="threads"
          providerSnapshot={props.providerController?.snapshot}
          focusedSetting={focusedSetting}
          onOpenProviders={props.onOpenProviders}
          onUpdate={props.checkoutThreadController.updateSettings}
          settings={props.checkoutThreadController.bootstrap.settings}
        />
      )}
      <SettingsSection title="Composer">
        <div className="setgroup">
          <NextMessageSuggestionsSettings
            focusedSetting={focusedSetting}
            onChange={(next) => props.onSettingsChange({ nextMessageSuggestions: next })}
            value={props.settings.nextMessageSuggestions}
          />
          <TurnSendSettings focused={focusedSetting === settingId("while-turn-runs")} />
        </div>
      </SettingsSection>
      <SettingsSection title="Replies">
        <div className="setgroup">
          <SettingRow
            label="Stream replies"
            description="Shows a reply while it is being written."
            more="Off, the answer appears once it is complete. You can open the agent's reasoning either way."
            scope="app"
            settingId="stream-replies"
            focused={focusedSetting === settingId("stream-replies")}
          >
            <OctantSwitch
              label="Stream replies"
              checked={props.settings.streamReplies !== false}
              onCheckedChange={(checked) => props.onSettingsChange({ streamReplies: checked })}
            />
          </SettingRow>
          <SettingRow
            description={REPLY_DETAIL_DESCRIPTIONS[props.settings.replyDetail]}
            focused={focusedSetting === settingId("reply-detail")}
            label="Reply detail"
            scope="app"
            settingId="reply-detail"
          >
            <OctantToggleGroup<ShellSettings["replyDetail"]>
              aria-label="Reply detail"
              onValueChange={(value) => {
                const selected = value[0];
                if (selected !== undefined) props.onSettingsChange({ replyDetail: selected });
              }}
              value={[props.settings.replyDetail]}
            >
              {REPLY_DETAIL_LEVELS.map((level) => (
                <OctantToggleGroupItem key={level} value={level}>
                  {REPLY_DETAIL_LABELS[level]}
                </OctantToggleGroupItem>
              ))}
            </OctantToggleGroup>
          </SettingRow>
        </div>
      </SettingsSection>
      <SettledThreadSettings {...props} />
      <ThreadVisibilitySettings {...props} />
    </div>
  );
}

/**
 * Keep both visibility controls available even when both scopes are hidden.
 * Changing a default never changes an existing thread's access.
 */
function ThreadVisibilitySettings(props: ThreadsSettingsProps) {
  const { focusedSetting, settings } = props;
  const showTextThreads = (
    <SettingRow
      description="They cannot use your files or run commands, and hidden ones stay saved."
      focused={focusedSetting === settingId("enable-text-threads")}
      label="Show text conversations"
      scope="app"
      settingId="enable-text-threads"
    >
      <OctantSwitch
        checked={settings.textThreadsEnabled}
        label="Show text conversations"
        onCheckedChange={(checked) => props.onSettingsChange({ textThreadsEnabled: checked })}
      />
    </SettingRow>
  );
  const showFolderThreads = (
    <SettingRow
      description="They work in one folder, and hidden ones stay saved."
      focused={focusedSetting === settingId("enable-folder-threads")}
      label="Show folder threads"
      scope="app"
      settingId="enable-folder-threads"
    >
      <OctantSwitch
        checked={settings.folderThreadsEnabled}
        label="Show folder threads"
        onCheckedChange={(checked) => props.onSettingsChange({ folderThreadsEnabled: checked })}
      />
    </SettingRow>
  );
  const suggestions = {
    focusedSetting,
    onChange: (next: NonNullable<ShellSettings["nextMessageSuggestions"]>) =>
      props.onSettingsChange({ nextMessageSuggestions: next }),
    value: settings.nextMessageSuggestions,
  };
  const textThreadRows = (
    <>
      {showTextThreads}
      <NextMessageSuggestionsModeSetting {...suggestions} mode={THREAD_ROUTE.text} />
    </>
  );
  const folderThreadRows = (
    <>
      {showFolderThreads}
      <NextMessageSuggestionsModeSetting {...suggestions} mode={THREAD_ROUTE.folder} />
    </>
  );
  return (
    <SettingsSection title="Visibility and defaults">
      <div className="setgroup">
        <SettingsFold
          state={threadVisibilitySummary(settings)}
          title="Text conversations and folder threads"
        >
          {props.folderlessThreadController?.bootstrap === undefined ? (
            <SettingGroup label="Text conversations">{textThreadRows}</SettingGroup>
          ) : (
            <FolderlessSettingsView
              {...(props.folderlessThreadController.settingsMessage === undefined
                ? {}
                : { message: props.folderlessThreadController.settingsMessage })}
              focusedSetting={focusedSetting}
              leading={textThreadRows}
              onOpenProviders={props.onOpenProviders}
              onUpdate={props.folderlessThreadController.updateSettings}
              {...(props.providerController?.snapshot === undefined
                ? {}
                : { providerSnapshot: props.providerController.snapshot })}
              settings={props.folderlessThreadController.bootstrap.settings}
            />
          )}
          {props.folderSettings === undefined ? (
            <SettingGroup label="Folder threads">
              {folderThreadRows}
              <SettingsState kind="empty">
                What new folder threads start with is set on the computer running Octant.
              </SettingsState>
            </SettingGroup>
          ) : (
            <FolderSettingsView
              controller={props.folderSettings}
              focusedSetting={focusedSetting}
              leading={folderThreadRows}
              onOpenProviders={props.onOpenProviders}
              providerSnapshot={props.providerController?.snapshot}
            />
          )}
        </SettingsFold>
      </div>
    </SettingsSection>
  );
}

function threadVisibilitySummary(
  settings: Pick<ShellSettings, "textThreadsEnabled" | "folderThreadsEnabled">,
): string {
  if (settings.textThreadsEnabled && settings.folderThreadsEnabled) return "Both shown";
  if (settings.textThreadsEnabled) return "Folder threads hidden";
  return settings.folderThreadsEnabled ? "Text conversations hidden" : "Both hidden";
}

/** One switch for each rule that settles a thread on its own. */
const SETTLE_RULE_ROWS = [
  {
    settingId: "put-away-on-merge",
    key: "whenPullRequestMerges",
    field: "merge",
    label: "When its pull request merges",
  },
  {
    settingId: "put-away-on-pr-closed",
    key: "whenPullRequestClosesUnmerged",
    field: "closed",
    label: "When its pull request closes without merging",
    description: "May settle a thread before its agent has opened the replacement pull request.",
  },
  {
    settingId: "keep-with-open-pr",
    key: "keepWithOpenPullRequest",
    field: "keepOpen",
    label: "Keep threads that have an open pull request",
    description:
      "Stops the no-activity rule from settling a thread whose pull request is still open.",
    more: "The thread can still settle when another of its pull requests merges, and you can settle it yourself.",
  },
] as const;

const INACTIVE_SETTLE_CHOICES: ReadonlyArray<1 | 3 | 7 | 14 | 30> = [1, 3, 7, 14, 30];

/** Quiet days before a thread settles by itself, plus Off. */
function InactiveSettleSelect(props: {
  readonly afterDays: 1 | 3 | 7 | 14 | 30 | undefined;
  readonly disabled: boolean;
  readonly onChange: (afterDays: 1 | 3 | 7 | 14 | 30 | undefined) => void;
}) {
  return (
    <OctantSelectField
      aria-label="Settle after no activity"
      disabled={props.disabled}
      id="put-away-when-inactive"
      onValueChange={(value) => {
        const days = INACTIVE_SETTLE_CHOICES.find((count) => String(count) === value);
        props.onChange(days);
      }}
      options={[
        { id: "off", label: "Off" },
        ...INACTIVE_SETTLE_CHOICES.map((count) => ({
          id: String(count),
          label: count === 1 ? "After 1 day" : `After ${String(count)} days`,
        })),
      ]}
      value={props.afterDays === undefined ? "off" : String(props.afterDays)}
    />
  );
}

const COMPLETED_THREAD_ARCHIVE_CHOICES: ReadonlyArray<number> = [1, 3, 7, 14, 30, 90];

/**
 * The window before a settled thread is archived, as a short list of
 * choices plus Never. A value chosen elsewhere that the list lacks is still
 * shown as itself rather than snapping to the nearest choice.
 */
function CompletedThreadArchiveSelect(props: {
  readonly afterDays: number | null;
  readonly onChange: (afterDays: number | null) => void;
}) {
  const days =
    props.afterDays === null || COMPLETED_THREAD_ARCHIVE_CHOICES.includes(props.afterDays)
      ? COMPLETED_THREAD_ARCHIVE_CHOICES
      : [...COMPLETED_THREAD_ARCHIVE_CHOICES, props.afterDays].sort((left, right) => left - right);
  return (
    <OctantSelectField
      aria-label="Archive settled threads"
      id="completed-thread-archive"
      onValueChange={(value) => props.onChange(value === "never" ? null : Number(value))}
      options={[
        { id: "never", label: "Never" },
        ...days.map((count) => ({
          id: String(count),
          label: count === 1 ? "After 1 day" : `After ${String(count)} days`,
        })),
      ]}
      value={props.afterDays === null ? "never" : String(props.afterDays)}
    />
  );
}

/** When a thread settles by itself. A paired computer's page draws this alone. */
export function SettledThreadSettings({
  focusedSetting,
  ...props
}: Pick<ThreadsSettingsProps, "onSettingsChange" | "settings"> & {
  readonly focusedSetting: SettingsSettingId | undefined;
}) {
  // The rules as the host reads them while the main switch is on, so each
  // switch shows its own choice even while the main switch is off.
  const settleRules = effectiveThreadSettleRules({
    putAwayThreadsWhenDone: true,
    ...(props.settings.threadSettleRules === undefined
      ? {}
      : { threadSettleRules: props.settings.threadSettleRules }),
  });
  return (
    <SettingsSection title="Settled threads">
      <div className="setgroup">
        <SettingRow
          description="Moves finished threads out of the main list."
          more="Un-settle brings one back."
          focused={focusedSetting === settingId("put-away-when-done")}
          label="Settle threads automatically"
          scope="host"
          settingId="put-away-when-done"
        >
          <OctantSwitch
            checked={props.settings.putAwayThreadsWhenDone}
            label="Settle threads automatically"
            onCheckedChange={(checked) =>
              props.onSettingsChange({ putAwayThreadsWhenDone: checked })
            }
          />
        </SettingRow>
        {SETTLE_RULE_ROWS.map((rule) => (
          <SettingRow
            dependent={props.settings.putAwayThreadsWhenDone ? "active" : "inactive"}
            {...("description" in rule ? { description: rule.description } : {})}
            {...("more" in rule ? { more: rule.more } : {})}
            focused={focusedSetting === settingId(rule.settingId)}
            key={rule.settingId}
            label={rule.label}
            scope="host"
            settingId={rule.settingId}
          >
            <OctantSwitch
              checked={settleRules[rule.field]}
              disabled={!props.settings.putAwayThreadsWhenDone}
              label={rule.label}
              onCheckedChange={(checked) =>
                props.onSettingsChange({
                  threadSettleRules: {
                    ...props.settings.threadSettleRules,
                    [rule.key]: checked,
                  },
                })
              }
            />
          </SettingRow>
        ))}
        <SettingRow
          dependent={props.settings.putAwayThreadsWhenDone ? "active" : "inactive"}
          description="How long a thread must be quiet before it settles by itself."
          more="A queued follow-up, a wake-up, an automation or a question waiting for your answer keeps the thread open."
          focused={focusedSetting === settingId("put-away-when-inactive")}
          label="Settle after no activity"
          scope="host"
          settingId="put-away-when-inactive"
        >
          <InactiveSettleSelect
            afterDays={props.settings.threadSettleRules?.afterInactiveDays}
            disabled={!props.settings.putAwayThreadsWhenDone}
            onChange={(afterInactiveDays) => {
              const { afterInactiveDays: _previous, ...others } =
                props.settings.threadSettleRules ?? {};
              props.onSettingsChange({
                threadSettleRules:
                  afterInactiveDays === undefined ? others : { ...others, afterInactiveDays },
              });
            }}
          />
        </SettingRow>
        <SettingRow
          description="When settled threads move to Archive, where everything in them is kept."
          focused={focusedSetting === settingId("completed-thread-archive")}
          label="Archive settled threads"
          scope="host"
          settingId="completed-thread-archive"
        >
          <CompletedThreadArchiveSelect
            afterDays={props.settings.completedThreadArchiveAfterDays}
            onChange={(afterDays) =>
              props.onSettingsChange({ completedThreadArchiveAfterDays: afterDays })
            }
          />
        </SettingRow>
      </div>
    </SettingsSection>
  );
}
