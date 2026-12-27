import {
  connectLibraryCodeWords,
  connectLibraryStandingWords,
  connectLibraryWaitsFor,
  type ConnectLibraryTone,
} from "@octant/client-runtime/connect-library-words";
import type {
  ConnectLibraryHostCommand,
  ConnectLibraryHostComputer,
  ConnectLibraryHostStatus,
} from "@octant/contracts/connect-library-host";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useNumberedNames } from "../privacy/displayMask";
import {
  SettingGroup,
  SettingRow,
  SettingsEmptyRow,
  SettingsSection,
  SettingsSkeletonRows,
  SettingsState,
  SettingsStateWord,
  type SettingsStateTone,
} from "../settings/primitives";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog, type ConfirmQuestion } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { formatBytes } from "../ui/formatBytes";
import {
  ConnectLibraryCodeDialog,
  ConnectLibraryTurnOnDialog,
  ConnectLibraryUseCodeDialog,
} from "./ConnectLibraryDialogs";
import { connectDay, connectMoment, connectUsedAgo } from "./connectWindowWords";
import { connectHostOf } from "./useConnectHost";
import type { ConnectLibrary } from "./useConnectLibrary";

/** What a person is asked before something that others notice, or that cannot be undone. */
interface Question {
  readonly title: ConfirmQuestion;
  readonly body: string;
  readonly confirm: string;
  readonly destructive: boolean;
  readonly command: ConnectLibraryHostCommand;
}
type Opened = "turn-on" | "code" | "use-code" | Question;

const TONES: Readonly<Record<ConnectLibraryTone, SettingsStateTone>> = {
  well: "ok",
  going: "off",
  held: "attention",
};

export interface ConnectLibrarySectionProps {
  readonly library: ConnectLibrary;
  readonly hub: HubAdministrationBridge;
  readonly focusedSetting?: string | undefined;
  /** The place this computer syncs through now, which stops when this starts. */
  readonly instead?: string | undefined;
  /** Where a person signs in; absent where that cannot be opened from here. */
  readonly onOpenConnect?: (() => void) | undefined;
  readonly now?: (() => number) | undefined;
}

/**
 * Settings › Computers & devices › Sync, with Octant Connect as the place:
 * whether artifacts go there, the recovery code, which computers take part and
 * deleting it all. This computer's own host does the work and has the keys;
 * this shows how it stands and asks before anything is sent or deleted.
 * Rules: docs/design/connect-artifact-library.md, "Where it appears".
 */
