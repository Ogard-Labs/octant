import { Schema } from "effect";
import {
  NonEmptyTrimmedString,
  NonNegativeInt,
  PositiveInt,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";
import { CorrelationId, UtcTimestamp } from "./events";
import { ProjectId } from "./projects";
import { ToolActionAuthority, ToolActionId } from "./toolActions";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
export const MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS = 1_536 * 1024;
/**
 * How many pages one browsing context may hold open at once.
 *
 * The ceiling is a property of the host, not a preference of whoever opened the
 * context, so every context is created with it and the number of pages actually
 * open is the person's to decide. Tabs of a context share its session and its
 * origin approval; opening one is a user action and reaches the page through
 * the same navigation admission as the first.
 */
export const MAX_BROWSER_TABS_PER_CONTEXT = 8;

/**
 * The entry that stands for every http and https site. In a context's
 * `allowedOrigins` it is a Private page, which needs no site approval at any
 * level and may navigate across origins; the host admits it alone and never
 * beside a stored profile. As the
 * `origin` of a remembered profile site it is the person's "Allow all sites
 * in this profile" answer. `*` is not an origin a URL can have, so it never
 * collides with a real site.
 */
export const ANY_BROWSER_ORIGIN = "*";
/** How many contexts one thread inspect may name. Stopping windows can pile up. */
export const MAX_BROWSER_THREAD_CONTEXTS = 8;

/**
 * Bounds for the diagnostic observations a page yields. A page can log without
 * limit and a broken subresource can fail on every request, so both the number
 * of entries and the length of each one are capped the way every other
 * browser-observation field is: evidence the agent can act on, not a transcript
 * of everything the page did.
 */
export const MAX_BROWSER_DIAGNOSTIC_ENTRIES = 32;
export const MAX_BROWSER_DIAGNOSTIC_TEXT_CHARACTERS = 2_048;

export const BrowserContextId = brandedUuid("BrowserContextId");
export type BrowserContextId = typeof BrowserContextId.Type;
export const BrowserCaptureId = brandedUuid("BrowserCaptureId");
export type BrowserCaptureId = typeof BrowserCaptureId.Type;
export const BrowserThreadId = brandedUuid("BrowserThreadId");
export type BrowserThreadId = typeof BrowserThreadId.Type;

/**
 * `existing-profile` was a mode that would have opened the person's everyday
 * browser profile. It is retired: the schema no longer decodes it, so no caller
 * can ask for it. Reading cookies out of another browser is a separate, explicit
 * import into an Octant profile, never a mode a page opens in.
 */
export const BrowserProfileMode = Schema.Literal("isolated");
export type BrowserProfileMode = typeof BrowserProfileMode.Type;

/**
 * The store a Browser page keeps its cookies and site data in.
 *
 * Private is in memory and belongs to one browsing context. A Project profile
 * is on disk and shared by every page of one folder or checkout Project. The
 * Personal profile is on disk and shared by every page that chooses it. Chat
 * has no Browser, so no profile names a memory Project.
 */
export const BrowserAccountProfileId = Schema.String.pipe(
  Schema.check(Schema.isGUID()),
  Schema.brand("BrowserAccountProfileId"),
);
export type BrowserAccountProfileId = typeof BrowserAccountProfileId.Type;
export const AccountBrowserProfile = Schema.Struct({
  kind: Schema.Literal("account"),
  profileId: BrowserAccountProfileId,
});
export type AccountBrowserProfile = typeof AccountBrowserProfile.Type;
export const decodeBrowserAccountProfileId = Schema.decodeUnknownSync(
  BrowserAccountProfileId,
  STRICT_DECODE_OPTIONS,
);

export const BrowserProfile = Schema.Union([
  AccountBrowserProfile,
  Schema.Struct({ kind: Schema.Literal("private") }),
  Schema.Struct({ kind: Schema.Literal("project"), projectId: ProjectId }),
  Schema.Struct({ kind: Schema.Literal("personal") }),
]);
export type BrowserProfile = typeof BrowserProfile.Type;

/**
 * Why the host would not put a page in a profile. Each is a value the pane
 * shows in words, never a silent no-op: `profile-not-local` is a paired device,
 * `profile-needs-a-person` is a routine, subagent, or terminal grant, and
 * `profile-unavailable` is a Project that is archived or has its mode off, a
 * host with no desktop Browser, or a store that is locked.
 */
export const BrowserProfileRefusalReason = Schema.Literals([
  "profile-not-local",
  "profile-needs-a-person",
  "profile-unavailable",
]);
export type BrowserProfileRefusalReason = typeof BrowserProfileRefusalReason.Type;

export const BrowserContextPolicy = Schema.Struct({
  profileMode: BrowserProfileMode,
  /**
   * Where the page keeps its site data. Absent means Private, so a policy
   * written before profiles existed keeps its isolated, ephemeral context.
   */
  profile: Schema.optional(BrowserProfile),
  allowedOrigins: Schema.Array(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(2048))),
  credentialFieldProtection: Schema.Boolean,
  maxConcurrentTabs: Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(16)),
  /** Idle interval after activation; authorized work renews it, passive previews do not. */
  sessionTimeoutMs: Schema.Int.check(
    Schema.isGreaterThan(0),
    Schema.isLessThanOrEqualTo(3_600_000),
  ),
  /**
   * Accept this context's own localhost certificate. A dev server on
   * HTTPS presents a self-signed localhost certificate, and the design allows
   * the isolated tab opened for it to accept that one certificate. The host
   * refuses the flag unless every allowed origin is a loopback HTTPS origin, so
   * acceptance can never reach beyond the single local server this context was
   * created for, and Octant still installs no trust root.
   */
  acceptsLocalCertificate: Schema.optional(Schema.Boolean),
});
export type BrowserContextPolicy = typeof BrowserContextPolicy.Type;

