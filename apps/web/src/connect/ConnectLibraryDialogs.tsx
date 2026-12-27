import type { ConnectLibraryHostQuestion } from "@octant/contracts/connect-library-host";
import { Fragment, useContext, useEffect, useId, useRef, useState, type RefObject } from "react";
import { useNumberedNames } from "../privacy/displayMask";
import { WindowNoticeContext } from "../shell/windowNotice";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import {
  OctantField,
  OctantFieldDescription,
  OctantFieldError,
  OctantFieldLabel,
} from "../ui/base/OctantField";
import { OctantFormDialog } from "../ui/base/OctantFormDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { formatBytes } from "../ui/formatBytes";
import { connectDay } from "./connectWindowWords";
import type { ConnectLibrary, ConnectLibraryOutcome } from "./useConnectLibrary";

/** What stands for a computer's name while Settings hides those. */
export const CONNECT_LIBRARY_DEVICE = (number: string): string => `Connect device ${number}`;

interface DialogProps {
  readonly library: ConnectLibrary;
  readonly restoreFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}

type Send = "new" | "everything";

/**
 * What turning it on sends, and to whom it says nothing. Neither answer is
 * chosen beforehand, since one of them sends all that is here.
 */
export function ConnectLibraryTurnOnDialog(
  props: DialogProps & {
    /** What stops when this starts, since a computer syncs through one place at a time. */
    readonly instead: string | undefined;
    readonly onDone: (outcome: ConnectLibraryOutcome) => void;
  },
) {
  const { library } = props;
  const { run, status } = library;
  const label = useId();
  const [count, setCount] = useState<ConnectLibraryOutcome["count"]>();
  const [send, setSend] = useState<Send>();
  const [pending, setPending] = useState(false);
  const [refused, setRefused] = useState<string>();
  useEffect(() => {
    let isClosed = false;
    void run({ kind: "count" }).then((outcome) => {
      if (!isClosed) setCount(outcome.count);
    });
    return () => {
      isClosed = true;
    };
  }, [run]);

  const turnOn = async (chosen: Send) => {
    setPending(true);
    const outcome = await run({ kind: "turn-on", send: chosen });
    setPending(false);
    setRefused(outcome.refused);
    if (outcome.refused === undefined) props.onDone(outcome);
  };
  const space = status?.space;
  const left = space === undefined ? undefined : Math.max(0, space.mostBytes - space.bytes);
  const isTooMuch = count !== undefined && left !== undefined && count.bytes > left;
  const choices = [
    { id: "new", label: "New versions only", detail: "What you make or change from now on." },
    {
      id: "everything",
      label: "Everything already here too",
      detail: count === undefined ? "Counting what is here…" : sizeWords(count),
    },
  ] as const;
  return (
    <OctantFormDialog
      confirmDisabled={send === undefined}
      confirmLabel="Turn on"
      confirmReason={send === undefined ? "Choose what to send." : undefined}
      details={
        <>
          <OctantRadioGroup<Send>
            aria-labelledby={label}
            className="sync-settings__send"
            disabled={pending}
            onValueChange={setSend}
            // An empty value keeps the group in charge of itself with nothing chosen.
            value={send ?? ("" as Send)}
          >
            <span className="sync-settings__send-title" id={label}>
              What to send
            </span>
            {choices.map((choice) => (
              <OctantRadioGroupItem<Send>
                className="move-thread__choice"
                key={choice.id}
                value={choice.id}
                variant="ghost"
              >
                <span aria-hidden="true" className="code-where__dot" />
                <span className="move-thread__text">
                  <span className="move-thread__title">{choice.label}</span>
                  <span className="move-thread__folder">{choice.detail}</span>
                </span>
              </OctantRadioGroupItem>
            ))}
          </OctantRadioGroup>
          {send === "everything" && isTooMuch ? (
            <OctantAlert tone="warning">
              There is room for {formatBytes(left)}. What does not fit waits on this computer.
            </OctantAlert>
          ) : null}
          <OctantFieldDescription>
            Comments and answers from before now stay on this computer.
            {props.instead === undefined ? "" : ` Sync through ${props.instead} stops.`} If you lose
            every computer and have no recovery code, nobody can open what you sent. You can make a
            code next.
          </OctantFieldDescription>
          {refused === undefined ? null : <OctantAlert tone="danger">{refused}</OctantAlert>}
        </>
      }
      onCancel={props.onClose}
      onConfirm={() => {
        if (send !== undefined) void turnOn(send);
      }}
      pending={pending}
      restoreFocus={props.restoreFocus}
      title="Sync artifacts through Octant Connect"
    >
      Artifacts, their versions and comments, and your answers to decision forms are locked on this
      computer before they are sent. Only your own computers can open them. Whoever runs Octant
      Connect cannot.
    </OctantFormDialog>
  );
}

