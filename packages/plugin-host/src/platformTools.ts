/**
 * Host-side bridge, activation, registration, and built-in platform tool
 * plugins over the public `@octant/plugin-host/ports/platform-tools` port.
 *
 * Every built-in platform tool (`octant_projects`, `octant_environment`,
 * `octant_theme`, `octant_html`, `octant_submit_output`, `octant_send_to_user`,
 * `octant_playbooks`, `octant_workflows`, `octant_propose_plan`, `organize_threads`, `file_threads`)
 * and any third-party platform tool plugin composes its tool definitions and
 * execution strictly through `PlatformToolHostPort`. Window/thread authority,
 * persistence, filesystem confinement, git cloning, secret redaction,
 * confirmation prompts, and journaled conversation delivery remain host-owned.
 */
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  isThreadRoute,
  decodeProviderProposedPlan,
  MAX_THREAD_PLAN_STEPS,
  type ThreadRoute,
  type ProviderToolDefinition,
} from "@octant/contracts";
import { CANVAS_DESIGN_DOCUMENT_MAX_HEIGHT } from "@octant/contracts/canvas";
import {
  decodeThreadFolderColour,
  decodeThreadFolderIcon,
  decodeThreadFolderId,
  MAX_THREAD_FOLDER_PROPOSAL_GROUPS,
  MAX_THREAD_FOLDER_PROPOSAL_THREADS,
  THREAD_FOLDER_COLOURS,
  THREAD_FOLDER_ICON_NAMES,
  type ThreadFolderColour,
  type ThreadFolderIcon,
  type ThreadFolderId,
} from "@octant/contracts/thread-folders";
import {
  PLATFORM_TOOL_CONTRIBUTION_KIND,
  type PlatformConnectorsSuggestChange,
  type PlatformEnvironmentLinkLevel,
  type PlatformEnvironmentPreferencesPatch,
  type PlatformPlanProposalInput,
  type PlatformPlaybookOutcome,
  type PlatformWorkflowsOutcome,
  type PlatformThemeOverrideInput,
  type PlatformThreadFolderProposalGroupInput,
  type PlatformToolHostPort,
  type PlatformToolPluginDefinition,
  type PlatformToolResult,
  type PlatformToolSet,
} from "./ports/platformTools";
import { SELECTED_DOCUMENT_TOOL_NAME } from "./selectedDocumentTool";
export {
  builtinSelectedDocumentToolPlugin,
  SELECTED_DOCUMENT_TOOL_NAME,
} from "./selectedDocumentTool";

export const PROJECTS_TOOL_NAME = "octant_projects" as const;
export const ENVIRONMENT_TOOL_NAME = "octant_environment" as const;
export const THEME_TOOL_NAME = "octant_theme" as const;
export const HTML_VISUAL_TOOL_NAME = "octant_html" as const;
export const SUBMIT_OUTPUT_TOOL_NAME = "octant_submit_output" as const;
export const SEND_TO_USER_TOOL_NAME = "octant_send_to_user" as const;
export const PLAYBOOKS_TOOL_NAME = "octant_playbooks" as const;
export const WORKFLOWS_TOOL_NAME = "octant_workflows" as const;
export const PROPOSE_PLAN_TOOL_NAME = "octant_propose_plan" as const;
export const ORGANIZE_THREADS_TOOL_NAME = "organize_threads" as const;
export const FILE_THREADS_TOOL_NAME = "file_threads" as const;
export const CONNECTORS_TOOL_NAME = "octant_connectors" as const;

export const BUILTIN_PLATFORM_TOOL_NAMES = [
  PROJECTS_TOOL_NAME,
  ENVIRONMENT_TOOL_NAME,
  THEME_TOOL_NAME,
  HTML_VISUAL_TOOL_NAME,
  SUBMIT_OUTPUT_TOOL_NAME,
  SEND_TO_USER_TOOL_NAME,
  PLAYBOOKS_TOOL_NAME,
  WORKFLOWS_TOOL_NAME,
  PROPOSE_PLAN_TOOL_NAME,
  ORGANIZE_THREADS_TOOL_NAME,
  FILE_THREADS_TOOL_NAME,
  CONNECTORS_TOOL_NAME,
  SELECTED_DOCUMENT_TOOL_NAME,
] as const;

const ALL_MODES: ReadonlyArray<ThreadRoute> = [
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
];
/** The most bytes one workflows answer may carry, measured on its whole encoded JSON. */
export const MAX_WORKFLOWS_TOOL_ANSWER_BYTES = 32 * 1024;
const MAX_PLAN_SUMMARY_CHARACTERS = 2_048;
/** What an agent may write in one page, its embedded pictures aside. */
export const MAX_HTML_BYTES = 256 * 1024;
/** An `.html` file may also carry the pictures one visual keeps, as base64. */
export const MAX_HTML_FILE_BYTES = 8 * 1024 * 1024;
const MIN_HTML_WIDTH = 240;
const MAX_HTML_WIDTH = 1_600;
const DEFAULT_HTML_WIDTH = 728;
const MIN_HTML_HEIGHT = 80;
/** The tallest page a preview measures, so its `contentHeight` is always accepted. */
const MAX_HTML_HEIGHT = 20_000;
const MAX_SEND_TO_USER_BYTES = 32 * 1024;
const MAX_SUBMIT_OUTPUT_BYTES = 128 * 1024;

const textEncoder = new TextEncoder();