export const BrowserContextState = Schema.Literals([
  "creating",
  "active",
  "stopping",
  "stopped",
  "expired",
  "failed",
]);
export type BrowserContextState = typeof BrowserContextState.Type;

export const BrowserPresentationKind = Schema.Literals(["native-live", "headless"]);
export type BrowserPresentationKind = typeof BrowserPresentationKind.Type;

export const BrowserContextRecord = Schema.Struct({
  contextId: BrowserContextId,
  threadId: BrowserThreadId,
  actionId: ToolActionId,
  correlationId: CorrelationId,
  authority: ToolActionAuthority,
  policy: BrowserContextPolicy,
  presentation: Schema.optional(BrowserPresentationKind),
  state: BrowserContextState,
  createdAt: UtcTimestamp,
  stoppedAt: Schema.optional(UtcTimestamp),
  stopReason: Schema.optional(
    Schema.Literals(["user-requested", "timeout", "authority-revoked", "shutdown", "error"]),
  ),
});
export type BrowserContextRecord = typeof BrowserContextRecord.Type;

export const BrowserActionKind = Schema.Literals([
  "navigate",
  "click",
  "type",
  "press",
  "scroll",
  "screenshot",
  "extract-text",
  "wait",
  "close-tab",
  "observe-diagnostics",
  "snapshot",
  "hover",
  "select",
  "drag",
  "upload",
  "tab-list",
  "tab-open",
  "tab-select",
  "tab-close",
  "resize",
  "audit",
  "record-start",
  "record-stop",
  "page-tools",
  "page-tool-call",
  "dialog",
]);
export type BrowserActionKind = typeof BrowserActionKind.Type;

export const BrowserMouseButton = Schema.Literals(["left", "right", "middle"]);
export type BrowserMouseButton = typeof BrowserMouseButton.Type;

export const BrowserPixelPoint = Schema.Struct({
  x: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 8192 })),
  y: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 8192 })),
});
export type BrowserPixelPoint = typeof BrowserPixelPoint.Type;

export const BrowserViewportPoint = Schema.Struct({
  x: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  y: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
});
export type BrowserViewportPoint = typeof BrowserViewportPoint.Type;

export const BrowserViewportSize = Schema.Struct({
  width: Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(8192)),
  height: Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(8192)),
});
export type BrowserViewportSize = typeof BrowserViewportSize.Type;

/**
 * A reference to one element of the page's latest snapshot. The host keeps
 * what each reference names and resolves it itself, so a caller can neither
 * point a reference at an element the snapshot did not list nor reuse one after
 * the page has changed under it.
 */
export const BrowserElementRef = Schema.String.check(Schema.isPattern(/^e[1-9][0-9]{0,3}$/));
export type BrowserElementRef = typeof BrowserElementRef.Type;

/**
 * What an action may bring back beyond the page's address, title, and what
 * changed. Each costs the model tokens, so an action returns none of them
 * unless the call asks.
 */
export const BrowserObservationPart = Schema.Literals(["text", "screenshot", "snapshot"]);
export type BrowserObservationPart = typeof BrowserObservationPart.Type;

/** One tab of a browsing context, named for the agent as `t1`, `t2`, ... */
export const BrowserTabId = Schema.String.check(Schema.isPattern(/^t[1-9][0-9]{0,3}$/));
export type BrowserTabId = typeof BrowserTabId.Type;

/**
 * How many files one upload may send unless the person chose another count in
 * Settings (`browserUploadFileCountLimit`). A recurring manifest keeps this
 * bound whatever the setting says.
 */
export const MAX_BROWSER_UPLOAD_FILES = 5;
/**
 * The most files per upload a person may choose. It is fixed because every
 * file is copied to a private folder before the page gets it, and a context
 * keeps the copies of its last uploads until it closes.
 */
export const MAX_BROWSER_UPLOAD_FILE_COUNT_LIMIT = 50;
/**
 * The largest file an upload or an agent's download may carry unless the
 * person chose another limit in Settings (`browserTransferFileLimitMegabytes`).
 * A recurring manifest keeps this bound whatever the setting says.
 */
export const DEFAULT_BROWSER_TRANSFER_FILE_LIMIT_MEGABYTES = 25;
export const MAX_BROWSER_UPLOAD_FILE_BYTES =
  DEFAULT_BROWSER_TRANSFER_FILE_LIMIT_MEGABYTES * 1024 * 1024;
/**
 * The largest per-file limit a person may choose. It is fixed because a save
 * reads the whole held file into memory to digest it, and journaled receipts
 * bound their size by it.
 */
export const MAX_BROWSER_TRANSFER_FILE_LIMIT_MEGABYTES = 1024;

/**
 * How many downloads one browsing context holds at once, the oldest discarded
 * first, unless the person chose another limit in Settings
 * (`browserHeldDownloadLimit`).
 */
export const MAX_BROWSER_HELD_DOWNLOADS = 5;
/** The most held downloads a person may choose; each is a file on the host's disk. */
export const MAX_BROWSER_HELD_DOWNLOAD_LIMIT = 50;

/**
 * The default longest wait under Strict, unless Settings says otherwise;
 * outside Strict there is no wait limit.
 *
 * Ten minutes by default under Strict, because a build, a deploy or an upload
 * a page reports on routinely outlasts 30 seconds, while one tool call still
 * fits inside the eleven minutes the Claude runtime allows an app-managed call.
 */
export const MAX_BROWSER_WAIT_MS = 600_000;
/**
 * The most a person may raise the Strict wait limit to in Settings, in
 * minutes. A Claude Code thread still ends an app-managed call at eleven
 * minutes, which the setting's description says.
 */
