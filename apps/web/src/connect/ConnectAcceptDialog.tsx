import {
  connectAskedAgo,
  connectJoinCodeFrom,
  connectJoinCodeProblem,
} from "@octant/client-runtime/connect-words";
import type { ConnectHostAsking } from "@octant/contracts/octant-connect";
import {
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { WindowNoticeContext } from "../shell/windowNotice";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { DialogPresenceContext, OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import {
  OctantField,
  OctantFieldDescription,
  OctantFieldError,
  OctantFieldGroup,
  OctantFieldLabel,
} from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { useConnectAnswers } from "./useConnectAnswers";
import type { ConnectHost } from "./useConnectHost";

/** What an unfinished code is told. It is said once the person presses Accept, not while they type. */
const UNFINISHED = connectJoinCodeProblem("");
/** The code from the mail passes six digits on its way to eight, and tries are few. */
const SENDS_ITSELF_AFTER_MS = 500;

/**
 * Accepting one new phone or computer by typing the code its own screen shows.
 * This computer never has the code to show, so nobody can accept a device they
 * do not have in front of them. Rules: docs/design/octant-connect.md, "Accept
 * once".
 */
function ConnectAcceptDialog(props: {
  readonly connect: ConnectHost;
  readonly request: ConnectHostAsking;
  readonly now: number;
  /** Left for later: the device goes on asking. */
  readonly onLater: () => void;
  readonly onAnswered: () => void;
}) {
  const { connect, request } = props;
  const say = useContext(WindowNoticeContext);
  /** It stays in the page while it fades, and by then the person has put it away. */
  const leaving = !useContext(DialogPresenceContext).open;
  const { decline } = useConnectAnswers(connect);
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [answering, setAnswering] = useState(false);
  /** Why an answer was refused, and what stood in the field then. */
  const [refusal, setRefusal] = useState<{
    readonly entered: string;
    /** No device showed that code, so sending it again only spends a try. */
    readonly wrong: boolean;
    readonly words: string | undefined;
  }>();

  const code = connectJoinCodeFrom(typed);
  const entered = code ?? typed;
  const cannotBe = connectJoinCodeProblem(typed);
  const refused = refusal?.entered === entered ? refusal.words : undefined;
  const problem = cannotBe !== undefined && cannotBe !== UNFINISHED ? cannotBe : refused;
  const gone =
    !answering && connect.status?.asking.some(({ joinId }) => joinId === request.joinId) !== true;

  const accept = async (typedCode: string) => {
    setAnswering(true);
    const {
      accepted,
      kind,
      refused: words,
    } = await connect.run({ kind: "accept", code: typedCode });
    if (words !== undefined) {
      setRefusal({ entered: typedCode, wrong: kind === "wrong-code", words });
      setAnswering(false);
      return;
    }
    const { computer, name } = accepted ?? request;
    say?.({
      title: `The new ${name} is accepted`,
      // A computer asks its own person first, and is in once they said yes there.
      detail: computer
        ? "Go back to it and choose Yes. Then it can use all your computers."
        : "It can now use all your computers.",
      tone: "success",
    });
    props.onAnswered();
  };
  const sendItself = useEffectEvent((typedCode: string) => void accept(typedCode));
  // Typing a refused code again does not send it again.
  const ready = leaving || answering || gone || refusal?.entered === code ? undefined : code;
  useEffect(() => {
    if (ready === undefined) return;
    const timer = window.setTimeout(() => sendItself(ready), SENDS_ITSELF_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [ready]);
  const press = () => {
    if (leaving || answering) return;
    if (code === undefined) {
      setRefusal({ entered, wrong: false, words: UNFINISHED });
      field.current?.focus();
    } else if (refusal?.entered !== code || !refusal.wrong) void accept(code);
  };
  const notMine = async () => {
    setAnswering(true);
    const words = await decline(request);
    if (words === undefined) return props.onAnswered();
    setRefusal({ entered, wrong: false, words });
    setAnswering(false);
  };

  const title = `Accept a new ${request.name}?`;
  const busy = answering || connect.busy;
  return (
    <OctantDialog
      describedBy={`${id}-asks`}
      initialFocus={field}
      label={title}
      labelledBy={`${id}-title`}
      onClose={gone ? props.onAnswered : props.onLater}
      open
    >
      <OctantDialogHeader
        description={
          gone
            ? "It no longer asks here. If it still shows a code, close this and answer its new question."
            : `It asked ${connectAskedAgo(request.askedAt, props.now)}.`
        }
        descriptionId={`${id}-asks`}
        title={title}
        titleId={`${id}-title`}
      />
      {gone ? (
        <OctantDialogFooter>
          <OctantButton onClick={props.onAnswered} type="button" variant="outline">
            Close
          </OctantButton>
        </OctantDialogFooter>
      ) : (
        <>
          <OctantFieldGroup>
            <OctantField>
              <OctantFieldLabel htmlFor={`${id}-code`}>Code on its screen</OctantFieldLabel>
              <OctantInput
                {...(problem === undefined ? {} : { "aria-invalid": true })}
                aria-describedby={problem === undefined ? `${id}-where` : `${id}-error ${id}-where`}
                autoComplete="off"
                // The code gives a device every computer: Settings kept out of
                // sight with typed text still in it empties this field.
                data-secret=""
                id={`${id}-code`}
                inputMode="numeric"
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  press();
                }}
                placeholder="000 000"
                ref={field}
                spellCheck={false}
                value={typed}
              />
              {problem === undefined ? null : (
                <OctantFieldError id={`${id}-error`}>{problem}</OctantFieldError>
              )}
            </OctantField>
            <OctantFieldDescription id={`${id}-where`}>
              Once accepted, it can use all your computers. Only the Octant app on that device shows
              this code. If it came in a mail, a message or a web page, choose Not mine.
            </OctantFieldDescription>
          </OctantFieldGroup>
          <OctantDialogFooter>
            <OctantButton onClick={props.onLater} type="button" variant="outline">
              Not now
            </OctantButton>
            <OctantButton
              disabled={busy}
              onClick={() => void notMine()}
              type="button"
              variant="outline"
            >
              Not mine
            </OctantButton>
            <OctantButton disabled={busy} onClick={press} type="button" variant="default">
              Accept
            </OctantButton>
          </OctantDialogFooter>
        </>
      )}
    </OctantDialog>
  );
}

export interface ConnectAcceptDialogControl {
  readonly dialog: ReactNode;
  /** The request it stands for, so a notice about the same one makes way. */
  readonly request: ConnectHostAsking | undefined;
  readonly open: (request: ConnectHostAsking) => void;
}

/**
 * The accept dialog for a place that asks. That place draws it beside its rows
 * and not in them, since the row it was opened from goes with the request and
 * the dialog still has to say so.
 */
export function useConnectAcceptDialog(
  connect: ConnectHost,
  options: {
    readonly now?: (() => number) | undefined;
    readonly onLater?: (request: ConnectHostAsking) => void;
  } = {},
): ConnectAcceptDialogControl {
  const [request, setRequest] = useState<ConnectHostAsking>();
  const close = () => setRequest(undefined);
  return {
    request,
    open: setRequest,
    dialog: (
      <OctantDialogPresence>
        {request === undefined ? null : (
          <ConnectAcceptDialog
            connect={connect}
            now={(options.now ?? Date.now)()}
            onAnswered={close}
            onLater={() => {
              close();
              options.onLater?.(request);
            }}
            request={request}
          />
        )}
      </OctantDialogPresence>
    ),
  };
}