export function ConnectLibrarySection(props: ConnectLibrarySectionProps) {
  const { focusedSetting, library } = props;
  const { busy, run, status } = library;
  const now = props.now?.() ?? Date.now();
  const opener = useRef<HTMLElement | null>(null);
  const [opened, setOpened] = useState<Opened>();
  const [problem, setProblem] = useState<string>();
  const [notAsked, setNotAsked] = useState<string>();
  const nameOf = useComputerNames(props.hub, status?.computers ?? []);

  // Whether the service keeps artifacts is not known before it was asked once.
  const address = status?.address;
  const look = useEffectEvent(async () => {
    const outcome = await run({ kind: "look" });
    setNotAsked(outcome.refused);
  });
  useEffect(() => {
    if (address !== undefined) void look();
  }, [address]);

  if (status === undefined) return null;
  const { code, computers, deleted, earlier, goesAt, offered, space, standing } = status;
  const isOn = standing !== "off";
  if (!isOn && address === undefined) {
    return (
      <SettingsSection description={ABOUT} title={TITLE}>
        <div className="setgroup">
          <SettingsEmptyRow
            {...(props.onOpenConnect === undefined
              ? {}
              : {
                  action: (
                    <OctantButton
                      onClick={props.onOpenConnect}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Open Octant Connect
                    </OctantButton>
                  ),
                })}
          >
            Sign in to Octant Connect first.
          </SettingsEmptyRow>
        </div>
      </SettingsSection>
    );
  }

  const open = (next: Opened) => (event: { readonly currentTarget: HTMLElement }) => {
    opener.current = event.currentTarget;
    setProblem(undefined);
    setOpened(next);
  };
  const close = () => setOpened(undefined);
  const act = async (command: ConnectLibraryHostCommand) => {
    setProblem(undefined);
    const { refused } = await run(command);
    setProblem(refused);
  };
  const waitsFor = connectLibraryWaitsFor(status);
  const said = connectLibraryStandingWords(
    status,
    waitsFor === undefined ? undefined : nameOf(waitsFor),
  );
  const own = computers.find((each) => each.own === true);
  const others = computers.filter((each) => each.own !== true);
  const isAlone = others.every((each) => each.standing === "none");
  /** This computer has a part in what is there, also while sync is off here. */
  const isKept = isOn || (own !== undefined && own.standing !== "none");
  const bytes = space?.bytes ?? 0;
  /** What is there cannot be read here, and a code may be the only way. */
  const mayNeedCode =
    standing === "needs-keys" || standing === "needs-digits" || (!isKept && bytes > 0);
  const useCode = (
    <OctantButton
      aria-haspopup="dialog"
      disabled={busy}
      onClick={open("use-code")}
      size="sm"
      type="button"
      variant="secondary"
    >
      Use a code…
    </OctantButton>
  );
  const codeSaid = connectLibraryCodeWords(code, {
    alone: isAlone,
    day: (at) => connectDay(at, now),
  });

  return (
    <SettingsSection description={ABOUT} title={TITLE}>
      {deleted === undefined || isOn ? null : (
        <div className="sync-settings__news">
          <OctantAlert tone={deleted.here === true ? "neutral" : "warning"}>
            {deletedWords(deleted, now)}
          </OctantAlert>
        </div>
      )}
      <div className="setgroup">
        {goesAt === undefined ? null : (
          <SettingRow
            description="Then nothing is left there, for any of your computers. If you did not ask for that, stop it."
            focused={focusedSetting === "sync-connect-stop-deletion"}
            label={`Everything on Octant Connect goes ${connectMoment(goesAt, now)}`}
            scope="host"
            settingId="sync-connect-stop-deletion"
          >
            <OctantButton
              disabled={busy}
              onClick={() => void act({ kind: "stop-deletion" })}
              size="sm"
              type="button"
              variant="secondary"
            >
              Stop it
            </OctantButton>
          </SettingRow>
        )}
        {!isOn && offered === undefined && notAsked === undefined ? (
          <SettingsSkeletonRows label="Asking Octant Connect" rows={1} />
        ) : !isOn && offered !== true ? (
          <SettingsEmptyRow
            {...(notAsked === undefined
              ? {}
              : {
                  action: (
                    <OctantButton
                      disabled={busy}
                      onClick={() => void look()}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Try again
                    </OctantButton>
                  ),
                })}
          >
            {notAsked ??
              "This Octant Connect does not keep artifacts. Whoever runs it can turn that on."}
          </SettingsEmptyRow>
        ) : (
          <SettingRow
            description={
              isOn
                ? said.detail
                : "Artifacts with their versions and comments, and your answers to decision forms."
            }
            focused={focusedSetting === "sync-connect"}
            label="Sync artifacts"
            more="Chats, code, files, sign-ins and the activity log stay on this computer. Turning it off deletes nothing."
            scope="host"
            settingId="sync-connect"
          >
            <div className="host-settings__controls">
              {isOn ? (
                <SettingsStateWord tone={TONES[said.tone]}>{said.state}</SettingsStateWord>
              ) : null}
              {standing === "trouble" ? (
                <OctantButton
                  disabled={busy}
                  onClick={() => void act({ kind: "look" })}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Try again
                </OctantButton>
              ) : null}
              {standing === "needs-list" ? (
                <OctantButton
                  aria-haspopup="dialog"
                  disabled={busy}
                  onClick={open(GO_ON)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Go on without it…
                </OctantButton>
              ) : null}
              <OctantSwitch
                checked={isOn}
                disabled={busy}
                label="Sync artifacts through Octant Connect"
                onCheckedChange={(on) => {
                  if (!on) return void act({ kind: "turn-off" });
                  opener.current =
                    document.activeElement instanceof HTMLElement ? document.activeElement : null;
                  setProblem(undefined);
                  setOpened("turn-on");
                }}
              />
            </div>
          </SettingRow>
        )}
        {mayNeedCode && earlier === 0 ? (
          <SettingRow
            description="If you lost the computers that could open what is there, your recovery code does."
            focused={focusedSetting === "sync-connect-code"}
            label="Recovery code"
            scope="host"
            settingId="sync-connect-code"
          >
            {useCode}
          </SettingRow>
        ) : null}
        {isOn && !mayNeedCode ? (
          <SettingRow
            description={codeSaid.detail}
            focused={focusedSetting === "sync-connect-code"}
            label="Recovery code"
            scope="host"
            settingId="sync-connect-code"
          >
            <div className="host-settings__controls">
              {codeSaid.ok ? null : (
                <SettingsStateWord tone="attention">
                  {code.kind === "stands" ? "Out of date" : "None"}
                </SettingsStateWord>
              )}
              <OctantButton
                aria-haspopup="dialog"
                disabled={busy}
                onClick={open("code")}
                size="sm"
                type="button"
                variant="secondary"
              >
                {code.kind === "stands" ? "Make a new one…" : "Make one…"}
              </OctantButton>
            </div>
          </SettingRow>
        ) : null}
        {!isOn || space === undefined ? null : (
          <SettingRow
            description="What your computers sent, with every version."
            label="Space used"
            scope="host"
            settingId="sync-connect-space"
          >
            <span className="sync-settings__muted">
              {formatBytes(space.bytes)} of {formatBytes(space.mostBytes)}
            </span>
          </SettingRow>
        )}
        {earlier === 0 ? null : (
          <SettingRow
            description="Sent before your list of computers was started over. This computer cannot open them, and they take up room."
            focused={focusedSetting === "sync-connect-earlier"}
            label="Older artifacts"
            scope="host"
            settingId="sync-connect-earlier"
          >
            <div className="host-settings__controls">
              {useCode}
              {isKept || goesAt !== undefined ? null : (
                <OctantButton
                  aria-haspopup="dialog"
                  disabled={busy}
                  onClick={open(ORDER)}
                  size="sm"
                  type="button"
                  variant="destructive"
                >
                  Delete…
                </OctantButton>
              )}
            </div>
          </SettingRow>
        )}
        {isKept && bytes > 0 ? (
          <SettingRow
            description="Every version there goes, for all your computers. What is on them stays."
            focused={focusedSetting === "sync-connect-delete"}
            label="Delete everything on Octant Connect"
            scope="host"
            settingId="sync-connect-delete"
          >
            <OctantButton
              aria-haspopup="dialog"
              disabled={busy}
              onClick={open(DELETE_ALL)}
              size="sm"
              type="button"
              variant="destructive"
            >
              Delete everything…
            </OctantButton>
          </SettingRow>
        ) : null}
      </div>
      <div aria-live="polite" className="settings-feedback-slot">
        {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
      </div>
      {!isOn || others.length === 0 ? null : (
        <SettingGroup label="Your computers">
          {[...(own === undefined ? [] : [own]), ...others].map((computer) => (
            <ComputerRow
              computer={computer}
              key={computer.member}
              name={nameOf(computer)}
              now={now}
            />
          ))}
        </SettingGroup>
      )}
      <OctantDialogPresence>
        {opened === "turn-on" ? (
          <ConnectLibraryTurnOnDialog
            instead={props.instead}
            library={library}
            onClose={close}
            // The first computer there has nobody else to be let in by.
            onDone={() => setOpened(bytes === 0 ? "code" : undefined)}
            restoreFocus={opener}
          />
        ) : opened === "code" ? (
          <ConnectLibraryCodeDialog
            library={library}
            onClose={close}
            replaces={code.kind === "stands"}
            restoreFocus={opener}
          />
        ) : opened === "use-code" ? (
          <ConnectLibraryUseCodeDialog
            library={library}
            now={now}
            onClose={close}
            onDone={() => setOpened("code")}
            restoreFocus={opener}
          />
        ) : opened === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel={opened.confirm}
            destructive={opened.destructive}
            onCancel={close}
            onConfirm={() => {
              close();
              void act(opened.command);
            }}
            restoreFocus={opener}
            title={opened.title}
          >
            {opened.body}
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </SettingsSection>
  );
}

const TITLE = "Through Octant Connect";
const ABOUT =
  "Locked on your computers before it is sent, so whoever runs Octant Connect cannot read it.";

const DELETE_ALL: Question = {
  title: "Delete everything on Octant Connect?",
  body: "Every version and comment there is deleted now, and sync turns off on all your computers. The artifacts on your computers stay as they are.",
  confirm: "Delete everything",
  destructive: true,
  command: { kind: "delete-everything" },
};
const ORDER: Question = {
  title: "Delete the older artifacts?",
  body: "Everything on Octant Connect is deleted in seven days, since this computer cannot open it to say what is yours. Until then, each of your computers says so and can stop it.",
  confirm: "Delete in seven days",
  destructive: true,
  command: { kind: "order-deletion" },
};
const GO_ON: Question = {
  title: "Go on without the change?",
  body: "It usually arrives by itself. Go on only if it has been like this for a long time, or if the computer that saw it is gone.",
  confirm: "Go on",
  destructive: false,
  command: { kind: "go-on" },
};

function deletedWords(
  { at, doubted, here, on }: NonNullable<ConnectLibraryHostStatus["deleted"]>,
  now: number,
): string {
  const when = connectMoment(at, now);
  if (here === true) {
    return `You deleted everything on Octant Connect ${when}. The artifacts on this computer are still here.`;
  }
  if (doubted === true) {
    return `Everything on Octant Connect was deleted ${when} by a computer that is not on your list now, which turned sync off here. Your artifacts are still on this computer. If it was not you, turn sync on and send everything again.`;
  }
  return `Everything on Octant Connect was deleted on ${on ?? "another of your computers"} ${when}, which turned sync off here. Your artifacts are still on this computer.`;
}

function ComputerRow(props: {
  readonly computer: ConnectLibraryHostComputer;
  readonly name: string;
  readonly now: number;
}) {
  const { computer, name, now } = props;
  const said = computerWords(computer, now);
  return (
    <SettingRow
      description={said.detail}
      label={name}
      scope="host"
      settingId={`sync-connect-computer-${computer.member}`}
    >
      {computer.own === true ? (
        <OctantStatusChip tone="neutral">This computer</OctantStatusChip>
      ) : (
        <SettingsStateWord tone={said.tone}>{said.state}</SettingsStateWord>
      )}
    </SettingRow>
  );
}

function computerWords(
  { copied, missing, sentAt, standing }: ConnectLibraryHostComputer,
  now: number,
): { readonly tone: SettingsStateTone; readonly state: string; readonly detail: string } {
  if (copied === true) {
    return {
      tone: "attention",
      state: "Look at this",
      detail:
        "Something else sent files as this computer. Take it off your list of devices, and accept it again only if you still have it.",
    };
  }
  switch (standing) {
    case "none":
      return { tone: "off", state: "Off", detail: "Does not sync artifacts." };
    case "needs-digits":
      return {
        tone: "attention",
        state: "Needs you",
        detail:
          "Never matched eight digits with this computer, so neither opens what the other sends.",
      };
    case "needs-keys":
      return {
        tone: "off",
        state: "Waiting",
        detail: "Has not let this computer read everything it sent yet.",
      };
    case "in-step":
      return missing === true
        ? {
            tone: "attention",
            state: "Something is missing",
            detail:
              "Something it sent is not on Octant Connect. If it still has it, it sends it again.",
          }
        : {
            tone: "ok",
            state: "In step",
            detail:
              sentAt === undefined
                ? "Has not sent anything yet."
                : `Last sent something ${connectUsedAgo(sentAt, now)}.`,
          };
  }
}

/**
 * What the person calls each computer: the name on the account's list, or else
 * the one it goes by in what it sent.
 */
function useComputerNames(
  hub: HubAdministrationBridge,
  computers: ReadonlyArray<ConnectLibraryHostComputer>,
): (computer: ConnectLibraryHostComputer) => string {
  const [listed, setListed] = useState<ReadonlyMap<string, string>>(new Map());
  const entries = computers.flatMap(({ entryId }) => (entryId === undefined ? [] : [entryId]));
  const wanted = entries.join(" ");
  useEffect(() => {
    if (wanted === "") return;
    let isOver = false;
    void connectHostOf(hub)
      .current()
      .readAccount()
      .then((account) => {
        if (isOver || typeof account === "string") return;
        setListed(new Map(account.entries.map(({ entryId, name }) => [String(entryId), name])));
      });
    return () => {
      isOver = true;
    };
  }, [hub, wanted]);
  const shown = useNumberedNames(
    computers.map(({ member }) => member),
    (number) => `Connect device ${number}`,
  );
  return ({ entryId, member, name, own }) =>
    shown(
      member,
      listed.get(String(entryId)) ??
        name ??
        (own === true ? "This computer" : "Another of your computers"),
    );
}