export const MAX_BROWSER_WAIT_LIMIT_MINUTES_SETTING = 60;
export const DEFAULT_BROWSER_WAIT_LIMIT_MINUTES = MAX_BROWSER_WAIT_MS / 60_000;
/** How long a wait lasts when it names no limit. */
export const DEFAULT_BROWSER_WAIT_MS = 10_000;

/**
 * One thing a `wait` waits for. Text is the page's visible text, not a field's
 * value; an address matches when it contains `contains`; an element is named
 * by a CSS selector the host resolved from a selector or a snapshot ref.
 */
export const BrowserWaitCondition = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("text"),
    text: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1024)),
    present: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("url"),
    contains: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(2048)),
  }),
  Schema.Struct({
    kind: Schema.Literal("load"),
    state: Schema.Literals(["domcontentloaded", "load"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("element"),
    target: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096))),
    ref: Schema.optional(BrowserElementRef),
    state: Schema.Literals(["attached", "detached", "visible", "hidden", "enabled", "disabled"]),
  }),
]);
export type BrowserWaitCondition = typeof BrowserWaitCondition.Type;

export const BrowserWaitFor = Schema.Struct({
  conditions: Schema.Array(BrowserWaitCondition).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(5),
  ),
  match: Schema.Literals(["all", "any"]),
  timeoutMs: Schema.optional(PositiveInt),
});
export type BrowserWaitFor = typeof BrowserWaitFor.Type;

/** The bounds a `resize` keeps the agent's page inside. */
export const BROWSER_RESIZE_BOUNDS = {
  minWidth: 320,
  maxWidth: 3840,
  minHeight: 320,
  maxHeight: 2160,
} as const;

/**
 * The device sizes a `resize` names. Each one fixes a size, a pixel ratio, and
 * a mobile flag; a mobile device also turns touch on unless the call says
 * otherwise. The set is small on purpose: the model picks a name, not numbers.
 */
export const BROWSER_DEVICE_PRESETS = {
  phone: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true },
  "phone-landscape": { width: 844, height: 390, deviceScaleFactor: 3, mobile: true },
  tablet: { width: 820, height: 1180, deviceScaleFactor: 2, mobile: true },
  desktop: { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
} as const;
export type BrowserDevicePreset = keyof typeof BROWSER_DEVICE_PRESETS;

/** `default` returns the page to the color scheme its own browser reports. */
export const BrowserColorScheme = Schema.Literals(["light", "dark", "default"]);
export type BrowserColorScheme = typeof BrowserColorScheme.Type;

/**
 * What the page itself reports after a `resize`, measured in the page rather
 * than assumed from the request, so the answer says what the page now sees.
 */
export const BrowserEmulationReport = Schema.Struct({
  width: Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(8192)),
  height: Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(8192)),
  deviceScaleFactor: Schema.Number.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(8)),
  touch: Schema.Boolean,
  colorScheme: Schema.Literals(["light", "dark"]),
});
export type BrowserEmulationReport = typeof BrowserEmulationReport.Type;

export const MAX_BROWSER_DIALOG_ANSWER_TEXT = 1_024;

/**
 * The agent's answer to the first dialog its action raises. It is stated with
 * the action, before any dialog opens, so a dialog never waits on a model turn.
 * `text` is what an accepted prompt receives.
 */
export const BrowserDialogAnswer = Schema.Struct({
  action: Schema.Literals(["accept", "dismiss"]),
  text: Schema.optional(Schema.String.check(Schema.isMaxLength(MAX_BROWSER_DIALOG_ANSWER_TEXT))),
});
export type BrowserDialogAnswer = typeof BrowserDialogAnswer.Type;

/**
 * How a page's own dialog was answered, and by whom: the agent's stated answer
 * or the fixed rule. Optional so a Browser that predates agent answers still
 * decodes; absent means the rule.
 */
export const BrowserDialogReport = Schema.Struct({
  type: Schema.Literals(["alert", "confirm", "prompt", "beforeunload"]),
  message: Schema.String.check(Schema.isMaxLength(512)),
  answer: Schema.Literals(["accepted", "dismissed"]),
  answeredBy: Schema.optional(Schema.Literals(["agent", "rule"])),
  /** The agent's prompt text was not typed because the prompt asked for a credential. */
  textWithheld: Schema.optional(Schema.Literal("credential-protected")),
});
export type BrowserDialogReport = typeof BrowserDialogReport.Type;

/**
 * A download a page started while the agent drove it, as the action's answer
 * reports it. A held download is in a private folder of the host, not in the
 * workspace; the agent saves it with `download-save` naming `downloadId`, and
 * the person is asked then. A refused one was cancelled and holds nothing.
 */
const DownloadHttpsOrigin = Schema.String.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        url.origin === value &&
        url.username === "" &&
        url.password === ""
      );
    } catch {
      return false;
    }
  }),
);
/** Host-observed complete redirect chain, reduced to HTTPS origins only. */
export const BrowserDownloadSource = Schema.Struct({
  kind: Schema.Literal("https-origin-chain"),
  origins: Schema.Array(DownloadHttpsOrigin).check(Schema.isMinLength(1), Schema.isMaxLength(32)),
});
export type BrowserDownloadSource = typeof BrowserDownloadSource.Type;

export const BrowserDownloadReport = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("held"),
    downloadId: Schema.String.check(Schema.isPattern(/^d[1-9][0-9]{0,5}$/)),
    name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
    sizeBytes: NonNegativeInt,
    /** Sniffed from the file's first bytes, never from the page's header. */
    mediaType: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
    source: Schema.optional(BrowserDownloadSource),
  }),
  Schema.Struct({
    state: Schema.Literal("refused"),
    name: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256)),
    reason: Schema.Literals(["too-large", "unfinished", "failed"]),
  }),
]);
export type BrowserDownloadReport = typeof BrowserDownloadReport.Type;