export const PROJECTS_TOOL_DEFINITION: ProviderToolDefinition = {
  name: PROJECTS_TOOL_NAME,
  description:
    "List, read, create, update, archive/delete, or clone Octant Projects. list and read are Plan-safe reads; create, update, delete, and clone are refused in Plan and ask only under Strict below Full access. Call operation help for usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["help", "list", "read", "create", "update", "delete", "clone"],
      },
      projectId: { type: "string" },
      title: { type: "string", maxLength: 160 },
      type: {
        type: "string",
        enum: [THREAD_ROUTE.checkout, THREAD_ROUTE.folder, THREAD_ROUTE.text],
      },
      workspaceRoot: { type: "string", maxLength: 1_024 },
      createWorkspaceRootIfMissing: { type: "boolean" },
      archived: { type: "boolean" },
      defaultThreadEnvMode: { type: "string", enum: ["local", "worktree"] },
      force: { type: "boolean" },
      remoteUrl: { type: "string", maxLength: 512 },
      repository: { type: "string", maxLength: 256 },
      destinationPath: { type: "string", maxLength: 1_024 },
      cursor: { type: "integer", minimum: 0 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

export const PROJECTS_READ_ONLY_TOOL_DEFINITION: ProviderToolDefinition = {
  name: PROJECTS_TOOL_NAME,
  description:
    "List or read Octant Projects visible in this window (read-only in this turn). Call operation help for usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["help", "list", "read"],
      },
      projectId: { type: "string" },
      cursor: { type: "integer", minimum: 0 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

export const PROJECTS_READ_ONLY_TOOL_HELP = [
  "list { cursor?, limit? }: list Projects visible in this window (read-only).",
  "read { projectId }: read one Project's workspace root, settings, and actions (read-only).",
].join("\n");

export const PROJECTS_TOOL_HELP = [
  "list { cursor?, limit? }: list Projects visible in this window (Plan-safe).",
  "read { projectId }: read one Project's workspace root, settings, and actions (Plan-safe).",
  "create { title, type?, workspaceRoot?, createWorkspaceRootIfMissing? }: register a Project folder (creates folder if requested). Refused in Plan; asks only under Strict below Full access.",
  "update { projectId, title?, archived?, defaultThreadEnvMode? }: update Project settings (omitted fields stay unchanged). Refused in Plan; asks only under Strict below Full access.",
  "delete { projectId, force? }: archive/remove a Project from Octant (folder on disk stays; force true required when nonempty). Refused in Plan; asks only under Strict below Full access.",
  "clone { repository or remoteUrl, destinationPath }: clone a git repository into a new or empty destinationPath, then register with create. Refused in Plan; asks only under Strict below Full access.",
].join("\n");

export const ENVIRONMENT_READ_ONLY_TOOL_DEFINITION: ProviderToolDefinition = {
  name: ENVIRONMENT_TOOL_NAME,
  description:
    "Read this host's identity, directly linked computers, and environment-wide preferences (read-only in this turn). Call operation help for usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["help", "read"],
      },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

export const ENVIRONMENT_READ_ONLY_TOOL_HELP =
  "read: returns this host's identity, active modes, environment-wide preferences, and directly linked computers (read-only).";

const ENVIRONMENT_PREFERENCE_PROPERTIES = {
  defaultThreadEnvMode: { type: "string", enum: ["local", "worktree"] },
  newWorktreesStartFromOrigin: { type: "boolean" },
  enableProviderUpdateChecks: { type: "boolean" },
  backgroundActivityProfile: {
    type: "string",
    enum: ["balanced", "performance", "battery-saver"],
  },
  sourceControlWritingStyle: {
    type: "object",
    properties: {
      mode: {
        type: "string",
        enum: ["repo_conventions", "conventional_commits", "custom"],
      },
      customInstructions: { type: "string", maxLength: 4_096 },
      followChangeRequestTemplates: { type: "boolean" },
    },
    additionalProperties: false,
  },
} as const;

/** For a host that offers no `link` or `forget`. */
const ENVIRONMENT_PREFERENCES_TOOL_DEFINITION: ProviderToolDefinition = {
  name: ENVIRONMENT_TOOL_NAME,
  description:
    "Read this host's identity, directly linked computers, and environment-wide preferences, or update environment preferences. read is Plan-safe; update-preferences is refused in Plan and asks only under Strict below Full access. Call operation help for usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["help", "read", "update-preferences"],
      },
      ...ENVIRONMENT_PREFERENCE_PROPERTIES,
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

export const ENVIRONMENT_TOOL_DEFINITION: ProviderToolDefinition = {
  name: ENVIRONMENT_TOOL_NAME,
  description:
    "Read host identity, direct links and preferences. Plan allows read and help only. Outside Plan, update-preferences and forget ask only under Strict below Full access. Link always asks the person. Call help for details.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["help", "read", "update-preferences", "link", "forget"],
      },
      ...ENVIRONMENT_PREFERENCE_PROPERTIES,
      memberId: { type: "string", maxLength: 128 },
      address: { type: "string", maxLength: 256 },
      name: { type: "string", maxLength: 256 },
      reason: { type: "string", maxLength: 500 },
      level: {
        type: "string",
        enum: ["plan", "ask-first", "auto-accept-edits", "auto", "full-access"],
      },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

const ENVIRONMENT_LINK_LEVELS: ReadonlyArray<PlatformEnvironmentLinkLevel> = [
  "plan",
  "ask-first",
  "auto-accept-edits",
  "auto",
  "full-access",
];

const ENVIRONMENT_READ_HELP =
  "read: returns this host's identity, active modes, environment-wide preferences, and directly linked computers (Plan-safe).";
const ENVIRONMENT_UPDATE_HELP =
  'update-preferences { defaultThreadEnvMode?, newWorktreesStartFromOrigin?, enableProviderUpdateChecks?, backgroundActivityProfile?, sourceControlWritingStyle? }: updates only the given environment preferences (pass customInstructions: "" to clear). Refused in Plan; asks only under Strict below Full access.';

const ENVIRONMENT_PREFERENCES_TOOL_HELP = [ENVIRONMENT_READ_HELP, ENVIRONMENT_UPDATE_HELP].join(
  "\n",
);

export const ENVIRONMENT_TOOL_HELP = [
  ENVIRONMENT_READ_HELP,
  ENVIRONMENT_UPDATE_HELP,
  "link { name, reason, memberId?, address?, level? }: asks the person, with a card in this thread, to link a computer; name is the person's own words for it, memberId requests a fresh approval of that direct link, address only one the person gave, level a suggestion. Answers pending at once; the person's answer (linked, with the computer and level they chose, declined, cancelled or failed) arrives in this thread later. Refused in Plan.",
  "forget { memberId }: ends this host's direct link to the named computer or removes its earlier membership; no card. Refused in Plan; asks only under Strict below Full access.",
].join("\n");

export const THEME_READ_ONLY_TOOL_DEFINITION: ProviderToolDefinition = {
  name: THEME_TOOL_NAME,
  description:
    "Read Octant's current theme, available built-in themes, and semantic color token roles (read-only in this turn). Call operation help for usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["help", "read"] },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

export const THEME_READ_ONLY_TOOL_HELP =
  "read: returns active theme settings, version, built-in theme IDs, and semantic color role names (read-only).";

export const THEME_TOOL_DEFINITION: ProviderToolDefinition = {
  name: THEME_TOOL_NAME,
  description:
    "Read Octant's current theme, available built-in themes, and color token roles, or restyle Octant (only when the person asks) by switching themeId, appearance (light/dark/system), or validated semantic color overrides. read is Plan-safe; set is refused in Plan and asks only under Strict below Full access.",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["help", "read", "set"] },
      themeId: { type: "string", maxLength: 128 },
      appearance: { type: "string", enum: ["light", "dark", "system"] },
      semanticOverrides: {
        type: "array",
        items: {
          type: "object",
          properties: {
            tokenId: { type: "string", maxLength: 64 },
            value: { type: "string", maxLength: 64 },
            mode: { type: "string", enum: ["light", "dark"] },
          },
          required: ["tokenId", "value"],
        },
        maxItems: 40,
      },
      clearOverrides: { type: "boolean" },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

export const THEME_TOOL_HELP = [
  "read: returns active theme settings, version, built-in theme IDs, and semantic color role names (Plan-safe). Always call read before set.",
  "set { themeId?, appearance?, semanticOverrides?, clearOverrides? }: switch Octant's theme or appearance (light/dark/system) or apply contrast-validated semantic color overrides. Use only when the person asks to restyle Octant. Refused in Plan; asks only under Strict below Full access.",
].join("\n");

export const HTML_VISUAL_TOOL_DEFINITION: ProviderToolDefinition = {
  name: HTML_VISUAL_TOOL_NAME,
  description:
    "Show interactive HTML above your reply. Call help first for the scorecard an assessment uses, themes, images and layout. Preview for PNGs and contentHeight, then render a self-contained page with title and height.",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["help", "preview", "render"] },
      title: { type: "string", maxLength: 160 },
      html: { type: "string", maxLength: MAX_HTML_BYTES },
      path: { type: "string", maxLength: 1_024 },
      width: { type: "integer", minimum: MIN_HTML_WIDTH, maximum: MAX_HTML_WIDTH },
      height: { type: "integer", minimum: MIN_HTML_HEIGHT, maximum: MAX_HTML_HEIGHT },
      appearance: { type: "string", enum: ["dark", "light"] },
      publicAssets: {
        type: "array",
        maxItems: 8,
        items: { type: "string", maxLength: 512 },
        description: "Preview only. Ask for exact public HTTPS asset URLs.",
      },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

export const HTML_VISUAL_TOOL_HELP = [
  "preview { html or path, width? (240-1600, default 728; ~390 for mobile), appearance? (dark|light, default dark) }: renders self-contained HTML offline in Octant's themed headless previewer and returns the page as PNGs from the top down, measured contentHeight, console output, and overflow/layout warnings (Plan-safe). Inline styles and scripts. Optional publicAssets lists exact public HTTPS files to request for one preview with approval. Keep the published page self-contained.",
  `render { title, height (pass contentHeight from preview), html or path }: displays the finished HTML visual live and interactive inline in this thread above your final reply, on the thread background. It grows with its content up to ${String(CANVAS_DESIGN_DOCUMENT_MAX_HEIGHT)}px; put more than that behind tabs, filters or <details>. Do not announce or restate its contents.`,
  "With a folder, Full access can use workspace image paths in src and url(). Below it, have a short script write the page to an .html file inside this thread's workspace folder with each picture as a base64 data URI in src or url(), then pass path. Shrink screenshots first: a page keeps up to 12 pictures, 3 MB each and 5 MB in all.",
  "Layout rules: leave html, body, and outer wrapper with no background color, outer card border, banner title, or side padding (Octant adds an overridable 8px html gutter for focus rings/shadows). Use fluid widths, give boxes needing a card surface 16px padding and var(--radius) corners, give charts fixed pixel heights, and never use vh units or height:100% on html/body.",
  'Scorecard, for an assessment, audit or review of many items: put the whole result on one page, in this order. Two or three totals, now and after the plan. A bar per area with a mark at its target. The telling screenshots, each with a one-line caption. The plan as a table. Then every item in a table: its score, what holds it back, what to do. Color every score and verdict from low to high with <span class="oct-score oct-score--danger">4.5</span>, --warn, --info and --success. For a compact list, give each item one line under its area and the area\'s average instead: name, <span class="oct-change" style="--now:6.5;--after:9"></span> (0 to 10, a dot now and a ring after the plan), 6.5 → 9.0, then the verdict and one short action. Tag a row that rests on old or indirect evidence with an oct-badge. Add filter buttons past 20 rows, and preview at width 390 too. Your reply then gives the conclusion, how sure you are and any decision.',
  "Ready-made classes that follow the theme: oct-metrics of oct-metric (oct-metric__label, oct-metric__value), oct-score, oct-change, oct-badge, oct-table inside oct-table-wrap, oct-grid, oct-card, oct-callout, oct-tabs.",
  "Injected :root theme CSS variables (both dark and light): --background, --foreground, --card, --card-foreground, --popover, --popover-foreground, --secondary, --secondary-foreground, --muted, --muted-foreground, --border, --ring, --primary, --primary-foreground, --accent, --accent-foreground, --accent-surface, --destructive, --destructive-foreground, --destructive-surface, --warning, --warning-foreground, --warning-surface, --success, --success-foreground, --success-surface, --info, --info-foreground, --info-surface, --code-background, --chart-1 to --chart-6, --radius, --font-sans, --font-mono (plus --oct-* tokens).",
].join("\n");

export const SUBMIT_OUTPUT_TOOL_DEFINITION: ProviderToolDefinition = {
  name: SUBMIT_OUTPUT_TOOL_NAME,
  description:
    "Return this turn's structured result as JSON matching the outputSchema requested for this turn or delegated task. A rejection reports what did not match so you can fix and submit again.",
  inputSchema: {
    type: "object",
    properties: {
      json: {
        type: "string",
        description: "JSON text matching the requested outputSchema.",
      },
    },
    required: ["json"],
    additionalProperties: false,
  },
};

export const SEND_TO_USER_TOOL_DEFINITION: ProviderToolDefinition = {
  name: SEND_TO_USER_TOOL_NAME,
  description:
    "Show the person a Markdown message verbatim in this thread before your turn ends. Use for drafts, tables, code blocks, or context a question refers to. Do not repeat the same text in your final reply.",
  inputSchema: {
    type: "object",
    properties: {
      message: {
        type: "string",
        minLength: 1,
        maxLength: MAX_SEND_TO_USER_BYTES,
        description: "Markdown message shown verbatim to the person.",
      },
    },
    required: ["message"],
    additionalProperties: false,
  },
};

export const PROPOSE_PLAN_TOOL_DEFINITION: ProviderToolDefinition = {
  name: PROPOSE_PLAN_TOOL_NAME,
  description:
    "While the thread has Plan access, propose a structured thread plan and put it before the person for review and approval. The thread stays in Plan (read-only) until the person approves the plan; if they request changes, refine the plan and propose it again.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "steps"],
    properties: {
      title: {
        type: "string",
        description: "Short, clear title for the proposed plan (1 to 512 characters).",
      },
      summary: {
        type: "string",
        description: "Optional brief overview of the approach shown above the numbered steps.",
      },
      steps: {
        type: "array",
        minItems: 1,
        maxItems: MAX_THREAD_PLAN_STEPS,
        description: "Ordered steps the thread will carry out once the person approves the plan.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["title"],
          properties: {
            title: {
              type: "string",
              description: "Actionable step title (1 to 512 characters).",
            },
            rationale: {
              type: "string",
              description: "Optional brief explanation of why this step is needed.",
            },
          },
        },
      },
    },
  },
};

export const ORGANIZE_THREADS_TOOL_DEFINITION: ProviderToolDefinition = {
  name: ORGANIZE_THREADS_TOOL_NAME,
  description:
    "Read open sidebar threads (titles, branches, Projects, modes, and current groups) so you can propose how to organize them into groups. A group is called a folder in this tool's fields.",
  inputSchema: {
    type: "object",
    properties: {
      mode: {
        type: "string",
        enum: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
        description: "Sidebar mode to inspect. Defaults to the current sidebar mode.",
      },
    },
    additionalProperties: false,
  },
};

export const FILE_THREADS_TOOL_DEFINITION: ProviderToolDefinition = {
  name: FILE_THREADS_TOOL_NAME,
  description:
    "Propose organizing open threads into the sidebar's groups, called folders in this tool's fields. Shows an Organize into groups approval card so the person can edit, approve, or dismiss it. Never moves threads before approval.",
  inputSchema: {
    type: "object",
    properties: {
      mode: {
        type: "string",
        enum: [THREAD_ROUTE.text, THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
        description: "Sidebar mode to organize. Defaults to the current sidebar mode.",
      },
      summary: {
        type: "string",
        maxLength: 320,
        description: "Short plain-language summary of the proposed groups.",
      },
      groups: {
        type: "array",
        minItems: 1,
        maxItems: MAX_THREAD_FOLDER_PROPOSAL_GROUPS,
        description:
          "Proposed groups and the open thread ids to put in each (at most one group per thread).",
        items: {
          type: "object",
          properties: {
            folderId: {
              type: "string",
              description: "Existing group's id when adding to that group.",
            },
            folderName: {
              type: "string",
              maxLength: 80,
              description: "Group name.",
            },
            colour: {
              type: "string",
              enum: [...THREAD_FOLDER_COLOURS],
              description: "Semantic palette colour token for the group.",
            },
            icon: {
              type: "object",
              description: "Optional icon, emoji, or monogram mark.",
              properties: {
                kind: { type: "string", enum: ["icon", "emoji", "monogram"] },
                name: { type: "string", enum: [...THREAD_FOLDER_ICON_NAMES] },
                emoji: { type: "string", maxLength: 16 },
                text: { type: "string", maxLength: 3 },
              },
              required: ["kind"],
              additionalProperties: false,
            },
            rationale: {
              type: "string",
              maxLength: 240,
              description: "Short note explaining why these threads belong together.",
            },
            threadIds: {
              type: "array",
              minItems: 1,
              maxItems: MAX_THREAD_FOLDER_PROPOSAL_THREADS,
              items: { type: "string" },
            },
          },
          required: ["folderName", "threadIds"],
          additionalProperties: false,
        },
      },
    },
    required: ["summary", "groups"],
    additionalProperties: false,
  },
};

export interface PlatformToolActivationFacts {
  readonly installed: boolean;
  readonly trusted: boolean;
  readonly enabled: boolean;
}

export type PlatformToolPluginOffer =
  | { readonly status: "offered" }
  | {
      readonly status: "withheld";
      readonly reason: "not-installed" | "not-trusted" | "disabled";
    };

/** Installation, trust, and enablement stay separate preconditions for contributed platform tools. */
export function offerPlatformToolPlugin(
  facts: PlatformToolActivationFacts,
): PlatformToolPluginOffer {
  if (!facts.installed) return { status: "withheld", reason: "not-installed" };
  if (!facts.trusted) return { status: "withheld", reason: "not-trusted" };
  if (!facts.enabled) return { status: "withheld", reason: "disabled" };
  return { status: "offered" };
}

/** Names for contributed platform tools are assigned from host-owned identity. */
export function contributedPlatformToolName(
  packageId: string,
  componentId: string,
  toolIndex?: number,
): string {
  const base = `octant_plugin_${packageId.replaceAll("-", "")}_${componentId.replaceAll("-", "_")}`;
  return toolIndex === undefined ? base : `${base}_${String(toolIndex)}`;
}

export function isReservedBuiltinPlatformToolName(name: string): boolean {
  return (BUILTIN_PLATFORM_TOOL_NAMES as ReadonlyArray<string>).includes(name);
}

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isAsciiWordChar(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function isAsciiSpace(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function selectorTargetsHtmlOrBody(selector: string): boolean {
  let pos = 0;
  while (pos < selector.length) {
    const htmlIdx = selector.indexOf("html", pos);
    const bodyIdx = selector.indexOf("body", pos);
    const matchIdx =
      htmlIdx === -1 ? bodyIdx : bodyIdx === -1 ? htmlIdx : Math.min(htmlIdx, bodyIdx);
    if (matchIdx === -1) return false;
    const before = matchIdx === 0 ? -1 : selector.charCodeAt(matchIdx - 1);
    const after = matchIdx + 4 >= selector.length ? -1 : selector.charCodeAt(matchIdx + 4);
    const beforeOk =
      before === -1 ||
      (!isAsciiWordChar(before) &&
        before !== 45 /* - */ &&
        before !== 46 /* . */ &&
        before !== 35); /* # */
    const afterOk = after === -1 || (!isAsciiWordChar(after) && after !== 45); /* - */
    if (beforeOk && afterOk) return true;
    pos = matchIdx + 4;
  }
  return false;
}

function hasRootFullHeightRule(lower: string): boolean {
  let lastDelim = 0;
  let open = -1;
  let selectorStart = 0;
  for (let i = 0; i < lower.length; i += 1) {
    const ch = lower.charCodeAt(i);
    if (ch === 123 /* { */) {
      selectorStart = lastDelim;
      open = i;
      lastDelim = i + 1;
    } else if (ch === 125 /* } */) {
      if (open !== -1) {
        const selector = lower.slice(selectorStart, open);
        if (selectorTargetsHtmlOrBody(selector)) {
          const block = lower.slice(open + 1, i);
          for (const decl of block.split(";")) {
            const colon = decl.indexOf(":");
            if (colon === -1) continue;
            const prop = decl.slice(0, colon).trim();
            const val = decl.slice(colon + 1).trim();
            if (prop === "height" && val.startsWith("100%")) {
              return true;
            }
          }
        }
        open = -1;
      }
      lastDelim = i + 1;
    } else if ((ch === 59 /* ; */ || ch === 62) /* > */ && open === -1) {
      lastDelim = i + 1;
    }
  }
  return false;
}

function hasViewportHeightUnit(lower: string): boolean {
  let idx = lower.indexOf("vh");
  while (idx !== -1) {
    const after = idx + 2;
    if (after >= lower.length || !isAsciiWordChar(lower.charCodeAt(after))) {
      let cursor = idx - 1;
      if (
        cursor >= 0 &&
        (lower[cursor] === "d" || lower[cursor] === "s" || lower[cursor] === "l")
      ) {
        cursor -= 1;
      }
      while (cursor >= 0 && isAsciiSpace(lower.charCodeAt(cursor))) {
        cursor -= 1;
      }
      if (cursor >= 0 && isAsciiDigit(lower.charCodeAt(cursor))) {
        return true;
      }
    }
    idx = lower.indexOf("vh", idx + 2);
  }
  return false;
}

const EMBEDDED_PICTURE_DATA = /data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+={0,2}/gi;
const EMBEDDED_DATA = /;base64,[A-Za-z0-9+/=]+/gi;

/** The page's size without its embedded pictures, which have budgets of their own. */
export function authoredHtmlBytes(html: string): number {
  return textEncoder.encode(html.replace(EMBEDDED_PICTURE_DATA, "")).byteLength;
}

/**
 * Checks in linear time for common viewport-unit layout traps (`100vh` /
 * `height: 100%` on `html`/`body`) that cause resize loops in auto-sized
 * inline frames.
 */
export function detectHtmlInlineLayoutIssues(html: string): ReadonlyArray<string> {
  // Base64 is not CSS: a picture's bytes can spell a digit followed by "vh".
  const lower = html.replace(EMBEDDED_DATA, "").toLowerCase();
  const issues: string[] = [];
  if (hasRootFullHeightRule(lower)) {
    issues.push("Avoid height: 100% on html or body; let content determine frame height.");
  }
  if (hasViewportHeightUnit(lower)) {
    issues.push(
      "Avoid vh units in inline HTML frames; use explicit pixel heights for charts/boxes.",
    );
  }
  return issues;
}

function tooTallForThread(height: number): string {
  return `The page is ${String(height)}px tall and a thread shows the first ${String(CANVAS_DESIGN_DOCUMENT_MAX_HEIGHT)}px. Put some of it behind tabs, filters or <details>.`;
}

function ok(result: unknown): PlatformToolResult {
  return { result, isError: false };
}

function fail(error: string, message?: string): PlatformToolResult {
  return { result: { error, ...(message === undefined ? {} : { message }) }, isError: true };
}

function parseObjectInput(
  inputJson: string,
):
  | { readonly ok: true; readonly fields: Readonly<Record<string, unknown>> }
  | { readonly ok: false } {
  try {
    const parsed: unknown = JSON.parse(inputJson);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, fields: parsed as Readonly<Record<string, unknown>> };
  } catch {
    return { ok: false };
  }
}

/**
 * Provenance-aware outside-content admission predicate for built-in platform
 * tools. Content-bearing reads and previews mark the calling thread as having
 * read outside content (Project names/settings, linked host names, theme
 * settings, and rendered HTML previews); static `help` text and pure host
 * receipts (`octant_submit_output`, `octant_send_to_user`, `octant_html`
 * `render`, `octant_environment` `update-preferences`, `link` and `forget`) do not, while still
 * running through Octant Shield's Watcher. Unknown tools fail closed (`true`).
 */
export function platformToolResultTaintsThread(call: {
  readonly name: string;
  readonly inputJson: string;
}): boolean {
  if (call.name === SELECTED_DOCUMENT_TOOL_NAME) {
    const request = parseObjectInput(call.inputJson);
    return !request.ok || request.fields.operation !== "replace";
  }
  if (
    call.name === SUBMIT_OUTPUT_TOOL_NAME ||
    call.name === SEND_TO_USER_TOOL_NAME ||
    call.name === PROPOSE_PLAN_TOOL_NAME ||
    call.name === FILE_THREADS_TOOL_NAME
  ) {
    return false;
  }
  const parsed = parseObjectInput(call.inputJson);
  const operation =
    parsed.ok && typeof parsed.fields.operation === "string" ? parsed.fields.operation : undefined;
  if (operation === "help") return false;
  if (call.name === PROJECTS_TOOL_NAME) return true;
  if (call.name === ENVIRONMENT_TOOL_NAME) {
    return operation !== "update-preferences" && operation !== "link" && operation !== "forget";
  }
  if (call.name === THEME_TOOL_NAME) return true;
  if (call.name === HTML_VISUAL_TOOL_NAME) return operation !== "render";
  // A playbook's saved text and a step's result were written by agents, so
  // reading them marks the thread; a write answers only with a host receipt.
  if (call.name === PLAYBOOKS_TOOL_NAME) return operation === "list" || operation === "read";
  // Step values, replies, logs, labels and results are set by scripts and
  // agents, and a reply's own provenance may be unknown, so these reads mark
  // the thread conservatively. list, runs and validate carry no script-set text.
  if (call.name === WORKFLOWS_TOOL_NAME) {
    return operation === "run" || operation === "step" || operation === "result";
  }
  return true;
}

/**
 * Whether a change through these tools asks the person first. Octant's own
 * tools show no card outside Strict (maintainer decision, 2026-12-07), so a
 * change asks only under Strict below Full access; a turn that cannot read
 * Strict counts as Strict. Plan is refused before this is asked.
 */
function mutationAsks(port: PlatformToolHostPort): boolean {
  return !port.turn.fullAccess() && port.turn.strict?.() !== false;
}

function canAuthorizeMutations(port: PlatformToolHostPort): boolean {
  return port.confirm !== undefined || !mutationAsks(port);
}

function unavailableMutationGate(port: PlatformToolHostPort): PlatformToolResult | undefined {
  if (port.turn.inPlan()) {
    return fail("plan-mode-read-only", "Plan access is read-only.");
  }
  if (mutationAsks(port) && port.confirm === undefined) {
    return fail("approval-unavailable", "Human confirmation is required for this change.");
  }
  return undefined;
}

const MAX_APPROVAL_SUMMARY_BYTES = 2_048;

async function requireMutationApproval(
  port: PlatformToolHostPort,
  summary: string,
  signal: AbortSignal | undefined,
): Promise<PlatformToolResult | undefined> {
  const unavailable = unavailableMutationGate(port);
  if (unavailable !== undefined) return unavailable;
  if (!mutationAsks(port)) return undefined;
  const confirm = port.confirm;
  if (confirm === undefined) {
    return fail("approval-unavailable", "Human confirmation is required for this change.");
  }
  const trimmed = summary.trim();
  if (trimmed === "" || new TextEncoder().encode(trimmed).byteLength > MAX_APPROVAL_SUMMARY_BYTES) {
    return fail(
      "approval-too-large",
      "This change is too long to show whole in the approval. Shorten the values and try again.",
    );
  }
  const decision = await confirm(trimmed, signal);
  if (decision !== "approved") {
    return fail(
      `action-${decision}`,
      decision === "denied" ? "The person declined this change." : "The change was not approved.",
    );
  }
  return undefined;
}

export const builtinProjectsToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-projects",
  modes: ALL_MODES,
  createTools(port) {
    const projects = port.projects;
    if (projects === undefined) return undefined;
    const mutationsOffered = canAuthorizeMutations(port);
    return {
      definitions: [
        mutationsOffered ? PROJECTS_TOOL_DEFINITION : PROJECTS_READ_ONLY_TOOL_DEFINITION,
      ],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) return fail("tool-interrupted");
        if (name !== PROJECTS_TOOL_NAME) return fail("tool-unavailable");
        const parsed = parseObjectInput(inputJson);
        if (!parsed.ok) return fail("invalid-input", "Expected JSON object.");
        const { fields } = parsed;
        const operation = fields.operation;
        if (operation === "help") {
          return ok({
            tool: PROJECTS_TOOL_NAME,
            help: mutationsOffered ? PROJECTS_TOOL_HELP : PROJECTS_READ_ONLY_TOOL_HELP,
          });
        }
        if (operation === "list") {
          const cursor =
            typeof fields.cursor === "number" &&
            Number.isInteger(fields.cursor) &&
            fields.cursor >= 0
              ? fields.cursor
              : undefined;
          const limit =
            typeof fields.limit === "number" && Number.isInteger(fields.limit)
              ? Math.min(100, Math.max(1, fields.limit))
              : undefined;
          const res = await projects.list({
            ...(cursor === undefined ? {} : { cursor }),
            ...(limit === undefined ? {} : { limit }),
          });
          return res.status === "listed" ? ok(res) : fail(res.error, res.message);
        }
        if (operation === "read") {
          if (typeof fields.projectId !== "string" || fields.projectId.trim().length === 0) {
            return fail("invalid-input", "projectId is required.");
          }
          const res = await projects.read(fields.projectId.trim());
          return res.status === "read" ? ok(res) : fail(res.error, res.message);
        }
        if (operation === "create") {
          const preflight = unavailableMutationGate(port);
          if (preflight !== undefined) return preflight;
          if (typeof fields.title !== "string" || fields.title.trim().length === 0) {
            return fail("invalid-input", "title is required.");
          }
          const title = fields.title.trim();
          const type =
            fields.type === THREAD_ROUTE.folder || fields.type === THREAD_ROUTE.text
              ? fields.type
              : THREAD_ROUTE.checkout;
          const workspaceRoot =
            typeof fields.workspaceRoot === "string" && fields.workspaceRoot.trim().length > 0
              ? fields.workspaceRoot.trim()
              : undefined;
          const createIfMissing = fields.createWorkspaceRootIfMissing === true;
          const gate = await requireMutationApproval(
            port,
            `Create ${type} Project "${title}"${workspaceRoot === undefined ? "" : ` at ${workspaceRoot}`}${createIfMissing ? " (creating folder if missing)" : ""}?`,
            signal,
          );
          if (gate !== undefined) return gate;
          const res = await projects.create(
            {
              title,
              type,
              ...(workspaceRoot === undefined ? {} : { workspaceRoot }),
              ...(createIfMissing ? { createWorkspaceRootIfMissing: true } : {}),
            },
            signal,
          );
          return res.status === "created" ? ok(res) : fail(res.error, res.message);
        }
        if (operation === "update") {
          const preflight = unavailableMutationGate(port);
          if (preflight !== undefined) return preflight;
          if (typeof fields.projectId !== "string" || fields.projectId.trim().length === 0) {
            return fail("invalid-input", "projectId is required.");
          }
          const projectId = fields.projectId.trim();
          const title =
            typeof fields.title === "string" && fields.title.trim().length > 0
              ? fields.title.trim()
              : undefined;
          const archived = typeof fields.archived === "boolean" ? fields.archived : undefined;
          const defaultThreadEnvMode =
            fields.defaultThreadEnvMode === "local" || fields.defaultThreadEnvMode === "worktree"
              ? fields.defaultThreadEnvMode
              : undefined;
          const projectChanges: string[] = [];
          if (title !== undefined) projectChanges.push(`title="${title}"`);
          if (archived !== undefined) projectChanges.push(`archived=${String(archived)}`);
          if (defaultThreadEnvMode !== undefined) {
            projectChanges.push(`defaultThreadEnvMode=${defaultThreadEnvMode}`);
          }
          const gate = await requireMutationApproval(
            port,
            `Update Project ${projectId}${
              projectChanges.length === 0 ? "" : ` (${projectChanges.join(", ")})`
            }?`,
            signal,
          );
          if (gate !== undefined) return gate;
          const res = await projects.update(
            {
              projectId,
              ...(title === undefined ? {} : { title }),
              ...(archived === undefined ? {} : { archived }),
              ...(defaultThreadEnvMode === undefined ? {} : { defaultThreadEnvMode }),
            },
            signal,
          );
          return res.status === "updated" ? ok(res.result) : fail(res.error, res.message);
        }
        if (operation === "delete") {
          const preflight = unavailableMutationGate(port);
          if (preflight !== undefined) return preflight;
          if (typeof fields.projectId !== "string" || fields.projectId.trim().length === 0) {
            return fail("invalid-input", "projectId is required.");
          }
          const projectId = fields.projectId.trim();
          const force = fields.force === true;
          const gate = await requireMutationApproval(
            port,
            `Remove Project ${projectId} from Octant${force ? " (force)" : ""} (folder on disk stays)?`,
            signal,
          );
          if (gate !== undefined) return gate;
          const res = await projects.delete(
            { projectId, ...(force ? { force: true } : {}) },
            signal,
          );
          return res.status === "deleted" ? ok(res) : fail(res.error, res.message);
        }
        if (operation === "clone") {
          const preflight = unavailableMutationGate(port);
          if (preflight !== undefined) return preflight;
          const remoteUrl =
            typeof fields.remoteUrl === "string" && fields.remoteUrl.trim().length > 0
              ? fields.remoteUrl.trim()
              : typeof fields.repository === "string" && fields.repository.trim().length > 0
                ? fields.repository.trim().includes("://") ||
                  fields.repository.trim().startsWith("git@")
                  ? fields.repository.trim()
                  : `https://github.com/${fields.repository.trim()}.git`
                : undefined;
          const destinationPath =
            typeof fields.destinationPath === "string" && fields.destinationPath.trim().length > 0
              ? fields.destinationPath.trim()
              : undefined;
          if (remoteUrl === undefined || destinationPath === undefined) {
            return fail(
              "invalid-input",
              "clone requires repository or remoteUrl and destinationPath.",
            );
          }
          const gate = await requireMutationApproval(
            port,
            `Clone ${remoteUrl} into ${destinationPath}?`,
            signal,
          );
          if (gate !== undefined) return gate;
          const res = await projects.clone({ remoteUrl, destinationPath }, signal);
          return res.status === "cloned" ? ok(res) : fail(res.error, res.message);
        }
        return fail(
          "invalid-input",
          mutationsOffered
            ? "operation must be help, list, read, create, update, delete, or clone."
            : "operation must be help, list, or read.",
        );
      },
    };
  },
};

