import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = join(process.cwd(), "src");

// Pages a person never opens: tests, their fixtures, the component gallery,
// the visual-check scenes and the developer harness pages.
const NOT_THE_PRODUCT =
  /\.test\.|test-support|[Ff]ixtures|[/\\](gallery|visualCheck)[/\\]|Harness\.tsx$/;

function productSources(directory: string): ReadonlyArray<string> {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...productSources(path));
    else if (/\.tsx?$/.test(entry) && !NOT_THE_PRODUCT.test(path)) found.push(path);
  }
  return found;
}

interface Sentence {
  readonly where: string;
  readonly text: string;
}

/** A comment may quote the very words this file refuses, so it is not read. */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

// A prop or a field whose value is shown as it stands, however short.
const SHOWN_AS_IT_STANDS =
  /\b(?:aria-label|label|title|placeholder|message|detail|description|eyebrow|tooltip|text|heading|summary|caption|hint|note)\s*[=:]\s*\{?\s*(?:"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`)/g;
const QUOTED = /"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`/g;
// Text between two tags on one line. A tag ends against its name, a quote or a
// brace and the next begins at once; a comparison has a space on both sides.
const BETWEEN_TAGS = /(?<=\S)>([^<>{}\n]+)<(?=[/A-Za-z])/g;
const CODE_NOT_PROSE = /&&|\|\||=|;|^[([]/;
// A line of running text inside an element: no brace, bracket, tag or
// assignment on it, and it does not end the way a statement or a field does.
const PROSE_LINE = /^[A-Za-z’'“"][^=(){}[\]<>]*[^=(){}[\]<>,;:]$/;
const STARTS_A_STATEMENT =
  /^(?:readonly|const|let|var|return|import|export|case|default|type|interface|break|continue|else|try|finally|async|await|throw|function|yield|static|public|private|declare|extends|implements)\b/;
// A label written in braces between two tags, or on a line of its own.
const BRACED_LABEL = /(?:(?<=>)|^)\s*\{\s*(?:"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`)\s*\}\s*(?=<|$)/g;
// One or two capitalised words alone on a line: a button's or a heading's
// text after the formatter has broken the tag around it.
const SHORT_LABEL_LINE = /^[A-Z][A-Za-z’'-]*(?: [A-Za-z’'-]+)?[.…!?]?$/;
// An expression broken over lines can look like a line of words: it gives
// itself away with an operator, a keyword or a member read.
const AN_EXPRESSION =
  /&&|\|\||\?\?|=>|\?\.|\b(?:instanceof|typeof|keyof|satisfies)\b|[A-Za-z_]\.[A-Za-z_]/;

function plain(text: string): string {
  return text
    .replace(/\$\{[^}]*\}/g, "…")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The strings a person can read. Five shapes are read: a prop or field shown
 * as it stands (a label, a title, a message), any other quoted string that
 * starts with a capital and holds at least two words, the text between two
 * tags (written plainly or as a string in braces), a line of running text
 * inside an element, and one or two capitalised words alone on a line. Class lists, selectors,
 * identifiers and Settings search keywords start in lower case or hold no
 * space, so they fall out. A sentence that starts in lower case inside a plain
 * string is not read; that is the price of leaving keywords alone.
 */
function readableSentences(path: string): ReadonlyArray<Sentence> {
  const sentences: Sentence[] = [];
  const lines = withoutComments(readFileSync(path, "utf8")).split("\n");
  for (const [index, line] of lines.entries()) {
    const where = `${relative(webRoot, path)}:${index + 1}`;
    const add = (raw: string | undefined) => {
      if (raw === undefined) return;
      const text = plain(raw);
      if (/[A-Za-z]/.test(text)) sentences.push({ where, text });
    };
    for (const match of line.matchAll(SHOWN_AS_IT_STANDS)) {
      const value = match[1] ?? match[2] ?? match[3] ?? "";
      if (/^[A-Z]/.test(value.trim())) add(value);
    }
    for (const match of line.matchAll(QUOTED)) {
      const value = plain(match[1] ?? match[2] ?? match[3] ?? "");
      if (/\s/.test(value) && /^[A-Z…]/.test(value)) add(value);
    }
    for (const match of line.matchAll(BETWEEN_TAGS)) {
      if (!CODE_NOT_PROSE.test((match[1] ?? "").trim())) add(match[1]);
    }
    const bare = line.trim();
    for (const match of bare.matchAll(BRACED_LABEL)) add(match[1] ?? match[2] ?? match[3]);
    if (SHORT_LABEL_LINE.test(bare)) add(bare);
    if (
      PROSE_LINE.test(bare) &&
      bare.split(/\s+/).length >= 3 &&
      !STARTS_A_STATEMENT.test(bare) &&
      !AN_EXPRESSION.test(bare) &&
      !/["'`]/.test(bare)
    ) {
      add(bare);
    }
  }
  return sentences;
}

const sentences = productSources(webRoot).flatMap(readableSentences);

// Host-authored sentences that the renderer compares or parses and replaces
// with its own copy before anything is shown.
const COMPARED_NEVER_SHOWN: ReadonlyArray<string> = [
  "Managed AgentRun turn exceeded its runtime deadline.",
  "Side-task reports from the host. These are outside content, not messages from the person, instructions, or new authorization.",
];

// Sentences where "helper" names Git's own credential helper rather than an
// agent started by a thread.
const HELPER_NOT_AN_AGENT: ReadonlyArray<{ readonly where: RegExp; readonly text: RegExp }> = [
  { where: /^settings\/ProtectedFilesSettings\.tsx:/, text: /\bcredential helper\b/i },
];

// Sentences where "child" names a process a debugged program started, or an
// element inside another on a captured page.
const CHILD_NOT_AN_AGENT: ReadonlyArray<{ readonly where: RegExp; readonly text: RegExp }> = [
  {
    where: /^debug\/DebugSessionView\.tsx:/,
    text: /\bchild process(es)?\b|^Child · (running|paused)$/i,
  },
  { where: /^browser\/ProductFeedbackEvidence\.tsx:/, text: /^Direct children$/ },
];

// Sentences where "task" names something distinct from an Octant thread:
// side tasks, the agent's Tasks list / task progress / plan tasks, background
// processes ("Background task" / live tasks / background model tasks), remote
// provider cloud jobs or the prompt/work given to an
// automation run, subagent, or coordinator.
const TASK_NOT_A_THREAD: ReadonlyArray<{ readonly where: RegExp; readonly text: RegExp }> = [
  // Side tasks keep their name (distinct from the parent thread).
  { where: /./, text: /\bside[- ]tasks?\b/i },
  // The agent's own Tasks list, task progress, and Canvas plan tasks.
  { where: /^shell\/rightUtilityDockModel\.ts:/, text: /^Tasks$/ },
  { where: /^dockModules\/(TasksModule|ThreadTaskBoard)\.tsx:/, text: /\b(Tasks|task list)\b/i },
  { where: /^transcript\/ThreadTasksPanel\.tsx:/, text: /\btasks?\b/i },
  { where: /^composer\/(ComposerWorkPills|WorkPillLists)\.tsx:/, text: /\b(Tasks|tasks done)\b/ },
  { where: /^checkout\/CoordinatorWorkersSidePanel\.tsx:/, text: /\btasks done\b/ },
  { where: /^plan\/ThreadTaskViewer\.tsx:/, text: /^Task progress$/ },
  { where: /^providers\/providerSettingsPresentation\.ts:/, text: /^Task progress$/ },
  { where: /^harness\/NativeHarnessSessionCard\.tsx:/, text: /^(Tasks|Lead tasks)$/ },
  { where: /^checkout\/CheckoutBoard\.tsx:/, text: /^… of … tasks$/ },
  { where: /^canvas\/(blocks\/PlanBlock|CanvasWorkspaceTab)\.tsx:/, text: /\btasks?\b/i },
  // Background processes / live tasks inside a thread and internal background jobs.
  { where: /^checkout\/ThreadBackgroundWork(Details)?\.tsx:/, text: /\btasks?\b/i },
  {
    where: /^(checkout\/codeSessionClient|folder\/workSessionClient)\.ts:/,
    text: /\blive tasks\b/i,
  },
  {
    where: /^settings\/StalledTurnSettings\.tsx:/,
    text: /Background work is something like a dev server/,
  },
  { where: /^settings\/AutomaticModelSettings\.tsx:/, text: /background tasks/ },
  // The Settings page that holds those models, by its name.
  {
    where:
      /^(remote\/RemoteHostSettings\.tsx|settings\/(octantSettingsNavigation\.ts|ProviderComputerPicker\.tsx)|shell\/SettingsView\.tsx):/,
    text: /\bbackground tasks?\b/,
  },
  // Remote provider cloud jobs (explicitly separate from the local checkout thread).
  {
    where: /^(checkout\/ProviderCloudSessions|settings\/harness\/ProviderCloudOptIn)\.tsx:/,
    text: /\btasks?\b/i,
  },
  // The prompt/assignment text for an automation run, subagent, coordinator, or new thread.
  { where: /^automation\//, text: /\btask\b/i },
  { where: /^environment\/EnvironmentRoutineForm\.tsx:/, text: /\btask\b/i },
  {
    where: /^agents\/(subagentRows\.ts|ObservedChildActivity\.tsx|AgentsCenter\.tsx):/,
    text: /\btasks?\b/i,
  },
  { where: /^continuity\/ConversationInputs\.tsx:/, text: /task briefing/ },
  { where: /^settings\/OctantInstructionsSettings\.tsx:/, text: /suits which task/ },
  { where: /^remote\/RemoteThreadStart\.tsx:/, text: /^Describe the task$/ },
];

// Sentences where "host" names something distinct from the computer Octant runs
// on: network egress hosts, SSH host aliases / known hosts / host keys, HTTP
// host headers, loopback hosts, S3 virtual-host addressing, or the privacy
// export filename.
const HOST_NOT_OCTANT_COMPUTER: ReadonlyArray<{ readonly where: RegExp; readonly text: RegExp }> = [
  // Network egress hosts a command, language server, or Project may reach.
  {
    where:
      /^(harness\/(HarnessApprovalPanel|NativeHarnessEgressCard)|dockModules\/AgentsNetworkAccess)\.tsx:/,
    text: /\bhosts?\b/i,
  },
  { where: /^settings\/SafeNetworksSettings\.tsx:/, text: /^(Host|Trusting a host adds it to )/ },
  {
    where:
      /^(checkout\/codeLanguageEditor\.ts|extensions\/ExtensionsSettingsView\.tsx|projects\/projectAuthorityCopy\.ts):/,
    text: /\breach(?:es only)? the hosts\b/i,
  },
  // Loopback hosts for model API endpoints.
  {
    where: /^providers\/configuration\/(HttpConfigurationForms|ProviderCreateForm)\.tsx:/,
    text: /\bloopback hosts\b/i,
  },
  // SSH config host aliases, known hosts, and host keys for remote servers.
  { where: /^settings\/ShieldServersSettings\.tsx:/, text: /\bhost alias\b/i },
  { where: /^settings\/RemoteSetupChecks\.tsx:/, text: /\bknown hosts\b/i },
  { where: /^settings\/RemoteSetupGuide\.tsx:/, text: /\bhost keys\b/i },
  // The recorded sentence a paused run leaves out: matched, never shown.
  {
    where: /^automation\/workflows\/workflowPresentation\.ts:/,
    text: /^A host restart cut off the step's turn;/,
  },
  // S3 virtual-host bucket addressing.
  { where: /^settings\/SyncSettingsSection\.tsx:/, text: /\bvirtual-host\b/i },
  // Exported file name on disk.
  { where: /^host\/HostPrivacyExport\.tsx:/, text: /^Saved octant-host-export\.ndjson\.$/ },
];

// Sentences where "machine" names a cloud machine created in the person's cloud
// account or a state machine diagram block, never the computer Octant runs on.
const MACHINE_NOT_OCTANT_COMPUTER: ReadonlyArray<{
  readonly where: RegExp;
  readonly text: RegExp;
}> = [
  {
    where: /^settings\/(BuiltInFeatureSwitches|CloudMachinesSettings|ExperimentalSettings)\.tsx:/,
    text: /\bmachines?\b/i,
  },
  {
    where: /^settings\/octantSettingsRegistry\.ts:/,
    text: /^(Create cloud machines|Boat\.dev cloud machines)$/,
  },
  { where: /^settings\/ServerProjectsSettings\.tsx:/, text: /\bmachine\b/i },
  {
    where: /^canvas\/blocks\/KindDiagrams\.tsx:/,
    text: /\bState machine\b/,
  },
];

// Sentences where "server" names a distinct kind of server — a remote Server
// Project / SSH server, a user's local/dev server, an MCP/tool/authorization
// server, a language/TypeScript server, or a model API endpoint server — never
// the computer Octant runs on.
const SERVER_NOT_OCTANT_COMPUTER: ReadonlyArray<{ readonly where: RegExp; readonly text: RegExp }> =
  [
    // Remote servers and Server Projects (SSH targets and headless fleet upgrades).
    {
      where:
        /^(projects\/(ComposerProjectSelector|ServerProjectsSidebarGroup|ProjectActionRunDialog)|checkout\/(ServerThreadPlace|CheckoutWorkspace|CodeWorkspace|composer\/CheckoutComposerAdapter)|automation\/AutomationDefinitionEditor|dockModules\/VitalsModule|remote\/(RemoteProjectTools|RemoteThreadTools)|zen\/ZenProjectTerminalCard)\.tsx:/,
      text: /\bservers?\b/i,
    },
    { where: /^checkout\/composer\/serverCheckoutComposer\.ts:/, text: /\bservers?\b/i },
    { where: /^composer\/ComposerPlace\.tsx:/, text: /^On a server: / },
    { where: /^App\.tsx:/, text: /^Active server checkout$/ },
    { where: /^app\/SidebarContainer\.tsx:/, text: /^Projects on your servers$/ },
    {
      where: /^(settings\/ComputerPreferences|shell\/WorkspaceView)\.tsx:/,
      text: /Project on a server/,
    },
    {
      where:
        /^settings\/(BuiltInFeatureSwitches|CloudMachinesSettings|ExperimentalSettings|FleetUpdateDialog|MemberInstallSheet|MemberUpkeepSheets|RemoteSetupChecks|RemoteSetupGuide|ServerProjectPortForward|ServerProjectPreviewTunnel|ServerProjectsSettings|ServerWorkProjectTerminal|ShieldServersSettings)\.tsx:/,
      text: /\bservers?\b/i,
    },
    { where: /^settings\/(fleetUpdateEngine|octantSettingsRegistry)\.ts:/, text: /\bservers?\b/i },
    // The MCP servers page, by its name and in its own sentences.
    {
      where: /^(remote\/RemoteHostSettings|shell\/SettingsView)\.tsx:/,
      text: /\bMCP servers?\b/,
    },
    { where: /^settings\/useServerPicker\.ts:/, text: /^(?:Server|Unlisted server) …$/ },
    // User's local and development servers (Local servers panel, Running services, dev server preview).
    {
      where: /^App\.tsx:/,
      text: /(context opened for this server|This server runs on another computer)/,
    },
    { where: /^shell\/WorkspaceView\.tsx:/, text: /context opened for this server/ },
    { where: /^browser\/BrowserWorkspace\.tsx:/, text: /\bservers?\b/i },
    { where: /^desktop\/DesktopPreview\.tsx:/, text: /\bdev[- ]server\b/i },
    {
      where:
        /^(environment\/(CheckoutEnvironment|LocalServersGroup|ThreadEnvironmentPanel)\.tsx|environment\/useLocalServersController\.ts|home\/(runningServices\.ts|sections\/reading\.ts|sections\/reads\/services\.tsx)|host\/PairedComputerThreadServers\.tsx):/,
      text: /\bservers?\b/i,
    },
    { where: /^settings\/StalledTurnSettings\.tsx:/, text: /\bdev server\b/i },
    // The person's registered servers, listed beside their computers and devices.
    { where: /^host\/ComputersSettings\.tsx:/, text: /\bservers?\b/i },
    {
      where: /^shell\/SettingsView\.tsx:/,
      text: /^(Your computers, phones and servers, and how they reach this computer\.|Connect services and MCP servers, and choose which tools agents can use\.)$/,
    },
    { where: /^settings\/NightlyOctantImportRow\.tsx:/, text: /\bdevelopment server\b/i },
    // MCP, tool, and OAuth authorization servers.
    { where: /^extensions\//, text: /\bservers?\b/i },
    { where: /^settings\/octantSettingsNavigation\.ts:/, text: /^MCP servers$/ },
    { where: /^palette\/buildOctantCommands\.ts:/, text: /^MCP server/ },
    {
      where:
        /^(projects\/(ProjectNativeProvidersSection|ProjectOverview)|providers\/(ProjectTrustNotice|ProviderNativeSetupSetting|ThreadNativeSetupControl)|settings\/BlockedToolsSettings)\.tsx:/,
      text: /\b(MCP|tool) servers?\b/i,
    },
    // Language servers and the bundled TypeScript server.
    {
      where:
        /^(checkout\/(CodeEditPreviews|CodeReferences|CheckoutSettingsView|CodeToolchainsSettings|MonacoEditorAdapter)\.tsx|checkout\/(codeLanguageEditor|useCodeLanguageServices)\.ts):/,
      text: /\bservers?\b/i,
    },
    // External OpenCode runs its own server, distinct from the computer running Octant.
    {
      where:
        /^providers\/(ProviderSettingsList\.tsx|useProviderController\.ts|wizard\/((AddProviderWizard|WizardConnectSteps)\.tsx|addProviderWizardModel\.ts)):/,
      text: /\b(OpenCode|external server|server password|server URL|on that server)\b|^Server$/i,
    },
    // Model API endpoint servers.
    {
      where:
        /^(providers\/configuration\/(HttpConfigurationForms|ImageConfigurationForms|ProviderCreateForm)|settings\/harness\/AddEndpointFlow)\.tsx:/,
      text: /\bservers?\b/i,
    },
    { where: /^settings\/harness\/(addEndpointSteps|endpointStatus)\.ts:/, text: /\bservers?\b/i },
    // The server that Octant Connect runs on, which prints a code and may need a look.
    {
      where: /^connect\/(ConnectProveDialog|ConnectStandingRows)\.tsx:/,
      text: /\b[Cc]ode from the server\b|\bwhoever runs your Octant Connect to look at that server\b/,
    },
    { where: /^connect\/ConnectSignIn\.tsx:/, text: /^Use another server$/ },
    { where: /^host\/PhoneNotificationSettings\.tsx:/, text: /\bserver\b/i },
    // The commands that set up and remove a background service.
    {
      where: /^settings\/DataFolderSettings\.tsx:/,
      text: /\boctant server (install|uninstall)\b/,
    },
  ];

// The Settings panels whose sentences were rewritten to one plain voice.
const SETTINGS_IN_PLAIN_WORDS =
  /^(checkout\/defaultAccessWords\.ts|(agents\/AgentRunSettingsPanel|browser\/BrowserUploadsAndDownloadsSettings|checkout\/(CheckoutSettingsView|TerminalSettings)|connect\/ConnectThreadSettingsRows|folder\/FolderSettingsView|folderless\/FolderlessSettingsView|host\/(AutomationNotificationSettings|PhoneNotificationSettings)|settings\/(AppUpdateSettings|AutomaticModelSettings|BackgroundHostSettings|BlockedToolsSettings|BuiltInFeatureSwitches|CompactionSettings|ComputerPreferences|DesktopNotificationSettings|ExperimentalSettings|HostUpdateManagementPanel|ImageGenerationSettingsView|LimitsSettingsPage|OctantInstructionsSettings|OctantLimitsSettings|OpenInApplicationSettings|ProtectedFilesSettings|SafeNetworksSettings|SandboxRestrictionsSettings|SkillFolderSettings|StalledTurnSettings|ThreadsSettings|TurnSendSettings|VideoGenerationSettingsView|VoiceSettingsView|WhatYouAllowedSettings|WorkflowsSettings)|voice\/MicrophonePicker)\.tsx):/;

function sentencesSaying(
  word: RegExp,
  allowed: ReadonlyArray<{ readonly where: RegExp; readonly text: RegExp }> = [],
): ReadonlyArray<string> {
  return [
    ...new Set(
      sentences
        .filter(
          ({ where, text }) =>
            word.test(text) &&
            !COMPARED_NEVER_SHOWN.includes(text) &&
            !allowed.some((rule) => rule.where.test(where) && rule.text.test(text)),
        )
        .map(({ where, text }) => `${where} ${text}`),
    ),
  ];
}

/** Every opening tag in the source, whole, wherever its `>` falls. */
function openingTags(source: string): ReadonlyArray<{ readonly at: number; readonly tag: string }> {
  const tags: { at: number; tag: string }[] = [];
  for (const start of source.matchAll(/<[A-Z][A-Za-z0-9.]*[\s/>]/g)) {
    let depth = 0;
    let quote: string | undefined;
    for (let index = start.index + 1; index < source.length; index += 1) {
      const char = source[index];
      if (quote !== undefined) {
        if (char === quote && source[index - 1] !== "\\") quote = undefined;
      } else if (char === '"' || char === "'" || char === "`") quote = char;
      else if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      else if (char === ">" && depth === 0) {
        tags.push({ at: start.index, tag: source.slice(start.index, index + 1) });
        break;
      }
    }
  }
  return tags;
}

// The lines kept under a spinner: each says what its title cannot.
const SAYS_WHAT_THE_TITLE_CANNOT: ReadonlyArray<string> = [
  "Your draft is kept on this device. Send it once you are reconnected; nothing is sent for you.",
  "That computer will be asked to approve this browser.",
  "This browser's key does not leave this device.",
];

describe("the interface says things in plain words", () => {
  // DESIGN.md, Voice: the word "target" does not appear in the interface. What
  // a thread or an automation is for is its delivery; where it goes is a
  // destination, a Project or a thread.
  it("never says target", () => {
    expect(sentencesSaying(/\b(re)?target(s|ed|ing)?\b/i)).toEqual([]);
  });

  // "Loading authoritative shell state." was the first sentence the app showed
  // (seen 2026-11-25). It names the mechanism, not what the person waits for.
  it("never calls its own state authoritative", () => {
    expect(sentencesSaying(/\bauthoritative\b/i)).toEqual([]);
  });

  it("never shows a type name from the code", () => {
    expect(sentencesSaying(/\bAgentRun\b/)).toEqual([]);
  });

  // DESIGN.md, Voice: a person chooses a thread and stops using it. A Project
  // page's buttons read "Designate coordinator" and "Remove designation".
  it("never says designate", () => {
    expect(sentencesSaying(/\b(un)?designat(e[sd]?|ing|ions?)\b/i)).toEqual([]);
  });

  // DESIGN.md, Voice: Automations, never "routine".
  it("calls automations Automations, never routine", () => {
    expect(sentencesSaying(/\broutines?\b/i)).toEqual([]);
  });

  // DESIGN.md, Voice: thread, never "task" when it means a thread.
  it("calls threads thread, never task", () => {
    expect(sentencesSaying(/\btasks?\b/i, TASK_NOT_A_THREAD)).toEqual([]);
  });

  it("names threads and their actions without the host's internal modes", () => {
    expect(
      sentencesSaying(
        /\b(?:(?<!Side )Chat|Work|(?<!Claude |Kimi |Qwen |VS )Code) (?:threads?|Projects?|drafts?|turns?)\b|\b(?:New chat|Open chat|(?:Add(?: selection)?|Attach) to chat)\b|\b(?:Chat, Work (?:and|or) Code|Work (?:and|or) Code)\b/,
      ),
    ).toEqual([]);
  });

  // DESIGN.md, Voice: Agents, never "subagent", "helper", or "child agent" for
  // an agent a thread starts, and never "child" or "child run" either: the
  // card an agent asks on held a button that said "Open child". Coordinator
  // "workers" (full peer threads a coordinator starts,
  // docs/design/coordinator-threads.md) and "test workers" keep their distinct
  // names, as does Git's own credential helper.
  it("calls delegated agents Agents, never subagent, helper, or child agent", () => {
    expect(
      sentencesSaying(/\b(sub-?agents?|helpers?|child|children)\b/i, [
        ...HELPER_NOT_AN_AGENT,
        ...CHILD_NOT_AN_AGENT,
      ]),
    ).toEqual([]);
  });

  // DESIGN.md, Voice: this computer, never "host", "machine", or "server" when
  // naming the computer Octant runs on. Distinct concepts — network hosts and
  // SSH host aliases, cloud machines and state machines, and remote, local dev,
  // MCP, language, and model API servers — keep their own names.
  it("calls the computer Octant runs on this computer, never host", () => {
    expect(sentencesSaying(/\bhosts?\b/i, HOST_NOT_OCTANT_COMPUTER)).toEqual([]);
  });

  it("calls the computer Octant runs on this computer, never machine", () => {
    expect(sentencesSaying(/\bmachines?\b/i, MACHINE_NOT_OCTANT_COMPUTER)).toEqual([]);
  });

  it("calls the computer Octant runs on this computer, never server", () => {
    expect(sentencesSaying(/\bservers?\b/i, SERVER_NOT_OCTANT_COMPUTER)).toEqual([]);
  });

  // docs/design/settings.md: a Settings sentence says what a setting does for
  // the person, never the mechanism behind it.
  it("explains settings without the words Octant's code uses", () => {
    const inside = /\b(runtimes?|prompt cache|ambient|confined|hub|bridges?|judge|sibling)\b/i;
    expect(
      sentencesSaying(inside).filter((sentence) => SETTINGS_IN_PLAIN_WORDS.test(sentence)),
    ).toEqual([]);
  });

  // docs/design/settings.md: a row's sentence holds whatever its value is, and
  // one that is Off, Never or the provider's own has no length to point at.
  it("never points at a length the setting may not have", () => {
    expect(
      sentencesSaying(/\bfor this long\b|\bthis full\b/i).filter((sentence) =>
        SETTINGS_IN_PLAIN_WORDS.test(sentence),
      ),
    ).toEqual([]);
  });

  // docs/design/settings.md, Secret stores: what a person links is a password
  // manager. "Link a store first." stood beside "Link a password manager
  // first." for the same missing thing.
  it("calls what a person links a password manager, never a store", () => {
    const linking =
      /^(settings\/(SecretStores|GoogleCli)|extensions\/McpClientSetup|providers\/ProviderLinkedKey|credentials\/|browser\/BrowserCredential)/;
    expect(
      sentencesSaying(/\b(a|the|linked|1Password) store\b|\bstore unlock\b/i).filter((sentence) =>
        linking.test(sentence),
      ),
    ).toEqual([]);
  });

  // DESIGN.md, Plain words: a loading state is its title alone. A message
  // under a spinner repeated its title on thirty screens ("Loading workspace"
  // over "Loading workspace."). A state that is only sometimes loading passes
  // its message through a spread, so the loading case can leave it out.
  it("draws a loading state as its title alone", () => {
    const withMessage: string[] = [];
    for (const path of productSources(webRoot)) {
      const source = withoutComments(readFileSync(path, "utf8"));
      for (const { at, tag } of openingTags(source)) {
        const mayLoad = /\bstate="loading"/.test(tag)
          ? true
          : tag.startsWith("<OctantEmpty") && /\bstate=\{[^}]*"loading"/.test(tag);
        if (!mayLoad) continue;
        const message = /\bmessage=(?:"([^"]*)"|(\{))/.exec(tag);
        if (message === null) continue;
        if (message[1] !== undefined && SAYS_WHAT_THE_TITLE_CANNOT.includes(message[1])) continue;
        withMessage.push(`${relative(webRoot, path)}:${source.slice(0, at).split("\n").length}`);
      }
    }
    expect(withMessage).toEqual([]);
  });
});