/** The longest page outline an observation carries, in characters. */
export const MAX_BROWSER_SNAPSHOT_OUTLINE_CHARACTERS = 32 * 1024;

/**
 * Bounds for a page audit's answer. A page can fail one rule on every element
 * it has, so findings are capped per rule and in total, and the counts say
 * how many there were: evidence the agent can act on, not a listing of the page.
 */
export const MAX_BROWSER_AUDIT_FINDINGS = 25;
export const MAX_BROWSER_AUDIT_FINDINGS_PER_RULE = 10;
export const MAX_BROWSER_AUDIT_LARGEST_RESOURCES = 5;

/** Which audit an `audit` reads: the page's accessibility, or its loading and responsiveness. */
export const BrowserAuditKind = Schema.Literals(["accessibility", "performance"]);
export type BrowserAuditKind = typeof BrowserAuditKind.Type;

/** The accessibility checks an audit runs; each is described in the Browser spec. */
export const BrowserAccessibilityRule = Schema.Literals([
  "image-alt",
  "button-name",
  "link-name",
  "field-name",
  "document-title",
  "document-lang",
  "heading-order",
  "duplicate-id-aria",
  "color-contrast",
  "focusable-hidden",
  "target-size",
]);
export type BrowserAccessibilityRule = typeof BrowserAccessibilityRule.Type;

const auditText = (maximum: number) =>
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(maximum));
const auditCount = NonNegativeInt;

/**
 * One accessibility problem on the page. `ref` names the element when the
 * latest snapshot gave it one; otherwise `selector` does. The message is the
 * host's own words; `name` and `text` are what the snapshot would show.
 */
export const BrowserAccessibilityFinding = Schema.Struct({
  rule: BrowserAccessibilityRule,
  severity: Schema.Literals(["serious", "moderate"]),
  message: auditText(300),
  ref: Schema.optional(BrowserElementRef),
  selector: Schema.optional(auditText(256)),
  role: Schema.optional(auditText(64)),
  name: Schema.optional(auditText(120)),
  text: Schema.optional(auditText(80)),
});
export type BrowserAccessibilityFinding = typeof BrowserAccessibilityFinding.Type;

export const BrowserAccessibilityAudit = Schema.Struct({
  kind: Schema.Literal("accessibility"),
  findings: Schema.Array(BrowserAccessibilityFinding).check(
    Schema.isMaxLength(MAX_BROWSER_AUDIT_FINDINGS),
  ),
  /** How many each rule found, listed or not. A rule that found nothing is absent. */
  found: Schema.Array(
    Schema.Struct({
      rule: BrowserAccessibilityRule,
      count: PositiveInt,
    }),
  ).check(Schema.isMaxLength(BrowserAccessibilityRule.literals.length)),
  /** The rules that did not run on this page, and why. */
  notRun: Schema.Array(
    Schema.Struct({ rule: BrowserAccessibilityRule, reason: auditText(300) }),
  ).check(Schema.isMaxLength(BrowserAccessibilityRule.literals.length)),
  /** Text whose contrast was not judged: over an image, a gradient, or a layered element. */
  contrastNotMeasured: auditCount,
  /** Frames on the page; an audit reads the top document and its open shadow roots only. */
  framesNotAudited: auditCount,
  /** More findings than were listed, or a page larger than one audit reads. */
  truncated: Schema.Boolean,
});
export type BrowserAccessibilityAudit = typeof BrowserAccessibilityAudit.Type;

/** The web vitals boundaries a measured value falls between. */
export const BrowserAuditRating = Schema.Literals(["good", "needs-improvement", "poor"]);
export type BrowserAuditRating = typeof BrowserAuditRating.Type;

export const BrowserPerformanceMetricName = Schema.Literals(["ttfb", "fcp", "lcp", "cls", "tbt"]);
export type BrowserPerformanceMetricName = typeof BrowserPerformanceMetricName.Type;

export const BrowserResourceType = Schema.Literals([
  "document",
  "script",
  "stylesheet",
  "image",
  "font",
  "fetch",
  "media",
  "other",
]);
export type BrowserResourceType = typeof BrowserResourceType.Type;

export const BrowserPerformanceAudit = Schema.Struct({
  kind: Schema.Literal("performance"),
  /**
   * How long ago this document began loading. Every timing is the browser's
   * own record of that load; a fresh load needs a navigation first.
   */
  documentAgeMs: auditCount,
  navigationType: Schema.optional(
    Schema.Literals(["navigate", "reload", "back_forward", "prerender"]),
  ),
  domContentLoadedMs: Schema.optional(auditCount),
  loadMs: Schema.optional(auditCount),
  vitals: Schema.Array(
    Schema.Struct({
      metric: BrowserPerformanceMetricName,
      /** Milliseconds, except `cls`, which is a unitless score. */
      value: Schema.Number.check(Schema.isGreaterThanOrEqualTo(0)),
      rating: BrowserAuditRating,
    }),
  ).check(Schema.isMaxLength(BrowserPerformanceMetricName.literals.length)),
  /** The element the largest contentful paint drew. */
  lcpElement: Schema.optional(
    Schema.Struct({
      ref: Schema.optional(BrowserElementRef),
      selector: Schema.optional(auditText(256)),
      url: Schema.optional(auditText(1024)),
    }),
  ),
  longTasks: Schema.optional(
    Schema.Struct({ count: auditCount, totalMs: auditCount, longestMs: auditCount }),
  ),
  requests: Schema.Struct({
    count: auditCount,
    transferBytes: auditCount,
    byType: Schema.Array(
      Schema.Struct({
        type: BrowserResourceType,
        count: auditCount,
        transferBytes: auditCount,
      }),
    ).check(Schema.isMaxLength(BrowserResourceType.literals.length)),
    /** The browser keeps a bounded list of requests; more may have loaded. */
    listFull: Schema.optional(Schema.Boolean),
  }),
  largestResources: Schema.Array(
    Schema.Struct({
      url: auditText(1024),
      type: BrowserResourceType,
      transferBytes: auditCount,
    }),
  ).check(Schema.isMaxLength(MAX_BROWSER_AUDIT_LARGEST_RESOURCES)),
  /** What the page holds now, from the browser's own counters. */
  page: Schema.optional(
    Schema.Struct({
      domNodes: Schema.optional(auditCount),
      jsHeapUsedBytes: Schema.optional(auditCount),
      jsEventListeners: Schema.optional(auditCount),
    }),
  ),
  /** What this audit could not measure, and why. */
  notMeasured: Schema.Array(Schema.Struct({ metric: auditText(32), reason: auditText(300) })).check(
    Schema.isMaxLength(12),
  ),
});
export type BrowserPerformanceAudit = typeof BrowserPerformanceAudit.Type;