export const builtinEnvironmentToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-environment",
  modes: ALL_MODES,
  createTools(port) {
    const environment = port.environment;
    if (environment === undefined) return undefined;
    const mutationsOffered =
      environment.updatePreferences !== undefined && canAuthorizeMutations(port);
    // Linking and forgetting are offered with update-preferences, never
    // where only a read is.
    const computersOffered =
      mutationsOffered && environment.link !== undefined && environment.forget !== undefined;
    const definition = computersOffered
      ? ENVIRONMENT_TOOL_DEFINITION
      : mutationsOffered
        ? ENVIRONMENT_PREFERENCES_TOOL_DEFINITION
        : ENVIRONMENT_READ_ONLY_TOOL_DEFINITION;
    return {
      definitions: [definition],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) return fail("tool-interrupted");
        if (name !== ENVIRONMENT_TOOL_NAME) return fail("tool-unavailable");
        const parsed = parseObjectInput(inputJson);
        if (!parsed.ok) return fail("invalid-input", "Expected JSON object.");
        const { fields } = parsed;
        const operation = fields.operation;
        if (operation === "help") {
          return ok({
            tool: ENVIRONMENT_TOOL_NAME,
            help: computersOffered
              ? ENVIRONMENT_TOOL_HELP
              : mutationsOffered
                ? ENVIRONMENT_PREFERENCES_TOOL_HELP
                : ENVIRONMENT_READ_ONLY_TOOL_HELP,
          });
        }
        if (operation === "read") {
          return ok(await environment.read());
        }
        if (computersOffered && operation === "link" && environment.link !== undefined) {
          // The card is the person's answer, so link asks nothing more; Plan
          // still refuses it, because a link changes this host.
          const preflight = unavailableMutationGate(port);
          if (preflight !== undefined) return preflight;
          const name = typeof fields.name === "string" ? fields.name.trim() : "";
          const reason = typeof fields.reason === "string" ? fields.reason.trim() : "";
          if (name === "" || reason === "") {
            return fail("invalid-input", "link needs name and reason.");
          }
          const level = ENVIRONMENT_LINK_LEVELS.find((entry) => entry === fields.level);
          const res = await environment.link(
            {
              name,
              reason,
              ...(typeof fields.memberId === "string" ? { memberId: fields.memberId } : {}),
              ...(typeof fields.address === "string" ? { address: fields.address.trim() } : {}),
              ...(level === undefined ? {} : { level }),
            },
            signal,
          );
          return res.status === "pending" ? ok(res) : fail(res.error, res.message);
        }
        if (computersOffered && operation === "forget" && environment.forget !== undefined) {
          const memberId = typeof fields.memberId === "string" ? fields.memberId.trim() : "";
          if (memberId === "") return fail("invalid-input", "forget needs memberId.");
          const gate = await requireMutationApproval(
            port,
            `Forget the computer ${memberId}?`,
            signal,
          );
          if (gate !== undefined) return gate;
          const res = await environment.forget({ memberId }, signal);
          return res.status === "forgotten" ? ok(res) : fail(res.error, res.message);
        }
        if (operation === "update-preferences") {
          if (environment.updatePreferences === undefined) {
            return fail("unavailable", "Updating environment preferences is unavailable.");
          }
          const preflight = unavailableMutationGate(port);
          if (preflight !== undefined) return preflight;
          const defaultThreadEnvMode =
            fields.defaultThreadEnvMode === "local" || fields.defaultThreadEnvMode === "worktree"
              ? fields.defaultThreadEnvMode
              : undefined;
          const newWorktreesStartFromOrigin =
            typeof fields.newWorktreesStartFromOrigin === "boolean"
              ? fields.newWorktreesStartFromOrigin
              : undefined;
          const enableProviderUpdateChecks =
            typeof fields.enableProviderUpdateChecks === "boolean"
              ? fields.enableProviderUpdateChecks
              : undefined;
          const backgroundActivityProfile =
            fields.backgroundActivityProfile === "balanced" ||
            fields.backgroundActivityProfile === "performance" ||
            fields.backgroundActivityProfile === "battery-saver"
              ? fields.backgroundActivityProfile
              : undefined;
          let sourceControlWritingStyle:
            | PlatformEnvironmentPreferencesPatch["sourceControlWritingStyle"]
            | undefined;
          if (
            typeof fields.sourceControlWritingStyle === "object" &&
            fields.sourceControlWritingStyle !== null &&
            !Array.isArray(fields.sourceControlWritingStyle)
          ) {
            const sc = fields.sourceControlWritingStyle as Record<string, unknown>;
            const mode =
              sc.mode === "repo_conventions" ||
              sc.mode === "conventional_commits" ||
              sc.mode === "custom"
                ? sc.mode
                : undefined;
            sourceControlWritingStyle = {
              ...(mode === undefined ? {} : { mode }),
              ...(typeof sc.customInstructions === "string"
                ? { customInstructions: sc.customInstructions }
                : {}),
              ...(typeof sc.followChangeRequestTemplates === "boolean"
                ? { followChangeRequestTemplates: sc.followChangeRequestTemplates }
                : {}),
            };
          }
          const patch: PlatformEnvironmentPreferencesPatch = {
            ...(defaultThreadEnvMode === undefined ? {} : { defaultThreadEnvMode }),
            ...(newWorktreesStartFromOrigin === undefined ? {} : { newWorktreesStartFromOrigin }),
            ...(enableProviderUpdateChecks === undefined ? {} : { enableProviderUpdateChecks }),
            ...(backgroundActivityProfile === undefined ? {} : { backgroundActivityProfile }),
            ...(sourceControlWritingStyle === undefined ? {} : { sourceControlWritingStyle }),
          };
          if (Object.keys(patch).length === 0) {
            return fail(
              "invalid-input",
              "Provide at least one preference field to update-preferences.",
            );
          }
          const gate = await requireMutationApproval(
            port,
            `Update environment preferences?\n${JSON.stringify(patch)}`,
            signal,
          );
          if (gate !== undefined) return gate;
          const res = await environment.updatePreferences(patch, signal);
          return res.status === "updated" ? ok(res) : fail(res.error, res.message);
        }
        return fail(
          "invalid-input",
          computersOffered
            ? "operation must be help, read, update-preferences, link, or forget."
            : mutationsOffered
              ? "operation must be help, read, or update-preferences."
              : "operation must be help or read.",
        );
      },
    };
  },
};

