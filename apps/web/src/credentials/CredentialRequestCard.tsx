import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { useEffect, useId, useRef, useState } from "react";
import { Check, Eye, EyeOff, Lock } from "../ui/icons";
import type {
  CredentialRequestAnswer,
  CredentialRequestFailure,
  CredentialRequestCard as Card,
} from "@octant/contracts/credential-request";
import { useHideAccountIdentities } from "../privacy/hideAccountIdentities";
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
  "not-linked": "Link 1Password in Settings › Password manager, then request a new card.",
  changed: "The linked password manager changed during lookup. Review it, then request a new card.",
  unavailable:
    "1Password could not be reached. Check its CLI and connection, then request a new card.",
  "invalid-reference":
    "Use a valid 1Password field reference containing a token, then request a new card.",
  "invalid-token":
    "The connected 1Password service account token was rejected or revoked. Replace it in Settings › Password manager, then request a new card.",
  "rate-limited": "The request was rate-limited. Wait a moment, then request a new card.",
  "host-unlock-required": "Unlock this computer's credential storage, then request a new card.",
  "unverified-scope":
    "The connected 1Password vault scope could not be verified. Check Settings › Password manager, then request a new card.",
  "write-access-refused":
    "The connected 1Password service account has write access and was refused. Use a read-only dedicated vault, then request a new card.",
};

/** A request the host has taken or ended, which the person can no longer answer. */
export type SettledCredentialRequest = Card & { readonly state: Exclude<Card["state"], "pending"> };

export function isSettledCredentialRequest(card: Card): card is SettledCredentialRequest {
  return card.state !== "pending";
}

/** A managed 1Password account choice remembered across transient reconnects. */
export interface SelectedManagedBinding {
  readonly bindingId: string;
  readonly bindingRevision: string;
}