export const BrowserPageAudit = Schema.Union([BrowserAccessibilityAudit, BrowserPerformanceAudit]);
export type BrowserPageAudit = typeof BrowserPageAudit.Type;

/**
 * The bounds on the tools one page may declare for agents. A declaration is
 * outside content the page wrote, so every part of it is clipped before it
 * reaches the server's answer: the counts and lengths below are the whole of
 * what an agent ever reads of it.
 */
export const MAX_BROWSER_PAGE_TOOLS = 16;
export const MAX_BROWSER_PAGE_TOOL_DESCRIPTION_CHARACTERS = 1024;
export const MAX_BROWSER_PAGE_TOOL_PARAMETERS = 24;
export const MAX_BROWSER_PAGE_TOOL_PARAMETER_DESCRIPTION_CHARACTERS = 256;
export const MAX_BROWSER_PAGE_TOOL_CHOICES = 32;
export const MAX_BROWSER_PAGE_TOOL_ARGUMENT_CHARACTERS = 4096;

/** A declared tool's or parameter's name: what the page wrote, if it is a plain identifier. */
export const BrowserPageToolName = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]{1,64}$/));
export type BrowserPageToolName = typeof BrowserPageToolName.Type;

/** One parameter of a declared tool, read from one named control of its form. */
export const BrowserPageToolParameter = Schema.Struct({
  name: BrowserPageToolName,
  type: Schema.Literals(["text", "number", "boolean", "choice"]),
  required: Schema.Boolean,
  description: Schema.optional(
    Schema.String.check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_BROWSER_PAGE_TOOL_PARAMETER_DESCRIPTION_CHARACTERS),
    ),
  ),
  /** For a `choice`: the values the page offers. */
  choices: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMaxLength(128))).check(
      Schema.isMaxLength(MAX_BROWSER_PAGE_TOOL_CHOICES),
    ),
  ),
});
export type BrowserPageToolParameter = typeof BrowserPageToolParameter.Type;

/**
 * One tool a page declares for agents: a `<form>` carrying `toolname` and
 * `tooldescription` (the declarative form of the WebMCP proposal). `autosubmit`
 * is the form's `toolautosubmit`: without it the page asks the person to review
 * and submit the filled form themselves.
 */
export const BrowserPageDeclaredTool = Schema.Struct({
  name: BrowserPageToolName,
  description: Schema.String.check(
    Schema.isMaxLength(MAX_BROWSER_PAGE_TOOL_DESCRIPTION_CHARACTERS),
  ),
  autosubmit: Schema.Boolean,
  parameters: Schema.Array(BrowserPageToolParameter).check(
    Schema.isMaxLength(MAX_BROWSER_PAGE_TOOL_PARAMETERS),
  ),
});
export type BrowserPageDeclaredTool = typeof BrowserPageDeclaredTool.Type;

/**
 * What a `page-tools` read found. `truncated` says the page declared more than
 * the bounds keep; `withheld` counts declared forms that hold a credential
 * field, which are never listed or called.
 */
export const BrowserPageDeclaredTools = Schema.Struct({
  tools: Schema.Array(BrowserPageDeclaredTool).check(Schema.isMaxLength(MAX_BROWSER_PAGE_TOOLS)),
  truncated: Schema.Boolean,
  withheld: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1024 })),
});
export type BrowserPageDeclaredTools = typeof BrowserPageDeclaredTools.Type;

/** One call of a declared tool: its name and the value for each named parameter. */
export const BrowserPageToolCall = Schema.Struct({
  name: BrowserPageToolName,
  arguments: Schema.Record(
    BrowserPageToolName,
    Schema.Union([
      Schema.String.check(Schema.isMaxLength(MAX_BROWSER_PAGE_TOOL_ARGUMENT_CHARACTERS)),
      Schema.Number,
      Schema.Boolean,
    ]),
  ),
});
export type BrowserPageToolCall = typeof BrowserPageToolCall.Type;

/**
 * How a declared tool's call ended in the page: its form was submitted, or
 * filled and left for the person to submit because it does not auto-submit.
 */
export const BrowserPageToolCallOutcome = Schema.Struct({
  name: BrowserPageToolName,
  outcome: Schema.Literals(["submitted", "filled-for-person"]),
});
export type BrowserPageToolCallOutcome = typeof BrowserPageToolCallOutcome.Type;