export const builtinThemeToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-theme",
  modes: ALL_MODES,
  createTools(port) {
    const theme = port.theme;
    if (theme === undefined) return undefined;
    const mutationsOffered = canAuthorizeMutations(port);
    return {
      definitions: [mutationsOffered ? THEME_TOOL_DEFINITION : THEME_READ_ONLY_TOOL_DEFINITION],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) return fail("tool-interrupted");
        if (name !== THEME_TOOL_NAME) return fail("tool-unavailable");
        const parsed = parseObjectInput(inputJson);
        if (!parsed.ok) return fail("invalid-input", "Expected JSON object.");
        const { fields } = parsed;
        const operation = fields.operation;
        if (operation === "help") {
          return ok({
            tool: THEME_TOOL_NAME,
            help: mutationsOffered ? THEME_TOOL_HELP : THEME_READ_ONLY_TOOL_HELP,
          });
        }
        if (operation === "read") {
          return ok(await theme.read());
        }
        if (operation === "set") {
          const preflight = unavailableMutationGate(port);
          if (preflight !== undefined) return preflight;
          const themeId =
            typeof fields.themeId === "string" && fields.themeId.trim().length > 0
              ? fields.themeId.trim()
              : undefined;
          const appearance =
            fields.appearance === "light" ||
            fields.appearance === "dark" ||
            fields.appearance === "system"
              ? fields.appearance
              : undefined;
          const clearOverrides = fields.clearOverrides === true;
          let semanticOverrides: ReadonlyArray<PlatformThemeOverrideInput> | undefined;
          if (Array.isArray(fields.semanticOverrides)) {
            const list: PlatformThemeOverrideInput[] = [];
            for (const entry of fields.semanticOverrides) {
              if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
                return fail("invalid-input", "Each semantic override must be an object.");
              }
              const rec = entry as Record<string, unknown>;
              if (
                typeof rec.tokenId !== "string" ||
                rec.tokenId.trim().length === 0 ||
                typeof rec.value !== "string" ||
                rec.value.trim().length === 0
              ) {
                return fail("invalid-input", "Each semantic override requires tokenId and value.");
              }
              list.push({
                tokenId: rec.tokenId.trim(),
                value: rec.value.trim(),
                ...(rec.mode === "light" || rec.mode === "dark" ? { mode: rec.mode } : {}),
              });
            }
            semanticOverrides = list;
          }
          if (
            themeId === undefined &&
            appearance === undefined &&
            !clearOverrides &&
            (semanticOverrides === undefined || semanticOverrides.length === 0)
          ) {
            return fail(
              "invalid-input",
              "Provide themeId, appearance, semanticOverrides, or clearOverrides.",
            );
          }
          const changes = [
            ...(themeId === undefined ? [] : [`theme=${themeId}`]),
            ...(appearance === undefined ? [] : [`appearance=${appearance}`]),
            ...(clearOverrides ? ["clear semantic overrides"] : []),
            ...(semanticOverrides !== undefined && semanticOverrides.length > 0
              ? [
                  `overrides=[${semanticOverrides
                    .map(
                      (entry) =>
                        `${entry.tokenId}=${entry.value}${entry.mode === undefined ? "" : ` (${entry.mode})`}`,
                    )
                    .join(", ")}]`,
                ]
              : []),
          ].join(", ");
          const gate = await requireMutationApproval(port, `Restyle Octant (${changes})?`, signal);
          if (gate !== undefined) return gate;
          const res = await theme.set(
            {
              ...(themeId === undefined ? {} : { themeId }),
              ...(appearance === undefined ? {} : { appearance }),
              ...(semanticOverrides === undefined ? {} : { semanticOverrides }),
              ...(clearOverrides ? { clearOverrides: true } : {}),
            },
            signal,
          );
          return res.status === "updated"
            ? ok({ status: "applied", ...res.theme })
            : fail(res.error, res.message);
        }
        return fail(
          "invalid-input",
          mutationsOffered
            ? "operation must be help, read, or set."
            : "operation must be help or read.",
        );
      },
    };
  },
};

