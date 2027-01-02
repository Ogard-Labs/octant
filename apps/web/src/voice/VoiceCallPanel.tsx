import type { VoiceCallBackendKind } from "@octant/contracts";
import { useEffect, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ArrowUpRight, ChevronDown, ChevronUp, Mic, Radio, Stop, Volume2, X } from "../ui/icons";
import { useVoiceCall } from "./VoiceCallContext";
import "./voice-call-panel.css";

const STATE_LABELS: Readonly<Record<string, string>> = {
  connecting: "Connecting",
  listening: "Listening",
  transcribing: "Transcribing",
  working: "Working",
  speaking: "Speaking",
  muted: "Muted",
  "needs-you": "Needs you",
  reconnecting: "Reconnecting",
  ended: "Ended",
};

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins)}:${String(secs).padStart(2, "0")}`;
}

/**
 * Compact, collapsible foreground voice call panel mounted lazily inside
 * `.toast-stack` only while a call is active or awaiting first-use consent.
 * Keeps Mute and End reachable when collapsed, never covers decision cards
 * above the composer, and preserves running agent work on hang-up.
 */
export function VoiceCallPanel() {
  const callCtx = useVoiceCall();
  const call = callCtx?.activeCall;
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (call === undefined || call.consentPending) {
      setElapsedSec(0);
      return undefined;
    }
    const update = () =>
      setElapsedSec(Math.max(0, Math.floor((Date.now() - call.startedAtMs) / 1_000)));
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, [call?.callId, call?.consentPending, call?.startedAtMs]);

  useEffect(() => {
    if (call === undefined) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Never hijack Escape when another dialog, alertdialog, or menu is open.
      if (
        typeof document !== "undefined" &&
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]') !== null
      ) {
        return;
      }
      if (call.consentPending) {
        callCtx?.cancelConsent();
      } else {
        callCtx?.endCall("Call ended with Escape.");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [call, callCtx]);

  if (callCtx === undefined || call === undefined) return null;

  if (call.consentPending) {
    return (
      <section aria-label="Start voice call" className="voice-call-panel" data-phase="consent">
        <div className="voice-call-panel__header">
          <div className="voice-call-panel__identity">
            <Radio aria-hidden="true" size={16} />
            <span className="voice-call-panel__title">Call {call.target.agentLabel}</span>
            <span className="voice-call-panel__meta">{call.target.title}</span>
          </div>
          <OctantIconButton
            label="Cancel call setup"
            onClick={callCtx.cancelConsent}
            size="icon-sm"
            variant="ghost"
          >
            <X aria-hidden="true" size={16} />
          </OctantIconButton>
        </div>
        <div className="voice-call-panel__consent-body">
          <p>
            <strong>Audio route:</strong> {call.consent.audioDestination}
          </p>
          <p>
            <strong>Transcript &amp; agent:</strong> {call.consent.transcriptRecipient} (
            {call.consent.agentLabel})
          </p>
          <p>
            <strong>How speech sends:</strong> {call.consent.submissionBehavior}
          </p>
          <p>
            <strong>Billing:</strong> {call.consent.billingDisclosure}
          </p>
          {call.availableBackends.length > 1 ? (
            <OctantSelectField
              aria-label="Voice call backend"
              onValueChange={(value) => callCtx.selectCallBackend(value as VoiceCallBackendKind)}
              options={call.availableBackends.map((entry) => ({
                id: entry.backend,
                label: entry.label,
              }))}
              value={call.backend}
            />
          ) : null}
          <p>Your composer draft stays untouched and approvals remain on screen.</p>
        </div>
        <div className="voice-call-panel__controls">
          <OctantButton
            onClick={callCtx.acceptConsentAndConnect}
            size="sm"
            type="button"
            variant="solid"
          >
            Start call
          </OctantButton>
          <OctantButton
            aria-pressed={call.holdToTalk}
            onClick={callCtx.toggleHoldToTalk}
            size="sm"
            type="button"
            variant={call.holdToTalk ? "secondary" : "ghost"}
          >
            {call.holdToTalk ? "Hold to talk: on" : "Hold to talk"}
          </OctantButton>
          <OctantButton onClick={callCtx.cancelConsent} size="sm" type="button" variant="ghost">
            Cancel
          </OctantButton>
        </div>
      </section>
    );
  }

  // While its thread holds messages the call hears nothing, so it never says
  // that it listens. A running turn, its answer and Mute read as they are, and
  // a card that waits for an answer comes first.
  const held = call.heldReason !== undefined;
  const goesOn = call.state === "working" || call.state === "speaking" || call.state === "muted";
  const state = held && !goesOn ? "needs-you" : call.state;
  const stateLabel = STATE_LABELS[state] ?? state;
  const note = held && call.pendingApprovals === 0 ? call.heldReason : call.statusNote;
  const cannotSpeak = held || call.muted || call.state === "needs-you";

  return (
    <section
      aria-label="Live agent call"
      className="voice-call-panel"
      data-collapsed={call.collapsed ? "true" : "false"}
      data-state={state}
    >
      <div className="voice-call-panel__header">
        <div className="voice-call-panel__identity">
          <Radio aria-hidden="true" size={16} />
          <span className="voice-call-panel__title">{call.target.agentLabel}</span>
          {call.canReturn ? (
            <OctantButton
              className="voice-call-panel__return"
              onClick={callCtx.returnToTarget}
              size="sm"
              type="button"
              variant="ghost"
            >
              <span className="voice-call-panel__thread-label">{call.target.title}</span>
              <ArrowUpRight aria-hidden="true" size={12} />
            </OctantButton>
          ) : (
            <span className="voice-call-panel__meta">{call.target.title}</span>
          )}
          <span aria-live="polite" className="voice-call-panel__status" role="status">
            {stateLabel}
          </span>
          <span className="voice-call-panel__timer">{formatElapsed(elapsedSec)}</span>
        </div>

        <div className="voice-call-panel__controls">
          <OctantButton
            aria-pressed={call.muted}
            onClick={callCtx.toggleMute}
            size="sm"
            type="button"
            variant={call.muted ? "secondary" : "ghost"}
          >
            <Mic aria-hidden="true" size={16} />
            <span>{call.muted ? "Unmute" : "Mute"}</span>
          </OctantButton>

          <OctantIconButton
            label={call.collapsed ? "Expand call panel" : "Collapse call panel"}
            onClick={callCtx.toggleCollapsed}
            size="icon-sm"
            variant="ghost"
          >
            {call.collapsed ? (
              <ChevronDown aria-hidden="true" size={16} />
            ) : (
              <ChevronUp aria-hidden="true" size={16} />
            )}
          </OctantIconButton>

          <OctantButton onClick={() => callCtx.endCall()} size="sm" type="button" variant="danger">
            <Stop aria-hidden="true" size={16} weight="fill" />
            <span>End call</span>
          </OctantButton>
        </div>
      </div>

      {call.collapsed ? null : (
        <>
          <div className="voice-call-panel__submeta">
            <span>{call.target.hostLabel}</span>
            <span>·</span>
            <span>{call.backend === "turn-by-turn" ? "Standard speech" : call.backend}</span>
            {note === undefined ? null : (
              <>
                <span>·</span>
                <span>{note}</span>
              </>
            )}
          </div>

          {call.muted && call.consent.muteMeterDisclosure !== undefined ? (
            <OctantAlert layout="row" tone="warning">
              {call.consent.muteMeterDisclosure}
            </OctantAlert>
          ) : null}

          {call.pendingUtterance === undefined ? null : (
            <div aria-label="Confirm spoken request" className="voice-call-panel__review">
              <p>
                <strong>Send to thread?</strong>{" "}
                {call.pendingUtterance.reformulatedText ?? call.pendingUtterance.spokenText}
              </p>
              <div className="voice-call-panel__controls">
                <OctantButton
                  disabled={held}
                  onClick={() => void callCtx.confirmPendingUtterance()}
                  size="sm"
                  type="button"
                  variant="solid"
                >
                  Send to agent
                </OctantButton>
                <OctantButton
                  onClick={callCtx.dismissPendingUtterance}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Discard
                </OctantButton>
              </div>
              {call.laterUtterances.length === 0 ? null : (
                <div className="voice-call-panel__captions">
                  {call.laterUtterances.map((later) => (
                    <div className="voice-call-panel__caption-row" key={later.utteranceId}>
                      <span className="voice-call-panel__caption-speaker">Next</span>
                      <span>{later.reformulatedText ?? later.spokenText}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {call.briefingSources.length === 0 ? null : (
            <div aria-label="Briefing sources" className="voice-call-panel__sources">
              {call.briefingSources.map((source) => (
                <OctantButton
                  className="voice-call-panel__source-button"
                  key={source.id}
                  onClick={source.onInspect}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  <span className="voice-call-panel__source-label">
                    {source.projectName}: {source.label} ({source.freshnessLabel})
                  </span>
                  <span className="voice-call-panel__source-action">
                    {source.needsCardAction ? "Show approval" : "Inspect"}
                  </span>
                </OctantButton>
              ))}
            </div>
          )}

          {call.captions.length === 0 ? null : (
            <div aria-label="Call captions" className="voice-call-panel__captions">
              {call.captions.slice(-4).map((caption) => (
                <div className="voice-call-panel__caption-row" key={caption.id}>
                  <span className="voice-call-panel__caption-speaker">
                    {caption.speaker === "person"
                      ? "You"
                      : caption.speaker === "agent"
                        ? call.target.agentLabel
                        : "Octant"}
                  </span>
                  <span>{caption.text}</span>
                </div>
              ))}
            </div>
          )}

          <div className="voice-call-panel__footer">
            {call.holdToTalk ? (
              <OctantButton
                disabled={cannotSpeak}
                onBlur={callCtx.endHoldToTalkTurn}
                onKeyDown={(event) => {
                  if ((event.key === " " || event.key === "Enter") && !event.repeat) {
                    event.preventDefault();
                    callCtx.beginHoldToTalkTurn();
                  }
                }}
                onKeyUp={(event) => {
                  if (event.key === " " || event.key === "Enter") {
                    event.preventDefault();
                    callCtx.endHoldToTalkTurn();
                  }
                }}
                onLostPointerCapture={callCtx.endHoldToTalkTurn}
                onPointerCancel={callCtx.endHoldToTalkTurn}
                onPointerDown={callCtx.beginHoldToTalkTurn}
                onPointerUp={callCtx.endHoldToTalkTurn}
                size="sm"
                type="button"
                variant={call.holdingToTalk ? "solid" : "secondary"}
              >
                {call.holdingToTalk ? "Release to send" : "Press and hold to speak"}
              </OctantButton>
            ) : (
              <OctantButton
                disabled={cannotSpeak}
                onClick={callCtx.finishTurnNow}
                size="sm"
                type="button"
                variant="secondary"
              >
                Finish now
              </OctantButton>
            )}
            {call.canRequestBriefing ? (
              <OctantButton
                onClick={() => void callCtx.requestCoordinatorBriefing()}
                size="sm"
                type="button"
                variant="secondary"
              >
                Brief me
              </OctantButton>
            ) : null}
            {call.state === "speaking" ? (
              <OctantButton onClick={callCtx.bargeIn} size="sm" type="button" variant="secondary">
                <Volume2 aria-hidden="true" size={16} />
                <span>Interrupt</span>
              </OctantButton>
            ) : null}
            <OctantButton
              aria-pressed={call.holdToTalk}
              onClick={callCtx.toggleHoldToTalk}
              size="sm"
              type="button"
              variant="ghost"
            >
              Hold to talk
            </OctantButton>
            <OctantButton
              aria-pressed={call.reviewBeforeSend}
              onClick={callCtx.toggleReviewBeforeSend}
              size="sm"
              type="button"
              variant="ghost"
            >
              Review before sending
            </OctantButton>
          </div>
        </>
      )}
    </section>
  );
}
