import type { SettingsSettingId } from "@octant/contracts";
import type { ShellSettings } from "@octant/contracts/shell";
import { effectiveThreadSettleRules } from "@octant/domain/thread-completion-policy";
import { ChatSettingsView } from "../chat/ChatSettingsView";
import { CodeSettingsView } from "../code/CodeSettingsView";
import type { SettingsViewProps } from "../shell/SettingsView";
import {
  REPLY_DETAIL_DESCRIPTIONS,
  REPLY_DETAIL_LABELS,
  REPLY_DETAIL_LEVELS,
} from "../transcript/replyDetail";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { WorkSettingsView } from "../work/WorkSettingsView";
import {
  NextMessageSuggestionsModeSetting,
  NextMessageSuggestionsSettings,
} from "./NextMessageSuggestionsSettings";
import { SettingGroup, SettingRow, SettingsFold, SettingsSection } from "./primitives";
import { settingId } from "./registry";
import { TurnSendSettings } from "./TurnSendSettings";

export interface ThreadsSettingsProps extends Pick<
  SettingsViewProps,
  "onSettingsChange" | "settings"
> {
  readonly chatController: SettingsViewProps["chatController"];
  readonly codeController: SettingsViewProps["codeController"];
  readonly providerController: SettingsViewProps["providerController"];
  readonly workSettings: SettingsViewProps["workSettings"];
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly onOpenProviders: () => void;
}

/**
 * Settings › Threads: how a new thread starts, what sending and answers do,
 * when a thread settles, and the two earlier kinds of thread in one closed
 * fold at the end, because most people never open them.
 */