export const BrowserActionRequest = Schema.Struct({
  actionId: ToolActionId,
  contextId: BrowserContextId,
  correlationId: CorrelationId,
  authority: ToolActionAuthority,
  kind: BrowserActionKind,
  target: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096))),
  /** An element of the latest snapshot, in place of a CSS selector `target`. */
  ref: Schema.optional(BrowserElementRef),
  /** Where a `drag` drops: a CSS selector, or a ref of the latest snapshot. */
  destination: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096))),
  destinationRef: Schema.optional(BrowserElementRef),
  /**
   * The files an `upload` sends, relative to the thread's workspace. They are
   * named here for the record only: the host resolves them itself, and a
   * caller cannot hand a runtime a path.
   */
  files: Schema.optional(
    Schema.Array(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_BROWSER_UPLOAD_FILE_COUNT_LIMIT),
    ),
  ),
  /** The tab a `tab-select` or `tab-close` names. */
  tabId: Schema.optional(BrowserTabId),
  /** What a `wait` waits for, beyond a bare `target`. */
  waitFor: Schema.optional(BrowserWaitFor),
  /** The size a `resize` sets; absent, the page returns to its own size. */
  viewport: Schema.optional(BrowserViewportSize),
  /**
   * With a `viewport`, the pixel ratio and mobile flag of the device it stands
   * for; absent, 1 and false. Without a `viewport` they are not allowed.
   */
  deviceScaleFactor: Schema.optional(
    Schema.Number.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(4)),
  ),
  mobile: Schema.optional(Schema.Boolean),
  /** Touch on or off for the page; absent, the page keeps what it has. */
  touch: Schema.optional(Schema.Boolean),
  /** The color scheme the page prefers; absent, the page keeps what it has. */
  colorScheme: Schema.optional(BrowserColorScheme),
  /** For a diagnostics read: only entries after this cursor. Absent, all kept entries. */
  diagnosticsSince: Schema.optional(NonNegativeInt),
  /** For a diagnostics read: include console warnings. */
  diagnosticsWarnings: Schema.optional(Schema.Boolean),
  /** Which audit an `audit` action reads. */
  auditKind: Schema.optional(BrowserAuditKind),
  /** The answer for the first dialog this action raises; absent, the fixed rule. */
  dialog: Schema.optional(BrowserDialogAnswer),
  /** The declared tool a `page-tool-call` calls, and its arguments. */
  pageTool: Schema.optional(BrowserPageToolCall),
  /** For `click`: which mouse button and click count to dispatch. */
  button: Schema.optional(BrowserMouseButton),
  clickCount: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))),
  /** For `click`: CSS pixel viewport coordinates when no ref/selector is named. */
  pixelPoint: Schema.optional(BrowserPixelPoint),
  /** For `type`: whether to clear the field before typing (default true). */
  clear: Schema.optional(Schema.Boolean),
  /** For `select`: multiple option values or labels on a multi-select list. */
  values: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(64),
    ),
  ),
  value: Schema.optional(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(65_536))),
  point: Schema.optional(BrowserViewportPoint),
  deltaX: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: -2000, maximum: 2000 }))),
  deltaY: Schema.optional(Schema.Number.check(Schema.isBetween({ minimum: -2000, maximum: 2000 }))),
  expectedObservationRevision: Schema.optional(NonNegativeInt),
  /** Parts of the page to bring back after the action, besides what changed. */
  include: Schema.optional(Schema.Array(BrowserObservationPart).check(Schema.isMaxLength(3))),
});
export type BrowserActionRequest = typeof BrowserActionRequest.Type;

/**
 * Where an entry sits in the context's diagnostics, counted from 1. A read
 * names the last one it saw as `since` and gets only what came after, so two
 * readers never clear each other's entries.
 */
const DiagnosticSeq = Schema.optional(PositiveInt);

/** One error or warning the page's own console reported, bounded like every other read. */
export const BrowserConsoleError = Schema.Struct({
  text: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_BROWSER_DIAGNOSTIC_TEXT_CHARACTERS),
  ),
  /** The page's URL when the error was logged, so a navigation is not misread. */
  url: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096))),
  seq: DiagnosticSeq,
});
export type BrowserConsoleError = typeof BrowserConsoleError.Type;

/**
 * One request the page made and did not complete.
 *
 * The method and the failure are the actionable part; the URL is capped to the
 * same length as a navigation target because a page can put anything in a path.
 */
export const BrowserFailedRequest = Schema.Struct({
  url: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096)),
  method: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(16))),
  failure: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_BROWSER_DIAGNOSTIC_TEXT_CHARACTERS),
  ),
  seq: DiagnosticSeq,
});
export type BrowserFailedRequest = typeof BrowserFailedRequest.Type;

/**
 * One request that completed with a 4xx or 5xx status. The address, method,
 * and status only: no body and no header is ever read or kept.
 */
export const BrowserHttpError = Schema.Struct({
  url: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096)),
  method: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(16))),
  status: Schema.Int.check(Schema.isBetween({ minimum: 400, maximum: 599 })),
  seq: DiagnosticSeq,
});
export type BrowserHttpError = typeof BrowserHttpError.Type;

/**
 * What happened to a screenshot the host was asked to keep as a thread capture.
 * Keeping is best effort: the screenshot itself succeeds either way, and a
 * capture that was not kept says why so the refusal is observable instead of
 * a picture that quietly never appears.
 */
export const BrowserCaptureNotKeptReason = Schema.Literals([
  "too-large",
  "not-an-image",
  "no-page-origin",
  "no-picture",
  "unavailable",
  "handed-to-person",
  /** An agent's recording asked for while the person records the page. */
  "person-recording",
  /** An agent's recording the person's own Record stopped and replaced. */
  "person-started-recording",
]);
export type BrowserCaptureNotKeptReason = typeof BrowserCaptureNotKeptReason.Type;

/**
 * The bounds of one Browser recording: a WebM video of the page while one call
 * it asked to record runs. Frames are taken at the page's own size, at most
 * `browserRecordingFrameRate` a second (a host setting, 30 or 60), and the
 * video stops taking frames when its encoded bytes would pass the person's
 * `browserRecordingSizeLimitMegabytes` (a host setting, 50, 100 or 200 MiB).
 * Length is bounded by size alone: there is no duration, frame-count or edge
 * bound.
 */