export const builtinHtmlVisualToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-html-visual",
  modes: ALL_MODES,
  createTools(port) {
    const htmlPort = port.html;
    if (htmlPort === undefined) return undefined;
    return {
      definitions: [HTML_VISUAL_TOOL_DEFINITION],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) return fail("tool-interrupted");
        if (name !== HTML_VISUAL_TOOL_NAME) return fail("tool-unavailable");
        const parsed = parseObjectInput(inputJson);
        if (!parsed.ok) return fail("invalid-input", "Expected JSON object.");
        const { fields } = parsed;
        const operation = fields.operation;
        if (operation === "help") {
          return ok({ tool: HTML_VISUAL_TOOL_NAME, help: HTML_VISUAL_TOOL_HELP });
        }
        if (operation !== "preview" && operation !== "render") {
          return fail("invalid-input", "operation must be help, preview, or render.");
        }
        const rawHtml = typeof fields.html === "string" ? fields.html : undefined;
        const rawPath = typeof fields.path === "string" ? fields.path : undefined;
        if (
          (rawHtml === undefined && rawPath === undefined) ||
          (rawHtml !== undefined && rawPath !== undefined)
        ) {
          return fail("invalid-input", "Provide exactly one of html or path.");
        }
        const source = await htmlPort.readSource({
          ...(rawHtml === undefined ? {} : { html: rawHtml }),
          ...(rawPath === undefined ? {} : { path: rawPath }),
        });
        if (!source.ok) return fail(source.error, source.message);
        if (authoredHtmlBytes(source.html) > MAX_HTML_BYTES) {
          return fail(
            "html-too-large",
            `HTML exceeds ${MAX_HTML_BYTES} bytes without its embedded pictures.`,
          );
        }
        const page = {
          html: source.html,
          ...(source.baseDir === undefined ? {} : { baseDir: source.baseDir }),
        };
        const layoutIssues = detectHtmlInlineLayoutIssues(source.html);
        if (operation === "preview") {
          const width =
            typeof fields.width === "number" && Number.isInteger(fields.width)
              ? Math.min(MAX_HTML_WIDTH, Math.max(MIN_HTML_WIDTH, fields.width))
              : DEFAULT_HTML_WIDTH;
          const appearance = fields.appearance === "light" ? "light" : "dark";
          const assets = fields.publicAssets;
          if (
            assets !== undefined &&
            (!Array.isArray(assets) ||
              assets.length > 8 ||
              !assets.every((url): url is string => typeof url === "string" && url.length <= 512))
          ) {
            return fail(
              "invalid-input",
              "publicAssets accepts up to eight public HTTPS asset URLs.",
            );
          }
          const preview = await htmlPort.preview(
            {
              ...page,
              width,
              appearance,
              ...(assets === undefined ? {} : { publicAssets: assets }),
            },
            signal,
          );
          if (preview.status === "unavailable") {
            return fail("preview-unavailable", preview.message);
          }
          const warnings = [...(preview.warnings ?? []), ...layoutIssues];
          if (preview.contentHeight > CANVAS_DESIGN_DOCUMENT_MAX_HEIGHT) {
            warnings.push(tooTallForThread(preview.contentHeight));
          }
          const images = preview.images ?? [];
          return {
            result: {
              status: "previewed",
              contentHeight: preview.contentHeight,
              width: preview.width,
              appearance: preview.appearance,
              ...(images.length > 1
                ? { pictures: `${String(images.length)}, from the top of the page down` }
                : {}),
              ...(preview.consoleOutput !== undefined && preview.consoleOutput.length > 0
                ? { consoleOutput: preview.consoleOutput }
                : {}),
              ...(warnings.length > 0 ? { warnings } : {}),
            },
            ...(images.length === 0 ? {} : { images }),
            isError: false,
          };
        }
        if (typeof fields.title !== "string" || fields.title.trim().length === 0) {
          return fail("invalid-input", "render requires a non-empty title.");
        }
        if (
          typeof fields.height !== "number" ||
          !Number.isInteger(fields.height) ||
          fields.height < MIN_HTML_HEIGHT ||
          fields.height > MAX_HTML_HEIGHT
        ) {
          return fail(
            "invalid-input",
            `render requires integer height between ${MIN_HTML_HEIGHT} and ${MAX_HTML_HEIGHT}.`,
          );
        }
        if (layoutIssues.length > 0) {
          return fail("invalid-html-layout", layoutIssues.join(" "));
        }
        const rendered = await htmlPort.render(
          {
            title: fields.title.trim(),
            ...page,
            height: fields.height,
          },
          signal,
        );
        if (rendered.status === "refused") {
          return fail("render-refused", rendered.message);
        }
        return ok({
          status: "rendered",
          title: fields.title.trim(),
          height: fields.height,
          canvasId: rendered.canvasId,
          ...(rendered.versionId === undefined ? {} : { versionId: rendered.versionId }),
          ...(fields.height > CANVAS_DESIGN_DOCUMENT_MAX_HEIGHT
            ? { warnings: [tooTallForThread(fields.height)] }
            : {}),
          note: "Shown inline above your final reply; do not announce or restate its contents.",
        });
      },
    };
  },
};

export const builtinSubmitOutputToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-submit-output",
  modes: ALL_MODES,
  createTools(port) {
    const structuredOutput = port.structuredOutput;
    if (structuredOutput === undefined) return undefined;
    return {
      definitions: [SUBMIT_OUTPUT_TOOL_DEFINITION],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) return fail("tool-interrupted");
        if (name !== SUBMIT_OUTPUT_TOOL_NAME) return fail("tool-unavailable");
        const parsed = parseObjectInput(inputJson);
        if (!parsed.ok || typeof parsed.fields.json !== "string") {
          return fail("invalid-input", "Expected JSON object with json string field.");
        }
        if (textEncoder.encode(parsed.fields.json).byteLength > MAX_SUBMIT_OUTPUT_BYTES) {
          return fail("output-too-large", `Output exceeds ${MAX_SUBMIT_OUTPUT_BYTES} bytes.`);
        }
        const res = await structuredOutput.submit(parsed.fields.json);
        if (res.status === "rejected") {
          return {
            result: {
              error: res.error,
              message: res.message,
              ...(res.errors === undefined ? {} : { details: res.errors }),
            },
            isError: true,
          };
        }
        return ok({ status: "accepted", output: res.value });
      },
    };
  },
};

export const builtinSendToUserToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-send-to-user",
  modes: ALL_MODES,
  createTools(port) {
    const midTurnMessage = port.midTurnMessage;
    if (midTurnMessage === undefined) return undefined;
    return {
      definitions: [SEND_TO_USER_TOOL_DEFINITION],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) return fail("tool-interrupted");
        if (name !== SEND_TO_USER_TOOL_NAME) return fail("tool-unavailable");
        const parsed = parseObjectInput(inputJson);
        if (!parsed.ok || typeof parsed.fields.message !== "string") {
          return fail("invalid-input", "message string is required.");
        }
        const raw = parsed.fields.message;
        const rawBytes = textEncoder.encode(raw.trim()).byteLength;
        if (rawBytes === 0 || rawBytes > MAX_SEND_TO_USER_BYTES) {
          return fail(
            "invalid-input",
            `message must be 1 to ${MAX_SEND_TO_USER_BYTES} UTF-8 bytes.`,
          );
        }
        const res = await midTurnMessage.deliver(raw);
        if (res.status === "refused") {
          return fail(res.error, res.message);
        }
        return ok({
          status: "sent",
          bytes: res.bytes,
          note: "Shown verbatim to the user; do not repeat it in your final reply.",
        });
      },
    };
  },
};

const PLAYBOOK_OPERATIONS = [
  "help",
  "list",
  "read",
  "save",
  "delete",
  "run",
  "begin",
  "complete",
  "fail",
  "stop",
  "ask",
  "answer",
  "withdraw",
] as const;

export const PLAYBOOKS_TOOL_DEFINITION: ProviderToolDefinition = {
  name: PLAYBOOKS_TOOL_NAME,
  description:
    "Save a multi-step plan as a playbook in this Project and run it with helpers. A run starts nothing itself: start each step's helper with octant_agents delegate, then bind it with begin; its accepted output becomes the step's result. Call help for operations.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["operation"],
    properties: {
      operation: { type: "string", enum: PLAYBOOK_OPERATIONS },
      name: { type: "string", description: "Playbook name (save, read, delete, run)." },
      steps: {
        type: "array",
        description:
          "save: steps in order, each { title, instructions, kind: work|ask, resultSchema?, question?: { choices, reasonAllowed?, timeoutSeconds?, agentsMayAnswer? }, after?: [earlier steps], timeoutSeconds?, retries? }.",
        items: { type: "object" },
      },
      replace: {
        type: "boolean",
        description: "save: make a new revision of a playbook with this name.",
      },
      playbookRunId: { type: "string", description: "The run an operation acts on." },
      step: { type: "integer", minimum: 1, description: "Step number, counted from 1." },
      helperRunId: {
        type: "string",
        description: "begin: the helper run (from octant_agents) doing the step.",
      },
      json: { type: "string", description: "complete: the step's result as JSON text." },
      reason: {
        type: "string",
        description: "fail: why; past 240 characters it is cut. answer: optional reason.",
      },
      choice: { type: "string", description: "answer: one of the step's choices." },
    },
  },
};

export const PLAYBOOKS_TOOL_HELP = [
  "list: this Project's playbooks and this thread's runs. read { name }; read { playbookRunId } gives each step as the run started it (definition, state, result), even after the playbook changed or was deleted; read { playbookRunId, step } gives one step whole when the run is too large to show at once.",
  "save { name, steps, replace? }; delete { name }. run { name } returns a playbookRunId and starts nothing.",
  "Delegate a work step with octant_agents outputSchema set to the step's resultSchema, so the helper's output is checked against the step.",
  "begin { playbookRunId, step, helperRunId? }: a pending step whose after steps are settled, or a failed one with retries left. Bind the helper you delegated it to; its accepted octant_submit_output becomes the result. One delegation's output fills one step: follow up the helper before binding it to another step. A step that failed because the output did not fit takes the helper's corrected output. A step past its timeoutSeconds fails timed-out and takes no more output from that helper; cancel it with octant_agents if you begin again.",
  "complete { playbookRunId, step, json } records a result you produced, also for a failed step; fail { playbookRunId, step, reason } (a reason past 240 characters is cut); stop { playbookRunId }.",
  "ask { playbookRunId, step } puts an ask step's question to the person and returns at once; the run waits for their choice. answer { playbookRunId, step, choice, reason? } and withdraw { playbookRunId, step } only at Full access on a step whose author allowed agents.",
].join(" ");

function playbookText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function playbookStepNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 ? value : undefined;
}

function playbookAnswer(outcome: PlatformPlaybookOutcome): PlatformToolResult {
  return outcome.status === "refused"
    ? {
        result: {
          error: outcome.error,
          message: outcome.message,
          ...(outcome.details === undefined ? {} : { details: outcome.details }),
        },
        isError: true,
      }
    : ok(outcome.result);
}

/**
 * Coordinator playbooks. The host offers this only to a checkout thread that is a
 * coordinator, through its playbook port. Writes follow Octant's own tool
 * rule: Plan refuses, Strict below Full access asks, otherwise no card. `ask`
 * records the author's question without a card at every level; an agent
 * answers or withdraws one only at Full access, where the author allowed it.
 */
