import type { Readable, Writable } from "node:stream";
import { redactDiagnosticText } from "@octant/domain";
import { redactHostRuntimeText } from "@octant/host-runtime";
import {
  ContentLengthFrames,
  frameHeader,
  type ContentLengthFrameViolation,
} from "./contentLengthFrames";

/**
 * Octant's end of one language server's Language Server Protocol connection:
 * JSON-RPC frames on the child's stdio. Canonical:
 * docs/design/language-services.md § Process model.
 *
 * Everything protocol-shaped stops here. The connection sends only the
 * methods on Octant's allow-list, answers the few server requests Octant
 * accepts, and gives every other server request a method-not-found error, so
 * a server asking to edit files, run a command, or open a document gets
 * nothing done. A frame over the cap, or one that cannot be read, ends the
 * connection; its owner stops the child.
 */

/** The largest frame either side may send, body bytes. */
export const LANGUAGE_SERVER_FRAME_CAP_BYTES = 4 * 1024 * 1024;
const MAX_CONFIGURATION_ITEMS = 256;
const MAX_DYNAMIC_REGISTRATIONS = 256;

const METHOD_NOT_FOUND = -32601;
const REQUEST_FAILED = -32803;

export type LanguageServerClientRequest =
  | "initialize"
  | "shutdown"
  | "textDocument/diagnostic"
  | "textDocument/definition"
  | "textDocument/rename"
  | "textDocument/codeAction"
  | "textDocument/references"
  | "textDocument/completion"
  | "textDocument/hover"
  | "textDocument/signatureHelp"
  | "textDocument/documentSymbol"
  | "textDocument/formatting";

export type LanguageServerClientNotification =
  | "initialized"
  | "exit"
  | "textDocument/didOpen"
  | "textDocument/didChange"
  | "textDocument/didClose"
  | "workspace/didChangeWatchedFiles"
  | "$/cancelRequest";

const CLIENT_REQUESTS: ReadonlySet<string> = new Set<LanguageServerClientRequest>([
  "initialize",
  "shutdown",
  "textDocument/diagnostic",
  "textDocument/definition",
  "textDocument/rename",
  "textDocument/codeAction",
  "textDocument/references",
  "textDocument/completion",
  "textDocument/hover",
  "textDocument/signatureHelp",
  "textDocument/documentSymbol",
  "textDocument/formatting",
]);
const CLIENT_NOTIFICATIONS: ReadonlySet<string> = new Set<LanguageServerClientNotification>([
  "initialized",
  "exit",
  "textDocument/didOpen",
  "textDocument/didChange",
  "textDocument/didClose",
  "workspace/didChangeWatchedFiles",
  "$/cancelRequest",
]);
/**
 * What a server may register dynamically: only methods Octant already sends.
 * A registration for anything else (TypeScript asks for configuration-change
 * notices) is refused as a whole, and the server carries on without it.
 */
const REGISTRABLE_METHODS: ReadonlySet<string> = new Set([
  "textDocument/didOpen",
  "textDocument/didChange",
  "textDocument/didClose",
  "textDocument/diagnostic",
  "textDocument/definition",
  "textDocument/references",
  "workspace/didChangeWatchedFiles",
]);

export type LanguageServerResponse =
  | { readonly status: "answered"; readonly result: unknown }
  /** The server answered with an error. */
  | { readonly status: "failed" }
  | { readonly status: "timed-out" }
  /** The connection ended before an answer, or the request could not be sent. */
  | { readonly status: "closed" };

export type LanguageServerSend = "sent" | "too-large" | "closed";

export type LanguageServerViolation = ContentLengthFrameViolation;

/** Severity level of a `window/logMessage` notification, normalized from LSP MessageType. */
export type LanguageServerLogLevel = "error" | "warning" | "info" | "log" | "debug";

/** One bounded `window/logMessage` notification announced by a language server. */
export interface LanguageServerLogEntry {
  readonly level: LanguageServerLogLevel;
  readonly message: string;
}

/** Upper bound for one sanitized `window/logMessage` text before the service stores it. */
export const MAX_LANGUAGE_SERVER_LOG_MESSAGE_LENGTH = 512;

