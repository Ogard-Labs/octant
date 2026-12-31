import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { randomBytes } from "node:crypto";
import type {
  CodeOperationApprovalChallenge,
  CodeOperationApprovalRequest,
  CodeApprovalId,
} from "@octant/contracts";
import { CODE_OPERATION_APPROVAL_VIEW_CHANNELS } from "./codeOperationApprovalViewProtocol";
export { CODE_OPERATION_APPROVAL_VIEW_CHANNELS } from "./codeOperationApprovalViewProtocol";
import { resolveRendererBoundsInWindow } from "./rendererBoundsZoom";

import type {
  ApprovalSurfacePalette as CodeOperationApprovalPalette,
  CodeOperationApprovalAnchor,
  CodeOperationApprovalBounds,
} from "@octant/contracts/desktop-bridge";

export type {
  ApprovalSurfacePalette as CodeOperationApprovalPalette,
  CodeOperationApprovalAnchor,
  CodeOperationApprovalBounds,
} from "@octant/contracts/desktop-bridge";

/**
 * The palette a window's resolved theme is showing, as that window's renderer
 * reports it. The approval document stays desktop-owned: this is read as data
 * — eight hex colors and the mode — and anything else falls back to the
 * system palette the view has always drawn.
 */

const APPROVAL_PALETTE_COLOR_KEYS = [
  "accent",
  "accentForeground",
  "border",
  "control",
  "controlHover",
  "muted",
  "surface",
  "text",
] as const;
const APPROVAL_PALETTE_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;

function paletteColor(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && APPROVAL_PALETTE_COLOR_PATTERN.test(value)
    ? value
    : undefined;
}

export function decodeCodeOperationApprovalPalette(
  value: unknown,
): CodeOperationApprovalPalette | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).sort().join("\0") !==
    ["mode", ...APPROVAL_PALETTE_COLOR_KEYS].sort().join("\0")
  ) {
    return undefined;
  }
  const mode = record.mode === "light" ? "light" : record.mode === "dark" ? "dark" : undefined;
  if (mode === undefined) return undefined;
  const accent = paletteColor(record, "accent");
  const accentForeground = paletteColor(record, "accentForeground");
  const border = paletteColor(record, "border");
  const control = paletteColor(record, "control");
  const controlHover = paletteColor(record, "controlHover");
  const muted = paletteColor(record, "muted");
  const surface = paletteColor(record, "surface");
  const text = paletteColor(record, "text");
  if (
    accent === undefined ||
    accentForeground === undefined ||
    border === undefined ||
    control === undefined ||
    controlHover === undefined ||
    muted === undefined ||
    surface === undefined ||
    text === undefined
  ) {
    return undefined;
  }
  return {
    mode,
    accent,
    accentForeground,
    border,
    control,
    controlHover,
    muted,
    surface,
    text,
  };
}

export interface CodeOperationApprovalViewPort {
  readonly webContents: {
    readonly id: number;
    readonly loadURL: (url: string) => Promise<unknown>;
    readonly send: (channel: string, value: unknown) => void;
    readonly close: () => void;
    readonly isDestroyed: () => boolean;
  };
  readonly setBounds: (bounds: CodeOperationApprovalBounds) => void;
  readonly setVisible: (visible: boolean) => void;
  /** Moves keyboard focus into the view, so Escape and the focused Cancel reach it. */
  readonly focus: () => void;
}

export interface CodeOperationApprovalViewHost<TWindow> {
  readonly createView: (token: string) => CodeOperationApprovalViewPort;
  readonly attach: (window: TWindow, view: CodeOperationApprovalViewPort) => void;
  readonly detach: (window: TWindow, view: CodeOperationApprovalViewPort) => void;
  readonly boundsForAnchor: (
    window: TWindow,
    anchor: CodeOperationApprovalAnchor,
    pendingCount: number,
  ) => CodeOperationApprovalBounds | undefined;
  /** Safe owner-window fallback for dock actions whose composer is unmounted. */
  readonly fallbackBounds?: (
    window: TWindow,
    pendingCount: number,
  ) => CodeOperationApprovalBounds | undefined;
  /**
   * The resolved palette the owning window's theme is showing, if it has
   * reported one. Absent, the view draws the system palette it always has.
   */
  readonly approvalPalette?: (windowId: string) => CodeOperationApprovalPalette | undefined;
  readonly isWindowDestroyed: (window: TWindow) => boolean;
}

