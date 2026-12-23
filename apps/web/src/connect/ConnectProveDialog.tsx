import {
  connectAddressName,
  connectCodeRefusalWords,
  connectCodeWords,
} from "@octant/client-runtime/connect-words";
import type {
  ConnectAfterSignIn,
  ConnectEntryId,
  ConnectHostCommand,
  ConnectHostSignIn,
  ConnectHostStatus,
} from "@octant/contracts/octant-connect";
import { readConnectTypedCode } from "@octant/domain";
import { useEffect, useId, useState, type RefObject } from "react";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import {
  OctantField,
  OctantFieldDescription,
  OctantFieldError,
  OctantFieldGroup,
  OctantFieldLabel,
} from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { openSignInPage } from "./ConnectSignIn";
import { useBrowserAnswer } from "./useBrowserAnswer";
import type { ConnectHost } from "./useConnectHost";

const TITLES: Readonly<Record<ConnectAfterSignIn, string>> = {
  "start-over": "Start over with this computer?",
  "put-list-back": "Put your list back?",
};

const MAILED = "A mailed code is not enough while another of your computers is signed in.";

/**
 * Signing in again in a way the person's mail account alone does not give, so
 * that whoever reads their mail cannot replace their list. The host goes on
 * with `then` by itself once that is done.
 */
export function ConnectProveDialog(props: {
  readonly connect: ConnectHost;
  readonly status: ConnectHostStatus;
  readonly signedIn: NonNullable<ConnectHostStatus["signedIn"]>;
  readonly then: ConnectAfterSignIn;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly restoreFocus: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
}) {
  const { connect, onClose, signedIn, then } = props;
  const { address, email } = signedIn;
  const { look } = connect;
  const id = useId();
  const [passkeys, setPasskeys] = useState(false);
  const [asked, setAsked] = useState<{
    readonly signIn: ConnectHostSignIn;
    /** The sign-in it takes the place of, so a new entry says that it worked. */
    readonly replaces: ConnectEntryId;
  }>();
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    let closed = false;
    void look(address).then((found) => {
      if (closed) return;
      if (typeof found === "string") setProblem(found);
      else setPasskeys(found.passkeys === true);
    });
    return () => {
      closed = true;
    };
  }, [address, look]);

  // Another sign-in may wait on this computer, asked from its command line.
  const { signIn } = props.status;
  const waiting =
    signIn !== undefined && signIn.requestId === asked?.signIn.requestId ? signIn : undefined;
  const stop = useBrowserAnswer(waiting, (over) =>
    setProblem(connectCodeRefusalWords("code-refused", over)),
  );
  const browserDone =
    asked?.signIn.returns === true && String(signedIn.entryId) !== String(asked.replaces);
  useEffect(() => {
    if (browserDone) onClose();
  }, [browserDone, onClose]);

  const ask = async (command: ConnectHostCommand) => {
    const { refused, status } = await connect.run(command);
    setProblem(refused);
    if (refused !== undefined || status?.signIn === undefined) return;
    setAsked({ signIn: status.signIn, replaces: signedIn.entryId });
    openSignInPage(props.externalUrlHost, status.signIn);
  };
  const enter = async () => {
    // It would sign in and then prove nothing, so it is not spent on this.
    if (readConnectTypedCode(code).kind === "digits") return setProblem(MAILED);
    const { refused } = await connect.run({ kind: "enter-code", code: code.trim() });
    if (refused === undefined) onClose();
    else setProblem(refused);
  };
  const close = () => {
    if (waiting !== undefined) {
      stop();
      void connect.run({ kind: "stop-sign-in" });
    }
    onClose();
  };

  const title = TITLES[then];
  const typing = waiting?.via.kind === "email";
  const empty = code.trim() === "";
  const reason = "Type the code from the server.";
  const error =
    problem === undefined ? null : (
      <OctantFieldError id={`${id}-error`}>{problem}</OctantFieldError>
    );
  return (
    <OctantDialog
      describedBy={`${id}-why`}
      label={title}
      labelledBy={`${id}-title`}
      onClose={close}
      open
      restoreFocus={props.restoreFocus}
    >
      <OctantDialogHeader
        description="Sign in again to show that this is you."
        descriptionId={`${id}-why`}
        title={title}
        titleId={`${id}-title`}
      />
      {typing ? (
        <OctantFieldGroup>
          <OctantField>
            <OctantFieldLabel htmlFor={`${id}-code`}>Code from the server</OctantFieldLabel>
            <OctantInput
              {...(problem === undefined
                ? {}
                : { "aria-describedby": `${id}-error`, "aria-invalid": true })}
              autoComplete="off"
              autoFocus
              id={`${id}-code`}
              onChange={(event) => {
                setCode(event.target.value);
                setProblem(undefined);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (!connect.busy && !empty) void enter();
              }}
              placeholder="Code"
              spellCheck={false}
              value={code}
            />
            {error}
          </OctantField>
          <OctantFieldDescription>
            Ask whoever runs {connectAddressName(address)} to run <code>connect code {email}</code>.{" "}
            {MAILED}
          </OctantFieldDescription>
        </OctantFieldGroup>
      ) : waiting === undefined ? (
        error
      ) : (
        <OctantFieldDescription role="status">
          Finish in your browser. {connectCodeWords(waiting)}
        </OctantFieldDescription>
      )}
      <OctantDialogFooter {...(typing && empty ? { reason, reasonId: `${id}-reason` } : {})}>
        <OctantButton onClick={close} type="button" variant="outline">
          Cancel
        </OctantButton>
        {typing ? (
          <OctantButton
            {...(empty ? { "aria-describedby": `${id}-reason` } : {})}
            disabled={connect.busy || empty}
            onClick={() => void enter()}
            type="button"
            variant="default"
          >
            Continue
          </OctantButton>
        ) : waiting !== undefined ? (
          <OctantButton
            onClick={() => openSignInPage(props.externalUrlHost, waiting)}
            type="button"
            variant="outline"
          >
            Open it again
          </OctantButton>
        ) : (
          <>
            <OctantButton
              disabled={connect.busy}
              onClick={() => void ask({ kind: "ask-email-code", address, email, then })}
              type="button"
              variant={passkeys ? "outline" : "default"}
            >
              Code from the server
            </OctantButton>
            {!passkeys ? null : (
              <OctantButton
                disabled={connect.busy}
                onClick={() => void ask({ kind: "ask-passkey", address, then })}
                type="button"
                variant="default"
              >
                Use a passkey
              </OctantButton>
            )}
          </>
        )}
      </OctantDialogFooter>
    </OctantDialog>
  );
}