const sizeWords = ({ bytes, versions }: NonNullable<ConnectLibraryOutcome["count"]>): string =>
  versions === 0
    ? "Nothing here is left to send."
    : `${versions.toLocaleString("en-US")} ${versions === 1 ? "version" : "versions"}, ${formatBytes(bytes)}.`;

/**
 * A recovery code, made and shown here once. It is not in use before its last
 * two groups were typed back, so nobody relies on one they never kept.
 */
export function ConnectLibraryCodeDialog(
  props: DialogProps & {
    /** One is in use already, which this takes the place of. */
    readonly replaces: boolean;
  },
) {
  const { library, onClose, replaces } = props;
  const say = useContext(WindowNoticeContext);
  const id = useId();
  const [code, setCode] = useState<string>();
  const [typed, setTyped] = useState("");
  const [isCopied, setIsCopied] = useState(false);
  const [refused, setRefused] = useState<string>();
  // The button that was pressed is gone by then, and with it the place in the dialog.
  const copy = useRef<HTMLButtonElement>(null);
  const isShown = code !== undefined;
  useEffect(() => {
    if (isShown) copy.current?.focus();
  }, [isShown]);

  const make = async () => {
    const outcome = await library.run({ kind: "make-code" });
    setRefused(outcome.refused);
    setCode(outcome.code);
  };
  const keep = async () => {
    const outcome = await library.run({ kind: "keep-code", typed });
    if (outcome.kind === "not-found") {
      setCode(undefined);
      setTyped("");
      return setRefused("That took too long, so the code is not in use. Make another one.");
    }
    if (outcome.refused !== undefined) {
      return setRefused(
        outcome.kind === "code-mistyped"
          ? "Those are not the last two groups of the code above."
          : outcome.refused,
      );
    }
    say?.({
      title: "Your recovery code is ready",
      detail: "Keep it where you can reach it without your computers.",
      tone: "success",
    });
    onClose();
  };
  const isEmpty = typed.trim() === "";
  if (code === undefined) {
    return (
      <OctantFormDialog
        cancelLabel="Not now"
        confirmLabel="Make a code"
        details={refused === undefined ? null : <OctantAlert tone="danger">{refused}</OctantAlert>}
        onCancel={onClose}
        onConfirm={() => void make()}
        pending={library.busy}
        restoreFocus={props.restoreFocus}
        title={replaces ? "Make a new recovery code" : "Make a recovery code"}
      >
        {replaces
          ? "The code you have now stops working for everything sent from then on. The new one opens your artifacts on Octant Connect if you lose every computer that has them."
          : "It opens your artifacts on Octant Connect if you lose every computer that has them. Without it nobody can, not even whoever runs Octant Connect."}
      </OctantFormDialog>
    );
  }
  const errorId = `${id}-error`;
  return (
    <OctantFormDialog
      confirmDisabled={isEmpty}
      confirmLabel="Done"
      confirmReason={isEmpty ? "Type the end of the code." : undefined}
      details={
        <>
          <div className="sync-settings__recovery">
            <code id={`${id}-code`}>
              {groupsOf(code).map((group, place) => (
                // Two groups may be alike, and the order never changes.
                <Fragment key={place}>
                  <span>{group}</span>{" "}
                </Fragment>
              ))}
            </code>
            <OctantButton
              // Read out with the button, which is where a person is when the code appears.
              aria-describedby={`${id}-code`}
              onClick={() => {
                void navigator.clipboard?.writeText(code).then(
                  () => setIsCopied(true),
                  () => {},
                );
              }}
              ref={copy}
              size="sm"
              type="button"
              variant="secondary"
            >
              {isCopied ? "Copied" : "Copy"}
            </OctantButton>
          </div>
          <OctantField>
            <OctantFieldLabel htmlFor={`${id}-end`}>The last two groups</OctantFieldLabel>
            <OctantInput
              {...(refused === undefined
                ? {}
                : { "aria-describedby": errorId, "aria-invalid": true })}
              autoComplete="off"
              // Settings keeps no typed secret once it is left.
              data-secret=""
              id={`${id}-end`}
              onChange={(event) => {
                setTyped(event.target.value);
                setRefused(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (!library.busy && !isEmpty) void keep();
              }}
              placeholder="XXXX XXXX"
              spellCheck={false}
              value={typed}
            />
            {refused === undefined ? null : (
              <OctantFieldError id={errorId}>{refused}</OctantFieldError>
            )}
          </OctantField>
        </>
      }
      onCancel={onClose}
      onConfirm={() => void keep()}
      pending={library.busy}
      restoreFocus={props.restoreFocus}
      title="Keep this code"
    >
      Save it in a password manager, or write it down. It is shown only now, and is in use once you
      have typed its last two groups.
    </OctantFormDialog>
  );
}

const groupsOf = (code: string): ReadonlyArray<string> => code.split(/[^0-9A-Z]+/i);

/** Opens what is there with the code, for a person who lost the computers that could. */
export function ConnectLibraryUseCodeDialog(
  props: DialogProps & {
    /** What stops when this opens, since that turns sync on here. */
    readonly instead: string | undefined;
    readonly now: number;
    readonly onDone: (outcome: ConnectLibraryOutcome) => void;
  },
) {
  const { library } = props;
  const id = useId();
  const choices = useRef<HTMLFieldSetElement>(null);
  const [code, setCode] = useState("");
  const [asks, setAsks] = useState<ReadonlyArray<ConnectLibraryHostQuestion>>();
  const [had, setHad] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState<string>();
  const isEmpty = code.trim() === "";
  const isAsked = asks !== undefined;
  useEffect(() => {
    if (isAsked) choices.current?.querySelector("input")?.focus();
  }, [isAsked]);
  const nameOf = useNumberedNames(
    (asks ?? []).flatMap(({ by, member }) => (by === undefined ? [member] : [member, by])),
    CONNECT_LIBRARY_DEVICE,
  );

  const open = async () => {
    const outcome = await library.run({
      kind: "use-code",
      code: code.trim(),
      ...(asks === undefined
        ? {}
        : {
            had: asks.flatMap(({ member }) => (had.has(member) ? [member] : [])),
          }),
    });
    setRefused(outcome.refused);
    if (outcome.refused !== undefined) return;
    if (outcome.asks !== undefined) setAsks(outcome.asks);
    else props.onDone(outcome);
  };
  const errorId = `${id}-error`;
  if (asks !== undefined) {
    return (
      <OctantFormDialog
        confirmLabel="Open"
        details={
          <>
            <fieldset className="sync-settings__choices" disabled={library.busy} ref={choices}>
              <legend>I still had it afterwards</legend>
              {asks.map(({ by, member, name, offAt, offBy }) => (
                <label className="check" key={member}>
                  <OctantCheckbox
                    checked={had.has(member)}
                    onChange={(event) => {
                      const next = new Set(had);
                      if (event.target.checked) next.add(member);
                      else next.delete(member);
                      setHad(next);
                    }}
                  />
                  <span>
                    {nameOf(member, name ?? "A computer with no name")}
                    {offWords(
                      offAt,
                      offBy === undefined ? undefined : nameOf(by ?? "", offBy),
                      props.now,
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
            {refused === undefined ? null : <OctantAlert tone="danger">{refused}</OctantAlert>}
          </>
        }
        onCancel={props.onClose}
        onConfirm={() => void open()}
        pending={library.busy}
        restoreFocus={props.restoreFocus}
        title="Which of these did you keep?"
      >
        These computers were taken off your list. Mark the ones you still had after that. Leave out
        any that was lost or stolen, so that nothing somebody else did on it counts.
      </OctantFormDialog>
    );
  }
  return (
    <OctantFormDialog
      confirmDisabled={isEmpty}
      confirmLabel="Open"
      confirmReason={isEmpty ? "Type the code." : undefined}
      details={
        <OctantField>
          <OctantFieldLabel htmlFor={`${id}-code`}>Recovery code</OctantFieldLabel>
          <OctantInput
            {...(refused === undefined
              ? {}
              : { "aria-describedby": errorId, "aria-invalid": true })}
            autoComplete="off"
            // It opens everything there, and Settings keeps no typed secret once it is left.
            data-secret=""
            id={`${id}-code`}
            onChange={(event) => {
              setCode(event.target.value);
              setRefused(undefined);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              if (!library.busy && !isEmpty) void open();
            }}
            placeholder="XXXX XXXX XXXX XXXX XXXX XXXX XXXX"
            spellCheck={false}
            value={code}
          />
          {refused === undefined ? null : (
            <OctantFieldError id={errorId}>{refused}</OctantFieldError>
          )}
        </OctantField>
      }
      onCancel={props.onClose}
      onConfirm={() => void open()}
      pending={library.busy}
      restoreFocus={props.restoreFocus}
      title="Use a recovery code"
    >
      It opens your artifacts on this computer and turns sync on here.
      {props.instead === undefined ? "" : ` Sync through ${props.instead} stops.`} The code works
      once, so you are asked to make a new one afterwards.
    </OctantFormDialog>
  );
}

function offWords(at: string | undefined, by: string | undefined, now: number): string {
  if (at === undefined) return by === undefined ? "" : `, taken off on ${by}`;
  const day = connectDay(at, now);
  return by === undefined ? `, taken off ${day}` : `, taken off on ${by}, ${day}`;
}