export interface CodeOperationApprovalViewOptions<TWindow> {
  readonly host: CodeOperationApprovalViewHost<TWindow>;
  readonly prepare: (input: {
    readonly request: CodeOperationApprovalRequest;
    readonly windowId: string;
    readonly windowCapability: string;
  }) => Promise<CodeOperationApprovalChallenge>;
  readonly confirm: (input: {
    readonly challengeId: string;
    readonly windowId: string;
    readonly windowCapability: string;
  }) => Promise<CodeApprovalId | undefined>;
  readonly cancel?: (input: {
    readonly challengeId: string;
    readonly windowId: string;
    readonly windowCapability: string;
  }) => Promise<void>;
  readonly expiryMs?: number;
  readonly anchorWaitMs?: number;
  readonly token?: () => string;
}

interface PendingApproval<TWindow> {
  readonly sequence: number;
  readonly window: TWindow;
  readonly windowId: string;
  readonly windowCapability: string;
  readonly request: CodeOperationApprovalRequest;
  readonly presentation?: { readonly projectId: string; readonly composerId: string };
  readonly projectId: string;
  readonly threadId: string;
  readonly composerId: string | undefined;
  readonly expiresAt: number;
  token: string;
  readonly resolve: (approvalId: CodeApprovalId | undefined) => void;
  anchorTimer: ReturnType<typeof setTimeout> | undefined;
  expiryTimer: ReturnType<typeof setTimeout> | undefined;
  anchor: CodeOperationApprovalAnchor | undefined;
  challenge: CodeOperationApprovalChallenge | undefined;
  view: CodeOperationApprovalViewPort | undefined;
  decisionStarted: boolean;
  beginInFlight: boolean;
  generation: number;
  finished: boolean;
}

const DEFAULT_EXPIRY_MS = 5 * 60_000;
const DEFAULT_ANCHOR_WAIT_MS = 1_000;
const MAX_PENDING_APPROVALS_PER_WINDOW = 8;

function threadAndProject(
  request: CodeOperationApprovalRequest,
  presentation: { readonly projectId: string; readonly composerId: string } | undefined,
): {
  readonly projectId: string | undefined;
  readonly threadId: string;
  readonly composerId: string | undefined;
} {
  if (
    (request.effect.kind === "create-thread-full-access" ||
      request.effect.kind === THREAD_PROTOCOL.managedFullAccess) &&
    presentation !== undefined
  ) {
    return {
      projectId: presentation.projectId,
      threadId: String(
        request.effect.kind === "create-thread-full-access"
          ? request.effect.thread.id
          : request.effect.command.threadId,
      ),
      composerId: presentation.composerId,
    };
  }
  switch (request.effect.kind) {
    case "operation":
      return {
        projectId: undefined,
        threadId: String(request.effect.command.threadId),
        composerId: undefined,
      };
    case "apple-action":
    case "android-action":
      return {
        projectId: undefined,
        threadId: String(request.effect.request.threadId),
        composerId: undefined,
      };
    case "change-thread-full-access":
      return {
        projectId: undefined,
        threadId: String(request.effect.threadId),
        composerId: undefined,
      };
    case "create-thread-full-access":
      return {
        projectId: String(request.effect.thread.projectId),
        threadId: String(request.effect.thread.id),
        composerId: undefined,
      };
    case THREAD_PROTOCOL.managedFullAccess:
      return {
        projectId: String(request.effect.command.projectId),
        threadId: String(request.effect.command.threadId),
        composerId: undefined,
      };
  }
}