export interface LanguageServerConnectionOptions {
  /** The child's stdout. */
  readonly input: Readable;
  /** The child's stdin. */
  readonly output: Writable;
  readonly requestDeadlineMs: number;
  readonly onViolation: (violation: LanguageServerViolation) => void;
  /** A pushed `textDocument/publishDiagnostics`, unparsed, with its optional document version. */
  readonly onPublishedDiagnostics?: (
    uri: string,
    diagnostics: ReadonlyArray<unknown>,
    version?: number,
  ) => void;
  /**
   * Optional caller-supplied redactor applied to raw `window/logMessage` text
   * before secret redaction, whitespace collapsing, and length bounding so
   * truncation cannot break path or quoted-secret redaction.
   */
  readonly redactLogMessage?: (message: string) => string;
  /** A bounded, redacted `window/logMessage` notification for the host's in-memory diagnostics log. */
  readonly onLogMessage?: (entry: LanguageServerLogEntry) => void;
}

interface PendingRequest {
  readonly resolve: (response: LanguageServerResponse) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export class LanguageServerConnection {
  readonly #output: Writable;
  readonly #requestDeadlineMs: number;
  readonly #onViolation: (violation: LanguageServerViolation) => void;
  readonly #onPublishedDiagnostics:
    | ((uri: string, diagnostics: ReadonlyArray<unknown>, version?: number) => void)
    | undefined;
  readonly #redactLogMessage: ((message: string) => string) | undefined;
  readonly #onLogMessage: ((entry: LanguageServerLogEntry) => void) | undefined;
  readonly #pending = new Map<number, PendingRequest>();
  readonly #registrations = new Map<
    string,
    { readonly method: string; readonly options: unknown }
  >();
  readonly #frames: ContentLengthFrames;
  #nextId = 1;
  #closed = false;

  constructor(options: LanguageServerConnectionOptions) {
    this.#output = options.output;
    this.#requestDeadlineMs = options.requestDeadlineMs;
    this.#onViolation = options.onViolation;
    this.#onPublishedDiagnostics = options.onPublishedDiagnostics;
    this.#redactLogMessage = options.redactLogMessage;
    this.#onLogMessage = options.onLogMessage;
    this.#frames = new ContentLengthFrames(
      LANGUAGE_SERVER_FRAME_CAP_BYTES,
      (body) => this.#body(body),
      (violation) => this.#violate(violation),
    );
    options.input.on("data", (chunk: Buffer) => this.#frames.push(chunk));
    options.input.on("end", () => this.close());
    options.input.on("error", () => this.close());
    // A child that exits mid-write must not take the host down with EPIPE.
    options.output.on("error", () => this.close());
  }

  get closed(): boolean {
    return this.#closed;
  }

  /** Whether the server registered `method` dynamically and has not lost it. */
  registered(method: LanguageServerClientNotification | LanguageServerClientRequest): boolean {
    return [...this.#registrations.values()].some((registration) => registration.method === method);
  }

  /** Only selectors this adapter can judge may enable a file's reference action. */
  referencesRegistrationSupport(languageId: string): "supported" | "unsupported" | "unknown" {
    let unknown = false;
    for (const registration of this.#registrations.values()) {
      if (registration.method !== "textDocument/references") continue;
      const support = referenceSelectorSupport(registration.options, languageId);
      if (support === "supported") return support;
      if (support === "unknown") unknown = true;
    }
    return unknown ? "unknown" : "unsupported";
  }

  request(
    method: LanguageServerClientRequest,
    params?: unknown,
    deadlineMs = this.#requestDeadlineMs,
  ): Promise<LanguageServerResponse> {
    if (this.#closed || !CLIENT_REQUESTS.has(method)) {
      return Promise.resolve({ status: "closed" });
    }
    const id = this.#nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (!this.#pending.delete(id)) return;
        // The answer is no longer wanted; a server that honours cancellation
        // can stop the work instead of finishing it for nobody.
        this.notify("$/cancelRequest", { id });
        resolve({ status: "timed-out" });
      }, deadlineMs);
      timer.unref?.();
      this.#pending.set(id, { resolve, timer });
      const sent = this.#write({
        jsonrpc: "2.0",
        id,
        method,
        ...(params === undefined ? {} : { params }),
      });
      if (sent !== "sent") this.#settle(id, { status: "closed" });
    });
  }

  notify(method: LanguageServerClientNotification, params?: unknown): LanguageServerSend {
    if (this.#closed || !CLIENT_NOTIFICATIONS.has(method)) return "closed";
    return this.#write({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) });
  }

  /** Ends the connection; every request still waiting reads as `closed`. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#frames.close();
    for (const id of this.#pending.keys()) this.#settle(id, { status: "closed" });
  }

  #settle(id: number, response: LanguageServerResponse): void {
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    clearTimeout(pending.timer);
    pending.resolve(response);
  }

  #write(message: Readonly<Record<string, unknown>>): LanguageServerSend {
    if (this.#closed) return "closed";
    const body = Buffer.from(JSON.stringify(message), "utf8");
    if (body.byteLength > LANGUAGE_SERVER_FRAME_CAP_BYTES) return "too-large";
    try {
      this.#output.write(Buffer.concat([frameHeader(body.byteLength), body]));
    } catch {
      this.close();
      return "closed";
    }
    return "sent";
  }

  #violate(violation: LanguageServerViolation): void {
    if (this.#closed) return;
    this.close();
    this.#onViolation(violation);
  }

  /** One complete frame body: JSON-RPC or a violation. */
  #body(body: Buffer): void {
    let message: unknown;
    try {
      message = JSON.parse(body.toString("utf8"));
    } catch {
      this.#violate("malformed-frame");
      return;
    }
    if (!isRecord(message)) {
      this.#violate("malformed-frame");
      return;
    }
    this.#dispatch(message);
  }

  #dispatch(message: Readonly<Record<string, unknown>>): void {
    const method = typeof message.method === "string" ? message.method : undefined;
    const id = message.id;
    if (method !== undefined && (typeof id === "number" || typeof id === "string")) {
      this.#answerServerRequest(id, method, message.params);
      return;
    }
    if (method !== undefined) {
      if (method === "textDocument/publishDiagnostics" && isRecord(message.params)) {
        const { uri, diagnostics, version } = message.params;
        if (typeof uri === "string" && Array.isArray(diagnostics)) {
          this.#onPublishedDiagnostics?.(
            uri,
            diagnostics,
            typeof version === "number" && Number.isInteger(version) ? version : undefined,
          );
        }
      } else if (method === "window/logMessage" && isRecord(message.params)) {
        const rawMessage = message.params.message;
        if (typeof rawMessage === "string") {
          const sanitized = sanitizeLogMessage(rawMessage, this.#redactLogMessage);
          if (sanitized.length > 0) {
            this.#onLogMessage?.({
              level: logLevelOf(message.params.type),
              message: sanitized,
            });
          }
        }
      }
      // `telemetry/event`, progress, and anything else the server announces
      // carry nothing Octant acts on.
      return;
    }
    if (typeof message.id !== "number") return;
    this.#settle(
      message.id,
      message.error !== undefined && message.error !== null
        ? { status: "failed" }
        : { status: "answered", result: message.result },
    );
  }

  #answerServerRequest(id: number | string, method: string, params: unknown): void {
    switch (method) {
      case "client/registerCapability": {
        const registrations =
          isRecord(params) && Array.isArray(params.registrations) ? params.registrations : [];
        const accepted = registrations.every(
          (registration) =>
            isRecord(registration) &&
            typeof registration.id === "string" &&
            typeof registration.method === "string" &&
            REGISTRABLE_METHODS.has(registration.method),
        );
        const ids = new Set(this.#registrations.keys());
        for (const registration of registrations)
          if (isRecord(registration) && typeof registration.id === "string")
            ids.add(registration.id);
        if (!accepted || registrations.length === 0 || ids.size > MAX_DYNAMIC_REGISTRATIONS) {
          this.#write({
            jsonrpc: "2.0",
            id,
            error: { code: REQUEST_FAILED, message: "Octant does not accept this registration." },
          });
          return;
        }
        for (const registration of registrations) {
          if (isRecord(registration)) {
            this.#registrations.set(String(registration.id), {
              method: String(registration.method),
              options: registration.registerOptions,
            });
          }
        }
        this.#write({ jsonrpc: "2.0", id, result: null });
        return;
      }
      case "client/unregisterCapability": {
        // The protocol deliberately spells this field `unregisterations`.
        const items =
          isRecord(params) && Array.isArray(params.unregisterations) ? params.unregisterations : [];
        if (
          items.length === 0 ||
          items.length > MAX_DYNAMIC_REGISTRATIONS ||
          !items.every(
            (item) =>
              isRecord(item) &&
              typeof item.id === "string" &&
              typeof item.method === "string" &&
              this.#registrations.get(item.id)?.method === item.method,
          )
        ) {
          this.#write({
            jsonrpc: "2.0",
            id,
            error: { code: REQUEST_FAILED, message: "Octant does not accept this unregistration." },
          });
          return;
        }
        for (const item of items) if (isRecord(item)) this.#registrations.delete(String(item.id));
        this.#write({ jsonrpc: "2.0", id, result: null });
        return;
      }
      case "workspace/configuration": {
        // Octant's fixed values: the server's own defaults for every section.
        // Nothing the person or the repository configured is passed through.
        const items = isRecord(params) && Array.isArray(params.items) ? params.items : [];
        this.#write({
          jsonrpc: "2.0",
          id,
          result: items.slice(0, MAX_CONFIGURATION_ITEMS).map(() => null),
        });
        return;
      }
      case "window/workDoneProgress/create":
        this.#write({ jsonrpc: "2.0", id, result: null });
        return;
      default:
        // `workspace/applyEdit`, `window/showDocument`,
        // `workspace/executeCommand`, and every request not named above.
        this.#write({
          jsonrpc: "2.0",
          id,
          error: { code: METHOD_NOT_FOUND, message: "Method not found." },
        });
    }
  }
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Maps LSP `MessageType` (1=Error, 2=Warning, 3=Info, 4=Log, 5=Debug) to a closed level. */
function logLevelOf(type: unknown): LanguageServerLogLevel {
  switch (type) {
    case 1:
      return "error";
    case 2:
      return "warning";
    case 3:
      return "info";
    case 5:
      return "debug";
    default:
      return "log";
  }
}

