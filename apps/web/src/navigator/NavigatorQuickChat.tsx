import "../styles/navigatorQuickChat.css";
import { parseFolderlessMessageBody } from "@octant/domain/folderless-message-parts";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { attemptReplyText, resolvedContent } from "../folderless/folderlessReply";
import type { FolderlessThreadController } from "../folderless/useFolderlessThreadController";
import { useComposerSendKeys } from "../composer/composerSendKey";
import { TranscriptDisplayMaskContext, useTranscriptDisplayMask } from "../transcript/displayMask";
import { maskedMarkdown } from "../transcript/maskedMarkdown";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { ArrowUp, Maximize2, X } from "../ui/icons";
import type { NavigatorAssistantState } from "./useNavigatorAssistant";

export interface NavigatorQuickChatOptions {
  readonly onExpand: () => void;
  readonly draft: string;
  readonly onDraft: (text: string) => void;
  readonly asks: number;
}

export function NavigatorQuickChat(props: {
  readonly avatar: ReactNode;
  readonly state: NavigatorAssistantState;
  readonly model: string | undefined;
  readonly replying: boolean;
  readonly onExpand: () => void;
  readonly onClose: (() => void) | undefined;
  readonly onOpenSettings: () => void;
  readonly children: ReactNode;
}) {
  const { state } = props;
  const mask = useTranscriptDisplayMask();
  const model = props.model === undefined ? undefined : (mask?.(props.model) ?? props.model);
  return (
    <section
      aria-label="Navigator"
      className="navigator-panel navigator-panel--dock navigator-quick-chat"
    >
      <header className="navigator-panel__header">
        <div className="navigator-panel__identity">
          {props.avatar}
          <div className="navigator-panel__about">
            <h2>Navigator</h2>
            <p role="status">
              <span className="navigator-panel__detail">{model}</span>
              {props.replying ? (
                <span className="navigator-panel__answering"> · Replying…</span>
              ) : null}
            </p>
          </div>
        </div>
        <div className="navigator-panel__header-actions">
          <OctantIconButton label="Open in Octant" onClick={props.onExpand} type="button">
            <Maximize2 size={16} aria-hidden="true" />
          </OctantIconButton>
          {props.onClose === undefined ? null : (
            <OctantIconButton label="Close" onClick={props.onClose} type="button">
              <X size={16} aria-hidden="true" />
            </OctantIconButton>
          )}
        </div>
      </header>
      {state.kind === "ready" ? (
        props.children
      ) : (
        <div className="navigator-quick-chat__notice" role="status">
          {state.kind === "loading" ? "Loading Navigator…" : null}
          {state.kind === "unsupported" ? "Navigator is not available on this computer." : null}
          {state.kind === "unavailable" ? (mask?.(state.reason) ?? state.reason) : null}
          {state.kind === "unconfigured" ? (
            <>
              Choose a model for Navigator.
              <OctantButton
                size="sm"
                onClick={props.onOpenSettings}
                variant="secondary"
                type="button"
              >
                Open Navigator settings
              </OctantButton>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}

export function NavigatorQuickConversation(props: {
  readonly chat: NavigatorQuickChatOptions;
  readonly controller: Pick<
    FolderlessThreadController,
    "activeView" | "status" | "errorMessage" | "sendTurn"
  >;
  readonly running: boolean;
  readonly failed: boolean;
}) {
  const { chat, controller, running, failed } = props;
  const { intentOf } = useComposerSendKeys();
  const { activeView: view } = controller;
  const mask = useTranscriptDisplayMask();
  const display = useContext(TranscriptDisplayMaskContext);
  const { prompt, reply, attempt } = useMemo(() => {
    const turn = view && activeFolderlessTurns(view.turns).at(-1);
    if (!view || !turn) return {};
    const bodies = new Map(view.contents.map((body) => [String(body.contentId), body]));
    const prompt = resolvedContent(bodies, turn.userMessageRef, "user")?.body;
    const attempt = turn.attempts.at(-1);
    // Only the words of the answer belong in the preview. No tools, private
    // reasoning, follow-up blocks, actionable links or HTML from a provider.
    const prose = parseFolderlessMessageBody(
      attempt ? (attemptReplyText(attempt, bodies) ?? "") : "",
    )
      .flatMap((part) => (part.kind === "markdown" ? [part.text] : []))
      .join("\n");
    const reply = prose && maskedMarkdown(prose, display ?? { enabled: false }).text;
    return { prompt, reply, attempt };
  }, [display, view]);
  const input = useRef<HTMLTextAreaElement>(null);
  const exchange = useRef<HTMLDivElement>(null);
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [refused, setRefused] = useState(false);
  const asks = chat.asks > 0 || attempt?.pendingQuestion !== undefined;
  const waiting = asks || attempt?.outcome === "waiting";
  const ready = controller.status === "ready" && view !== undefined;
  const disabled = !ready || running || waiting;
  const error =
    controller.errorMessage ??
    (refused
      ? "Message not sent. Try again or open Navigator in Octant."
      : failed
        ? "Navigator could not finish its reply."
        : undefined);

  useEffect(() => {
    if (!disabled) input.current?.focus();
  }, [disabled]);
  useEffect(() => {
    const box = exchange.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [prompt, reply, waiting, error]);

  async function send() {
    const text = chat.draft.trim();
    if (!text || disabled || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setRefused(false);
    try {
      // This prompt is independent of the draft in the full conversation.
      const accepted = await controller.sendTurn(text, [], [], [], [], [], undefined, {
        composerDraft: "keep",
      });
      if (accepted) chat.onDraft("");
      else setRefused(true);
    } catch {
      setRefused(true);
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }

  return (
    <>
      <div
        className="navigator-quick-chat__exchange"
        ref={exchange}
        role="log"
        aria-label="Latest exchange"
      >
        {prompt ? <p className="navigator-quick-chat__prompt">{mask?.(prompt) ?? prompt}</p> : null}
        {reply ? <p>{reply}</p> : null}
        {error ? (
          <OctantAlert tone="danger" layout="row">
            {mask?.(error) ?? error}
          </OctantAlert>
        ) : null}
        {waiting ? (
          <OctantButton onClick={chat.onExpand} size="sm" type="button" variant="secondary">
            {asks || !attempt?.usageLimit ? "Answer in Octant" : "View usage limit in Octant"}
          </OctantButton>
        ) : !ready && !error ? (
          <p>
            {controller.status === "disconnected"
              ? "Navigator is disconnected."
              : "Opening Navigator…"}
          </p>
        ) : !prompt && !reply && !running && !error ? (
          <p className="navigator-quick-chat__empty">Ask about a thread or check what’s running.</p>
        ) : null}
      </div>
      <div className="composer navigator-quick-chat__composer">
        <div className="composer-field">
          <div className="composer-field__prompt">
            <OctantTextarea
              className="composer-input"
              aria-label="Message Navigator"
              placeholder="Message Navigator…"
              rows={1}
              ref={input}
              disabled={disabled}
              readOnly={sending}
              value={chat.draft}
              onChange={(event) => chat.onDraft(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.keyCode === 229 || intentOf(event, chat.draft) !== "send") return;
                event.preventDefault();
                if (!event.repeat) void send();
              }}
            />
          </div>
          <div className="composer-field__actions">
            <OctantButton
              disabled={disabled || sending || !chat.draft.trim()}
              aria-label="Send"
              size="icon"
              type="button"
              variant="default"
              onClick={() => void send()}
            >
              <ArrowUp size={16} aria-hidden="true" />
            </OctantButton>
          </div>
        </div>
      </div>
    </>
  );
}