function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export function createCodeOperationApprovalViewController<TWindow>(
  options: CodeOperationApprovalViewOptions<TWindow>,
) {
  const pendingByWindow = new Map<string, PendingApproval<TWindow>>();
  const anchorByWindow = new Map<string, CodeOperationApprovalAnchor>();
  const queuedByWindow = new Map<string, Array<PendingApproval<TWindow>>>();
  let nextSequence = 1;
  // Windows whose renderer reports a dialog, sheet, palette, or menu above the
  // composer. A native view always paints above the renderer, so the approval
  // leaves the window until the overlay closes, as Browser surfaces do.
  const obscuredWindows = new Set<string>();
  const token = options.token ?? randomToken;
  const expiryMs = options.expiryMs ?? DEFAULT_EXPIRY_MS;
  const anchorWaitMs = options.anchorWaitMs ?? DEFAULT_ANCHOR_WAIT_MS;

  const pendingCount = (windowId: string): number =>
    1 + (queuedByWindow.get(windowId)?.length ?? 0);

  const place = (pending: PendingApproval<TWindow>): void => {
    if (pending.view === undefined) return;
    const bounds =
      pending.anchor === undefined
        ? options.host.fallbackBounds?.(pending.window, pendingCount(pending.windowId))
        : options.host.boundsForAnchor(
            pending.window,
            pending.anchor,
            pendingCount(pending.windowId),
          );
    if (bounds === undefined) return;
    pending.view.setBounds(bounds);
  };

  const showQueueCount = (windowId: string) => {
    const active = pendingByWindow.get(windowId);
    if (active === undefined) return;
    const queued = queuedByWindow.get(windowId) ?? [];
    const ordered = [active, ...queued].sort((left, right) => left.sequence - right.sequence);
    const position = ordered.indexOf(active) + 1;
    active.view?.webContents.send(CODE_OPERATION_APPROVAL_VIEW_CHANNELS.queue, {
      count: pendingCount(windowId),
      position,
    });
    // The queue nav needs room the single-request bounds do not have.
    place(active);
  };

  const finish = (pending: PendingApproval<TWindow>, approvalId: CodeApprovalId | undefined) => {
    if (pending.finished) return;
    pending.finished = true;
    if (pending.anchorTimer !== undefined) clearTimeout(pending.anchorTimer);
    if (pending.expiryTimer !== undefined) clearTimeout(pending.expiryTimer);
    const wasActive = pendingByWindow.get(pending.windowId) === pending;
    if (wasActive) pendingByWindow.delete(pending.windowId);
    const queued = queuedByWindow.get(pending.windowId);
    const queuedIndex = queued?.indexOf(pending) ?? -1;
    if (queued !== undefined && queuedIndex >= 0) queued.splice(queuedIndex, 1);
    if (pending.view !== undefined) {
      try {
        pending.view.setVisible(false);
        options.host.detach(pending.window, pending.view);
      } catch {
        // The owning BrowserWindow may already be tearing down.
      } finally {
        if (!pending.view.webContents.isDestroyed()) pending.view.webContents.close();
      }
    }
    if (
      approvalId === undefined &&
      pending.challenge !== undefined &&
      options.cancel !== undefined
    ) {
      void options
        .cancel({
          challengeId: String(pending.challenge.challengeId),
          windowId: pending.windowId,
          windowCapability: pending.windowCapability,
        })
        .catch(() => undefined);
    }
    pending.resolve(approvalId);
    if (!wasActive) showQueueCount(pending.windowId);
    if (wasActive) {
      const next = queued?.shift();
      if (queued?.length === 0) queuedByWindow.delete(pending.windowId);
      if (next !== undefined) {
        next.anchor = anchorByWindow.get(next.windowId);
        pendingByWindow.set(next.windowId, next);
        void begin(next);
      }
    }
  };

  const begin = async (pending: PendingApproval<TWindow>): Promise<void> => {
    if (pending.finished || pending.beginInFlight) return;
    if (Date.now() >= pending.expiresAt) {
      finish(pending, undefined);
      return;
    }
    pending.beginInFlight = true;
    const generation = ++pending.generation;
    if (options.host.isWindowDestroyed(pending.window)) {
      finish(pending, undefined);
      pending.beginInFlight = false;
      return;
    }
    const initialBounds =
      (pending.anchor === undefined
        ? undefined
        : options.host.boundsForAnchor(
            pending.window,
            pending.anchor,
            pendingCount(pending.windowId),
          )) ?? options.host.fallbackBounds?.(pending.window, pendingCount(pending.windowId));
    if (initialBounds === undefined) {
      pending.beginInFlight = false;
      return;
    }
    if (pending.anchorTimer !== undefined) {
      clearTimeout(pending.anchorTimer);
      pending.anchorTimer = undefined;
    }
    try {
      const challenge = await options.prepare({
        request: pending.request,
        windowId: pending.windowId,
        windowCapability: pending.windowCapability,
      });
      const stale =
        pending.finished ||
        pendingByWindow.get(pending.windowId) !== pending ||
        pending.generation !== generation ||
        (pending.anchor !== undefined &&
          pending.anchor.projectId !== String(challenge.projectId)) ||
        options.host.isWindowDestroyed(pending.window);
      if (stale) {
        if (options.cancel !== undefined) {
          void options
            .cancel({
              challengeId: String(challenge.challengeId),
              windowId: pending.windowId,
              windowCapability: pending.windowCapability,
            })
            .catch(() => undefined);
        }
        return;
      }
      const bounds =
        (pending.anchor === undefined
          ? undefined
          : options.host.boundsForAnchor(
              pending.window,
              pending.anchor,
              pendingCount(pending.windowId),
            )) ?? options.host.fallbackBounds?.(pending.window, pendingCount(pending.windowId));
      if (bounds === undefined) return;
      const viewToken = token();
      const view = options.host.createView(viewToken);
      pending.token = viewToken;
      pending.challenge = challenge;
      pending.view = view;
      options.host.attach(pending.window, view);
      view.setBounds(bounds);
      view.setVisible(!obscuredWindows.has(pending.windowId));
      await view.webContents.loadURL(
        "data:text/html;charset=utf-8," +
          encodeURIComponent(approvalViewHtml(options.host.approvalPalette?.(pending.windowId))),
      );
      if (pending.finished) return;
      view.webContents.send(CODE_OPERATION_APPROVAL_VIEW_CHANNELS.challenge, challenge);
      showQueueCount(pending.windowId);
      if (!obscuredWindows.has(pending.windowId)) view.focus();
    } catch {
      finish(pending, undefined);
    } finally {
      pending.beginInFlight = false;
    }
  };

  const cancel = (windowId: string): void => {
    const queued = queuedByWindow.get(windowId) ?? [];
    queuedByWindow.delete(windowId);
    for (const pending of queued) finish(pending, undefined);
    const pending = pendingByWindow.get(windowId);
    if (pending !== undefined) finish(pending, undefined);
  };

  return Object.freeze({
    request: (input: {
      readonly window: TWindow;
      readonly windowId: string;
      readonly windowCapability: string;
      readonly request: CodeOperationApprovalRequest;
      readonly presentation?: { readonly projectId: string; readonly composerId: string };
    }): Promise<CodeApprovalId | undefined> => {
      const identity = threadAndProject(input.request, input.presentation);
      const active = pendingByWindow.get(input.windowId);
      const queued = queuedByWindow.get(input.windowId) ?? [];
      if (
        active !== undefined &&
        (active.window !== input.window ||
          active.windowCapability !== input.windowCapability ||
          active.threadId !== identity.threadId ||
          active.composerId !== identity.composerId ||
          (identity.projectId !== undefined &&
            active.projectId !== "" &&
            active.projectId !== identity.projectId) ||
          queued.length + 1 >= MAX_PENDING_APPROVALS_PER_WINDOW)
      )
        return Promise.resolve(undefined);
      const anchor = anchorByWindow.get(input.windowId);
      let pending: PendingApproval<TWindow> | undefined;
      const promise = new Promise<CodeApprovalId | undefined>((resolve) => {
        const anchorTimer = setTimeout(
          () => {
            if (pending !== undefined) finish(pending, undefined);
          },
          active === undefined ? anchorWaitMs : expiryMs,
        );
        const next: PendingApproval<TWindow> = {
          sequence: nextSequence++,
          window: input.window,
          windowId: input.windowId,
          windowCapability: input.windowCapability,
          request: input.request,
          composerId: identity.composerId,
          projectId: identity.projectId ?? "",
          threadId: identity.threadId,
          expiresAt: Date.now() + expiryMs,
          token: "",
          resolve,
          anchorTimer,
          expiryTimer: undefined,
          anchor:
            anchor === undefined ||
            (identity.projectId !== undefined && anchor.projectId !== identity.projectId) ||
            (identity.composerId !== undefined
              ? anchor.kind !== "draft" || anchor.composerId !== identity.composerId
              : anchor.kind !== "thread" || anchor.threadId !== identity.threadId)
              ? undefined
              : anchor,
          challenge: undefined,
          view: undefined,
          decisionStarted: false,
          beginInFlight: false,
          generation: 0,
          finished: false,
        };
        pending = next;
        next.expiryTimer = setTimeout(() => finish(next, undefined), expiryMs);
        if (active !== undefined) {
          queued.push(next);
          queuedByWindow.set(input.windowId, queued);
          showQueueCount(input.windowId);
        } else {
          pendingByWindow.set(input.windowId, next);
          if (next.anchor !== undefined || options.host.fallbackBounds !== undefined) {
            void begin(next);
          }
        }
      });
      return promise;
    },
    updateAnchor: (input: {
      readonly window: TWindow;
      readonly windowId: string;
      readonly anchor: CodeOperationApprovalAnchor;
    }): void => {
      anchorByWindow.set(input.windowId, input.anchor);
      const pending = pendingByWindow.get(input.windowId);
      if (
        pending === undefined ||
        (pending.projectId !== "" && pending.projectId !== input.anchor.projectId) ||
        (pending.composerId !== undefined
          ? input.anchor.kind !== "draft" || input.anchor.composerId !== pending.composerId
          : input.anchor.kind !== "thread" || input.anchor.threadId !== pending.threadId)
      ) {
        if (pending !== undefined) {
          // An already visible trusted view must not outlive its composer owner.
          // Clearing geometry alone still allowed that view to confirm a receipt.
          cancel(input.windowId);
        }
        return;
      }
      pending.anchor = input.anchor;
      if (pending.view === undefined) void begin(pending);
      else place(pending);
    },
    decision: async (input: {
      readonly senderId: number;
      readonly token: string;
      readonly challengeId: string;
      readonly decision: "approve" | "cancel" | "next" | "previous";
    }): Promise<CodeApprovalId | undefined> => {
      const pending = [...pendingByWindow.values()].find(
        (candidate) => candidate.view?.webContents.id === input.senderId,
      );
      if (
        pending === undefined ||
        pending.view === undefined ||
        pending.token !== input.token ||
        pending.challenge?.challengeId !== input.challengeId ||
        pending.decisionStarted ||
        pending.finished ||
        // A hidden view may keep keyboard focus; it can still cancel but never allow.
        (input.decision === "approve" && obscuredWindows.has(pending.windowId))
      ) {
        return undefined;
      }
      if (input.decision === "next" || input.decision === "previous") {
        const queued = queuedByWindow.get(pending.windowId);
        const next = input.decision === "next" ? queued?.shift() : queued?.pop();
        if (next === undefined || queued === undefined) return undefined;
        if (input.decision === "next") queued.push(pending);
        else queued.unshift(pending);
        pendingByWindow.set(pending.windowId, next);
        const view = pending.view;
        const challenge = pending.challenge;
        pending.view = undefined;
        pending.challenge = undefined;
        pending.token = "";
        pending.generation += 1;
        if (options.cancel !== undefined) {
          void options
            .cancel({
              challengeId: String(challenge.challengeId),
              windowId: pending.windowId,
              windowCapability: pending.windowCapability,
            })
            .catch(() => undefined);
        }
        try {
          try {
            view.setVisible(false);
            options.host.detach(pending.window, view);
          } finally {
            if (!view.webContents.isDestroyed()) view.webContents.close();
          }
        } catch {
          // Teardown can race navigation; none of this owner's requests survive it.
          cancel(pending.windowId);
          return undefined;
        }
        next.anchor = anchorByWindow.get(next.windowId);
        void begin(next);
        return undefined;
      }
      if (input.decision === "cancel") {
        pending.decisionStarted = true;
        finish(pending, undefined);
        return undefined;
      }
      pending.decisionStarted = true;
      const generation = pending.generation;
      try {
        const approval = await options.confirm({
          challengeId: pending.challenge.challengeId,
          windowId: pending.windowId,
          windowCapability: pending.windowCapability,
        });
        if (pending.finished || pending.generation !== generation) return undefined;
        finish(pending, approval);
        return approval;
      } catch {
        if (!pending.finished) finish(pending, undefined);
        return undefined;
      }
    },
    cancel,
    setObscured: (windowId: string, obscured: boolean): void => {
      if (obscured) obscuredWindows.add(windowId);
      else obscuredWindows.delete(windowId);
      const view = pendingByWindow.get(windowId)?.view;
      if (view === undefined) return;
      view.setVisible(!obscured);
      if (!obscured) view.focus();
    },
    closeWindow: (windowId: string): void => {
      anchorByWindow.delete(windowId);
      obscuredWindows.delete(windowId);
      cancel(windowId);
    },
    viewDestroyed: (senderId: number): void => {
      const pending = [...pendingByWindow.values()].find(
        (candidate) => candidate.view?.webContents.id === senderId,
      );
      if (pending !== undefined) finish(pending, undefined);
    },
  });
}

