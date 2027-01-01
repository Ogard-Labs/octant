import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { useId, useRef, useState } from "react";
import { Check, Eye, EyeOff, Lock } from "../ui/icons";
import type {
  CredentialRequestAnswer,
  CredentialRequestFailure,
  CredentialRequestCard as Card,
} from "@octant/contracts/credential-request";
import { AskAnswer, AskCardHead, useAskPlace, AskCardError } from "../ui/base/OctantApprovalCard";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import "./credentialRequests.css";

const statusText = {
  using: "Sending request…",
  used: "Request completed · Token not saved",
  declined: "Declined",
  cancelled: "Request cancelled",
  expired: "Request expired",
  failed: "Request could not be completed",
} as const;

const failureText: Readonly<Record<CredentialRequestFailure, string>> = {
  locked: "Unlock 1Password yourself, then request a new card.",
  missing: "The selected field was not found. Check its reference, then request a new card.",
  "not-linked": "Link 1Password in Settings > Password manager, then request a new card.",
  changed: "The linked password manager changed during lookup. Review it, then request a new card.",
  unavailable:
    "1Password could not be reached. Check its CLI and connection, then request a new card.",
  "invalid-reference":
    "Use a valid 1Password field reference containing a token, then request a new card.",
  "invalid-token":
    "The connected 1Password service account token was rejected or revoked. Replace it in Settings > Password manager, then request a new card.",
  "rate-limited": "The request was rate-limited. Wait a moment, then request a new card.",
  "host-unlock-required":
    "Host unlock required to open the computer's credential store, then request a new card.",
  "unverified-scope":
    "The connected 1Password vault scope could not be verified. Check Settings > Password manager, then request a new card.",
  "write-access-refused":
    "The connected 1Password service account has write access and was refused. Use a read-only dedicated vault, then request a new card.",
};

/** A request the host has taken or ended, which the person can no longer answer. */
export type SettledCredentialRequest = Card & { readonly state: Exclude<Card["state"], "pending"> };

export function isSettledCredentialRequest(card: Card): card is SettledCredentialRequest {
  return card.state !== "pending";
}

export function CredentialRequestCard(props: {
  readonly card: Card;
  readonly answer: (answer: CredentialRequestAnswer) => Promise<boolean>;
}) {
  if (isSettledCredentialRequest(props.card)) return <CredentialRequestResult card={props.card} />;
  return <PendingCredentialRequest key={props.card.id} {...props} />;
}

/** What became of a request once the host settles it: one quiet row the conversation keeps. */
export function CredentialRequestResult({ card }: { readonly card: SettledCredentialRequest }) {
  return (
    <div className="credential-request-result" data-state={card.state} role="status">
      {card.state === "used" ? (
        <Check size={16} aria-hidden="true" />
      ) : (
        <Lock size={16} aria-hidden="true" />
      )}
      <span>
        {card.label} ·{" "}
        {card.failure === undefined ? statusText[card.state] : failureText[card.failure]}
        {card.state === "failed" && card.failure === undefined
          ? " · Check the credential's access and expiry, then ask for a new private card. Nothing is retried automatically."
          : null}
      </span>
    </div>
  );
}

/**
 * A sign-in on the card every ask is drawn on. Its root is the form, so Enter
 * in the field submits; nothing typed is kept once it is sent or the host
 * settles the request, which unmounts this card.
 */
