import { octantSettingsNavigation } from "./octantSettingsNavigation";
import {
  createSettingsRegistry,
  settingId,
  type SettingsRegistry,
  type SettingsSectionEntry,
} from "./registry";

/** Octant Harness's switch under Experimental. */
const HARNESS_SWITCH = settingId("octant-harness");

/** What people look for on Octant Harness's page, in the words they type. */
const HARNESS_PAGE_WORDS =
  "model endpoints add endpoint api openai-compatible anthropic-compatible ollama lm studio local model azure ai foundry amazon bedrock openrouter api key base url sign in with chatgpt plan subscription verify check tools price context window advisor instructions system prompt agents.md claude.md commands bash shell output time limit timeout retry tries busy rate limit silent stopped answering";

/**
 * Durable Octant Settings registry.
 *
 * Section and setting ids keep existing deep links working. Earlier names
 * remain searchable as keywords while results use the labels people see now.
 */
export const octantSettingsRegistry: SettingsRegistry = createSettingsRegistry({
  sections: [
    {
      ...octantSettingsNavigation.general,
      keywords:
        "general startup login background quit updates version release default folder profile name email avatar gravatar initials colour color picture identity hide account emails usernames privacy screen share recording demo",
      settings: [
        {
          id: settingId("background-host"),
          label: "Keep Octant running in the background",
          scope: "app",
          needs: "desktop-app",
          keywords:
            "background service launch agent systemd login startup start at login open at login restart crash keep running",
        },
        {
          id: settingId("open-at-login"),
          label: "Open Octant at login",
          scope: "app",
          needs: "desktop-app",
          keywords: "open at login startup login item start window",
        },
        {
          id: settingId("app-updates"),
          label: "Updates",
          scope: "app",
          keywords:
            "update updates upgrade version release automatic check download install relaunch privacy signed notarized what's new notes fleet all computers headless servers provider cli",
        },
        {
          id: settingId("paired-host-updates-select"),
          label: "Paired computer updates",
          scope: "host",
          keywords:
            "paired computer headless updates automatic channel schedule window pin rollback version",
        },
        {
          id: settingId("quit-shortcut-second-press"),
          label: "Press ⌘Q twice to quit",
          scope: "app",
          needs: "desktop-app",
          keywords:
            "quit quitting exit close shortcut command q cmd twice double press again guard",
        },
        {
          id: settingId("default-folder"),
          label: "Default folder",
          scope: "host",
          keywords:
            "default folder documents octant projectless folderless no project quick task files artifacts location path",
        },
        {
          id: settingId("app-update-automatic-checks"),
          label: "Automatic update checks",
          scope: "app",
          needs: "desktop-app",
          keywords: "automatic checks update updates service daily contact",
        },
        {
          id: settingId("app-update-ring"),
          label: "Update channel",
          scope: "app",
          needs: "desktop-app",
          keywords:
            "update channel release ring stable preview candidate nightly beta channel updates",
        },
        {
          id: settingId("app-update-nightly"),
          label: "Octant Nightly",
          scope: "app",
          needs: "desktop-app",
          keywords: "octant nightly install open remove second app builds preview updates",
        },
        {
          id: settingId("app-nightly-data"),
          label: "Data in use",
          scope: "app",
          keywords: "octant nightly own data separate host test relaunch",
        },
        {
          id: settingId("app-nightly-octant-import"),
          label: "Import from Octant",
          scope: "app",
          keywords: "octant nightly import copy bring threads projects keys merge",
        },
        {
          id: settingId("app-nightly-test-data"),
          label: "Nightly's own data",
          scope: "app",
          keywords: "octant nightly own test folder trash",
        },
        {
          id: settingId("feature-board"),
          label: "Thread board",
          scope: "host",
          keywords: "thread board kanban work code workspace built-in feature toggle",
        },
        {
          id: settingId("feature-zen"),
          label: "Zen workspace",
          scope: "host",
          keywords: "zen workspace focus desk mode built-in feature toggle",
        },
        {
          id: settingId("user-profile"),
          label: "Your profile",
          scope: "app",
          keywords: "profile name email avatar gravatar initials colour color picture",
        },
        {
          id: settingId("hide-account-identities"),
          label: "Hide account emails and usernames",
          scope: "app",
          keywords:
            "hide account email emails username usernames signed in name identity privacy screen share recording demo stream present",
        },
      ],
    },
    {
      ...octantSettingsNavigation.notifications,
      keywords:
        "notifications notify alerts banner sound desktop push phone waiting approval failure completion automation routines",
      settings: [
        {
          id: settingId("desktop-notifications"),
          label: "Banners and sound",
          scope: "app",
          keywords:
            "desktop notifications banner sound alert off browser tab count failed turn usage limit approval question follow-up finished in-app notice toast open thread",
        },
        {
          id: settingId("desktop-notifications-in-app"),
          label: "Show notices in the app",
          scope: "app",
          keywords: "in-app notice toast banner inside window while open notifications",
        },
        {
          id: settingId("host-phone-notifications"),
          label: "Send to paired phones",
          scope: "host",
          needs: "desktop-app",
          keywords:
            "phone notifications push paired phone mobile lock screen send through service octant connect self-host address own keys direct apple google firebase apns fcm credentials development sandbox production testflight p8 key id team id bundle id service account json keychain",
        },
        {
          id: settingId("host-automation-notifications"),
          label: "Send automation updates",
          scope: "host",
          keywords:
            "automation notifications push waiting approval failure completion opt-in redacted destinations receipts apns fcm unavailable",
        },
      ],
    },
    {
      ...octantSettingsNavigation.appearance,
      keywords:
        "appearance theme colour color scheme preset accent density style glass translucency material tint accessibility contrast motion transparency scenery landscape background wallpaper backdrop photo picture image scene effect dots pixels behind message box start screen plain",
      settings: [
        {
          id: settingId("appearance.scheme.mode"),
          label: "Theme",
          scope: "app",
          keywords: "color colour scheme system light dark theme mode",
        },
        {
          id: settingId("reset-appearance"),
          label: "Reset theme",
          scope: "app",
          keywords: "reset appearance defaults theme restore background text fonts",
        },
        {
          id: settingId("app-background"),
          label: "Scenery",
          scope: "app",
          keywords:
            "scenery landscape ridges dunes aurora fjord lighthouse undersea signal wave ribbon sea coast lamp jellyfish kelp sun sunrise dots background ground wallpaper welcome start screen pattern dither photo image picture upload none",
        },
        {
          id: settingId("app-background-scene"),
          label: "More backgrounds",
          scope: "app",
          keywords:
            "background scene burst rays drift streaks flowing colour color gradient forest wood abstract two-tone photo pictures catalog",
        },
        {
          id: settingId("app-background-photo"),
          label: "Background photo",
          scope: "app",
          keywords: "background photo picture image library wallpaper scenery",
        },
        {
          id: settingId("app-background-dots"),
          label: "Dots",
          scope: "app",
          keywords: "scenery background dots size fine medium coarse pixel dither grain",
        },
        {
          id: settingId("app-background-strength"),
          label: "Strength",
          scope: "app",
          keywords: "scenery background photo strength opacity faint strong show through",
        },
        {
          id: settingId("app-background-motion"),
          label: "Background motion",
          scope: "app",
          keywords:
            "scenery background motion still moving wave animate animated move drift pixels flowing",
        },
        {
          id: settingId("app-background-scope"),
          label: "Show behind",
          scope: "app",
          keywords:
            "scenery background show behind message box start screens every page everywhere everything",
        },
        {
          id: settingId("app-background-effect"),
          label: "Background effect",
          scope: "app",
          keywords: "background effect pixels pixelated dithered dither picture photo",
        },
        {
          id: settingId("app-background-effect-cell"),
          label: "Pixel size",
          scope: "app",
          keywords: "background pixel size square cell dither",
        },
        {
          id: settingId("app-background-effect-tones"),
          label: "Background colors",
          scope: "app",
          keywords: "background colours colors tones shades dither bold",
        },
        {
          id: settingId("glass-tint"),
          label: "Glass",
          scope: "app",
          keywords:
            "glass transparency transparent translucent translucency opacity tint see-through vibrancy frosted blur wallpaper solid opaque window sidebar",
        },
        {
          id: settingId("sidebar-material"),
          label: "Glass area",
          scope: "app",
          keywords:
            "glass transparency translucent window sidebar material vibrancy frosted whole system solid opaque",
          partOf: settingId("glass-tint"),
        },
        {
          id: settingId("appearance.scheme.accent"),
          label: "Accent color",
          scope: "app",
          keywords: "accent colour color highlight theme",
        },
        {
          id: settingId("appearance.density"),
          label: "Density",
          scope: "app",
          keywords: "density compact comfortable spacious rows lists spacing room tight",
        },
        {
          id: settingId("appearance.depth"),
          label: "Depth",
          scope: "app",
          keywords: "workspace shadows highlights flat subtle raised cards elevation",
        },
        {
          id: settingId("appearance.scheme.light-preset"),
          label: "Light preset",
          scope: "app",
          keywords: "color colour scheme system light dark theme mode preset octant palette",
        },
        {
          id: settingId("appearance.scheme.dark-preset"),
          label: "Dark preset",
          scope: "app",
          keywords: "color colour scheme system light dark theme mode preset octant palette",
        },
        {
          id: settingId("appearance.custom"),
          label: "Custom theme",
          scope: "app",
          keywords:
            "custom theme preset ground ink accent contrast soft standard firm colours seeds",
        },
        {
          id: settingId("appearance.scheme.contrast"),
          label: "Contrast",
          scope: "app",
          keywords: "preset contrast slider borders controls muted text soft sharp",
        },
        {
          id: settingId("appearance.scheme.style"),
          label: "Style",
          scope: "app",
          keywords: "style colour color colourful mono monochrome grey vivid tiles accent",
        },
        {
          id: settingId("appearance.theme-import-export"),
          label: "Import or export theme",
          scope: "app",
          keywords: "theme file json import export vscode safe",
        },
        {
          id: settingId("appearance.accessibility.increased-contrast"),
          label: "Accessibility",
          scope: "app",
          keywords: "accessibility increased contrast reduced motion reduced transparency",
        },
        {
          id: settingId("appearance.accessibility.reduced-motion"),
          label: "Reduce motion",
          scope: "app",
          keywords: "reduce reduced motion animation accessibility",
        },
        {
          id: settingId("appearance.accessibility.reduced-transparency"),
          label: "Reduce transparency",
          scope: "app",
          keywords: "reduce reduced transparency glass opaque accessibility",
        },
      ],
    },
    {
      ...octantSettingsNavigation.text,
      keywords:
        "text typography font fonts size reading transcript width ligatures line height interface code terminal smoothing",
      settings: [
        {
          id: settingId("appearance.typography.smoothing"),
          label: "Smooth text",
          scope: "app",
          keywords: "smooth text smoothing antialiasing grayscale font rendering mac",
        },
        {
          id: settingId("appearance.typography.ui.family"),
          label: "Interface font",
          scope: "app",
          keywords: "interface typography font family size prose ui",
        },
        {
          id: settingId("appearance.typography.editor.family"),
          label: "Code font",
          scope: "app",
          keywords: "code editor typography font line height ligatures",
        },
        {
          id: settingId("appearance.typography.terminal.family"),
          label: "Terminal font",
          scope: "app",
          keywords: "terminal typography font line height ligatures",
        },
        {
          id: settingId("appearance.typography.ui.size"),
          label: "Interface text size",
          scope: "app",
          keywords: "interface text font size typography",
        },
        {
          id: settingId("appearance.typography.editor.size"),
          label: "Code font size",
          scope: "app",
          keywords: "code editor font size typography",
        },
        {
          id: settingId("appearance.typography.editor.line-height"),
          label: "Code line height",
          scope: "app",
          keywords: "code editor line height spacing typography",
        },
        {
          id: settingId("appearance.typography.editor.ligatures"),
          label: "Code ligatures",
          scope: "app",
          keywords: "code editor ligatures typography",
        },
        {
          id: settingId("appearance.typography.terminal.size"),
          label: "Terminal font size",
          scope: "app",
          keywords: "terminal font size typography",
        },
        {
          id: settingId("appearance.typography.terminal.line-height"),
          label: "Terminal line height",
          scope: "app",
          keywords: "terminal line height spacing typography",
        },
        {
          id: settingId("appearance.typography.terminal.ligatures"),
          label: "Terminal ligatures",
          scope: "app",
          keywords: "terminal ligatures typography",
        },
        {
          id: settingId("transcript-text-size"),
          label: "Transcript text size",
          scope: "app",
          keywords: "transcript conversation text font size small medium large",
        },
        {
          id: settingId("transcript-width"),
          label: "Transcript width",
          scope: "app",
          keywords: "transcript conversation composer width narrow medium wide centered",
        },
      ],
    },
    {
      ...octantSettingsNavigation.sidebar,
      keywords:
        "sidebar width destinations more row provider icons thread rows background layout project view switcher",
      settings: [
        {
          id: settingId("sidebar-width"),
          label: "Sidebar width",
          scope: "app",
          keywords: "sidebar width",
        },
        {
          id: settingId("sidebar-destinations"),
          label: "Sidebar destinations",
          scope: "app",
          keywords:
            "sidebar destinations customize show hide rows more menu reorder order board notebook to-dos todos notes prompts",
        },
        {
          id: settingId("sidebar-more"),
          label: "More row in the sidebar",
          scope: "app",
          keywords: "sidebar more row hidden menu destinations account customize reveal expand",
        },
        {
          id: settingId("sidebar-list-headings"),
          label: "Headings in the thread list",
          scope: "app",
          keywords:
            "sidebar headings groups grouped sections pinned needs you working finished earlier fold flat list status",
        },
        {
          id: settingId("sidebar-collapsed"),
          label: "When collapsed",
          scope: "app",
          keywords: "sidebar collapse collapsed hide rail icons narrow hidden",
        },
        {
          id: settingId("sidebar-usage"),
          label: "Plan usage",
          scope: "app",
          keywords: "plan usage limits ring button rail account face quota remaining hidden",
        },
        {
          id: settingId("sidebar-activity-rows"),
          label: "Activity rows",
          scope: "app",
          keywords:
            "sidebar list threads activity status rows customize layout project branch worktree pull request pr issues environment host terminals subagents provider live step last updated height appearance",
        },
        {
          id: settingId("sidebar-projects-rows"),
          label: "Projects rows",
          scope: "app",
          keywords:
            "sidebar project tree projects rows customize layout branch worktree pull request pr issues environment host terminals subagents provider live step last updated height appearance",
        },
        {
          id: settingId("thread-folders"),
          label: "Thread groups",
          scope: "host",
          keywords: "thread groups folders sidebar organize group virtual drag rules agents",
        },
        {
          id: settingId("thread-folders-agent-proposals"),
          label: "Let agents suggest groups",
          scope: "host",
          keywords:
            "thread groups folders agents propose suggest organize grouping approval sidebar",
        },
        {
          id: settingId("thread-folders-auto-file"),
          label: "Sort new threads into groups",
          scope: "host",
          keywords: "thread groups folders auto-file automatic rules sidebar new threads sort",
        },
        {
          id: settingId("sidebar-background"),
          label: "Sidebar background",
          scope: "app",
          keywords: "sidebar background preset gradient overlay colour color opacity",
        },
        {
          id: settingId("project-view-switcher"),
          label: "Project view switcher",
          scope: "app",
          keywords: "project view switcher icons dropdown sidebar code",
        },
      ],
    },
    {
      ...octantSettingsNavigation.keybindings,
      keywords:
        "keybindings keyboard shortcuts chord palette zen search rebind json composer send enter",
      settings: [
        {
          id: settingId("keybindings"),
          label: "Keyboard shortcuts",
          scope: "app",
          keywords: "keybindings keyboard shortcut chord palette zen search rebind json",
        },
        {
          id: settingId("keybindings.json"),
          label: "Keybindings JSON",
          scope: "app",
          keywords: "keybindings file json edit raw text reset all defaults",
        },
        {
          id: settingId("send-key"),
          label: "Send with",
          scope: "app",
          keywords: "composer send key enter cmd ctrl return multi-line new line submit",
        },
        {
          id: settingId("markdown-as-you-type"),
          label: "Markdown as you type",
          scope: "app",
          keywords:
            "composer markdown formatting bold italic strike code list continue heading quote fence highlight",
        },
      ],
    },
    {
      ...octantSettingsNavigation.providers,
      keywords:
        "providers models agent runtimes provider type opencode codex kimi code acp cli login claude agent sdk subscription gemini qwen cline mistral vibe grok glm fx goose copilot antigravity agy google devin kilo pi binary path permissions permission persistence runtime capabilities connection detected installed scan opencode update managed cli version provider catalog drivers bundled installed trusted available enabled authenticated signed in ready set up setup guided add runtime endpoint find look on this host install modes chat work code capabilities octant harness deployment base url api key bearer protocol manual model ids",
      settings: [
        {
          id: settingId("providers-computer"),
          label: "Computer",
          scope: "app",
          keywords:
            "computer remote devbox switch machine configure providers setup another computer",
        },
        {
          id: settingId("provider-permission-persistence"),
          label: "How long approvals last",
          scope: "host",
          keywords:
            "long last permission persistence approvals up to the whole session one action at a time current session only remember for this project allow defaults",
        },
        {
          id: settingId("claude-in-chrome"),
          label: "Claude in Chrome",
          scope: "host",
          keywords: "claude chrome chromium browser extension edge brave arc",
        },
        {
          id: settingId("provider-own-telemetry"),
          label: "Let providers send their own telemetry",
          scope: "host",
          keywords:
            "provider telemetry usage metrics error reports crash feedback bug upload analytics tracking vendor own settings strict privacy claude code kimi grok mistral vibe kilo antigravity pi",
        },
        {
          id: settingId("provider-self-update"),
          label: "Let providers update themselves",
          scope: "host",
          keywords:
            "provider self-update self update auto update autoupdate updater update check upgrade new version cli strict claude code opencode kimi grok kilo antigravity fx pi",
        },
        {
          id: settingId("provider-usage-access"),
          label: "Usage access",
          scope: "host",
          keywords:
            "spending session files read local provider history privacy codex claude code opencode pi oh my pi",
        },
        {
          id: settingId("provider-credential-pass-through"),
          label: "Let through under Strict",
          scope: "host",
          keywords:
            "credentials let through pass through passthrough environment variables env gh_token github_token npm_token aws keys api key secret token strict fixed list add provider gh",
        },
        {
          id: settingId("provider-credential-pass-through-add"),
          label: "Let a credential through",
          scope: "host",
          keywords:
            "add credential environment variable let through pass through gh_token github token npm aws api key provider",
        },
        {
          id: settingId("agent-eligible-models"),
          label: "Agent-eligible models",
          scope: "host",
          keywords: "agent eligible models composer several agents fan out multiple models",
        },
        {
          id: settingId("opencode-managed-update"),
          label: "OpenCode update",
          scope: "host",
          keywords: "opencode update version managed cli installed available",
        },
        {
          id: settingId("provider-display-name"),
          label: "Provider display name",
          scope: "host",
          keywords: "provider display name rename label",
        },
        {
          id: settingId("provider-binary-path"),
          label: "Provider executable path",
          scope: "host",
          keywords: "provider binary executable path location cli install",
        },
        {
          id: settingId("provider-authentication"),
          label: "Provider sign-in method",
          scope: "host",
          keywords:
            "provider authentication sign in login subscription oauth organization single sign-on access portal account role region google cloud project location agent platform application default credentials antigravity sign-in command",
        },
        {
          id: settingId("provider-api-key"),
          label: "Provider API key",
          scope: "host",
          keywords: "provider api key credential secret",
        },
        {
          id: settingId("provider-base-url"),
          label: "Provider base URL",
          scope: "host",
          keywords: "provider base url address endpoint opencode external server password",
        },
        {
          id: settingId("provider-protocol"),
          label: "Provider protocol",
          scope: "host",
          keywords: "provider protocol version api",
        },
        {
          id: settingId("provider-manual-model-ids"),
          label: "Manual model IDs",
          scope: "host",
          keywords: "manual model ids list provider azure deployment ids deployments",
        },
        {
          id: settingId("provider-claude-account"),
          label: "Claude account",
          scope: "host",
          keywords: "claude account config directory folder accent sign in login status",
        },
        {
          id: settingId("provider-claude-artifacts"),
          label: "Enable Claude artifacts",
          scope: "host",
          keywords:
            "claude artifacts artifact tool publish published page claude.ai link documents reports pages canvas delivery upload leaves this computer telemetry usage anthropic privacy",
        },
        {
          id: settingId("provider-web-tools"),
          label: "A runtime's own web search and fetch",
          scope: "host",
          keywords: "web tools search fetch locked web search data policy zdr eu",
        },
        {
          id: settingId("provider-native-setup"),
          label: "Run as itself",
          scope: "host",
          keywords:
            "run as itself own setup native subagents web search fetch skills mcp servers plugins hooks settings home folder claude code codex opencode mistral vibe trusted project",
        },
        {
          id: settingId("provider-own-memory"),
          label: "Use the provider's own memory",
          scope: "host",
          keywords:
            "provider own memory memories remember auto-memory claude code codex account across projects work code plan chat off telemetry self-update",
        },
      ],
    },
    {
      ...octantSettingsNavigation.harness,
      keywords:
        "octant harness experimental agent loop own provider model endpoints endpoint api openai-compatible anthropic-compatible ollama lm studio local model azure ai foundry amazon bedrock openrouter base url api key advisor tools limits instructions price",
      settings: [
        {
          id: settingId("harness-computer"),
          label: "Computer",
          scope: "app",
          keywords:
            "computer remote devbox switch machine octant harness endpoints another computer",
        },
        {
          id: settingId("octant-harness-enabled"),
          label: "Use Octant Harness",
          scope: "host",
          keywords: "octant harness use turn on off enable disable switch experimental agent loop",
        },
        {
          id: settingId("model-endpoints"),
          label: "Endpoints",
          scope: "host",
          keywords:
            "model endpoints add endpoint api openai-compatible anthropic-compatible ollama lm studio azure ai foundry amazon bedrock base url address api key replace key sign in with chatgpt plan openrouter subscription sign out check now try again can't connect not working key refused no models diagnostics remove endpoint where your data goes eu zero data retention allow provider cloud sessions remote sandbox execution opt in consent model charges",
        },
        {
          id: settingId("harness-models"),
          label: "Models",
          scope: "host",
          keywords:
            "models offered shown hidden show hide model picker reads images chat only verify check tools context window tokens size price cost per million input output cached octant harness endpoint",
        },
        {
          id: settingId("advisor"),
          label: "Advisor",
          scope: "host",
          keywords:
            "advisor second model reviews each turn pause the run model endpoint octant harness extra request",
        },
        {
          id: settingId("harness-instructions"),
          label: "Instructions for Octant Harness",
          scope: "host",
          keywords:
            "instructions octant harness system prompt rules custom agents.md claude.md how it works answers",
        },
        {
          id: settingId("harness-tools"),
          label: "Tools",
          scope: "host",
          keywords:
            "tools octant harness allow block off on run commands bash shell change files edit write read web pages fetch search the web ask questions second opinion earlier messages skills diagnostics goal to-do list",
        },
        {
          id: settingId("harness-model-silence"),
          label: "Wait for a silent model",
          scope: "host",
          keywords:
            "wait silent silence timeout time out model stopped answering slow local load seconds octant harness limit",
        },
        {
          id: settingId("harness-request-tries"),
          label: "Tries when a service is busy",
          scope: "host",
          keywords: "tries retry retries busy overloaded rate limit 429 503 octant harness limit",
        },
        {
          id: settingId("harness-command-seconds"),
          label: "Time for a command",
          scope: "host",
          keywords: "time command timeout bash shell seconds stop octant harness limit",
        },
        {
          id: settingId("harness-command-output"),
          label: "Command output the model reads",
          scope: "host",
          keywords: "command output kilobytes size cut truncate bash shell octant harness limit",
        },
      ],
    },
    {
      ...octantSettingsNavigation.navigator,
      keywords:
        "navigator assistant default model provider dock help automatic model calls background tasks thread titles judge memory distilling second opinion",
      settings: [
        {
          id: settingId("navigator-computer"),
          label: "Computer",
          scope: "app",
          keywords:
            "computer remote devbox switch machine configure navigator automatic model calls another computer",
        },
        {
          id: settingId("navigator-avatar"),
          label: "Avatar",
          scope: "host",
          keywords: "navigator assistant bot robot avatar icon logo picture color colour shape",
        },
        {
          id: settingId("default-model"),
          label: "Default model",
          scope: "app",
          keywords: "navigator default model provider conversation",
        },
        {
          id: settingId("automatic-model-thread-title"),
          label: "Thread titles",
          scope: "host",
          keywords:
            "automatic model calls thread title text generator name chat work code api key endpoint subscription chatgpt plan",
        },
        {
          id: settingId("automatic-model-thread-title-model"),
          label: "Thread title model",
          scope: "host",
          keywords: "automatic naming generator",
        },
        {
          id: settingId("automatic-model-judge"),
          label: "Octant Shield's reviewer",
          scope: "host",
          keywords:
            " automatic model calls octant shield judge reviewer approvals account api key provider smallest model local endpoint background",
        },
        {
          id: settingId("automatic-model-memory"),
          label: "Writing memories",
          scope: "host",
          keywords:
            " automatic model calls memory distilling writes memory account api key provider smallest model background",
        },
        {
          id: settingId("automatic-model-decision-review"),
          label: "Second opinion on decisions",
          scope: "host",
          keywords:
            "automatic model calls second opinion decisions review independent model account api key provider off needs you card disagree",
        },
      ],
    },
    {
      ...octantSettingsNavigation.voice,
      keywords:
        "voice speech microphone dictation transcription speech to text text to speech read aloud whisper tts stt image generation image provider profiles openai image gpt-image gemini image black forest labs flux ideogram custom image sources provider api key recraft openai-compatible bring your own endpoint video generation video clip video provider profiles gemini video",
      settings: [
        {
          id: settingId("transcription"),
          label: "Transcribe with",
          scope: "app",
          keywords:
            "voice transcription transcribe speech to text microphone dictation whisper stt model off apple speech on-device local mac offline download model",
        },
        {
          id: settingId("dictation-language"),
          label: "Language",
          scope: "app",
          keywords: "voice dictation transcription language spoken automatic detect",
        },
        {
          id: settingId("dictation-dictionary"),
          label: "Your dictionary",
          scope: "app",
          keywords:
            "voice dictation transcription dictionary vocabulary names terms spelling words",
        },
        {
          id: settingId("microphone"),
          label: "Microphone",
          scope: "app",
          keywords: "voice microphone input device dictation headset usb choose",
        },
        {
          id: settingId("microphone-test"),
          label: "Test microphone",
          scope: "app",
          keywords: "voice microphone test record playback dictation input",
        },
        {
          id: settingId("synthesis"),
          label: "Speech",
          scope: "app",
          keywords:
            "voice speech text to speech read aloud tts model voice speed rate pause system voice sample brief short",
        },
        {
          id: settingId("system-voice"),
          label: "This computer's voice",
          scope: "app",
          keywords: "voice speech system local voice language accent sample read aloud",
        },
        {
          id: settingId("read-aloud-speed"),
          label: "Reading speed",
          scope: "app",
          keywords: "voice speech read aloud speed rate playback pace",
        },
        {
          id: settingId("read-aloud-style"),
          label: "Read aloud style",
          scope: "app",
          keywords: "voice speech read aloud full reply short version brief summary",
        },
        {
          id: settingId("custom-image-sources"),
          label: "Custom image sources",
          scope: "app",
          keywords: "custom image sources provider endpoint",
        },
        {
          id: settingId("image-profile-full-access"),
          label: "Image provider used without asking",
          scope: "host",
          keywords: "image generation profile default full access ask card without asking",
        },
        {
          id: settingId("video-profile-full-access"),
          label: "Video provider used without asking",
          scope: "host",
          keywords: "video clip generation profile default full access ask card without asking",
        },
        {
          id: settingId("default-model"),
          label: "Default image model",
          scope: "app",
          keywords: "default image video model provider",
        },
        {
          id: settingId("model-allowlist"),
          label: "Image models offered",
          scope: "app",
          keywords: "image video model allowlist models offered",
        },
        {
          id: settingId("quality"),
          label: "Image quality",
          scope: "app",
          keywords: "image quality",
        },
        {
          id: settingId("size"),
          label: "Image size",
          scope: "app",
          keywords: "image size dimensions",
        },
        {
          id: settingId("aspect-ratio"),
          label: "Image aspect ratio",
          scope: "app",
          keywords: "image aspect ratio",
        },
        {
          id: settingId("resolution"),
          label: "Image resolution",
          scope: "app",
          keywords: "image resolution",
        },
        {
          id: settingId("api-key"),
          label: "Image provider API key",
          scope: "app",
          keywords: "image provider api key credential",
        },
      ],
    },
    {
      ...octantSettingsNavigation.usage,
      keywords:
        "usage operational dashboard provider model host thread scope project thread request shape attribution filters totals daily weekly cumulative top consumers measurement quality exact estimated reconciled stale unavailable export reset retention purge spend ceiling token budget",
      settings: [
        {
          id: settingId("spend-ceiling-shown"),
          label: "Show spend ceiling",
          scope: "app",
          keywords:
            "usage spend ceiling limit budget tokens turns money row thread project hide show",
        },
        {
          id: settingId("usage-limit-resume-by-default"),
          label: "Resume at reset by default",
          scope: "host",
          keywords:
            "usage limit rate limit resume reset default automatic continue quota out of usage",
        },
        {
          id: settingId("usage-limit-snooze-by-default"),
          label: "Snooze until reset by default",
          scope: "host",
          keywords: "usage limit rate limit snooze hide reset default quota out of usage",
        },
      ],
    },
    {
      ...octantSettingsNavigation.threads,
      keywords:
        "threads defaults access approvals plan read-only full access permission persistence current session new threads default model continue restart suggestions composer steer queue replies streaming detail settle settled archive put away visibility text conversations folder threads",
      settings: [
        {
          id: settingId("threads-computer"),
          label: "Computer",
          scope: "app",
          keywords: "computer remote machine threads settings",
        },
        {
          id: settingId("checkout-default-access"),
          label: "Default access",
          scope: "app",
          keywords:
            "access mode auto ask first accept edits plan full access approval approvals reviewer new thread guardrail",
        },
        {
          id: settingId("checkout-auto-reviewer"),
          label: "Auto reviewer",
          scope: "app",
          keywords: "auto reviewer octant shield provider review approvals approve automatic judge",
        },
        {
          id: settingId("checkout-strict"),
          label: "Strict",
          scope: "app",
          keywords:
            "strict octant limits environment telemetry secret files outside content provider own rules",
        },
        {
          id: settingId("checkout-default-model"),
          label: "Default model",
          scope: "host",
          keywords: "code default provider model new general threads terminal",
        },
        {
          id: settingId("checkout-require-git"),
          label: "Require a Git repository",
          scope: "mode",
          keywords:
            "code git repository require plain folder default folder projectless no project threads without a project",
        },
        {
          id: settingId("checkout-restart-continuation"),
          label: "Continue after restart",
          scope: "mode",
          keywords:
            "continue after restart crash reboot quit resume interrupted turn automatically recovery",
        },
        {
          id: settingId("next-message-suggestions"),
          label: "Suggest my next message",
          scope: "app",
          keywords:
            "next message suggestion tab autocomplete complete predict composer placeholder native prompt claude codex opencode pi acp harness extra request alternatives",
        },
        {
          id: settingId("next-message-suggestions-checkout"),
          label: "Suggest my next message in general threads",
          scope: "app",
          keywords: "next message suggestion tab autocomplete code",
        },
        {
          id: settingId("while-turn-runs"),
          label: "While a turn runs",
          scope: "app",
          keywords: "steer queue send message during turn running cmd enter composer",
        },
        {
          id: settingId("stream-replies"),
          label: "Stream replies",
          scope: "app",
          keywords: "stream streaming answer response finished partial",
        },
        {
          id: settingId("reply-detail"),
          label: "Reply detail",
          scope: "app",
          keywords:
            "reply detail transcript thinking reasoning tool calls expand collapse fold open verbose quiet low medium high",
        },
        {
          id: settingId("put-away-when-done"),
          label: "Settle threads automatically",
          scope: "host",
          keywords:
            "settle threads when they're done merged merges merging pull request automatically shelf sidebar hide closed closes without abandoned keep open have inactive inactivity no activity idle quiet stale days rule",
        },
        {
          id: settingId("completed-thread-archive"),
          label: "Archive settled threads",
          scope: "host",
          keywords:
            "settle settled put away complete completed threads archive automatically days never snooze snoozed shelf sidebar",
        },
        {
          id: settingId("enable-text-threads"),
          label: "Show text conversations",
          scope: "app",
          keywords: "text conversations tools off legacy chat",
        },
        {
          id: settingId("enable-folder-threads"),
          label: "Show folder threads",
          scope: "app",
          keywords: "folder threads legacy work",
        },
        {
          id: settingId("next-message-suggestions-text"),
          label: "Suggest my next message in text conversations",
          scope: "app",
          keywords: "next message suggestion tab autocomplete chat",
        },
        {
          id: settingId("next-message-suggestions-folder"),
          label: "Suggest my next message in folder threads",
          scope: "app",
          keywords: "next message suggestion tab autocomplete work",
        },
        {
          id: settingId("text-default-model"),
          label: "Default model for text conversations",
          scope: "app",
          keywords: "default provider model new thread text conversations without folder chat",
        },
        {
          id: settingId("text-fallback-model"),
          label: "Fallback model for text conversations",
          scope: "app",
          keywords: "fallback backup provider model chat",
        },
        {
          id: settingId("text-personality"),
          label: "Instructions for text conversations",
          scope: "app",
          keywords: "instructions personality custom system prompt new threads without folder chat",
        },
        {
          id: settingId("text-research-enabled"),
          label: "Research by default",
          scope: "app",
          keywords: "research web search default chat text conversations",
        },
        {
          id: settingId("text-research-backend"),
          label: "Search used for research",
          scope: "app",
          keywords:
            "default research backend research backend web search octant searxng chat text conversations",
        },
        {
          id: settingId("text-restart-continuation"),
          label: "Continue text conversations after restart",
          scope: "mode",
          keywords:
            "continue after restart crash reboot quit resume interrupted answer automatically recovery chat",
        },
        {
          id: settingId("folder-default-model"),
          label: "Default model for folder threads",
          scope: "host",
          keywords: "work default provider model new threads",
        },
        {
          id: settingId("folder-default-access"),
          label: "Access for folder threads",
          scope: "host",
          keywords: "work access ask first auto-accept accept edits approvals files permissions",
        },
        {
          id: settingId("folder-auto-reviewer"),
          label: "Auto reviewer for folder threads",
          scope: "mode",
          keywords:
            "work auto reviewer octant shield provider review approvals approve automatic judge",
        },
        {
          id: settingId("folder-strict"),
          label: "Strict for folder threads",
          scope: "host",
          keywords:
            "work folder threads strict octant limits environment telemetry secret files outside content provider own rules",
        },
        {
          id: settingId("folder-restart-continuation"),
          label: "Continue folder threads after restart",
          scope: "mode",
          keywords:
            "continue after restart crash reboot quit resume interrupted turn automatically recovery work",
        },
      ],
    },
    {
      ...octantSettingsNavigation.instructions,
      keywords:
        "instructions your instructions rules system prompt custom instructions orchestration coordinator personality guidance agents read first",
      settings: [
        {
          id: settingId("your-instructions"),
          label: "Your instructions",
          scope: "host",
          keywords:
            "instructions rules system prompt custom instructions providers models artifact canvas routines board",
        },
        {
          id: settingId("orchestration-instructions"),
          label: "Orchestration",
          scope: "host",
          keywords:
            "orchestration coordinator planner workers instructions delegate providers models",
        },
      ],
    },
    {
      ...octantSettingsNavigation.orchestration,
      keywords:
        "orchestration coordinators workers planner helpers helper agents subagents model roles main model backup model slots default plan slow task smol vision routing fallback cooldown delegate children follow-ups chips child creation posture off on automatic bounded hierarchy at once concurrency working minutes playbooks waits waiting stalled silent hung background work automations routines agents set up review flows flow check checks stage stages",
      settings: [
        {
          id: settingId("orchestration-computer"),
          label: "Computer",
          scope: "app",
          keywords:
            "computer remote devbox switch machine configure orchestration model roles agents another computer",
        },
        {
          id: settingId("code-coordinator-starting"),
          label: "Starting workers",
          scope: "mode",
          keywords:
            "coordinator coordinators workers start without asking propose for approval planner proposals",
        },
        {
          id: settingId("code-coordinator-auto-review"),
          label: "Automatic worker review",
          scope: "mode",
          keywords:
            "coordinator coordinators workers automatic auto review reviewer cross-provider another provider verification",
        },
        {
          id: settingId("code-coordinator-show-workers"),
          label: "Show workers",
          scope: "mode",
          keywords: "coordinator coordinators workers show list sidebar board hide visible inside",
        },
        {
          id: settingId("code-coordinator-open-workers"),
          label: "Open workers per coordinator",
          scope: "mode",
          keywords: "coordinator coordinators workers open limit bound how many",
        },
        {
          id: settingId("coordinators-per-project"),
          label: "Coordinators per Project",
          scope: "host",
          keywords: "coordinators coordinator threads per project planner limit count",
        },
        {
          id: settingId("model-roles"),
          label: "Model roles",
          scope: "host",
          keywords:
            "model roles roles main model builder scout quick edit hard problems reviewer careful review research lookups quick jobs sees images reading images vision backup fallback ask before using continue on the fallback coordinators workers helper agents which job uses which role slots default plan slow task smol quick deep",
        },
        {
          id: settingId("helpers-of-started-threads"),
          label: "Agents in threads you start",
          scope: "host",
          keywords:
            "helpers helper agents subagents threads you start own thread use the thread's model use model roles which model a helper runs on picked model tagged model coordinators workers",
        },
        {
          id: settingId("agent-models-per-thread"),
          label: "Choose agent models per thread",
          scope: "host",
          keywords:
            "agents helper agents subagents per thread agents row model picker choose a model agents' model one thread differ thread's model model roles",
        },
        {
          id: settingId("review-flows"),
          label: "Review flows",
          scope: "host",
          keywords:
            "review flows flow review check checks stage stages step steps build diff review design review second review fact check live qa trivial normal security ui default flow roles lead thread examples outside the flows",
        },
        {
          id: settingId("review-flows-use-in"),
          label: "Use flows in",
          scope: "host",
          keywords:
            "review flows flow review check stage use flows in coordinator threads every thread checkout which threads read flows code",
        },
        {
          id: settingId("review-flows-limits"),
          label: "Review flow limits",
          scope: "host",
          keywords: "review flows flow review check stage limits bounds maximum how many defaults",
        },
        {
          id: settingId("review-flows-limit-flows"),
          label: "Flows",
          scope: "host",
          keywords: "review flows flow limit bound maximum how many flows",
          partOf: settingId("review-flows-limits"),
        },
        {
          id: settingId("review-flows-limit-steps"),
          label: "Steps in a flow",
          scope: "host",
          keywords: "review flows flow stage steps per flow limit bound maximum",
          partOf: settingId("review-flows-limits"),
        },
        {
          id: settingId("review-flows-limit-stages"),
          label: "Stages in a step",
          scope: "host",
          keywords: "review flows flow stage stages per step side by side limit bound maximum",
          partOf: settingId("review-flows-limits"),
        },
        {
          id: settingId("review-flows-limit-other-checks"),
          label: "Checks outside the flows",
          scope: "host",
          keywords: "review flows flow check other checks outside the flows limit bound maximum",
          partOf: settingId("review-flows-limits"),
        },
        {
          id: settingId("review-flows-limit-size"),
          label: "Size of the flows",
          scope: "host",
          keywords: "review flows flow size characters block limit bound maximum",
          partOf: settingId("review-flows-limits"),
        },
        {
          id: settingId("review-flows-limit-fixes"),
          label: "Fixes after a failed check",
          scope: "host",
          keywords: "review flows flow check failed fix rerun retries limit bound",
          partOf: settingId("review-flows-limits"),
        },
        {
          id: settingId("subagent-creation-posture"),
          label: "Agents",
          scope: "app",
          keywords: "helper agents subagents child runs creation posture off on automatic delegate",
        },
        {
          id: settingId("subagent-concurrency-per-thread"),
          label: "Agents at once in one thread",
          scope: "app",
          keywords: "helper agents subagents concurrency at once limit parallel thread",
        },
        {
          id: settingId("subagent-concurrency-on-host"),
          label: "Agents at once across Octant",
          scope: "app",
          keywords: "helper agents subagents concurrency at once limit parallel",
        },
        {
          id: settingId("subagent-working-minutes"),
          label: "Working time per agent attempt",
          scope: "app",
          keywords:
            "helper agents subagents working time minutes limit budget retry resume approval question waits",
        },
        {
          id: settingId("subagent-no-limit-full-access"),
          label: "No agent time limit at Full access",
          scope: "app",
          keywords: "helper agents subagents working time limit none unlimited full access",
        },
        {
          id: settingId("subagent-provider-wait-minutes"),
          label: "Minutes an agent waits for a full provider",
          scope: "app",
          keywords:
            "helper agents subagents provider full capacity wait minutes request slot limit",
        },
        {
          id: settingId("child-run-wait-limit"),
          label: "Longest wait for an agent",
          scope: "host",
          keywords: "helper agent child subagent wait seconds limit timeout",
        },
        {
          id: settingId("sibling-thread-wait-limit"),
          label: "Longest wait for another thread",
          scope: "host",
          keywords: "thread sibling coordinator wait seconds limit timeout",
        },
        {
          id: settingId("playbook-steps"),
          label: "Steps per playbook",
          scope: "app",
          keywords: "coordinator playbooks playbook steps limit maximum saved",
        },
        {
          id: settingId("playbook-count"),
          label: "Playbooks per Project",
          scope: "app",
          keywords: "coordinator playbooks playbook count limit maximum saved project",
        },
        {
          id: settingId("playbook-result-bytes"),
          label: "Step result size",
          scope: "app",
          keywords: "coordinator playbooks playbook step result size bytes limit maximum",
        },
        {
          id: settingId("stalled-turn-limit"),
          label: "Stalled-turn limit",
          scope: "host",
          keywords:
            "stalled turn limit silent silence no provider event inactivity idle timeout timed out cut off stop minutes hours off never long tool call",
        },
        {
          id: settingId("full-access-stalled-turn-limit"),
          label: "Stalled-turn limit at Full access",
          scope: "host",
          keywords:
            "stalled turn limit full access strict silent silence idle timeout cut off off never",
        },
        {
          id: settingId("provider-tool-call-pause-limit"),
          label: "Time allowed for a running tool",
          scope: "host",
          keywords:
            "tool-call pause limit longest tool call pause stalled turn limit provider tool started never finished running hung stuck build test cap bound two hours off",
        },
        {
          id: settingId("background-session-idle-limit"),
          label: "Background work limit",
          scope: "host",
          keywords:
            "background task command dev server watch monitor live tasks session kept after turn idle stop limit hours off",
        },
        {
          id: settingId("agent-routines-start-active"),
          label: "Start agent-created automations active at Full access",
          scope: "host",
          keywords: "routines automation agent created paused enabled active full access",
        },
        {
          id: settingId("agent-in-thread-routines-card"),
          label: "Confirm automations an agent repeats in its own thread",
          scope: "host",
          keywords: "routines automation agent repeat same thread card confirm ask",
        },
      ],
    },
    {
      ...octantSettingsNavigation.compaction,
      keywords:
        "compact compaction auto-compact automatic context window full summary summarize quiet idle cache usage limit background account accounts",
      settings: [
        {
          id: settingId("compaction-computer"),
          label: "Computer",
          scope: "app",
          keywords: "computer remote machine compaction settings",
        },
        {
          id: settingId("auto-compact-octant"),
          label: "Compact threads on Octant Harness",
          scope: "host",
          keywords:
            "threads compact compaction auto-compact automatic context window full summary summarize octant harness chat work endpoint",
        },
        {
          id: settingId("auto-compact-runtime"),
          label: "Compact threads on a provider's agent",
          scope: "host",
          keywords:
            "threads compact compaction auto-compact automatic context window full summary runtime claude code codex opencode pi",
        },
        {
          id: settingId("auto-compact-idle"),
          label: "Compact quiet threads",
          scope: "host",
          keywords:
            "compact compaction auto-compact automatic idle inactive inactivity quiet minutes hours summary",
        },
        {
          id: settingId("claude-quiet-compaction"),
          label: "Compact Claude threads after a break",
          scope: "host",
          keywords:
            "after the expires claude prompt cache expired expiry compact compaction return returned come back offer keep full history cost cheaper",
        },
        {
          id: settingId("claude-cache-compaction"),
          label: "Claude threads between scheduled runs",
          scope: "host",
          keywords:
            "compact claude threads prompt cache compaction summarize cost schedule scheduled run automation wake-up recurring",
        },
        {
          id: settingId("auto-compact-limit"),
          label: "Compact near a usage limit",
          scope: "host",
          keywords:
            "compact compaction auto-compact automatic usage limit rate limit quota 5-hour weekly handover hand over switch provider model summary",
        },
        {
          id: settingId("background-compaction"),
          label: "Background compaction",
          scope: "host",
          keywords:
            "compact compaction background ahead prepare precompute summary wait waiting held tokens spend claude code codex opencode",
        },
        {
          id: settingId("account-compaction"),
          label: "Each account",
          scope: "host",
          keywords:
            "compact compaction account accounts provider instance per account own choice override use default claude code codex opencode endpoint",
        },
      ],
    },
    {
      ...octantSettingsNavigation.worktrees,
      keywords:
        "worktrees git worktree location folder path drive remote origin upstream branch naming semantic prefix cleanup archive merged squash inactive settled unchanged ignored env node_modules restore",
      settings: [
        {
          id: settingId("code-worktree-scope"),
          label: "Worktree settings scope",
          scope: "app",
          keywords: "worktree project override scope applies to per-project every project",
        },
        {
          id: settingId("code-worktree-location"),
          label: "Worktree location",
          scope: "host",
          keywords: "worktree location folder directory path drive volume external ssd disk custom",
        },
        {
          id: settingId("code-worktree-start-from-origin"),
          label: "Start from remote",
          scope: "app",
          keywords:
            "worktree start from origin remote upstream base branch fetch latest commit local",
        },
        {
          id: settingId("code-worktree-clone-dependencies"),
          label: "Clone dependencies into new worktrees",
          scope: "app",
          keywords:
            "worktree clone dependencies node_modules Pods .turbo .next cache APFS copy-on-write Mac",
        },
        {
          id: settingId("code-worktree-clone-env-files"),
          label: "Also clone .env files",
          scope: "project",
          nativeRequired: "envFileCloningOffered",
          keywords: "worktree clone .env files ignored local Project environment",
        },
        {
          id: settingId("code-background-fetch"),
          label: "Fetch in the background",
          scope: "app",
          keywords: "background fetch remote interval seconds behind commits git off",
        },
        {
          id: settingId("code-auto-pull-default-branch"),
          label: "Pull the default branch",
          scope: "app",
          keywords: "auto pull fast-forward default branch main project folder background fetch",
        },
        {
          id: settingId("code-worktree-branch-prefix"),
          label: "Branch prefix",
          scope: "app",
          keywords: "worktree branch name prefix octant slash naming new threads",
        },
        {
          id: settingId("code-worktree-branch-naming"),
          label: "Branch name",
          scope: "app",
          keywords:
            "worktree branch name prompt words slug short id semantic feat fix refactor model naming suggest",
        },
        {
          id: settingId("code-worktree-cleanup-archive"),
          label: "Clean up when a thread is archived",
          scope: "app",
          keywords: "worktree cleanup archive remove folder delete disk space delivered",
        },
        {
          id: settingId("code-worktree-cleanup-merged"),
          label: "Clean up merged worktrees",
          scope: "app",
          keywords:
            "worktree cleanup merged pull request squash rebase remove folder disk space restore open thread",
        },
        {
          id: settingId("code-worktree-cleanup-inactivity"),
          label: "Clean up after inactivity",
          scope: "app",
          keywords: "worktree cleanup inactive inactivity days old idle remove folder restore",
        },
        {
          id: settingId("code-worktree-cleanup-days"),
          label: "Days of inactivity",
          scope: "app",
          keywords: "worktree cleanup inactivity days idle period",
        },
        {
          id: settingId("code-worktree-cleanup-settled"),
          label: "Clean up settled worktrees",
          scope: "app",
          keywords: "worktree cleanup settled completed done days remove folder restore advanced",
        },
        {
          id: settingId("code-worktree-cleanup-settled-days"),
          label: "Days after settling",
          scope: "app",
          keywords: "worktree cleanup settled days delay immediate zero advanced",
        },
        {
          id: settingId("code-worktree-cleanup-unchanged"),
          label: "Clean up unchanged worktrees",
          scope: "app",
          keywords: "worktree cleanup unchanged no commits clean empty remove folder advanced",
        },
        {
          id: settingId("code-worktree-cleanup-ignored-files"),
          label: "Ignored files on automatic cleanup",
          scope: "app",
          keywords:
            "worktree cleanup ignored files local changes uncommitted untracked env node_modules build cache advanced",
        },
        {
          id: settingId("code-worktree-cleanup-run-now"),
          label: "Run cleanup now",
          scope: "host",
          nativeRequired: "worktreeListsAvailable",
          keywords: "worktree cleanup run now sweep reclaim disk space manual immediate",
        },
        {
          id: settingId("archived-worktrees"),
          label: "Worktrees kept after archiving",
          scope: "host",
          nativeRequired: "worktreeListsAvailable",
          keywords:
            "worktrees managed worktree archived threads disk space storage clean up cleanup remove delete reclaim build output",
        },
        {
          id: settingId("cleaned-up-worktrees"),
          label: "Cleaned-up worktrees",
          scope: "host",
          nativeRequired: "worktreeListsAvailable",
          keywords:
            "worktrees cleaned up cleanup restore worktree thread inactive folder removed brought back",
        },
        {
          id: settingId("host-worktrees"),
          label: "Worktrees on this computer",
          scope: "host",
          nativeRequired: "diskCleanupAvailable",
          keywords:
            "worktrees agents stale scan computer home folder other tools git worktree remove prune disk space",
        },
      ],
    },
    {
      ...octantSettingsNavigation.editor,
      keywords:
        "external editor executable arguments open in applications vscode cursor zed finder terminal ghostty xcode detected installed diff layout unified side by side review language services type errors go to definition terminal shell scrollback busy stop",
      settings: [
        {
          id: settingId("code-language-services"),
          label: "Language services",
          scope: "mode",
          keywords:
            "language services language server typescript javascript type errors diagnostics problems go to definition lsp editor bundled",
        },
        {
          id: settingId("code-toolchains-language-servers"),
          label: "Language servers",
          scope: "host",
          keywords:
            "language server lsp pyright python rust-analyzer rust gopls go sourcekit-lsp swift custom binary path toolchain",
        },
        {
          id: settingId("code-toolchains-debug-adapters"),
          label: "Debug adapters",
          scope: "host",
          keywords:
            "debug adapter debugger dap debugpy python js-debug node dlv delve go lldb-dap codelldb breakpoints attach custom binary path toolchain",
        },
        {
          id: settingId("code-editor-executable"),
          label: "External editor",
          scope: "app",
          keywords: "external editor executable path open files vscode cursor zed",
        },
        {
          id: settingId("code-editor-arguments"),
          label: "External editor arguments",
          scope: "app",
          keywords: "external editor arguments flags open files",
        },
        {
          id: settingId("open-in-applications"),
          label: "Open in applications",
          scope: "app",
          keywords: "open in applications editor finder terminal ide external",
        },
        {
          id: settingId("code-default-diff-layout"),
          label: "Default diff layout",
          scope: "mode",
          keywords: "diff layout unified side by side review checkout",
        },
        {
          id: settingId("code-terminal-shell"),
          label: "Terminal shell",
          scope: "mode",
          keywords: "terminal shell windows powershell pwsh command prompt cmd",
        },
        {
          id: settingId("terminal-scrollback"),
          label: "Terminal scrollback",
          scope: "app",
          keywords: "terminal scrollback history lines buffer memory output scroll back",
        },
        {
          id: settingId("terminal-confirm-stop"),
          label: "Ask before stopping a busy terminal",
          scope: "app",
          keywords: "terminal stop close restart confirm ask question busy running program kill",
        },
      ],
    },
    {
      ...octantSettingsNavigation.storage,
      keywords: "files locations accounts folders artifact routing destinations",
      settings: [
        {
          id: settingId("storage-add"),
          label: "Add storage",
          scope: "host",
          keywords:
            "choose a folder connect account Google Drive Dropbox OneDrive SharePoint Jottacloud Sync WebDAV Nextcloud kDrive S3 archive",
        },
      ],
    },
    {
      ...octantSettingsNavigation.connectors,
      keywords:
        "connectors curated catalog oauth sign-in cloud documents google drive onedrive outlook paper linear slack github offer in every new thread package downloads",
      settings: [
        {
          id: settingId("connectors-catalog"),
          label: "Curated connectors",
          scope: "host",
          keywords:
            "connectors catalog curated linear slack github google drive onedrive outlook paper oauth sign-in offer in every new thread marketplace",
        },
        {
          id: settingId("cloud-documents"),
          label: "Cloud documents",
          scope: "thread",
          nativeRequired: "cloudDocumentsAvailable",
          keywords: "connect account Google Drive Picker OneDrive Outlook mail files SharePoint",
        },
        {
          id: settingId("marketplace-fetches"),
          label: "Package downloads",
          scope: "host",
          keywords:
            "package downloads providers connectors npm github registry check install privacy off",
        },
      ],
    },
    {
      ...octantSettingsNavigation["mcp-servers"],
      keywords:
        "mcp servers list on off switch enable disable running connected add stdio hosted tools found on this computer claude code codex",
      settings: [
        {
          id: settingId("mcp-servers"),
          label: "MCP servers",
          scope: "host",
          keywords:
            "mcp servers stdio streamable http sse add server connection health reconnect project pins trust enable disable turn on off switch",
        },
        {
          id: settingId("discovered-mcp-servers"),
          label: "Found on this computer",
          scope: "host",
          keywords:
            "discovered mcp servers found on this computer claude code codex opencode cursor copilot gemini import copy",
        },
      ],
    },
    {
      ...octantSettingsNavigation.skills,
      keywords:
        "skills skill.md instructions project personal folders claude codex review trust enable collision",
      settings: [
        {
          id: settingId("skills-discovered"),
          label: "Discovered skills",
          scope: "host",
          keywords:
            "skills skill.md discovered project personal bundled review trust enable collision",
        },
        {
          id: settingId("skill-folder-claude"),
          label: "Claude Code skills",
          scope: "host",
          keywords: "skill folders claude code home skills provider index",
        },
        {
          id: settingId("skill-folder-codex"),
          label: "Codex skills",
          scope: "host",
          keywords: "skill folders codex home skills provider index",
        },
        {
          id: settingId("skill-folders-added"),
          label: "Added skill folders",
          scope: "host",
          keywords: "skill folders add folder path custom directory",
        },
      ],
    },
    {
      ...octantSettingsNavigation.integrations,
      keywords:
        "integrations connections accounts services issues trackers github gitlab linear web search backends data policy zdr eu searxng staan mojeek linkup brave exa api key fallback provider search",
      settings: [
        {
          id: settingId("feature-github"),
          label: "GitHub",
          scope: "host",
          keywords:
            "github integration built-in feature enable disable toggle repositories issues pull requests",
        },
        {
          id: settingId("feature-gitlab"),
          label: "GitLab",
          scope: "host",
          keywords:
            "gitlab integration built-in feature enable disable toggle repositories merge requests",
        },
        {
          id: settingId("feature-git-branch-delivery"),
          label: "Git branch delivery",
          scope: "host",
          keywords: "git branch delivery ship target push branch remote built-in feature toggle",
        },
        {
          id: settingId("feature-pr-reviewer"),
          label: "Second-model pull-request reviewer",
          scope: "host",
          keywords: "pull request reviewer second model review built-in feature toggle",
        },
        {
          id: settingId("feature-pr-guide"),
          label: "Pull-request review guide",
          scope: "host",
          keywords: "pull request review guide writer built-in feature toggle",
        },
        {
          id: settingId("web-search-policy"),
          label: "Web search data policy",
          scope: "host",
          keywords: "policy zdr eu processing region any",
        },
        {
          id: settingId("web-search-provider-search"),
          label: "A provider's own search",
          scope: "host",
          keywords: "provider native search anthropic openai web tools locked",
        },
        {
          id: settingId("web-search-add"),
          label: "Add a web search service",
          scope: "host",
          keywords: "add web search backend searxng staan mojeek linkup brave exa key",
        },
        {
          id: settingId("github-connection"),
          label: "GitHub connection",
          scope: "host",
          contributedSection: "github",
          keywords:
            "connection scopes refresh credential token secure storage sign in login github account gh cli authentication setup read:project logout revoke authorization repositories issues pull requests projects capability device code insecure external rate limited diagnostics",
        },
        {
          id: settingId("github-logout"),
          label: "Log out of GitHub",
          scope: "host",
          contributedSection: "github",
          keywords: "log out logout sign out disconnect remove credential",
        },
        {
          id: settingId("gitlab-connection"),
          label: "GitLab connection",
          scope: "host",
          contributedSection: "gitlab",
          keywords:
            "gitlab glab cli authentication connection sign in self-managed merge requests version certificate check again",
        },
        {
          id: settingId("linear-connection"),
          label: "Linear connection",
          scope: "host",
          contributedSection: "linear",
          keywords:
            "connect reconnect refresh connection sign in login linear workspace authentication setup oauth disconnect issues personal api key",
        },
        {
          id: settingId("linear-projects"),
          label: "Linear project mapping",
          scope: "host",
          contributedSection: "linear",
          keywords: "linear team project binding mapping scope octant_linear issues",
        },
        {
          id: settingId("linear-disconnect"),
          label: "Disconnect Linear",
          scope: "host",
          contributedSection: "linear",
          keywords: "disconnect log out logout sign out remove credentials",
        },
      ],
    },
    {
      ...octantSettingsNavigation["claude-codex"],
      keywords:
        "claude code codex plugins marketplaces own tools mcp add remove run as itself plan",
      settings: [
        {
          id: settingId("provider-tooling-account"),
          label: "Claude and Codex account",
          scope: "host",
          keywords: "claude codex account add own folder run as itself",
        },
        {
          id: settingId("provider-tooling-configured"),
          label: "Tools already added to Claude and Codex",
          scope: "host",
          keywords: "claude codex configured list remove",
        },
      ],
    },
    {
      ...octantSettingsNavigation.browser,
      keywords:
        "browser extensions profiles cookies sign-ins accounts session permissions recurring downloads uploads manifests flows background owner captures screenshots recordings transfer limits pick element component",
      settings: [
        {
          id: settingId("browser-extensions"),
          label: "Browser extensions",
          scope: "host",
          keywords: "browser extensions install enable disable remove unpacked folder popup",
        },
        {
          id: settingId("browser-profiles"),
          label: "Browser profiles",
          scope: "host",
          keywords:
            "browser profiles sign out signed in cookies project personal private site data clear sign-in",
        },
        {
          id: settingId("browser-accounts"),
          label: "Named account profiles",
          scope: "host",
          keywords: "browser named account profiles create separate sign-ins host local",
        },
        {
          id: settingId("browser-session-permissions"),
          label: "Browser session permissions",
          scope: "host",
          keywords:
            "browser delegated child routine terminal session permission grant revoke expiry signed in account automation permissions",
        },
        {
          id: settingId("browser-download-permissions"),
          label: "Recurring Browser downloads",
          scope: "host",
          keywords:
            "browser download manifest recurring routine approved folder directory source origins file types count bytes quota revoke expiry automation permissions",
        },
        {
          id: settingId("browser-upload-permissions"),
          label: "Recurring Browser uploads",
          scope: "host",
          keywords:
            "browser upload manifest recurring routine approved folder exact files content count bytes quota revoke expiry automation permissions",
        },
        {
          id: settingId("browser-agent-downloads"),
          label: "Let agents download files",
          scope: "host",
          keywords:
            "browser downloads agents download files save workspace downloads folder allow block switch",
        },
        {
          id: settingId("browser-transfer-file-limit"),
          label: "Largest file",
          scope: "host",
          keywords: "browser upload download largest file size limit megabytes cap agents transfer",
        },
        {
          id: settingId("browser-held-download-limit"),
          label: "Downloads kept waiting",
          scope: "host",
          keywords: "browser downloads kept waiting held files limit count cap agents page",
        },
        {
          id: settingId("browser-upload-file-count-limit"),
          label: "Files per upload",
          scope: "host",
          keywords: "browser upload files per upload count limit cap agents send page how many",
        },
        {
          id: settingId("browser-captures-per-thread"),
          label: "Browser captures kept per thread",
          scope: "host",
          keywords:
            "browser captures screenshots recordings kept per thread limit retention storage",
        },
        {
          id: settingId("persistent-browser-owner"),
          label: "Keep Browser available without windows",
          scope: "host",
          keywords:
            "background persistent native browser owner close windows routine session permission",
        },
        {
          id: settingId("browser-flows"),
          label: "Browser flows",
          scope: "host",
          keywords: "browser flows saved replay record repeat agent steps",
        },
        {
          id: settingId("browser-recording-frame-rate"),
          label: "Browser recording, frames a second",
          scope: "host",
          keywords: "browser recording video frames fps 30 60",
        },
        {
          id: settingId("browser-recording-size-limit"),
          label: "Browser recording, size limit",
          scope: "host",
          keywords: "browser recording video size limit megabytes mib 50 100 200",
        },
        {
          id: settingId("pick-component-property-reads"),
          label: "Properties to look through",
          scope: "host",
          keywords:
            "property reads per picked element pick element browser component source react vue svelte property reads limit",
        },
        {
          id: settingId("pick-component-depth"),
          label: "Levels to look through",
          scope: "host",
          keywords:
            "objects deep per picked element pick element browser component source react vue svelte depth objects limit",
        },
      ],
    },
    {
      ...octantSettingsNavigation["computer-use"],
      keywords:
        "computer use computer automation cua driver permissions accessibility screen recording plugin updates upgrade device tools simulator emulator serve-sim serve-avd ios android stream updates upgrade bundled",
      settings: [
        {
          id: settingId("computer-use-enabled"),
          label: "Computer use",
          scope: "host",
          keywords: "plugin enable computer control disposable desktop",
        },
        {
          id: settingId("computer-use-setup"),
          label: "Guided setup",
          scope: "host",
          keywords:
            "computer use setup onboarding permission permissions resume accessibility screen recording system settings macos",
        },
        {
          id: settingId("computer-use-test"),
          label: "Working test",
          scope: "app",
          keywords: "computer use test verify working capture click readiness",
        },
        {
          id: settingId("computer-use-accessibility"),
          label: "Accessibility",
          scope: "host",
          keywords: "permissions accessibility",
        },
        {
          id: settingId("computer-use-screen-recording"),
          label: "Screen recording",
          scope: "host",
          keywords: "permissions screen capture",
        },
        {
          id: settingId("computer-use-version"),
          label: "Installed driver",
          scope: "host",
          keywords: "cua driver version",
        },
        {
          id: settingId("computer-use-automatic-updates"),
          label: "Update the driver automatically",
          scope: "host",
          keywords: "automatic updates upgrade",
        },
        {
          id: settingId("computer-use-update-check"),
          label: "Computer use driver update check",
          scope: "app",
          keywords: "driver update check daily",
        },
        {
          id: settingId("computer-use-remembered-apps"),
          label: "Remembered applications",
          scope: "host",
          keywords: "computer use remembered applications project approvals forget",
        },
        {
          id: settingId("computer-use-remembered-desktop-files"),
          label: "Remembered desktop files",
          scope: "host",
          keywords: "disposable desktop send file transfer remembered project approvals forget",
        },
        {
          id: settingId("desktop-spend-cap"),
          label: "Monthly cap for desktops that bill you",
          scope: "host",
          keywords: "disposable desktop cloud billed spend cap budget money monthly limit cost",
        },
        {
          id: settingId("desktop-confirm-billed"),
          label: "Confirm each billed desktop",
          scope: "host",
          keywords:
            "disposable desktop cloud billed confirm ask approve start transfer off machine",
        },
        {
          id: settingId("desktop-leases-per-thread"),
          label: "Desktops per thread",
          scope: "host",
          keywords: "disposable desktop lease limit count thread how many",
        },
        {
          id: settingId("desktop-leases-on-host"),
          label: "Desktops on this computer",
          scope: "host",
          keywords: "disposable desktop lease limit count host local how many",
        },
        {
          id: settingId("desktop-cua-spaces"),
          label: "Cua Spaces",
          scope: "host",
          keywords: "disposable desktop cua spaces daemon link setup",
        },
        {
          id: settingId("managed-tools-automatic-updates"),
          label: "Update device tools automatically",
          scope: "host",
          keywords: "automatic updates upgrade device tools simulator emulator serve-sim serve-avd",
        },
        {
          id: settingId("managed-tools-update-check"),
          label: "Device tools update check",
          scope: "host",
          keywords: "check updates device tools simulator emulator serve-sim serve-avd",
        },
        {
          id: settingId("code-android-snapshot-boot"),
          label: "Android snapshot boot",
          scope: "mode",
          keywords: "android emulator snapshot quickboot cold boot avd device start",
        },
      ],
    },
    {
      ...octantSettingsNavigation.permissions,
      keywords:
        "permissions protected files secrets ssh keys credentials remembered websites sites origins browser always allow forget remembered tool approvals extension tools revoke trust allowed access network safe networks servers ssh trusted hosts domains address ranges local network this mac private network overlay egress proxy refused recently refused trust allow outbound connections",
      settings: [
        {
          id: settingId("browser-site-approvals"),
          label: "Remembered websites",
          scope: "host",
          keywords:
            "remembered websites browser origin site approval allow always forget revoke open page permission",
        },
        {
          id: settingId("tool-approvals"),
          label: "Remembered tool approvals",
          scope: "host",
          keywords:
            "remembered tool approvals mcp plugin extension server project allow always revoke ask again permission",
        },
        {
          id: settingId("protected-files"),
          label: "Protected files",
          scope: "host",
          keywords:
            "protected files secret guard ssh private keys cloud credentials cluster container registry package tokens netrc keychain password vault browser cookies sign-in deny full access",
        },
        {
          id: settingId("protected-files-add"),
          label: "Protect another path",
          scope: "host",
          keywords: "protected files add path folder secret deny agents",
        },
        {
          id: settingId("blocked-tools"),
          label: "Blocked tools",
          scope: "host",
          keywords:
            "blocked tools block disallow deny provider tool claude code codex opencode pi mcp server webfetch shell bash",
        },
        {
          id: settingId("blocked-tools-add"),
          label: "Block a tool",
          scope: "host",
          keywords: "blocked tools block add provider tool deny disallowedTools",
        },
        {
          id: settingId("network-limits"),
          label: "Network limits",
          scope: "host",
          keywords:
            "limit runtime network limits where agents can connect switch on off runtime egress proxy open network restrict outbound next launch",
        },
        {
          id: settingId("safe-networks"),
          label: "Safe networks",
          scope: "host",
          keywords:
            "safe networks trusted hosts domains address range cidr local network this mac private network overlay egress proxy refused recently refused trust every project own list port",
        },
        {
          id: settingId("server-profiles"),
          label: "What each profile allows",
          scope: "host",
          keywords:
            "servers profile read-only operate admin destructive actions always ask ssh what agents may do on a server shield",
        },
        {
          id: settingId("shield-servers-ssh-discovery"),
          label: "Share local SSH config with agents",
          scope: "host",
          keywords:
            "ssh config 1password ssh agent keys discover unregistered servers aliases proactive",
        },
        {
          id: settingId("sandbox-strict"),
          label: "Strict for new threads",
          scope: "host",
          keywords:
            "strict protections on off state general folder threads project default where set sandbox",
        },
        ...[
          ["sandbox-restrictions", "Configure protections"],
          ["sandbox-policy-summary", "Effective sandbox protection"],
          ["sandbox-policy-folders", "Allowed sandbox folders"],
          ["sandbox-policy-add-folder", "Add an allowed folder"],
          ["sandbox-policy-blocked-actions", "Blocked actions"],
          ["sandbox-policy-network", "Sandbox network"],
          ["sandbox-policy-services", "Sandbox local services"],
          ["sandbox-policy-local-services", "Local service exceptions"],
          ["sandbox-policy-credentials", "Sandbox credentials"],
          ["sandbox-policy-denials", "Recently blocked actions"],
          ["sandbox-policy-save", "Save these protections"],
        ].map(([id, label]) => ({
          id: settingId(id ?? "sandbox-restrictions"),
          label: label ?? "Configure protections",
          description:
            "Configure sandbox limits, inherited policy and precise remembered exceptions.",
          keywords:
            "sandbox restrictions allowed folders read only write network blocked session project exception",
          scope: "host" as const,
        })),
      ],
    },
    {
      ...octantSettingsNavigation.limits,
      keywords:
        "limits octant own limits unattended tool steps turns wake-ups wakeups messages shield denials pull requests watch auto-fix waiting follow-ups workflows how many how long",
      settings: [
        {
          id: settingId("limits-changed"),
          label: "Changed limits",
          scope: "host",
          keywords: "changed limits summary show reset all defaults back to default",
        },
        {
          id: settingId("resource-maxAgents"),
          label: "Agents at once",
          scope: "host",
          keywords: "agent limit agents at once subagent helper concurrency parallel how many",
        },
        {
          id: settingId("limits-spend-ceiling"),
          label: "Spend ceiling",
          scope: "host",
          keywords: "spending limit budget money cost cap tokens thread project ceiling",
        },
        {
          id: settingId("tool-steps-per-turn"),
          label: "Tool steps kept per turn",
          scope: "host",
          keywords:
            "tool steps calls kept per turn limit count rows chat work transcript truncated more",
        },
        {
          id: settingId("tool-steps-per-turn-full-access"),
          label: "Tool steps kept per turn at Full access",
          scope: "host",
          keywords:
            "tool steps calls kept per turn full access no limit off unlimited spend ceiling work",
        },
        {
          id: settingId("runtime-turns-per-turn"),
          label: "Extra turns an agent may start by itself",
          scope: "host",
          keywords:
            "turns runtime starts runtime turns background command watch monitor wake held turn count limit stop session",
        },
        {
          id: settingId("thread-wakeups-waiting"),
          label: "Wake-ups an agent may set in one thread",
          scope: "host",
          keywords:
            "waiting per wake-ups wakeup scheduled cron recurring waiting per thread limit cap agent",
        },
        {
          id: settingId("thread-wakeups-run-missed"),
          label: "Run missed wake-ups on return",
          scope: "host",
          keywords: "wake-ups missed catch up run on return asleep off host restart",
        },
        {
          id: settingId("message-wakes-per-hour"),
          label: "Times messages may start a thread in an hour",
          scope: "host",
          keywords: "message wakes per message wake thread turns hour limit agents talking",
        },
        {
          id: settingId("message-wake-rounds"),
          label: "Replies back and forth before threads pause",
          scope: "host",
          keywords: "rounds of that wake message wake rounds hops replies agents answer each other",
        },
        {
          id: settingId("thread-messages-per-turn"),
          label: "Questions to other threads per turn",
          scope: "host",
          keywords:
            "thread messages thread messages ask mentioned chat per turn limit coordination strict",
        },
        {
          id: settingId("sibling-thread-reads-per-turn"),
          label: "Reads of other threads per turn",
          scope: "host",
          keywords: "sibling sibling thread reads per turn limit messaging project strict",
        },
        {
          id: settingId("sibling-thread-waits-per-turn"),
          label: "Waits for other threads per turn",
          scope: "host",
          keywords: "sibling sibling thread waits per turn limit messaging project strict",
        },
        {
          id: settingId("pull-request-watch-wakes"),
          label: "Turns per pull-request watch",
          scope: "host",
          keywords:
            "wakes per pull-request watch times a pull request may start its thread babysit feedback turns limit github",
        },
        {
          id: settingId("pull-request-watch-days"),
          label: "How long a pull-request watch lasts",
          scope: "host",
          keywords: "pull request watch days lifetime expire github",
        },
        {
          id: settingId("auto-fix-attempts"),
          label: "Auto-fix tries per failure",
          scope: "host",
          keywords: "auto-fix attempts tries failure pull request checks",
        },
        {
          id: settingId("browser-wait-limit"),
          label: "Longest Browser wait",
          scope: "host",
          keywords: "browser wait minutes limit timeout page agent strict",
        },
        {
          id: settingId("shield-denials-in-a-row"),
          label: "Denials in a row before you decide",
          scope: "host",
          keywords: "octant shield denials brake pause reviewer auto in a row",
        },
        {
          id: settingId("shield-denials-per-thread"),
          label: "Denials per thread before you decide",
          scope: "host",
          keywords: "octant shield denials brake pause reviewer auto thread",
        },
        {
          id: settingId("follow-up-lateness-limit"),
          label: "How late a follow-up may run",
          scope: "host",
          keywords: "latest still runs follow-up follow up late missed hours routine asleep",
        },
        {
          id: settingId("workflow-runs-active"),
          label: "Workflow runs at once",
          scope: "host",
          keywords: "workflows runs at once active limit queue wait in line",
        },
        {
          id: settingId("workflow-steps-per-run"),
          label: "Steps per workflow run",
          scope: "host",
          keywords: "workflows steps run pause limit continue runs at once queue",
        },
        {
          id: settingId("workflow-agent-turns-per-run"),
          label: "Agent turns per workflow run",
          scope: "host",
          keywords: "workflows agent turns run pause limit",
        },
        {
          id: settingId("workflow-script-seconds"),
          label: "How long a workflow script may run",
          scope: "host",
          keywords: "workflows script seconds worker time limit",
        },
        {
          id: settingId("tooling-command-confirm"),
          label: "How long a provider command waits for you",
          scope: "host",
          keywords:
            "time to run shown run this command once provider claude codex mcp plugin minutes expire",
        },
      ],
    },
    {
      ...octantSettingsNavigation["secret-stores"],
      keywords:
        "secret stores 1password op command line vault item reference link unlink api key credential password manager keychain pointer fetch on use",
      settings: [
        {
          id: settingId("secret-store-link"),
          label: "Linked password manager",
          scope: "host",
          needs: "desktop-app",
          keywords:
            "link unlink 1password op cli secret store vault locked not installed password manager",
        },
        {
          id: settingId("secret-store-check"),
          label: "Check an item",
          scope: "host",
          needs: "linked-password-manager",
          keywords: "check item reference op vault found locked missing test",
        },
        {
          id: settingId("thread-secrets-active"),
          label: "Active secrets",
          scope: "host",
          needs: "linked-password-manager",
          keywords: "active thread secrets revoke token password agent time left end",
        },
        {
          id: settingId("thread-secrets-remembered"),
          label: "Remembered secrets",
          scope: "host",
          needs: "linked-password-manager",
          keywords: "remembered thread secrets forget delete token saved keychain",
        },
        {
          id: settingId("secret-store-aws-cli"),
          label: "AWS command line",
          scope: "host",
          needs: "linked-password-manager",
          keywords:
            "aws cli command line access key id secret access key session token sts short-lived cloud credentials shell",
        },
        {
          id: settingId("secret-store-aws-cli-key-id"),
          label: "AWS access key ID item",
          scope: "host",
          needs: "linked-password-manager",
          keywords: "aws access key id item reference op vault",
        },
        {
          id: settingId("secret-store-aws-cli-secret"),
          label: "AWS secret access key item",
          scope: "host",
          needs: "linked-password-manager",
          keywords: "aws secret access key item reference op vault",
        },
        {
          id: settingId("secret-store-google-cli"),
          label: "Google Cloud command line",
          scope: "host",
          needs: "linked-password-manager",
          keywords:
            "google gcloud cli command line current service account short-lived token expiry credentials shell read remove",
        },
        {
          id: settingId("secret-store-google-cli-email"),
          label: "Google Cloud service account email",
          scope: "host",
          needs: "linked-password-manager",
          keywords: "google gcloud service account email identity iam",
        },
        {
          id: settingId("secret-store-google-cli-reference"),
          label: "Google Cloud service-account JSON item",
          scope: "host",
          needs: "linked-password-manager",
          keywords:
            "google gcloud service account json item reference linked secret store broker op vault private key",
        },
        {
          id: settingId("secret-store-google-cli-scopes"),
          label: "Google Cloud OAuth scopes",
          scope: "host",
          needs: "linked-password-manager",
          keywords: "google gcloud oauth scopes permissions access iam cloud platform readonly",
        },
        {
          id: settingId("credential-commands"),
          label: "Credential commands",
          scope: "host",
          needs: "linked-password-manager",
          keywords:
            "credential commands new command binding 1password op fixed command code project recipient executable environment references approval",
        },
      ],
    },
    {
      ...octantSettingsNavigation.memory,
      keywords:
        "memory remember person preferences past threads other projects forget learn privacy no trace distill",
      settings: [
        {
          id: settingId("person-memory-entry"),
          label: "What Octant remembers",
          scope: "host",
          keywords: "entries remembered edit delete source thread",
        },
        {
          id: settingId("person-memory"),
          label: "Remember across threads",
          scope: "host",
          keywords: "memory remember across threads projects on off automatic",
        },
        {
          id: settingId("past-thread-search"),
          label: "Search past threads",
          scope: "host",
          keywords: "search past threads earlier other projects what did we do tool",
        },
        {
          id: settingId("person-memory-sync"),
          label: "Sync across my computers",
          scope: "host",
          keywords: "shared memory sync computers owner paired erasure",
        },
        {
          id: settingId("person-memory-sync-computer"),
          label: "Computers enrolled in memory sync",
          scope: "host",
          keywords: "shared memory paired computers enrolled replicas remove revoke",
        },
        {
          id: settingId("person-memory-sync-enroll"),
          label: "Choose computers for memory sync",
          scope: "host",
          keywords:
            "allow another computer approve join owner enable enrollment where shared memory is kept",
        },
        {
          id: settingId("person-memory-excluded-project"),
          label: "Projects kept out of memory",
          scope: "host",
          keywords: "projects kept out excluded remember again",
        },
        {
          id: settingId("person-memory-exclude"),
          label: "Keep a Project out",
          scope: "host",
          keywords: "keep project out of memory exclude private",
        },
        {
          id: settingId("person-memory-untraced"),
          label: "Threads that leave no trace",
          scope: "host",
          keywords: "threads leave no trace private allow memory",
        },
        {
          id: settingId("person-memory-forget"),
          label: "Forget everything",
          scope: "host",
          keywords: "forget erase delete all memory entries",
        },
      ],
    },
    {
      ...octantSettingsNavigation["remote-access"],
      keywords:
        "computers devices remote access private listener lan tailscale https certificate pairing pair link ticket code approve deny device devices paired inventory browser phone revoke rename origin port exposure octant connect account sign in relay away self-hosted servers ssh public links sync artifacts replica store agents hub wake on lan sleeping reminder ask another computer to sign in provider claude codex",
      settings: [
        {
          id: settingId("computers-list"),
          label: "Your computers and devices",
          scope: "host",
          needs: "desktop-app",
          keywords:
            "paired devices phones computers servers list connected computers reconnect revoke rename access level full approve steer read only forget sign out last seen",
        },
        {
          id: settingId("remote-access-pause"),
          label: "Pause remote access",
          scope: "host",
          needs: "desktop-app",
          keywords:
            "pause resume remote access paired devices agents refuse block stop lock out panic access level full approve steer read only",
        },
        {
          id: settingId("remote-setup-checks"),
          label: "Remote setup checks",
          scope: "host",
          keywords:
            "guided setup control host server command folder directory runtime connection connectivity diagnostic unknown changed identity ssh agent key reconnect disconnected stopped read-only check",
        },
        {
          id: settingId("tailscale-setup"),
          label: "Connect with Tailscale",
          scope: "host",
          keywords:
            "tailscale login sign in tailnet magicdns devbox private network remote device setup",
          partOf: settingId("remote-setup-checks"),
        },
        {
          id: settingId("cloudflare-setup"),
          label: "Set up Cloudflare private routing",
          scope: "host",
          keywords:
            "cloudflare zero trust warp cloudflared tunnel private network routing split tunnels devbox setup",
          partOf: settingId("remote-setup-checks"),
        },
        {
          id: settingId("remote-pairing"),
          label: "Pair a device",
          scope: "host",
          needs: "desktop-app",
          keywords:
            "pair pairing link code ticket approve deny comparison browser phone request single use device",
        },
        {
          id: settingId("remote-paired-device-lifetime"),
          label: "Keep devices paired for",
          scope: "host",
          needs: "desktop-app",
          keywords:
            "pairing length lifetime expiry expire paired device registration days year never revoke",
        },
        {
          id: settingId("paired-computers-code"),
          label: "Pair with another computer",
          scope: "host",
          needs: "desktop-app",
          keywords: "pair pairing another computer code",
        },
        {
          id: settingId("paired-computers-find"),
          label: "Find computers on Tailscale",
          scope: "app",
          needs: "desktop-app",
          keywords: "add discover search tailnet network another computer pair",
          partOf: settingId("paired-computers-code"),
        },
        {
          id: settingId("desktop-local-environment"),
          label: "Local environment",
          scope: "app",
          needs: "desktop-app",
          keywords: "local remote only paired computers desktop run agents",
        },
        {
          id: settingId("browser-computer-address"),
          label: "Computer address",
          scope: "app",
          keywords: "pair another computer browser private HTTPS address",
        },
        {
          id: settingId("shield-servers-list"),
          label: "Servers",
          scope: "host",
          keywords:
            "servers ssh host alias login user profile read-only operate admin runbook notes change remove shield",
        },
        {
          id: settingId("shield-servers-add"),
          label: "Add a server",
          scope: "host",
          keywords:
            "add register server ssh host alias user profile read-only operate admin deploy commands runbook notes ssh agent",
        },
        {
          id: settingId("server-projects"),
          label: "Bind a remote folder",
          scope: "host",
          keywords: "bind remote folder project code work ssh setup",
        },
        {
          id: settingId("remote-listener"),
          label: "Remote access",
          scope: "host",
          keywords:
            "remote access listener turn on off enable disable restart hostname port origin certificate tls https lan tailscale exposure",
        },
        {
          id: settingId("connect-address"),
          label: "Sign in to Octant Connect",
          scope: "host",
          keywords: "octant connect address sign in login account email code google sign out",
        },
        {
          id: settingId("connect-name"),
          label: "Name of this computer",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect computer name rename list",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-accept"),
          label: "Accept a new phone or computer",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect accept code new device phone computer waiting start over",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-devices"),
          label: "Computers and devices on Octant Connect",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect computers devices list show in this app sign out take off",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-reach"),
          label: "Reach this computer through Connect",
          scope: "host",
          needs: "desktop-app",
          keywords:
            "octant connect relay away outside mobile data internet reach devices discovery only direct tailscale vpn",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-profile"),
          label: "Sync my profile",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect profile sync avatar picture name email color",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-thread-settings"),
          label: "Sync thread settings",
          scope: "host",
          needs: "desktop-app",
          keywords:
            "octant connect sync settings across computers choose groups settle rules archive timing compaction defaults stalled-turn limits stalled turns",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-share"),
          label: "Publish links beside Octant Connect",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect public links share service address canvas",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-provider"),
          label: "Sign in with Google or another account",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect google openid provider account link unlink sign in",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-passkey"),
          label: "Sign in with a passkey",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect passkey fingerprint face touch id sign in remove",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-thread-settings-copy"),
          label: "Delete the thread settings copy",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect thread settings sync copy delete remove",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-profile-copy"),
          label: "Delete the profile copy",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect profile copy delete remove picture name",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-sign-out-everywhere"),
          label: "Sign out of Octant Connect everywhere",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect sign out everywhere every computer device lost phone stolen",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-terms"),
          label: "Terms and privacy notice of Octant Connect",
          scope: "host",
          keywords: "octant connect terms accept conditions privacy notice policy gdpr",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-goes"),
          label: "Keep your Octant Connect account",
          scope: "host",
          keywords: "octant connect keep account stop deletion seven days",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-copy"),
          label: "Download your data from Octant Connect",
          scope: "host",
          keywords: "octant connect download copy my data export personal privacy gdpr",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-delete-account"),
          label: "Delete your Octant Connect account",
          scope: "host",
          keywords: "octant connect delete account remove close erase forget me privacy gdpr",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("connect-setup"),
          label: "Set up your own Octant Connect",
          scope: "host",
          needs: "desktop-app",
          keywords: "octant connect self-hosted docker compose install host domain smtp mail",
          partOf: settingId("connect-address"),
        },
        {
          id: settingId("public-links"),
          label: "Public links",
          scope: "host",
          keywords:
            "public links artifact canvas publish share anyone with the link service stores can read switch off on",
        },
        {
          id: settingId("public-link-service"),
          label: "Service address",
          scope: "host",
          keywords: "public links service address url self-hosted publish share",
          partOf: settingId("public-links"),
        },
        {
          id: settingId("public-link-setup"),
          label: "Set up the self-hosted artifact share service",
          scope: "host",
          keywords:
            "public links deploy deployment docker compose caddy https self hosted canvas sharing artifact hosting guide",
          partOf: settingId("public-links"),
        },
        {
          id: settingId("sync-store"),
          label: "Store",
          scope: "host",
          keywords:
            "store octant connect synced folder s3 bucket endpoint region prefix addressing access key secret",
        },
        {
          id: settingId("sync-connect"),
          label: "Sync artifacts through Octant Connect",
          scope: "app",
          keywords: "sync artifacts octant connect locked encrypted end to end computers",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-connect-code"),
          label: "Recovery code",
          scope: "app",
          keywords: "recovery code lost computer locked artifacts octant connect",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-connect-space"),
          label: "Space used",
          scope: "app",
          keywords: "space used storage octant connect artifacts room full",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-connect-earlier"),
          label: "Older artifacts",
          scope: "app",
          keywords: "older artifacts earlier list octant connect cannot open delete",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-connect-delete"),
          label: "Delete everything on Octant Connect",
          scope: "app",
          keywords: "delete everything artifacts octant connect remove copy",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-connect-stop-deletion"),
          label: "Stop the deletion",
          scope: "app",
          keywords: "stop deletion octant connect artifacts seven days",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-folder"),
          label: "Sync folder",
          scope: "app",
          keywords: "sync folder synced icloud dropbox store",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-bucket"),
          label: "Sync bucket",
          scope: "app",
          keywords: "sync bucket s3 access key secret store",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-enabled"),
          label: "Sync artifacts",
          scope: "host",
          keywords: "sync on off switch artifacts storage provider readable signed not encrypted",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-test-connection"),
          label: "Test connection",
          scope: "host",
          keywords: "test connection probe file store bucket folder",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-computer-name"),
          label: "Computer name",
          scope: "app",
          keywords: "computer name device sync",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-create-replica"),
          label: "Set up sync",
          scope: "app",
          keywords: "set up sync start create",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-join-replica"),
          label: "Join another computer",
          scope: "app",
          keywords: "join another computer sync",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-leave-without-store"),
          label: "Leave sync without telling the others",
          scope: "app",
          keywords: "leave sync stop without store",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("sync-members"),
          label: "Sync members and requests",
          scope: "app",
          keywords: "sync members computers approvers join requests",
          partOf: settingId("sync-store"),
        },
        {
          id: settingId("access-activity"),
          label: "Access activity",
          scope: "host",
          keywords:
            "access activity log history devices added removed revoked expired signed out level changed who undo notice raised full access provider key agent",
        },
        {
          id: settingId("agent-access"),
          label: "Agents on other computers",
          scope: "host",
          keywords:
            "agent access grant bot outside agent another computer mcp connection code key fingerprint confirm direct key revoke started by",
        },
        {
          id: settingId("agent-access-connect-an-app"),
          label: "Connect an app",
          scope: "host",
          keywords:
            "connect app agent mcp client setup oauth sign in address claude code codex opencode hermes openclaw bridge",
        },
        {
          id: settingId("placement-enabled"),
          label: "Choose automatically",
          scope: "app",
          keywords: "load balancing computers CPU memory availability manual preference",
        },
        {
          id: settingId("placement-project"),
          label: "Link a Project",
          scope: "app",
          keywords: "load balancing matching repository computer project",
          partOf: settingId("placement-enabled"),
        },
        {
          id: settingId("placement-forget"),
          label: "Missing computers or Projects",
          scope: "app",
          keywords: "load balancing remove unused links",
          partOf: settingId("placement-enabled"),
        },
        {
          id: settingId("direct-setup-offers"),
          label: "Send setup offers",
          scope: "host",
          keywords: "configuration linked computers settings permissions",
        },
        {
          id: settingId("hub-tailscale-certificate"),
          label: "Use a Tailscale certificate",
          scope: "host",
          keywords:
            "tailscale certificate https ts.net browser web app trusted certificate transparency",
          partOf: settingId("remote-listener"),
        },
      ],
    },
    {
      ...octantSettingsNavigation.host,
      keywords:
        "host service lifecycle cpu ram memory load hardware resource limits pause keep awake stop restart enable disable startup policy owner mode version headless federated hosts maintenance reset layout window bounds",
      settings: [
        {
          id: settingId("resource-limits"),
          label: "Computer resources",
          scope: "host",
          keywords:
            "cpu ram memory load hardware automatic resource limits throttle vitest testing workers processes helpers pause concurrency",
        },
        {
          id: settingId("resource-maxCommands"),
          label: "Concurrent commands",
          scope: "host",
          keywords: "commands process concurrent limit",
        },
        {
          id: settingId("resource-maxWorkers"),
          label: "Total test workers",
          scope: "host",
          keywords: "vitest test workers processes parallel",
        },
        {
          id: settingId("resource-cpuTargetPercent"),
          label: "CPU limit for new work",
          scope: "host",
          keywords: "cpu utilization load headroom target",
        },
        {
          id: settingId("resource-memoryReservePercent"),
          label: "Memory reserve",
          scope: "host",
          keywords: "ram memory available reserve pressure",
        },
        {
          id: settingId("resource-save"),
          label: "Save resource limits",
          scope: "host",
          keywords: "save resource limits apply",
        },
        {
          id: settingId("resource-pause"),
          label: "Pause new work",
          scope: "host",
          keywords: "pause throttle testing helper agents commands",
        },
        {
          id: settingId("resource-keepAwake"),
          label: "Keep the computer awake while agents work",
          scope: "host",
          keywords:
            "keep awake sleep prevent idle battery power ac suspend routines turns computer awake",
        },
        {
          id: settingId("resource-refresh"),
          label: "Refresh computer load",
          scope: "host",
          keywords: "refresh resources hardware cpu memory load",
        },
        {
          id: settingId("host-automatic-startup"),
          label: "Automatic startup",
          scope: "host",
          keywords: "automatic startup launch at login start",
        },
        {
          id: settingId("host-lifecycle"),
          label: "Restart or stop",
          scope: "host",
          keywords: "background service host process stop restart lifecycle",
        },
        {
          id: settingId("host-memory-limits"),
          label: "Memory limits",
          scope: "host",
          keywords:
            "memory limits low very low pressure ram gigabytes gb automatic custom critical",
        },
        {
          id: settingId("reset-layout"),
          label: "Pane layout",
          scope: "app",
          keywords: "reset restore current active workspace window panes splits start layout",
        },
        {
          id: settingId("reset-window-bounds"),
          label: "Window size and position",
          scope: "app",
          keywords: "reset window size position native bounds",
          nativeRequired: "nativeBoundsAvailable",
        },
      ],
    },
    {
      ...octantSettingsNavigation.data,
      keywords:
        "data privacy backup snapshot restore recovery retention purge export erase delete history notebook to-dos todo list notes prompts keep host hub paired computer where sync data folder move disk drive external tool call records xcode builds derived data",
      settings: [
        {
          id: settingId("data-folder"),
          label: "Data folder",
          scope: "app",
          needs: "desktop-app",
          keywords:
            "data folder location move another disk external drive ssd storage space where octant keeps data path",
        },
        {
          id: settingId("data-folder-previous"),
          label: "Previous data folder",
          scope: "app",
          needs: "desktop-app",
          keywords: "previous old data folder trash free space after move",
        },
        {
          id: settingId("host-backup"),
          label: "Backup",
          scope: "host",
          keywords: "snapshot backup restore before risky changes",
        },
        {
          id: settingId("host-restore"),
          label: "Restore",
          scope: "host",
          keywords: "restore from backup recovery snapshot replace live data stopped desktop app",
        },
        {
          id: settingId("host-export"),
          label: "Export my data",
          scope: "host",
          keywords: "export my data download everything this computer holds readable file privacy",
        },
        {
          id: settingId("tool-call-records"),
          label: "Keep tool inputs and outputs",
          scope: "host",
          keywords:
            "tool calls records inputs outputs keep store inspect what an agent ran returned chat work purge privacy switch",
        },
        {
          id: settingId("xcode-build-data"),
          label: "Xcode builds",
          scope: "host",
          nativeRequired: "diskCleanupAvailable",
          keywords:
            "xcode derived data deriveddata build folders cache stale orphaned disk space remove",
        },
        {
          id: settingId("todo-list-host"),
          label: "Keep to-dos and notes on",
          scope: "host",
          keywords: "notebook todo list prompts host hub paired computer this computer where",
        },
        {
          id: settingId("thread-retention"),
          label: "Thread retention",
          scope: "host",
          keywords: "thread scope retention window how long history is kept forever days expired",
        },
        {
          id: settingId("thread-retention-purge"),
          label: "Purge thread history",
          scope: "host",
          keywords: "purge erase delete thread history permanently expired remove",
        },
      ],
    },
    {
      ...octantSettingsNavigation.diagnostics,
      keywords:
        "diagnostics support failure report journal growth capabilities wire version computer id instance readiness store replay clients uptime data map files paths where stored location artifacts credentials keychain caches what leaves this machine",
      settings: [
        {
          id: settingId("host-health"),
          label: "Health",
          scope: "host",
          keywords: "health status working problem wrong database memory unexpected stop readiness",
        },
        {
          id: settingId("troubleshoot-octant"),
          label: "Troubleshoot Octant",
          scope: "host",
          keywords: "troubleshoot problem startup failure bug report diagnostics brief tools off",
        },
        {
          id: settingId("save-diagnostics"),
          label: "Save diagnostics",
          scope: "host",
          keywords:
            "save diagnostics support bundle zip file host versions system log lines journal events names confinement guardrails process memory redacted send yourself",
        },
        {
          id: settingId("export-diagnostics"),
          label: "Failure report",
          scope: "host",
          keywords:
            "export diagnostics evidence packet support redacted safe sealed receipt provider storage network remote auth migration confinement process cleanup",
        },
        {
          id: settingId("copy-support-details"),
          label: "Copy the details for support",
          scope: "host",
          keywords:
            "copy details for support versions wire computer id instance capabilities readings database events",
        },
        {
          id: settingId("journal-growth"),
          label: "Journal growth",
          scope: "host",
          keywords: "journal growth events per day kind rows database size diagnostics",
        },
        {
          id: settingId("data-map"),
          label: "Data map",
          scope: "host",
          keywords:
            "data map privacy stored location journal projections artifacts credentials keychain secret-service caches provider calls update checks package downloads",
        },
      ],
    },
    {
      ...octantSettingsNavigation.experimental,
      keywords: "experimental features early access opt in",
      settings: [
        {
          id: settingId("bots"),
          label: "Bots",
          scope: "host",
          keywords: "bots octo navigator identity experimental",
        },
        {
          id: settingId("workflows"),
          label: "Workflows",
          scope: "host",
          keywords: "workflows experimental scripted workflow switch",
        },
        {
          id: HARNESS_SWITCH,
          label: "Octant Harness",
          scope: "host",
          keywords: "octant harness experimental agent loop own provider switch",
        },
        {
          id: settingId("browser-page-tools"),
          label: "Browser page tools",
          scope: "host",
          keywords: "experimental browser webmcp page tools declared form submit agents",
        },
        {
          id: settingId("cloud-machine-provisioning"),
          label: "Create cloud machines",
          scope: "host",
          keywords:
            "cloud machine provisioning experimental boat.dev new cloud machine create provisioning server project",
        },
        {
          id: settingId("feature-boat-cloud-machine"),
          label: "Boat.dev cloud machines",
          scope: "host",
          keywords: "boat.dev cloud machines server project wake built-in feature toggle",
        },
        {
          id: settingId("hub-public-entrance"),
          label: "Open the public entrance",
          scope: "host",
          keywords:
            "hub public entrance internet open close listener address off by default tailscale funnel port 443 tls front own tunnel proxy serve answer",
        },
        {
          id: settingId("hub-visitor-links"),
          label: "Visitor links",
          scope: "host",
          keywords:
            "hub visitor link share thread read only comment requests send dismiss stop sharing",
        },
        {
          id: settingId("hub-webhook-endpoints"),
          label: "Webhook endpoints",
          scope: "host",
          keywords:
            "hub webhooks endpoint secret rotate remove delivery log routine stripe github signature",
        },
        {
          id: settingId("hub-device-relay"),
          label: "Device relay",
          scope: "host",
          keywords: "hub device relay allow withdraw paired devices phone away from home",
        },
        {
          id: settingId("claude-code-mode"),
          label: "Enable Claude Code Mode",
          scope: "host",
          keywords:
            "claude code mode experimental repl javascript tool calls parallelize sandbox resume account opt in",
        },
        {
          id: settingId("codex-background-compaction"),
          label: "Codex background compaction",
          scope: "host",
          keywords: "experimental account codex background compaction prepare summary tokens",
        },
      ],
    },
  ],
});

/**
 * The pages without Octant Harness's, for as long as the list leaves it out.
 * Its switch then answers a search for what that page holds, as it answers a
 * link there. Once the page is in the list the page answers for itself, so the
 * switch never stands above the row that was looked for.
 */
export function withoutHarnessPage(
  sections: ReadonlyArray<SettingsSectionEntry>,
): ReadonlyArray<SettingsSectionEntry> {
  return sections.flatMap((section) => {
    if (section.id === "harness") return [];
    if (section.id !== "experimental") return [section];
    const settings = section.settings.map((row) =>
      row.id === HARNESS_SWITCH
        ? { ...row, keywords: `${row.keywords} ${HARNESS_PAGE_WORDS}` }
        : row,
    );
    return [{ ...section, settings }];
  });
}