export function CredentialRequestCard(props: {
  readonly card: Card;
  readonly answer: (answer: CredentialRequestAnswer) => Promise<boolean>;
  readonly initialSelectedBinding?: SelectedManagedBinding | undefined;
  readonly onSelectBinding?: ((selection: SelectedManagedBinding) => void) | undefined;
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

type InputMode = "managed" | "manual" | "linked";

/**
 * A sign-in on the card every ask is drawn on. Its root is the form, so Enter
 * in the field submits; nothing typed is kept once it is sent or the host
 * settles the request, which unmounts this card.
 */
function PendingCredentialRequest(props: Parameters<typeof CredentialRequestCard>[0]) {
  const id = useId();
  const root = useRef<HTMLFormElement>(null);
  const place = useAskPlace(root);
  const hideIdentities = useHideAccountIdentities();
  const managedBindings = props.card.managedBindings ?? [];
  const hasManaged = managedBindings.length > 0;
  const [mode, setMode] = useState<InputMode>(hasManaged ? "managed" : "manual");
  const [selectedBinding, setSelectedBinding] = useState<SelectedManagedBinding | undefined>(
    () => {
      if (props.initialSelectedBinding !== undefined) return props.initialSelectedBinding;
      const first = managedBindings[0];
      return first === undefined
        ? undefined
        : { bindingId: first.bindingId, bindingRevision: first.bindingRevision };
    },
  );
  const onSelectBindingRef = useRef(props.onSelectBinding);
  onSelectBindingRef.current = props.onSelectBinding;
  useEffect(() => {
    if (selectedBinding !== undefined) {
      onSelectBindingRef.current?.(selectedBinding);
    }
  }, [selectedBinding]);
  const [reference, setReference] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string>();
  const inFlight = useRef(false);

  const effectiveMode: InputMode = mode === "managed" && !hasManaged ? "manual" : mode;
  const activeBinding =
    selectedBinding === undefined
      ? undefined
      : managedBindings.find(
          (binding) =>
            binding.bindingId === selectedBinding.bindingId &&
            binding.bindingRevision === selectedBinding.bindingRevision,
        );
  const bindingSelectionChanged =
    effectiveMode === "managed" && selectedBinding !== undefined && activeBinding === undefined;
  const canSubmit =
    effectiveMode === "managed"
      ? activeBinding !== undefined
      : effectiveMode === "linked"
        ? reference.trim().length > 0
        : secret.trim().length > 0;

  const switchMode = (next: InputMode) => {
    setMode(next);
    if (next === "managed" && activeBinding === undefined && managedBindings.length === 1) {
      const only = managedBindings[0];
      if (only !== undefined) {
        setSelectedBinding({
          bindingId: only.bindingId,
          bindingRevision: only.bindingRevision,
        });
      }
    }
    setSecret("");
    setReference("");
    setRevealed(false);
    setError(undefined);
  };

  const send = async (action: "allow" | "decline") => {
    if (inFlight.current || accepted) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    let answer: CredentialRequestAnswer;
    if (action === "decline") {
      answer = { id: props.card.id, action: "decline" };
    } else if (effectiveMode === "managed" && activeBinding !== undefined) {
      answer = {
        id: props.card.id,
        action: "allow-managed",
        bindingId: activeBinding.bindingId,
        bindingRevision: activeBinding.bindingRevision,
      };
    } else if (effectiveMode === "linked") {
      answer = { id: props.card.id, action: "allow-linked", store: "onepassword", reference };
    } else {
      answer = { id: props.card.id, action: "allow", secret };
    }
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

  const shownDestination = hideIdentities ? "Hidden destination" : props.card.destination;
  const shownComputer =
    props.card.hostLabel === undefined
      ? undefined
      : hideIdentities
        ? "this computer"
        : props.card.hostLabel;
  const destinationLine =
    shownComputer === undefined
      ? `${shownDestination} · One use`
      : `${shownDestination} · on ${shownComputer} · One use`;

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
        if (effectiveMode === "managed") return;
        if (canSubmit) void send("allow");
      }}
    >
      <AskCardHead
        kind="sign-in"
        place={place}
        question={
          effectiveMode === "managed" ? (
            props.card.label
          ) : (
            <label htmlFor={id}>{props.card.label}</label>
          )
        }
        questionId={`${id}-title`}
        reason={props.card.reason}
      />
      <div className="ask-card__body">
        <p className="credential-request-card__destination">{destinationLine}</p>
        {hasManaged ? (
          <div className="credential-request-card__modes">
            {effectiveMode !== "managed" ? (
              <OctantButton
                className="credential-request-card__toggle"
                type="button"
                variant="ghost"
                disabled={busy || accepted}
                onClick={() => switchMode("managed")}
              >
                Use connected 1Password account
              </OctantButton>
            ) : null}
            {effectiveMode !== "manual" ? (
              <OctantButton
                className="credential-request-card__toggle"
                type="button"
                variant="ghost"
                disabled={busy || accepted}
                onClick={() => switchMode("manual")}
              >
                Enter token manually
              </OctantButton>
            ) : null}
            {effectiveMode !== "linked" ? (
              <OctantButton
                className="credential-request-card__toggle"
                type="button"
                variant="ghost"
                disabled={busy || accepted}
                onClick={() => switchMode("linked")}
              >
                Use 1Password CLI (may require unlock)
              </OctantButton>
            ) : null}
          </div>
        ) : (
          <OctantButton
            className="credential-request-card__toggle"
            type="button"
            variant="ghost"
            disabled={busy || accepted}
            onClick={() => switchMode(effectiveMode === "linked" ? "manual" : "linked")}
          >
            {effectiveMode === "linked" ? "Enter token manually" : "Use 1Password reference"}
          </OctantButton>
        )}

        {effectiveMode === "managed" && hasManaged ? (
          <fieldset
            aria-label="Connected 1Password account"
            className="credential-request-card__managed-list"
            disabled={busy || accepted}
          >
            {managedBindings.map((binding, index) => {
              const label = hideIdentities
                ? `Connected account ${String(index + 1)}`
                : binding.displayName;
              const checked =
                activeBinding !== undefined &&
                activeBinding.bindingId === binding.bindingId &&
                activeBinding.bindingRevision === binding.bindingRevision;
              return (
                <label className="credential-request-card__managed-option" key={binding.bindingId}>
                  <input
                    checked={checked}
                    name={`${id}-managed-binding`}
                    onChange={() => {
                      setSelectedBinding({
                        bindingId: binding.bindingId,
                        bindingRevision: binding.bindingRevision,
                      });
                      setError(undefined);
                    }}
                    type="radio"
                    value={binding.bindingId}
                  />
                  <span>{label}</span>
                </label>
              );
            })}
            {bindingSelectionChanged ? (
              <p className="credential-request-card__reason" role="status">
                The selected account changed or is no longer available. Choose an account again
                before approving.
              </p>
            ) : (
              <p className="credential-request-card__reason">
                Reads from the dedicated read-only 1Password vault on{" "}
                {shownComputer ?? "this computer"} without an on-screen 1Password prompt.
              </p>
            )}
          </fieldset>
        ) : (
          <>
            {effectiveMode === "linked" ? (
              <p className="credential-request-card__reason">
                Use a field reference from an already linked password manager. May require unlock on
                this computer; Octant will not link or unlock it.
              </p>
            ) : null}
            <div className="credential-request-card__field">
              <OctantInput
                id={id}
                type={
                  effectiveMode === "linked"
                    ? hideIdentities
                      ? "password"
                      : "text"
                    : revealed && !hideIdentities
                      ? "text"
                      : "password"
                }
                aria-label={effectiveMode === "linked" ? "1Password field reference" : undefined}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="off"
                value={effectiveMode === "linked" ? reference : secret}
                maxLength={effectiveMode === "linked" ? 512 : 4096}
                disabled={busy || accepted}
                onChange={(event) => {
                  if (effectiveMode === "linked") setReference(event.target.value);
                  else setSecret(event.target.value);
                  setError(undefined);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.nativeEvent.isComposing)
                    event.preventDefault();
                }}
                aria-describedby={`${id}-privacy${error === undefined ? "" : ` ${id}-error`}`}
                aria-invalid={error !== undefined}
                placeholder={effectiveMode === "linked" ? "op://vault/item/field" : "Paste token"}
              />
              {effectiveMode === "linked" || hideIdentities ? null : (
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
          </>
        )}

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
          {effectiveMode === "managed" ? (
            <AskAnswer
              aria-busy={busy}
              disabled={busy || accepted || !canSubmit}
              grantsAccess
              onClick={() => void send("allow")}
              tone="proceed"
              type="button"
            >
              Allow once
            </AskAnswer>
          ) : (
            <AskAnswer
              aria-busy={busy}
              disabled={busy || accepted || !canSubmit}
              tone="proceed"
              type="submit"
            >
              {props.card.actionLabel}
            </AskAnswer>
          )}
        </div>
      </div>
      {error === undefined ? null : (
        // The card's own error line, which the field names as its description.
        <AskCardError id={`${id}-error`}>{error}</AskCardError>
      )}
    </form>
  );
}