export const BrowserRecordingFrameRate = Schema.Literals([30, 60]);
export type BrowserRecordingFrameRate = typeof BrowserRecordingFrameRate.Type;
export const DEFAULT_BROWSER_RECORDING_FRAME_RATE: BrowserRecordingFrameRate = 30;
export const BrowserRecordingSizeLimitMegabytes = Schema.Literals([50, 100, 200]);
export type BrowserRecordingSizeLimitMegabytes = typeof BrowserRecordingSizeLimitMegabytes.Type;
export const DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES: BrowserRecordingSizeLimitMegabytes = 50;
/**
 * The largest recording the setting allows, which every store, route and
 * reader of a kept recording admits. A recording travels as one base64
 * string, and 200 MiB is about 280 million characters, inside the largest
 * string the Browser's JavaScript engine holds (about 536 million).
 */
export const MAX_BROWSER_RECORDING_BYTES = 200 * 1024 * 1024;

/**
 * Why a recording stopped taking frames before the call it covered ended. A
 * new recording ends early at `size-limit`, `viewport-changed`, `tab-changed`,
 * a hand-off of the page to the person (`sign-in`, `taken-over`), the end of
 * the agent's turn (`turn-ended`), a video encoder that failed part way
 * (`encoder-failed`), or, under Strict, the recorded tab starting to load a
 * page the thread's approval does not cover (`unapproved-page`). The duration and frame-count reasons stay so recordings
 * kept under the earlier bounds still read.
 */
export const BrowserRecordingTruncation = Schema.Literals([
  "duration-limit",
  "frame-limit",
  "size-limit",
  "viewport-changed",
  "tab-changed",
  "sign-in",
  "taken-over",
  "turn-ended",
  "encoder-failed",
  "unapproved-page",
]);
export type BrowserRecordingTruncation = typeof BrowserRecordingTruncation.Type;

/**
 * Why a running recording ended, as the page's state says it: one of the
 * truncations, after which its stop keeps what was recorded, or
 * `browser-exited`, the Browser that held the page stopped or crashed (the
 * desktop app's Browser also stops when the server restarts), after which
 * nothing of it is kept.
 */
export const BrowserRecordingEnding = Schema.Union([
  BrowserRecordingTruncation,
  Schema.Literal("browser-exited"),
]);
export type BrowserRecordingEnding = typeof BrowserRecordingEnding.Type;

/** What a kept recording holds, as the capture and the tool result report it. */
export const BrowserRecordingFacts = Schema.Struct({
  frames: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  durationMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  truncated: Schema.optional(BrowserRecordingTruncation),
});
export type BrowserRecordingFacts = typeof BrowserRecordingFacts.Type;

export const BrowserCaptureOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("kept"),
    captureId: BrowserCaptureId,
    /** Present when the capture is a recording rather than a screenshot. */
    recording: Schema.optional(BrowserRecordingFacts),
  }),
  Schema.Struct({
    status: Schema.Literal("not-kept"),
    reason: BrowserCaptureNotKeptReason,
  }),
]);
export type BrowserCaptureOutcome = typeof BrowserCaptureOutcome.Type;

/**
 * A page's declared icon as the host fetched it: one bounded image held in
 * memory for the person's tab strip. The host reads at most 64 KB, which is
 * under 90,000 characters as base64, and accepts only the image types a tab can
 * show. It never reaches an agent's tool result.
 */