function approvalPaletteCss(palette: CodeOperationApprovalPalette | undefined): string {
  // The window draws the system palette until the owning window reports the
  // theme it resolved; a reported palette is absolute, so no media query.
  if (palette === undefined) {
    return (
      ":root{color-scheme:light dark;--approval-bg:#ffffff;--approval-fg:#1c1b18;--approval-muted:#55524a;--approval-border:#e3e0d8;--approval-control:#efede6;--approval-hover:#e6e3da;--approval-primary:#1c1b18;--approval-primary-fg:#ffffff;--approval-held:#a34a18}\n" +
      "@media(prefers-color-scheme:dark){:root{--approval-bg:#1e1f24;--approval-fg:#f4f3f0;--approval-muted:#aaaaae;--approval-border:#383940;--approval-control:#2d2e34;--approval-hover:#383940;--approval-primary:#f4f3f0;--approval-primary-fg:#1c1b18;--approval-held:#f6b58a}}"
    );
  }
  return `:root{color-scheme:${palette.mode};--approval-bg:${palette.surface};--approval-fg:${palette.text};--approval-muted:${palette.muted};--approval-border:${palette.border};--approval-control:${palette.control};--approval-hover:${palette.controlHover};--approval-primary:${palette.accent};--approval-primary-fg:${palette.accentForeground};--approval-held:${palette.mode === "dark" ? "#f6b58a" : "#a34a18"}}`;
}