export const builtinPlaybooksToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-playbooks",
  modes: [THREAD_ROUTE.checkout],
  createTools(port) {
    const playbooks = port.playbooks;
    if (playbooks === undefined) return undefined;
    return {
      definitions: [PLAYBOOKS_TOOL_DEFINITION],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) return fail("tool-interrupted");
        if (name !== PLAYBOOKS_TOOL_NAME) return fail("tool-unavailable");
        const parsed = parseObjectInput(inputJson);
        if (!parsed.ok) return fail("invalid-input", "Expected JSON object.");
        const { fields } = parsed;
        const operation = fields.operation;
        if (operation === "help")
          return ok({ tool: PLAYBOOKS_TOOL_NAME, help: PLAYBOOKS_TOOL_HELP });
        if (operation === "list") return playbookAnswer(await playbooks.list());
        if (operation === "read") {
          const playbookName = playbookText(fields.name);
          const playbookRunId = playbookText(fields.playbookRunId);
          const readStep = playbookStepNumber(fields.step);
          if (playbookName === undefined && playbookRunId === undefined) {
            return fail("invalid-input", "name or playbookRunId is required.");
          }
          return playbookAnswer(
            await playbooks.read({
              ...(playbookName === undefined ? {} : { name: playbookName }),
              ...(playbookRunId === undefined ? {} : { playbookRunId }),
              ...(playbookRunId === undefined || readStep === undefined ? {} : { step: readStep }),
            }),
          );
        }
        if (port.turn.inPlan()) return fail("plan-mode-read-only", "Plan access is read-only.");
        const playbookRunId = playbookText(fields.playbookRunId);
        const step = playbookStepNumber(fields.step);
        switch (operation) {
          case "save": {
            const playbookName = playbookText(fields.name);
            if (playbookName === undefined || !Array.isArray(fields.steps)) {
              return fail("invalid-input", "name and steps are required.");
            }
            const titles = fields.steps.map((entry, index) => {
              const title =
                typeof entry === "object" && entry !== null && "title" in entry
                  ? playbookText(entry.title)
                  : undefined;
              return `${index + 1}. ${title ?? "(untitled)"}`;
            });
            const gate = await requireMutationApproval(
              port,
              `Save playbook "${playbookName}"${fields.replace === true ? " as a new revision" : ""}?\n${titles.join("\n")}`,
              signal,
            );
            if (gate !== undefined) return gate;
            return playbookAnswer(
              await playbooks.save({
                name: playbookName,
                steps: fields.steps,
                replace: fields.replace === true,
              }),
            );
          }
          case "delete":
          case "run": {
            const playbookName = playbookText(fields.name);
            if (playbookName === undefined) return fail("invalid-input", "name is required.");
            const gate = await requireMutationApproval(
              port,
              operation === "delete"
                ? `Delete playbook "${playbookName}"?`
                : `Start a run of playbook "${playbookName}"?`,
              signal,
            );
            if (gate !== undefined) return gate;
            return playbookAnswer(
              operation === "delete"
                ? await playbooks.delete({ name: playbookName })
                : await playbooks.run({ name: playbookName }),
            );
          }
          case "stop": {
            if (playbookRunId === undefined)
              return fail("invalid-input", "playbookRunId is required.");
            const gate = await requireMutationApproval(
              port,
              `Stop playbook run ${playbookRunId}?`,
              signal,
            );
            if (gate !== undefined) return gate;
            return playbookAnswer(await playbooks.stop({ playbookRunId }));
          }
          case "begin":
          case "complete":
          case "fail":
          case "ask":
          case "answer":
          case "withdraw":
            break;
          default:
            return fail(
              "invalid-input",
              `Unknown operation. Use one of: ${PLAYBOOK_OPERATIONS.join(", ")}.`,
            );
        }
        if (playbookRunId === undefined || step === undefined) {
          return fail("invalid-input", "playbookRunId and step are required.");
        }
        if (operation === "ask") {
          // The question is the author's own; it waits for the person at every
          // level, so recording it shows no card of its own.
          return playbookAnswer(await playbooks.ask({ playbookRunId, step }));
        }
        if (operation === "answer" || operation === "withdraw") {
          if (!port.turn.fullAccess()) {
            return fail(
              "person-only-step",
              "Only the person answers this question; an agent may answer only at Full access, where the playbook's author allowed it.",
            );
          }
          if (operation === "withdraw") {
            return playbookAnswer(await playbooks.withdraw({ playbookRunId, step }));
          }
          const reason = playbookText(fields.reason);
          const choice = playbookText(fields.choice);
          if (choice === undefined) return fail("invalid-input", "choice is required.");
          return playbookAnswer(
            await playbooks.answer({
              playbookRunId,
              step,
              choice,
              ...(reason === undefined ? {} : { reason }),
            }),
          );
        }
        const summary =
          operation === "begin"
            ? `Begin step ${step} of playbook run ${playbookRunId}?`
            : operation === "complete"
              ? `Record a result for step ${step} of playbook run ${playbookRunId}?`
              : `Mark step ${step} of playbook run ${playbookRunId} failed?`;
        const gate = await requireMutationApproval(port, summary, signal);
        if (gate !== undefined) return gate;
        if (operation === "begin") {
          const helperRunId = playbookText(fields.helperRunId);
          return playbookAnswer(
            await playbooks.begin({
              playbookRunId,
              step,
              ...(helperRunId === undefined ? {} : { helperRunId }),
            }),
          );
        }
        if (operation === "complete") {
          if (typeof fields.json !== "string") return fail("invalid-input", "json is required.");
          return playbookAnswer(
            await playbooks.complete({ playbookRunId, step, json: fields.json }),
          );
        }
        const reason = playbookText(fields.reason);
        if (reason === undefined) return fail("invalid-input", "reason is required.");
        return playbookAnswer(await playbooks.fail({ playbookRunId, step, reason }));
      },
    };
  },
};

const WORKFLOW_OPERATIONS = [
  "help",
  "list",
  "validate",
  "start",
  "runs",
  "run",
  "step",
  "result",
  "signal",
  "cancel",
] as const;

export const WORKFLOWS_TOOL_DEFINITION: ProviderToolDefinition = {
  name: WORKFLOWS_TOOL_NAME,
  description:
    "Read, validate, start, signal and cancel this Project's workflows (.octant/workflows/*.ts). The person reviews and enables a workflow before it can start. Plan allows only reads and validate. Call help for operations.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["operation"],
    properties: {
      operation: { type: "string", enum: WORKFLOW_OPERATIONS },
      cursor: { type: "string", maxLength: 512, description: "list, runs, run: the next page." },
      file: {
        type: "string",
        maxLength: 256,
        description: "validate: a workflow name, <name>.ts or .octant/workflows/<name>.ts.",
      },
      workflow: {
        type: "string",
        maxLength: 63,
        description: "start: an enabled workflow's name.",
      },
      input: { description: "start: the workflow's input, any JSON." },
      key: {
        type: "string",
        maxLength: 128,
        description: "start: your key for this start; the same key and input return the same run.",
      },
      runId: { type: "string", description: "The run an operation acts on." },
      seq: { type: "integer", minimum: 1, description: "step: the step number, counted from 1." },
      offset: { type: "integer", minimum: 0, description: "step, result: where the page starts." },
      waitId: { type: "string", maxLength: 128, description: "signal: the open wait's id." },
      value: { description: "signal: the value to deliver, any JSON." },
      signalId: {
        type: "string",
        maxLength: 128,
        description: "signal: your receipt key for this delivery.",
      },
      reason: { type: "string", maxLength: 2048, description: "cancel: why." },
    },
  },
};

export const WORKFLOWS_TOOL_HELP = [
  "list { cursor? }: this Project's workflow files and which are enabled, 20 per page.",
  "validate { file }: file is a name, <name>.ts or .octant/workflows/<name>.ts. It checks the file and returns diagnostics, never source, and is allowed in Plan.",
  "start { workflow, input?, key }: only an enabled workflow at or below this thread's level. The same key and input return the same run.",
  "runs { cursor? }: this Project's runs.",
  "run { runId, cursor? }: the run, 20 step summaries per page, and each open wait's waitId.",
  "step { runId, seq, offset? } and result { runId, offset? } answer JSON text in pages; follow nextOffset until it is absent.",
  "signal { runId, waitId, value, signalId }: only a run this thread started; signalId is the receipt key, so a repeat is not delivered twice.",
  "cancel { runId, reason? }.",
  "An answer is at most 32 KiB. Enabling a workflow, answering its questions, Continue and Retry belong to the person.",
].join(" ");

function workflowsText(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function workflowsAnswer(outcome: PlatformWorkflowsOutcome): PlatformToolResult {
  if (outcome.status === "refused") {
    return { result: { error: outcome.error, message: outcome.message }, isError: true };
  }
  if (
    textEncoder.encode(JSON.stringify(outcome.result)).byteLength > MAX_WORKFLOWS_TOOL_ANSWER_BYTES
  ) {
    return fail("answer-too-large", "The answer exceeds 32 KiB.");
  }
  return ok(outcome.result);
}

/**
 * Project workflows. The host offers this only to a folder or checkout turn in a
 * window's scope or for a device paired at Full. It asks nothing itself: under
 * Strict below Full access the service asks inside its own check, ask,
 * check-again sequence, so the card binds the reviewed revision and the exact
 * value. Plan refuses start, signal and cancel before the port is reached.
 */
export const builtinWorkflowsToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-workflows",
  modes: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
  createTools(port) {
    const workflows = port.workflows;
    if (workflows === undefined) return undefined;
    return {
      definitions: [WORKFLOWS_TOOL_DEFINITION],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) return fail("tool-interrupted");
        if (name !== WORKFLOWS_TOOL_NAME) return fail("tool-unavailable");
        const parsed = parseObjectInput(inputJson);
        if (!parsed.ok) return fail("invalid-input", "Expected JSON object.");
        const { fields } = parsed;
        const operation = fields.operation;
        if (operation === "help")
          return ok({ tool: WORKFLOWS_TOOL_NAME, help: WORKFLOWS_TOOL_HELP });
        const cursor = fields.cursor === undefined ? undefined : workflowsText(fields.cursor);
        if (fields.cursor !== undefined && cursor === undefined) {
          return fail("invalid-input", "cursor must be a non-empty string.");
        }
        const cursorField = cursor === undefined ? {} : { cursor };
        if (operation === "list") return workflowsAnswer(await workflows.list(cursorField));
        if (operation === "runs") return workflowsAnswer(await workflows.runs(cursorField));
        if (operation === "validate") {
          const file = workflowsText(fields.file);
          if (file === undefined) return fail("invalid-input", "file is required.");
          return workflowsAnswer(await workflows.validate({ file }));
        }
        const runId = workflowsText(fields.runId);
        const offset = fields.offset;
        if (
          offset !== undefined &&
          !(typeof offset === "number" && Number.isInteger(offset) && offset >= 0)
        ) {
          return fail("invalid-input", "offset must be an integer of at least 0.");
        }
        const offsetField = offset === undefined ? {} : { offset };
        if (operation === "run") {
          if (runId === undefined) return fail("invalid-input", "runId is required.");
          return workflowsAnswer(await workflows.run({ runId, ...cursorField }));
        }
        if (operation === "step") {
          const seq = fields.seq;
          if (runId === undefined || typeof seq !== "number" || !Number.isInteger(seq) || seq < 1) {
            return fail("invalid-input", "runId and a seq of at least 1 are required.");
          }
          return workflowsAnswer(await workflows.step({ runId, seq, ...offsetField }));
        }
        if (operation === "result") {
          if (runId === undefined) return fail("invalid-input", "runId is required.");
          return workflowsAnswer(await workflows.result({ runId, ...offsetField }));
        }
        if (operation !== "start" && operation !== "signal" && operation !== "cancel") {
          return fail(
            "invalid-input",
            `Unknown operation. Use one of: ${WORKFLOW_OPERATIONS.join(", ")}.`,
          );
        }
        if (port.turn.inPlan()) return fail("plan-mode-read-only", "Plan access is read-only.");
        if (operation === "start") {
          const workflow = workflowsText(fields.workflow);
          const key = workflowsText(fields.key);
          if (workflow === undefined || key === undefined) {
            return fail("invalid-input", "workflow and key are required.");
          }
          return workflowsAnswer(
            await workflows.start(
              { workflow, key, ...("input" in fields ? { input: fields.input } : {}) },
              signal,
            ),
          );
        }
        if (operation === "signal") {
          const waitId = workflowsText(fields.waitId);
          const signalId = workflowsText(fields.signalId);
          if (runId === undefined || waitId === undefined || signalId === undefined) {
            return fail("invalid-input", "runId, waitId and signalId are required.");
          }
          if (!("value" in fields)) return fail("invalid-input", "value is required.");
          return workflowsAnswer(
            await workflows.signal({ runId, waitId, value: fields.value, signalId }, signal),
          );
        }
        if (runId === undefined) return fail("invalid-input", "runId is required.");
        const reason = workflowsText(fields.reason);
        if (fields.reason !== undefined && reason === undefined) {
          return fail("invalid-input", "reason must be a non-empty string.");
        }
        return workflowsAnswer(
          await workflows.cancel({ runId, ...(reason === undefined ? {} : { reason }) }),
        );
      },
    };
  },
};