export const MAX_BROWSER_FAVICON_DATA_URL_CHARACTERS = 90_000;
export const BrowserFaviconDataUrl = Schema.String.check(
  Schema.isMaxLength(MAX_BROWSER_FAVICON_DATA_URL_CHARACTERS),
  Schema.isPattern(
    /^data:image\/(?:png|x-icon|vnd\.microsoft\.icon|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/,
  ),
);

/**
 * Person-facing surfaces take a stricter icon than the observation does:
 * raster types only, since a page's SVG markup does not belong in a window's
 * tab strip or a Recent row. Same byte bound as the shared favicon shape.
 */
export const BrowserSurfaceFaviconDataUrl = Schema.String.check(
  Schema.isMaxLength(MAX_BROWSER_FAVICON_DATA_URL_CHARACTERS),
  Schema.isPattern(
    /^data:image\/(?:png|x-icon|vnd\.microsoft\.icon|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/,
  ),
);
export type BrowserSurfaceFaviconDataUrl = typeof BrowserSurfaceFaviconDataUrl.Type;
export const isBrowserSurfaceFaviconDataUrl = Schema.is(BrowserSurfaceFaviconDataUrl);

export const BrowserObservation = Schema.Struct({
  contextId: BrowserContextId,
  actionId: ToolActionId,
  correlationId: CorrelationId,
  authority: ToolActionAuthority,
  url: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096))),
  title: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1024))),
  contentHash: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128))),
  extractedText: Schema.optional(Schema.String.check(Schema.isMaxLength(65_536))),
  /**
   * One short line on what the action changed: the address, the title, the
   * page's content, or nothing. It is how an agent learns the result without
   * reading the whole page again.
   */
  change: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1024))),
  /**
   * The page outline a `snapshot` action read: one line per element, with a
   * reference on each one an action can name. A credential field is listed as
   * protected and never carries a value.
   */
  snapshot: Schema.optional(
    Schema.String.check(Schema.isMaxLength(MAX_BROWSER_SNAPSHOT_OUTLINE_CHARACTERS)),
  ),
  /**
   * What the page reported while the agent was driving it. Only the
   * `observe-diagnostics` action fills these: an agent that wants to know why a
   * page misbehaved asks for it, and every other action's payload stays the
   * shape it already had.
   */
  consoleErrors: Schema.optional(
    Schema.Array(BrowserConsoleError).check(Schema.isMaxLength(MAX_BROWSER_DIAGNOSTIC_ENTRIES)),
  ),
  failedRequests: Schema.optional(
    Schema.Array(BrowserFailedRequest).check(Schema.isMaxLength(MAX_BROWSER_DIAGNOSTIC_ENTRIES)),
  ),
  /** Console warnings, only when the diagnostics read asks for them. */
  consoleWarnings: Schema.optional(
    Schema.Array(BrowserConsoleError).check(Schema.isMaxLength(MAX_BROWSER_DIAGNOSTIC_ENTRIES)),
  ),
  /** Requests that completed with a 4xx or 5xx status. */
  httpErrors: Schema.optional(
    Schema.Array(BrowserHttpError).check(Schema.isMaxLength(MAX_BROWSER_DIAGNOSTIC_ENTRIES)),
  ),
  /** The last entry this read covers; the next read passes it as `since`. */
  diagnosticsCursor: Schema.optional(NonNegativeInt),
  /** Only an `audit` action fills this: what the audit found or measured. */
  audit: Schema.optional(BrowserPageAudit),
  /** Only a `page-tools` read fills this: the tools the page declares, bounded. */
  pageTools: Schema.optional(BrowserPageDeclaredTools),
  /** Only a `page-tool-call` fills this: how the call ended in the page. */
  pageToolCall: Schema.optional(BrowserPageToolCallOutcome),
  screenshotDataUrl: Schema.optional(
    Schema.String.check(
      Schema.isMaxLength(MAX_BROWSER_SCREENSHOT_DATA_URL_CHARACTERS),
      Schema.isPattern(/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+=*$/),
    ),
  ),
  /** Set only by the person's preview read; see the schema. */
  faviconDataUrl: Schema.optional(BrowserFaviconDataUrl),
  viewport: Schema.optional(BrowserViewportSize),
  /** Only a `resize` fills this: what the page reports about its device now. */
  emulation: Schema.optional(BrowserEmulationReport),
  /** The page's own dialogs since the last action, and how each was answered. */
  dialogs: Schema.optional(Schema.Array(BrowserDialogReport).check(Schema.isMaxLength(8))),
  /** Downloads the page started during this action; see the report. */
  downloads: Schema.optional(Schema.Array(BrowserDownloadReport).check(Schema.isMaxLength(16))),
  /** The context's tabs, after a tab action. */
  tabs: Schema.optional(
    Schema.Array(
      Schema.Struct({
        tabId: BrowserTabId,
        url: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(4096))),
        title: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1024))),
        active: Schema.Boolean,
      }),
    ).check(Schema.isMaxLength(16)),
  ),
  /**
   * Present only on an explicit `screenshot` action that the host was asked
   * to keep, and on the `record-stop` that ends an agent's recording.
   */
  capture: Schema.optional(BrowserCaptureOutcome),
  revision: Schema.optional(NonNegativeInt),
  observedAt: UtcTimestamp,
  stale: Schema.Boolean,
});
export type BrowserObservation = typeof BrowserObservation.Type;

export const BrowserAutomationFailure = Schema.Union([
  Schema.Struct({
    category: Schema.Literal("invalid"),
    message: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    category: Schema.Literal("unauthorized"),
    message: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    category: Schema.Literal("unavailable"),
    message: NonEmptyTrimmedString,
    reason: Schema.optional(BrowserProfileRefusalReason),
  }),
  Schema.Struct({
    category: Schema.Literal("policy-denied"),
    message: NonEmptyTrimmedString,
    reason: Schema.optional(
      Schema.Union([BrowserProfileRefusalReason, Schema.Literal("origin-not-approved")]),
    ),
    /**
     * The site a refused move would have reached, as an origin only: never a
     * path, query, or fragment, which can carry what that site was sent. A
     * window words its own notice for the person from this; `message` stays
     * the agent's recovery text.
     */
    refusedOrigin: Schema.optional(NonEmptyTrimmedString),
  }),
  Schema.Struct({
    category: Schema.Literal("context-expired"),
    message: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    category: Schema.Literal("credential-protected"),
    message: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    category: Schema.Literal("interrupted"),
    message: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    category: Schema.Literal("failed"),
    message: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    category: Schema.Literal("stale"),
    message: NonEmptyTrimmedString,
  }),
]);
export type BrowserAutomationFailure = typeof BrowserAutomationFailure.Type;

export const decodeBrowserContextId = Schema.decodeUnknownSync(
  BrowserContextId,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserThreadId = Schema.decodeUnknownSync(
  BrowserThreadId,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserCaptureId = Schema.decodeUnknownSync(
  BrowserCaptureId,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserProfileMode = Schema.decodeUnknownSync(
  BrowserProfileMode,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserProfile = Schema.decodeUnknownSync(BrowserProfile, STRICT_DECODE_OPTIONS);
export const decodeBrowserContextPolicy = Schema.decodeUnknownSync(
  BrowserContextPolicy,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserContextState = Schema.decodeUnknownSync(
  BrowserContextState,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserPresentationKind = Schema.decodeUnknownSync(
  BrowserPresentationKind,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserContextRecord = Schema.decodeUnknownSync(
  BrowserContextRecord,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserActionKind = Schema.decodeUnknownSync(
  BrowserActionKind,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserActionRequest = Schema.decodeUnknownSync(
  BrowserActionRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserWaitFor = Schema.decodeUnknownSync(BrowserWaitFor, STRICT_DECODE_OPTIONS);
export const isBrowserFaviconDataUrl = Schema.is(BrowserFaviconDataUrl);
export const decodeBrowserObservation = Schema.decodeUnknownSync(
  BrowserObservation,
  STRICT_DECODE_OPTIONS,
);
export const decodeBrowserAutomationFailure = Schema.decodeUnknownSync(
  BrowserAutomationFailure,
  STRICT_DECODE_OPTIONS,
);