/**
 * The app's mark of dots for what waits for the person, drawn here because the
 * page loads nothing. The words beside it say the same.
 */
const NEEDS_YOU_MARK = `<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="currentColor">${[
  0, 1, 2, 3, 4, 5, 6, 7, 8,
]
  .map(
    (at) =>
      `<rect x="${1 + (at % 3) * 4}" y="${1 + Math.floor(at / 3) * 4}" width="2" height="2"${at === 4 ? "" : ' opacity=".55"'}/>`,
  )
  .join("")}</svg>`;

export function approvalViewHtml(palette?: CodeOperationApprovalPalette): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';"><title>Approve an action</title><style>
${approvalPaletteCss(palette)}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
*{box-sizing:border-box}html,body{height:100%;margin:0;background:transparent}
body{color:var(--approval-fg);font:13px/1.45 -apple-system,BlinkMacSystemFont,system-ui,'Segoe UI',sans-serif}
main{height:100%;display:flex;flex-direction:column;border:1px solid var(--approval-border);border-radius:12px;background:var(--approval-bg);box-shadow:0 12px 32px -16px rgb(0 0 0 / 40%);overflow:hidden}main:focus{outline:none}
.content{display:flex;flex-direction:column;gap:8px;min-height:0;overflow:auto;flex:1;padding:12px 16px}
.asks{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600}.asks svg{flex:none;color:var(--approval-held)}
h1{margin:0;font-size:15px;line-height:1.35;font-weight:600;overflow-wrap:anywhere}
p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}
#detail,details{color:var(--approval-muted)}
summary{width:max-content;cursor:pointer}
.facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 16px;margin:0;padding-top:8px;font-size:12px}.facts dt{color:var(--approval-muted)}.facts dd{margin:0;color:var(--approval-fg);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}
#queue:not([hidden]){display:flex;align-items:center;gap:4px;flex-shrink:0;padding:0 8px 8px 16px}#queue-count{order:-1;margin-inline-end:auto;color:var(--approval-muted);font-size:12px}
.actions{display:flex;justify-content:flex-end;gap:8px;flex-shrink:0;padding:8px;border-top:1px solid var(--approval-border);background:color-mix(in srgb,var(--approval-fg) 3%,transparent)}
button{border:0;border-radius:6px;height:28px;padding:0 12px;background:var(--approval-control);color:inherit;font:inherit;font-weight:500;cursor:pointer}button:hover{background:var(--approval-hover)}#cancel,#queue button{background:transparent}#cancel:hover,#queue button:hover{background:var(--approval-control)}:focus-visible{outline:2px solid var(--approval-primary);outline-offset:2px;border-radius:6px}button:disabled{opacity:.6;cursor:default}#approve{background:var(--approval-primary);color:var(--approval-primary-fg)}#approve:focus-visible{outline-offset:2px}
</style></head><body><main id="approval" role="alertdialog" tabindex="-1" aria-labelledby="message" aria-describedby="detail" aria-live="polite"><div class="content"><div class="asks">${NEEDS_YOU_MARK}Permission requested</div><h1 id="message">Preparing approval…</h1><p id="detail">Waiting for the host to describe this action.</p><details><summary>Show authority details</summary><dl id="identity" class="facts"></dl><dl id="digests" class="facts"></dl></details></div><nav id="queue" aria-label="Pending approvals" hidden><button id="previous" type="button">Previous</button><span id="queue-count" role="status"></span><button id="next" type="button">Next</button></nav><div class="actions"><button id="cancel" type="button">Cancel</button><button id="approve" type="button" disabled>Allow</button></div></main></body></html>`;
}

/** The window an approval view is placed in, in content coordinates. */
export interface ApprovalHostWindow {
  readonly isDestroyed: () => boolean;
  readonly getContentBounds: () => { readonly width: number; readonly height: number };
  readonly webContents?: { readonly getZoomFactor: () => number };
}

const APPROVAL_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isStrictRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value as object)
      .sort()
      .join("\0") === [...keys].sort().join("\0")
  );
}

export function codeApprovalBoundsForAnchor(
  window: ApprovalHostWindow,
  anchor: CodeOperationApprovalAnchor,
  pendingCount: number,
): CodeOperationApprovalBounds | undefined {
  if (window.isDestroyed()) return undefined;
  const content = window.getContentBounds();
  const bounds = resolveRendererBoundsInWindow(
    anchor.bounds,
    content,
    window.webContents?.getZoomFactor() ?? 1,
  );
  if (bounds === undefined) {
    return undefined;
  }
  const width = Math.min(560, Math.max(320, Math.floor(bounds.width)), content.width - 24);
  const maxHeight = pendingCount > 1 ? 260 : 216;
  if (width < 320) return undefined;
  const x = Math.min(Math.max(12, Math.floor(bounds.x)), content.width - width - 12);
  const aboveAvailable = Math.floor(bounds.y - 44);
  if (aboveAvailable >= 180) {
    const height = Math.min(maxHeight, aboveAvailable);
    const y = Math.floor(bounds.y - height - 8);
    if (y >= 36) return { x, y, width, height };
  }
  const belowTop = Math.floor(bounds.y + bounds.height + 8);
  const belowAvailable = Math.floor(content.height - belowTop - 12);
  if (belowAvailable >= 180) {
    const height = Math.min(maxHeight, belowAvailable);
    return { x, y: belowTop, width, height };
  }
  return undefined;
}

export function codeApprovalFallbackBounds(
  window: ApprovalHostWindow,
  pendingCount: number,
): CodeOperationApprovalBounds | undefined {
  if (window.isDestroyed()) return undefined;
  const content = window.getContentBounds();
  const width = Math.min(560, content.width - 24);
  const maxHeight = pendingCount > 1 ? 260 : 216;
  const height = Math.min(maxHeight, content.height - 44);
  if (width < 320 || height < 180) return undefined;
  return {
    x: content.width - width - 12,
    y: Math.max(36, content.height - height - 12),
    width,
    height,
  };
}

export function decodeCodeOperationApprovalAnchor(value: unknown): CodeOperationApprovalAnchor {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    !("kind" in value) ||
    (value.kind !== "thread" && value.kind !== "draft")
  ) {
    throw new Error("Octant rejected invalid approval anchor bounds.");
  }
  const record = value as Record<string, unknown>;
  const expectedKeys =
    record.kind === "thread"
      ? ["bounds", "kind", "projectId", "threadId"]
      : ["bounds", "composerId", "kind", "projectId"];
  if (!isStrictRecord(record, expectedKeys)) {
    throw new Error("Octant rejected invalid approval anchor bounds.");
  }
  const bounds = record.bounds;
  if (!isStrictRecord(bounds, ["height", "width", "x", "y"])) {
    throw new Error("Octant rejected invalid approval anchor bounds.");
  }
  const { x, y, width, height } = bounds;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    ![x, y, width, height].every(Number.isFinite) ||
    [x, y, width, height].some((entry) => entry < 0 || entry > 32_768) ||
    typeof record.projectId !== "string" ||
    !APPROVAL_UUID_PATTERN.test(record.projectId) ||
    (record.kind === "thread" &&
      (typeof record.threadId !== "string" || !APPROVAL_UUID_PATTERN.test(record.threadId))) ||
    (record.kind === "draft" &&
      (typeof record.composerId !== "string" || !APPROVAL_UUID_PATTERN.test(record.composerId)))
  ) {
    throw new Error("Octant rejected invalid approval anchor bounds.");
  }
  return {
    projectId: record.projectId,
    ...(record.kind === "thread"
      ? { kind: "thread" as const, threadId: record.threadId as string }
      : { kind: "draft" as const, composerId: record.composerId as string }),
    bounds: {
      x,
      y,
      width,
      height,
    },
  };
}

export function decodeCodeOperationApprovalViewDecision(value: unknown): {
  readonly token: string;
  readonly challengeId: string;
  readonly decision: "approve" | "cancel" | "next" | "previous";
} {
  if (!isStrictRecord(value, ["challengeId", "decision", "token"])) {
    throw new Error("Octant rejected invalid approval decision.");
  }
  if (
    typeof value.token !== "string" ||
    value.token.length < 32 ||
    value.token.length > 128 ||
    typeof value.challengeId !== "string" ||
    !APPROVAL_UUID_PATTERN.test(value.challengeId) ||
    (value.decision !== "approve" &&
      value.decision !== "cancel" &&
      value.decision !== "next" &&
      value.decision !== "previous")
  ) {
    throw new Error("Octant rejected invalid approval decision.");
  }
  return {
    token: value.token,
    challengeId: value.challengeId,
    decision: value.decision,
  };
}

export function decodeCodeOperationApprovalPresentation(value: unknown): {
  readonly projectId: string;
  readonly composerId: string;
} {
  if (
    !isStrictRecord(value, ["composerId", "projectId"]) ||
    typeof value.projectId !== "string" ||
    !APPROVAL_UUID_PATTERN.test(value.projectId) ||
    typeof value.composerId !== "string" ||
    !APPROVAL_UUID_PATTERN.test(value.composerId)
  ) {
    throw new Error("Octant rejected invalid approval presentation.");
  }
  return { projectId: value.projectId, composerId: value.composerId };
}