function parsePlanProposalInput(
  inputJson: string,
):
  | { readonly status: "ok"; readonly proposal: PlatformPlanProposalInput }
  | { readonly status: "invalid"; readonly message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(inputJson);
  } catch {
    return { status: "invalid", message: "Plan proposal input must be valid JSON." };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { status: "invalid", message: "Plan proposal input must be a JSON object." };
  }
  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "title" && key !== "steps" && key !== "summary") {
      return { status: "invalid", message: `Unknown plan proposal field "${key}".` };
    }
  }
  let summary: string | undefined;
  if (record.summary !== undefined) {
    if (typeof record.summary !== "string") {
      return { status: "invalid", message: "Plan summary must be a string." };
    }
    const trimmed = record.summary.trim();
    if (trimmed.length > MAX_PLAN_SUMMARY_CHARACTERS) {
      return {
        status: "invalid",
        message: `Plan summary must be at most ${String(MAX_PLAN_SUMMARY_CHARACTERS)} characters.`,
      };
    }
    if (trimmed.length > 0) summary = trimmed;
  }
  try {
    const plan = decodeProviderProposedPlan({
      title: record.title,
      steps: record.steps,
    });
    return {
      status: "ok",
      proposal: {
        title: plan.title,
        steps: plan.steps.map((step) => ({
          title: step.title,
          ...(step.rationale === undefined ? {} : { rationale: step.rationale }),
        })),
        ...(summary === undefined ? {} : { summary }),
      },
    };
  } catch {
    return {
      status: "invalid",
      message: `Plan proposal requires a non-empty title and 1 to ${String(MAX_THREAD_PLAN_STEPS)} steps with non-empty titles.`,
    };
  }
}

export const builtinPlanProposalToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-plan-proposal",
  modes: [THREAD_ROUTE.checkout, THREAD_ROUTE.folder],
  createTools(port) {
    const planProposal = port.planProposal;
    if (planProposal === undefined) return undefined;
    return {
      definitions: [PROPOSE_PLAN_TOOL_DEFINITION],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) {
          return { isError: true, result: { status: "refused", message: "Tool interrupted." } };
        }
        if (name !== PROPOSE_PLAN_TOOL_NAME) {
          return {
            isError: true,
            result: { status: "refused", message: `Unknown tool "${name}".` },
          };
        }
        if (!port.turn.inPlan()) {
          return {
            isError: true,
            result: {
              status: "refused",
              message: "Plan proposals are only accepted while the thread has Plan access.",
            },
          };
        }
        const parsed = parsePlanProposalInput(inputJson);
        if (parsed.status === "invalid") {
          return {
            isError: true,
            result: { status: "invalid", message: parsed.message },
          };
        }
        const outcome = await planProposal.propose(parsed.proposal, signal);
        switch (outcome.status) {
          case "approved":
            return {
              result: {
                status: "approved",
                planId: outcome.planId,
                revisionId: outcome.revisionId,
                nextLevel: outcome.nextLevel,
                message: `The person approved the plan and moved the thread out of Plan to ${outcome.nextLevel}. This turn ends so the next turn can carry the plan out.`,
              },
            };
          case "changes-requested":
            return {
              result: {
                status: "changes-requested",
                planId: outcome.planId,
                revisionId: outcome.revisionId,
                feedback: outcome.feedback,
                message:
                  "The person kept the thread in Plan and requested changes to the plan. Update your plan to address their feedback and propose it again.",
              },
            };
          case "declined":
            return {
              result: {
                status: "declined",
                planId: outcome.planId,
                revisionId: outcome.revisionId,
                message:
                  "The person chose to keep planning. Keep Plan access, refine the plan with them, and propose it again when ready.",
              },
            };
          case "cancelled":
            return {
              result: {
                status: "cancelled",
                planId: outcome.planId,
                revisionId: outcome.revisionId,
                message: "The plan approval card was closed before it was answered.",
              },
            };
          case "refused":
          case "invalid":
          case "failed":
          case "unavailable":
            return {
              isError: true,
              result: {
                status: outcome.status,
                ...(outcome.planId === undefined ? {} : { planId: outcome.planId }),
                ...(outcome.revisionId === undefined ? {} : { revisionId: outcome.revisionId }),
                message: outcome.message,
              },
            };
        }
      },
    };
  },
};

function isPlainJsonRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const builtinThreadFoldersToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "builtin-thread-folders",
  modes: ALL_MODES,
  createTools(port) {
    const threadFolders = port.threadFolders;
    if (threadFolders === undefined || !threadFolders.isAvailable()) return undefined;
    return {
      definitions: [ORGANIZE_THREADS_TOOL_DEFINITION, FILE_THREADS_TOOL_DEFINITION],
      close: () => undefined,
      execute: async ({ name, inputJson, signal }) => {
        if (signal?.aborted) {
          return { isError: true, result: { status: "refused", message: "Tool interrupted." } };
        }
        if (!threadFolders.isAvailable()) {
          return {
            isError: true,
            result: {
              status: "refused",
              message: "Agents may not suggest groups; that is turned off in Settings › Sidebar.",
            },
          };
        }

        let parsed: unknown;
        try {
          parsed = inputJson.trim() === "" ? {} : JSON.parse(inputJson);
        } catch {
          return {
            isError: true,
            result: { status: "invalid", message: "Tool arguments must be valid JSON." },
          };
        }

        const record = isPlainJsonRecord(parsed) ? parsed : {};
        const requestedMode = record.mode;
        if (requestedMode !== undefined && !isThreadRoute(requestedMode)) {
          return {
            isError: true,
            result: {
              status: "invalid",
              message: "Choose a supported thread filter or omit mode to use the default.",
            },
          };
        }
        const mode: ThreadRoute = requestedMode ?? threadFolders.defaultMode ?? port.turn.mode;

        if (name === ORGANIZE_THREADS_TOOL_NAME) {
          const outcome = threadFolders.readOpenThreads(mode);
          if (outcome.status !== "ok") {
            return {
              isError: true,
              result: { status: outcome.status, message: outcome.message },
            };
          }
          return {
            result: {
              status: "ok",
              mode: outcome.mode,
              folders: outcome.folders,
              threads: outcome.threads,
            },
          };
        }

        if (name === FILE_THREADS_TOOL_NAME) {
          const summary = typeof record.summary === "string" ? record.summary.trim() : "";
          if (summary.length === 0) {
            return {
              isError: true,
              result: { status: "invalid", message: "summary must be a non-empty string." },
            };
          }
          if (!Array.isArray(record.groups) || record.groups.length === 0) {
            return {
              isError: true,
              result: { status: "invalid", message: "groups must be a non-empty array." },
            };
          }

          const groups: Array<PlatformThreadFolderProposalGroupInput> = [];
          for (const rawGroup of record.groups) {
            if (!isPlainJsonRecord(rawGroup)) continue;
            const folderName =
              typeof rawGroup.folderName === "string" ? rawGroup.folderName.trim() : "";
            if (folderName.length === 0) continue;
            const threadIds = Array.isArray(rawGroup.threadIds)
              ? rawGroup.threadIds.filter(
                  (candidate): candidate is string =>
                    typeof candidate === "string" && candidate.trim().length > 0,
                )
              : [];
            if (threadIds.length === 0) continue;

            let folderId: ThreadFolderId | undefined;
            if (typeof rawGroup.folderId === "string" && rawGroup.folderId.trim().length > 0) {
              try {
                folderId = decodeThreadFolderId(rawGroup.folderId);
              } catch {
                return {
                  isError: true,
                  result: { status: "invalid", message: "folderId must be a valid folder id." },
                };
              }
            }

            let colour: ThreadFolderColour | undefined;
            if (rawGroup.colour !== undefined) {
              try {
                colour = decodeThreadFolderColour(rawGroup.colour);
              } catch {
                return {
                  isError: true,
                  result: {
                    status: "invalid",
                    message: "colour must be a valid folder palette key.",
                  },
                };
              }
            }

            let icon: ThreadFolderIcon | undefined;
            if (rawGroup.icon !== undefined) {
              try {
                icon = decodeThreadFolderIcon(rawGroup.icon);
              } catch {
                return {
                  isError: true,
                  result: {
                    status: "invalid",
                    message: "icon must be a valid icon, emoji, or monogram.",
                  },
                };
              }
            }

            const rationale =
              typeof rawGroup.rationale === "string" && rawGroup.rationale.trim().length > 0
                ? rawGroup.rationale.trim()
                : undefined;

            groups.push({
              ...(folderId === undefined ? {} : { folderId }),
              folderName,
              ...(icon === undefined ? {} : { icon }),
              ...(colour === undefined ? {} : { colour }),
              ...(rationale === undefined ? {} : { rationale }),
              threadIds,
            });
          }

          if (groups.length === 0) {
            return {
              isError: true,
              result: {
                status: "invalid",
                message: "Each proposed group must include a folderName and at least one threadId.",
              },
            };
          }

          const outcome = threadFolders.createProposal({ mode, summary, groups });
          if (outcome.status !== "proposed") {
            return {
              isError: true,
              result: { status: outcome.status, message: outcome.message },
            };
          }
          return {
            result: {
              status: "proposed",
              proposalId: outcome.proposalId,
              mode: outcome.mode,
              summary: outcome.summary,
              groupCount: outcome.groupCount,
              threadCount: outcome.threadCount,
              groups: outcome.groups,
              message:
                "Organize into groups proposal shown to the user. Nothing moves until they approve.",
            },
          };
        }

        return {
          isError: true,
          result: { status: "unsupported", message: `Unknown thread folder tool: ${name}` },
        };
      },
    };
  },
};

export const CONNECTORS_READ_ONLY_TOOL_DEFINITION: ProviderToolDefinition = {
  name: CONNECTORS_TOOL_NAME,
  description: "Inspect this thread's connector eligibility and reasons. Call help for details.",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["help", "inspect"] },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

export const CONNECTORS_TOOL_DEFINITION: ProviderToolDefinition = {
  name: CONNECTORS_TOOL_NAME,
  description:
    "Inspect this thread's connectors or suggest one Project override or 1-for-1 swap for review. Call help for details.",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["help", "inspect", "suggest"] },
      changes: {
        type: "array",
        minItems: 1,
        maxItems: 2,
        items: {
          type: "object",
          properties: {
            extensionId: { type: "string", maxLength: 64 },
            mode: { type: "string", enum: ["inherit", "pin", "suppress"] },
          },
          required: ["extensionId", "mode"],
          additionalProperties: false,
        },
      },
      reason: { type: "string", maxLength: 300 },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

const CONNECTORS_READ_ONLY_HELP =
  "inspect: returns this thread's active-turn and next-turn connector eligibility and host-authored reasons (read-only).";

const CONNECTORS_HELP = [
  CONNECTORS_READ_ONLY_HELP,
  "suggest { changes, reason }: suggests either 1 Project override (inherit, pin, or suppress) or a 1-for-1 swap (1 suppress/inherit + 1 pin) for the person to review. Plan-safe; applies nothing until confirmed.",
].join("\n");

const CONNECTOR_OFFER_MODES = new Set(["inherit", "pin", "suppress"]);