function PendingCredentialRequest(props: Parameters<typeof CredentialRequestCard>[0]) {
  const id = useId();
  const root = useRef<HTMLFormElement>(null);
  const place = useAskPlace(root);
  const [linked, setLinked] = useState(false);
  const [reference, setReference] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);
  const send = async (action: "allow" | "decline") => {
    if (inFlight.current || accepted) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    const answer: CredentialRequestAnswer =
      action === "decline"
        ? { id: props.card.id, action }
        : linked
          ? { id: props.card.id, action: "allow-linked", store: "onepassword", reference }
          : { id: props.card.id, action, secret };
    // Do not retain the entry after submission, even if the network fails.
    setSecret("");
    setReference("");
    setRevealed(false);
    try {
      if (await props.answer(answer)) setAccepted(true);
      else setError("This request is no longer available. Wait for its status to update.");
    } catch {
      setError(
        "The result could not be confirmed. The token was cleared; it will not be sent again automatically.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  return (
    <form
      ref={root}
      noValidate
      className="ask-card credential-request-card"
      hidden={place?.hidden}
      data-ask-kind="sign-in"
      aria-labelledby={`${id}-title`}
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        if ((linked ? reference : secret).trim()) void send("allow");
      }}
    >
      <AskCardHead
        kind="sign-in"
        place={place}
        question={<label htmlFor={id}>{props.card.label}</label>}
        questionId={`${id}-title`}
        reason={props.card.reason}
      />
      <div className="ask-card__body">
        <p className="credential-request-card__destination">{props.card.destination} · One use</p>
        <OctantButton
          className="credential-request-card__toggle"
          type="button"
          variant="ghost"
          disabled={busy || accepted}
          onClick={() => {
            setLinked(!linked);
            setSecret("");
            setReference("");
            setRevealed(false);
            setError(undefined);
          }}
        >
          {linked ? "Enter token manually" : "Use 1Password reference"}
        </OctantButton>
        {linked ? (
          <p className="credential-request-card__reason">
            Use a field reference from an already linked password manager. Octant will not link or
            unlock it.
          </p>
        ) : null}
        <div className="credential-request-card__field">
          <OctantInput
            id={id}
            type={linked || revealed ? "text" : "password"}
            aria-label={linked ? "1Password field reference" : undefined}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            value={linked ? reference : secret}
            maxLength={linked ? 512 : 4096}
            disabled={busy || accepted}
            onChange={(event) => {
              if (linked) setReference(event.target.value);
              else setSecret(event.target.value);
              setError(undefined);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault();
            }}
            aria-describedby={`${id}-privacy${error === undefined ? "" : ` ${id}-error`}`}
            aria-invalid={error !== undefined}
            placeholder={linked ? "op://vault/item/field" : "Paste token"}
          />
          {linked ? null : (
            <OctantIconButton
              className="credential-request-card__reveal"
              type="button"
              label={revealed ? "Hide token" : "Show token"}
              aria-pressed={revealed}
              disabled={busy || accepted || !secret}
              onClick={() => setRevealed(!revealed)}
            >
              {revealed ? <EyeOff size={16} /> : <Eye size={16} />}
            </OctantIconButton>
          )}
        </div>
        {busy || accepted ? (
          <p className="credential-request-card__progress" role="status">
            {busy ? "Sending request…" : "Waiting for confirmation…"}
          </p>
        ) : null}
      </div>
      <div className="ask-card__foot">
        <div className="ask-card__where">
          <OctantCollapsible
            className="credential-request-card__details"
            summary="Not saved or added to messages"
            summaryProps={{ id: `${id}-privacy` }}
          >
            <p>
              Sent only to {props.card.consumer} for this request, then discarded. No files, shell
              access, or saved sign-in. This request expires after 10 minutes.
            </p>
          </OctantCollapsible>
        </div>
        <div className="ask-card__answers">
          <AskAnswer
            disabled={busy || accepted}
            onClick={() => void send("decline")}
            tone="way-out"
          >
            Decline
          </AskAnswer>
          <AskAnswer
            aria-busy={busy}
            disabled={busy || accepted || !(linked ? reference : secret).trim()}
            tone="proceed"
            type="submit"
          >
            {props.card.actionLabel}
          </AskAnswer>
        </div>
      </div>
      {error === undefined ? null : (
        // The card's own error line, which the field names as its description.
        <AskCardError id={`${id}-error`}>{error}</AskCardError>
      )}
    </form>
  );
}