export function ThreadsSettings(props: ThreadsSettingsProps) {
  const { focusedSetting } = props;
  return (
    <div className="settings-section-stack" id="settings-code">
      {props.codeController?.bootstrap === undefined ? null : (
        <CodeSettingsView
          part="threads"
          providerSnapshot={props.providerController?.snapshot}
          focusedSetting={focusedSetting}
          onOpenProviders={props.onOpenProviders}
          onUpdate={props.codeController.updateSettings}
          settings={props.codeController.bootstrap.settings}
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
            description="Show answers as they arrive."
            more="Off waits for the full answer; reasoning stays expandable."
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
            more="Every thread starts here unless it sets its own."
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
      <EarlierThreadKindSettings {...props} />
    </div>
  );
}

/**
 * Text conversations and folder threads, each with whether it shows and what
 * a new one starts with. The fold is always here: general threads replaced
 * both for new work, but neither kind is retired.
 */
function EarlierThreadKindSettings(props: ThreadsSettingsProps) {
  const { focusedSetting, settings } = props;
  const showChat = (
    <SettingRow
      description="Conversations without file or shell access."
      more="Hidden conversations stay saved."
      focused={focusedSetting === settingId("enable-chat")}
      label="Show text conversations"
      scope="app"
      settingId="enable-chat"
    >
      <OctantSwitch
        checked={settings.chatEnabled}
        label="Show text conversations"
        onCheckedChange={(checked) => props.onSettingsChange({ chatEnabled: checked })}
      />
    </SettingRow>
  );
  const showWork = (
    <SettingRow
      description="Earlier threads that work in one folder, and their Projects."
      more="Hidden threads stay saved."
      focused={focusedSetting === settingId("enable-work")}
      label="Show folder threads"
      scope="app"
      settingId="enable-work"
    >
      <OctantSwitch
        checked={settings.workEnabled}
        label="Show folder threads"
        onCheckedChange={(checked) => props.onSettingsChange({ workEnabled: checked })}
      />
    </SettingRow>
  );
  const suggestions = {
    focusedSetting,
    onChange: (next: NonNullable<ShellSettings["nextMessageSuggestions"]>) =>
      props.onSettingsChange({ nextMessageSuggestions: next }),
    value: settings.nextMessageSuggestions,
  };
  const chatRows = (
    <>
      {showChat}
      <NextMessageSuggestionsModeSetting {...suggestions} mode="chat" />
    </>
  );
  const workRows = (
    <>
      {showWork}
      <NextMessageSuggestionsModeSetting {...suggestions} mode="work" />
    </>
  );
  return (
    <SettingsSection title="Earlier thread kinds">
      <div className="setgroup">
        <SettingsFold
          state={earlierKindsShown(settings)}
          title="Text conversations and folder threads"
        >
          {props.chatController?.bootstrap === undefined ? (
            <SettingGroup label="Text conversations">{chatRows}</SettingGroup>
          ) : (
            <ChatSettingsView
              {...(props.chatController.settingsMessage === undefined
                ? {}
                : { message: props.chatController.settingsMessage })}
              focusedSetting={focusedSetting}
              leading={chatRows}
              onOpenProviders={props.onOpenProviders}
              onUpdate={props.chatController.updateSettings}
              {...(props.providerController?.snapshot === undefined
                ? {}
                : { providerSnapshot: props.providerController.snapshot })}
              settings={props.chatController.bootstrap.settings}
            />
          )}
          {props.workSettings === undefined ? (
            <SettingGroup label="Folder threads">
              {workRows}
              <p className="settings-section-line">
                What new folder threads start with is set on the computer running Octant.
              </p>
            </SettingGroup>
          ) : (
            <WorkSettingsView
              controller={props.workSettings}
              focusedSetting={focusedSetting}
              leading={workRows}
              onOpenProviders={props.onOpenProviders}
              providerSnapshot={props.providerController?.snapshot}
            />
          )}
        </SettingsFold>
      </div>
    </SettingsSection>
  );
}

function earlierKindsShown(settings: Pick<ShellSettings, "chatEnabled" | "workEnabled">): string {
  if (settings.chatEnabled && settings.workEnabled) return "Both shown";
  if (settings.chatEnabled) return "Folder threads hidden";
  return settings.workEnabled ? "Text conversations hidden" : "Both hidden";
}

/** One switch for each rule that settles a thread on its own. */
const SETTLE_RULE_ROWS = [
  {
    settingId: "put-away-on-done",
    key: "whenMarkedDone",
    field: "markedDone",
    label: "When you mark it Done",
    description: "Marking a thread Done also settles it.",
  },
  {
    settingId: "put-away-on-report",
    key: "whenFinishedReport",
    field: "finishedReport",
    label: "When its agent reports it finished",
    description: "Settles a thread when its agent files a finished report and that turn completes.",
  },
  {
    settingId: "put-away-on-merge",
    key: "whenPullRequestMerges",
    field: "merge",
    label: "When its pull request merges",
    description: "Settles a thread once a pull request it delivers merges.",
  },
  {
    settingId: "put-away-on-pr-closed",
    key: "whenPullRequestClosesUnmerged",
    field: "closed",
    label: "When its pull request closes without merging",
    description: "Settles a thread whose only pull request was closed.",
    more: "An agent that closes a pull request to open a replacement can be settled in the gap before the new one opens.",
  },
  {
    settingId: "keep-with-open-pr",
    key: "keepWithOpenPullRequest",
    field: "keepOpen",
    label: "Keep threads that have an open pull request",
    description: "Holds a finished report's settle while its pull request is open.",
    more: "Marking the thread Done or settling it yourself still works.",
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

function SettledThreadSettings({ focusedSetting, ...props }: ThreadsSettingsProps) {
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
          description="Moves a thread to Settled by the rules below."
          more="Turning this off settles nothing on its own, whatever the rules say. You can still settle a thread yourself, and set a single thread to Never from its menu. Un-settle brings a thread back."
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
            description={rule.description}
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
          description="Settles a thread that has had no activity for this long."
          more="A queued follow-up, a wake-up or an automation that waits on the thread keeps it open. Settled threads are archived by the setting below."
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
          description="A settled thread rests under Settled, then moves to the archive."
          more="Archiving keeps everything."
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