/**
 * Redacts caller-supplied paths and sensitive values before collapsing
 * newlines, stripping control characters, and bounding length so truncation
 * cannot cut off a closing quote or path suffix needed for redaction.
 */
function sanitizeLogMessage(raw: string, redact?: (message: string) => string): string {
  const callerRedacted = redact === undefined ? raw : redact(raw);
  const secretRedacted = redactDiagnosticText(redactHostRuntimeText(callerRedacted)).text;
  const collapsed = secretRedacted
    .replace(/[\r\n]+/g, " ")
    // Strip ASCII control characters other than space/tab.
    // oxlint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .trim();
  return collapsed.length <= MAX_LANGUAGE_SERVER_LOG_MESSAGE_LENGTH
    ? collapsed
    : `${collapsed.slice(0, MAX_LANGUAGE_SERVER_LOG_MESSAGE_LENGTH - 1)}…`;
}

function referenceSelectorSupport(
  options: unknown,
  languageId: string,
): "supported" | "unsupported" | "unknown" {
  if (options === undefined) return "supported";
  if (!isRecord(options)) return "unknown";
  const selectors = options.documentSelector;
  if (selectors === undefined || selectors === null) return "supported";
  if (!Array.isArray(selectors)) return "unknown";
  let unknown = false;
  for (const selector of selectors) {
    if (!isRecord(selector)) {
      unknown = true;
      continue;
    }
    if (
      (typeof selector.language === "string" && selector.language !== languageId) ||
      (typeof selector.scheme === "string" && selector.scheme !== "file")
    )
      continue;
    if (
      (selector.language !== undefined && typeof selector.language !== "string") ||
      (selector.scheme !== undefined && typeof selector.scheme !== "string") ||
      selector.pattern !== undefined ||
      Object.keys(selector).some((key) => !["language", "scheme", "pattern"].includes(key))
    ) {
      unknown = true;
      continue;
    }
    return "supported";
  }
  return unknown ? "unknown" : "unsupported";
}