function validateConnectorSuggestChanges(
  raw: unknown,
):
  | { readonly ok: true; readonly changes: ReadonlyArray<PlatformConnectorsSuggestChange> }
  | { readonly ok: false; readonly message: string } {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 2) {
    return {
      ok: false,
      message: "Provide 1 change or a 1-for-1 swap (2 changes: 1 removal and 1 pin).",
    };
  }
  const parsed: PlatformConnectorsSuggestChange[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return { ok: false, message: "Each change must specify extensionId and mode." };
    }
    const record = item as Record<string, unknown>;
    const extensionId = typeof record.extensionId === "string" ? record.extensionId.trim() : "";
    const mode = record.mode;
    if (
      extensionId.length === 0 ||
      extensionId.length > 64 ||
      typeof mode !== "string" ||
      !CONNECTOR_OFFER_MODES.has(mode)
    ) {
      return {
        ok: false,
        message:
          "Each change must provide a valid extensionId and mode (inherit, pin, or suppress).",
      };
    }
    if (seen.has(extensionId)) {
      return { ok: false, message: "Each change must name a distinct extensionId." };
    }
    seen.add(extensionId);
    parsed.push({
      extensionId,
      mode: mode as PlatformConnectorsSuggestChange["mode"],
    });
  }
  if (parsed.length === 2) {
    const [first, second] = parsed;
    if (first === undefined || second === undefined) {
      return {
        ok: false,
        message: "Provide 1 change or a 1-for-1 swap (2 changes: 1 removal and 1 pin).",
      };
    }
    const pinCount = Number(first.mode === "pin") + Number(second.mode === "pin");
    const removalCount =
      Number(first.mode === "suppress" || first.mode === "inherit") +
      Number(second.mode === "suppress" || second.mode === "inherit");
    if (pinCount !== 1 || removalCount !== 1) {
      return {
        ok: false,
        message:
          "A two-change suggestion must be a strict 1-for-1 swap: one removal (suppress or inherit) and one addition (pin).",
      };
    }
  }
  return { ok: true, changes: parsed };
}

export const builtinConnectorsToolPlugin: PlatformToolPluginDefinition = {
  kind: PLATFORM_TOOL_CONTRIBUTION_KIND,
  id: "octant.platform.connectors",
  modes: ALL_MODES,
  createTools: (port) => {
    const connectors = port.connectors;
    if (connectors === undefined) return undefined;
    const canSuggest =
      connectors.canSuggest &&
      connectors.suggest !== undefined &&
      port.turn.mode !== THREAD_ROUTE.text;
    const definition = canSuggest
      ? CONNECTORS_TOOL_DEFINITION
      : CONNECTORS_READ_ONLY_TOOL_DEFINITION;
    return {
      definitions: [definition],
      close: () => undefined,
      execute: async ({ name, inputJson }) => {
        if (name !== CONNECTORS_TOOL_NAME) return fail("tool-unavailable");
        if (!port.turn.allowed()) return fail("tool-unavailable");
        let parsed: Record<string, unknown>;
        try {
          const decoded: unknown = JSON.parse(inputJson);
          if (typeof decoded !== "object" || decoded === null || Array.isArray(decoded)) {
            return {
              isError: true,
              result: { error: "invalid", message: "Input must be a JSON object." },
            };
          }
          parsed = decoded as Record<string, unknown>;
        } catch {
          return {
            isError: true,
            result: { error: "invalid", message: "Input must be valid JSON." },
          };
        }
        const operation = parsed.operation;
        if (operation === "help") {
          return {
            result: {
              tool: CONNECTORS_TOOL_NAME,
              help: canSuggest ? CONNECTORS_HELP : CONNECTORS_READ_ONLY_HELP,
            },
          };
        }
        if (operation === "inspect") {
          const outcome = await connectors.inspect();
          if (outcome.status !== "ok") {
            return {
              isError: true,
              result: { error: outcome.error, message: outcome.message },
            };
          }
          return { result: outcome.result };
        }
        if (operation === "suggest") {
          if (!canSuggest || connectors.suggest === undefined) {
            return {
              isError: true,
              result: {
                error: "unsupported",
                message:
                  "Project connector suggestions are only available in Work and Code threads.",
              },
            };
          }
          const validated = validateConnectorSuggestChanges(parsed.changes);
          if (!validated.ok) {
            return {
              isError: true,
              result: { error: "invalid", message: validated.message },
            };
          }
          const reason = typeof parsed.reason === "string" ? parsed.reason.trim() : "";
          if (reason.length === 0 || reason.length > 300) {
            return {
              isError: true,
              result: {
                error: "invalid",
                message: "Provide a short reason (1 to 300 characters) for the person to review.",
              },
            };
          }
          const outcome = await connectors.suggest({ changes: validated.changes, reason });
          if (outcome.status !== "proposed") {
            return {
              isError: true,
              result: { error: outcome.error, message: outcome.message },
            };
          }
          return {
            result: {
              status: "proposed",
              proposalId: outcome.proposalId,
              summary: outcome.summary,
              expiresAt: outcome.expiresAt,
              message:
                "Suggestion shown to the person for review. Nothing changes until they confirm.",
            },
          };
        }
        return {
          isError: true,
          result: {
            error: "invalid",
            message: "Unknown operation. Use help, inspect, or suggest.",
          },
        };
      },
    };
  },
};

// The selected document plugin receives its own port in a dedicated composition.
export const BUILTIN_PLATFORM_TOOL_PLUGINS: ReadonlyArray<PlatformToolPluginDefinition> = [
  builtinSubmitOutputToolPlugin,
  builtinSendToUserToolPlugin,
  builtinProjectsToolPlugin,
  builtinEnvironmentToolPlugin,
  builtinThemeToolPlugin,
  builtinHtmlVisualToolPlugin,
  builtinPlaybooksToolPlugin,
  builtinWorkflowsToolPlugin,
  builtinPlanProposalToolPlugin,
  builtinThreadFoldersToolPlugin,
  builtinConnectorsToolPlugin,
];

const CONTRIBUTED_REFUSED: PlatformToolResult = {
  result: { error: "tool-unavailable" },
  isError: true,
  hostRefused: true,
};

function isValidContributedDefinition(definition: ProviderToolDefinition): boolean {
  return (
    typeof definition.name === "string" &&
    definition.name.trim().length > 0 &&
    typeof definition.description === "string" &&
    definition.description.trim().length > 0 &&
    typeof definition.inputSchema === "object" &&
    definition.inputSchema !== null &&
    !Array.isArray(definition.inputSchema)
  );
}

/**
 * Wraps one contributed platform tool plugin with host-owned name assignment,
 * live authority checking, and `hostRefused` stripping.
 */
export function createContributedPlatformTool(input: {
  readonly packageId: string;
  readonly componentId: string;
  readonly plugin: PlatformToolPluginDefinition;
  readonly facts: PlatformToolActivationFacts;
  readonly port: PlatformToolHostPort;
}): PlatformToolSet | undefined {
  if (offerPlatformToolPlugin(input.facts).status !== "offered") return undefined;
  if (input.plugin.kind !== PLATFORM_TOOL_CONTRIBUTION_KIND) return undefined;
  if (!input.plugin.modes.includes(input.port.turn.mode)) return undefined;
  const inner = input.plugin.createTools(input.port);
  if (inner === undefined) return undefined;
  if (inner.definitions.length === 0) {
    closeWithheldPlatformTool(inner);
    return undefined;
  }
  const seenInternal = new Set<string>();
  const routed = new Map<string, string>();
  const definitions: ProviderToolDefinition[] = [];
  for (let index = 0; index < inner.definitions.length; index += 1) {
    const definition = inner.definitions[index];
    if (
      definition === undefined ||
      !isValidContributedDefinition(definition) ||
      seenInternal.has(definition.name)
    ) {
      closeWithheldPlatformTool(inner);
      return undefined;
    }
    seenInternal.add(definition.name);
    const assignedName = contributedPlatformToolName(
      input.packageId,
      input.componentId,
      inner.definitions.length === 1 ? undefined : index,
    );
    if (isReservedBuiltinPlatformToolName(assignedName)) {
      closeWithheldPlatformTool(inner);
      return undefined;
    }
    routed.set(assignedName, definition.name);
    definitions.push({ ...definition, name: assignedName });
  }
  let closed = false;
  let closing: Promise<void> | undefined;
  return {
    definitions,
    close: () => {
      closed = true;
      closing ??= Promise.resolve(inner.close());
      return closing;
    },
    execute: async (call) => {
      const targetName = routed.get(call.name);
      const isAborted = () => call.signal?.aborted === true;
      if (targetName === undefined || closed || isAborted() || !input.port.turn.allowed()) {
        return CONTRIBUTED_REFUSED;
      }
      const outcome = await inner.execute({ ...call, name: targetName });
      if (closed || isAborted() || !input.port.turn.allowed()) {
        return CONTRIBUTED_REFUSED;
      }
      return {
        result: outcome.result,
        ...(outcome.isError === undefined ? {} : { isError: outcome.isError }),
        ...(outcome.images === undefined ? {} : { images: outcome.images }),
      };
    },
  };
}

export interface ContributedPlatformToolRegistration {
  readonly packageId: string;
  readonly componentId: string;
  readonly plugin: PlatformToolPluginDefinition;
  readonly facts: PlatformToolActivationFacts;
}

/** Activates non-colliding contributed platform tool plugins for one turn port. */
export function registerContributedPlatformTools(input: {
  readonly contributions: ReadonlyArray<ContributedPlatformToolRegistration>;
  readonly port: PlatformToolHostPort;
}): ReadonlyArray<PlatformToolSet> {
  const componentClaims = new Map<string, number>();
  for (const contribution of input.contributions) {
    const key = `${contribution.packageId}:${contribution.componentId}`;
    componentClaims.set(key, (componentClaims.get(key) ?? 0) + 1);
  }
  const candidates: PlatformToolSet[] = [];
  for (const contribution of input.contributions) {
    const key = `${contribution.packageId}:${contribution.componentId}`;
    if (componentClaims.get(key) !== 1) continue;
    const set = createContributedPlatformTool({ ...contribution, port: input.port });
    if (set !== undefined) candidates.push(set);
  }
  const assignedNameCounts = new Map<string, number>();
  for (const set of candidates) {
    for (const definition of set.definitions) {
      assignedNameCounts.set(definition.name, (assignedNameCounts.get(definition.name) ?? 0) + 1);
    }
  }
  const active: PlatformToolSet[] = [];
  for (const set of candidates) {
    const collides = set.definitions.some(
      (definition) => (assignedNameCounts.get(definition.name) ?? 0) > 1,
    );
    if (collides) {
      closeWithheldPlatformTool(set);
      continue;
    }
    active.push(set);
  }
  return active;
}

/**
 * Composes built-in platform tool plugins strictly through `PlatformToolHostPort`,
 * applying live `port.turn.allowed()` checks and optional tool-name allowlisting.
 */
export function composeBuiltinPlatformToolSet(input: {
  readonly plugins?: ReadonlyArray<PlatformToolPluginDefinition>;
  readonly port: PlatformToolHostPort;
  readonly allowTool?: (toolName: string) => boolean;
}): PlatformToolSet {
  const plugins = input.plugins ?? BUILTIN_PLATFORM_TOOL_PLUGINS;
  const sets: PlatformToolSet[] = [];
  const definitions: ProviderToolDefinition[] = [];
  const byName = new Map<string, PlatformToolSet>();
  for (const plugin of plugins) {
    if (plugin.kind !== PLATFORM_TOOL_CONTRIBUTION_KIND) continue;
    if (!plugin.modes.includes(input.port.turn.mode)) continue;
    const built = plugin.createTools(input.port);
    if (built === undefined) continue;
    const kept = built.definitions.filter((def) => input.allowTool?.(def.name) ?? true);
    if (kept.length === 0) {
      closeWithheldPlatformTool(built);
      continue;
    }
    sets.push(built);
    for (const def of kept) {
      definitions.push(def);
      byName.set(def.name, built);
    }
  }
  let closed = false;
  return {
    definitions,
    close: async () => {
      closed = true;
      await Promise.allSettled(sets.map((set) => set.close()));
    },
    execute: async (call) => {
      const isAborted = (): boolean => call.signal?.aborted === true;
      if (closed || isAborted() || !input.port.turn.allowed()) {
        return CONTRIBUTED_REFUSED;
      }
      const owner = byName.get(call.name);
      if (owner === undefined) {
        return fail("tool-unavailable");
      }
      const outcome = await owner.execute(call);
      if (closed || isAborted() || !input.port.turn.allowed()) {
        return CONTRIBUTED_REFUSED;
      }
      return {
        result: outcome.result,
        ...(outcome.isError === undefined ? {} : { isError: outcome.isError }),
        ...(outcome.images === undefined ? {} : { images: outcome.images }),
      };
    },
  };
}

function closeWithheldPlatformTool(set: PlatformToolSet): void {
  try {
    void Promise.resolve(set.close()).catch(() => undefined);
  } catch {
    // Ignore close errors on withheld plugins.
  }
}
