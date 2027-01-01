import { useEffect, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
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
      if (event.key !== "Escape") return;
      if (call.consentPending) {
        callCtx?.cancelConsent();
      } else if (!call.collapsed) {
        callCtx?.toggleCollapsed();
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
          <OctantButton onClick={callCtx.cancelConsent} size="sm" type="button" variant="ghost">
            Cancel
          </OctantButton>
        </div>
      </section>
    );
  }

  const stateLabel = STATE_LABELS[call.state] ?? call.state;

  return (
    <section
      aria-label="Live agent call"
      className="voice-call-panel"
      data-collapsed={call.collapsed ? "true" : "false"}
      data-state={call.state}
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
            {call.statusNote === undefined ? null : (
              <>
                <span>·</span>
                <span>{call.statusNote}</span>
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
            <OctantButton
              disabled={call.muted || call.state === "needs-you"}
              onClick={callCtx.finishTurnNow}
              size="sm"
              type="button"
              variant="secondary"
            >
              Finish now
            </OctantButton>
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
