import {
  decodeExtensionDebugAdapterDeclaration,
  decodeExtensionLanguageId,
  type CodeToolchainInventory,
  type CodeToolchainPresetId,
  type CodeToolchainSettings,
  type CustomCodeDebugAdapter,
  type CustomCodeLanguageServer,
  type ExtensionLanguageServerClass,
  type SettingsSettingId,
} from "@octant/contracts";
import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { SettingRow, SettingsSection } from "../settings/primitives";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantTextarea } from "../ui/base/OctantTextarea";

export interface CodeToolchainsSettingsProps {
  readonly settings: CodeToolchainSettings | undefined;
  readonly focusedSetting?: SettingsSettingId | undefined;
  readonly readInventory?: ((signal?: AbortSignal) => Promise<CodeToolchainInventory>) | undefined;
  readonly onUpdate: (next: CodeToolchainSettings) => Promise<boolean>;
}

const LAUNCH_CLASS_OPTIONS: ReadonlyArray<{
  readonly id: ExtensionLanguageServerClass;
  readonly label: string;
}> = [
  { id: "static", label: "Only read the project, without network" },
  { id: "repo-tooling", label: "Run the project's own tools, after asking you" },
];

const DEFAULT_DEBUG_LAUNCH_JSON = JSON.stringify(
  {
    type: "custom",
    request: "launch",
    program: "{{program}}",
    args: "{{args}}",
    cwd: "{{cwd}}",
    env: "{{env}}",
    stopOnEntry: "{{stopOnEntry}}",
  },
  null,
  2,
);

function createCustomId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "10000000-0000-4000-8000-00000000e001";
}

function parseArgs(text: string): ReadonlyArray<string> {
  return text
    .split(/\s+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function parseList(text: string): ReadonlyArray<string> {
  return text
    .split(/[\s,]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
}

/** Where the tool stands on this computer, in the words of its row. */
function whereToolIs(entry: {
  readonly available: boolean;
  readonly executablePath?: string | undefined;
}): string {
  if (!entry.available) return "Not found";
  return entry.executablePath ?? "Installed";
}

type ToolList = "languageServers" | "debugAdapters";

interface ListedTool {
  readonly available: boolean;
  readonly displayName: string;
  readonly source: "preset" | "custom";
}

/**
 * A built-in tool that was not found has nothing to turn on, so it is named in
 * one row with the others that are missing. One the person added keeps
 * its own row, where it can still be switched off or removed.
 */
function isMissing(tool: ListedTool): boolean {
  return !tool.available && tool.source === "preset";
}

/**
 * The row says "Not found", not "Not installed": the host looks only in the
 * folders its own process is given, and a tool can stand outside them.
 */
function whereToPutOne(customRow: string): string {
  return `Octant looks in this computer's usual program folders, such as Homebrew's on a Mac or /usr/local/bin on Linux. Install one there and choose Check again. If it is still not found, add it by its full path under ${customRow}. Octant also looks each time you open this page.`;
}

const NAMES = new Intl.ListFormat("en", { type: "conjunction" });

function MissingToolsRow(props: {
  readonly settingId: string;
  /** Tells the two sections' rows apart where only their names are heard. */
  readonly accessibleLabel: string;
  readonly tools: ReadonlyArray<ListedTool>;
  readonly more: string;
  readonly checkLabel: string;
  /** The check this row's own button started is under way. */
  readonly checking: boolean;
  /** Some check is under way, this row's or the other section's. */
  readonly held: boolean;
  readonly buttonRef: Ref<HTMLButtonElement>;
  readonly onCheckAgain: () => void;
}) {
  return (
    <SettingRow
      accessibleLabel={props.accessibleLabel}
      description={`${NAMES.format(props.tools.map((tool) => tool.displayName))}.`}
      label="Not found"
      more={props.more}
      scope="host"
      settingId={props.settingId}
    >
      <OctantButton
        aria-busy={props.checking || undefined}
        aria-label={props.checkLabel}
        disabled={props.held}
        focusableWhenDisabled
        onClick={props.onCheckAgain}
        ref={props.buttonRef}
        size="sm"
        type="button"
        variant="secondary"
      >
        {props.checking ? "Checking…" : "Check again"}
      </OctantButton>
    </SettingRow>
  );
}

export function CodeToolchainsSettings(props: CodeToolchainsSettingsProps) {
  const [inventory, setInventory] = useState<CodeToolchainInventory>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [checking, setChecking] = useState<ToolList>();
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string>();

  const [showAddLsp, setShowAddLsp] = useState(false);
  const [lspName, setLspName] = useState("");
  const [lspExecutable, setLspExecutable] = useState("");
  const [lspArgs, setLspArgs] = useState("");
  const [lspLanguages, setLspLanguages] = useState("");
  const [lspClass, setLspClass] = useState<ExtensionLanguageServerClass>("static");

  const [showAddDap, setShowAddDap] = useState(false);
  const [dapName, setDapName] = useState("");
  const [dapExecutable, setDapExecutable] = useState("");
  const [dapArgs, setDapArgs] = useState("");
  const [dapRuntimes, setDapRuntimes] = useState("node");
  const [dapImportTypes, setDapImportTypes] = useState("node");
  const [dapLaunchJson, setDapLaunchJson] = useState(DEFAULT_DEBUG_LAUNCH_JSON);

  const checkButtons = {
    languageServers: useRef<HTMLButtonElement>(null),
    debugAdapters: useRef<HTMLButtonElement>(null),
  };
  const retryButtons = {
    languageServers: useRef<HTMLButtonElement>(null),
    debugAdapters: useRef<HTMLButtonElement>(null),
  };
  const addButtons = {
    languageServers: useRef<HTMLButtonElement>(null),
    debugAdapters: useRef<HTMLButtonElement>(null),
  };

  /** The section whose pressed button may go when what was found is drawn. */
  const pressedIn = useRef<ToolList>(undefined);
  useEffect(() => {
    const list = pressedIn.current;
    pressedIn.current = undefined;
    if (list === undefined) return;
    (checkButtons[list].current ?? addButtons[list].current)?.focus();
    // The refs are the same ones on every render; only a new list moves focus.
  }, [inventory]);

  const readInventory = props.readInventory;
  const refresh = useCallback(
    async (signal?: AbortSignal, beforeShown?: () => void) => {
      if (readInventory === undefined) return;
      try {
        const next = await readInventory(signal);
        if (signal?.aborted) return;
        beforeShown?.();
        setInventory(next);
        setLoadFailed(false);
      } catch {
        if (!signal?.aborted) setLoadFailed(true);
      }
    },
    [readInventory],
  );

  /** Looks once more for both lists, whichever section it was asked in. */
  async function checkAgain(list: ToolList) {
    setChecking(list);
    await refresh(undefined, () => {
      // Retry goes with its notice, and Check again once nothing is missing.
      const buttons = [checkButtons[list].current, retryButtons[list].current];
      if (buttons.some((button) => button !== null && button === document.activeElement)) {
        pressedIn.current = list;
      }
    });
    setChecking(undefined);
  }

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh, props.settings]);

  const currentSettings: CodeToolchainSettings = props.settings ?? {};
  const disabledPresets = new Set<string>(currentSettings.disabledPresetIds ?? []);
  const customLanguageServers: ReadonlyArray<CustomCodeLanguageServer> =
    currentSettings.customLanguageServers ?? [];
  const customDebugAdapters: ReadonlyArray<CustomCodeDebugAdapter> =
    currentSettings.customDebugAdapters ?? [];

  async function save(next: CodeToolchainSettings): Promise<boolean> {
    setSaving(true);
    setFeedback(undefined);
    try {
      const ok = await props.onUpdate(next);
      if (!ok) {
        setFeedback("Change was not saved. Configure local toolchains from a local window.");
        return false;
      }
      await refresh();
      return true;
    } finally {
      setSaving(false);
    }
  }

  function togglePreset(id: CodeToolchainPresetId, enabled: boolean) {
    const nextDisabled = new Set<CodeToolchainPresetId>(currentSettings.disabledPresetIds ?? []);
    if (enabled) nextDisabled.delete(id);
    else nextDisabled.add(id);
    void save({
      ...currentSettings,
      disabledPresetIds: [...nextDisabled],
    });
  }

  function toggleCustomLsp(id: string, enabled: boolean) {
    void save({
      ...currentSettings,
      customLanguageServers: customLanguageServers.map((entry) =>
        entry.id === id ? { ...entry, enabled } : entry,
      ),
    });
  }

  function removeCustomLsp(id: string) {
    void save({
      ...currentSettings,
      customLanguageServers: customLanguageServers.filter((entry) => entry.id !== id),
    });
  }

  function toggleCustomDap(id: string, enabled: boolean) {
    void save({
      ...currentSettings,
      customDebugAdapters: customDebugAdapters.map((entry) =>
        entry.id === id ? { ...entry, enabled } : entry,
      ),
    });
  }

  function removeCustomDap(id: string) {
    void save({
      ...currentSettings,
      customDebugAdapters: customDebugAdapters.filter((entry) => entry.id !== id),
    });
  }

  async function addCustomLanguageServer() {
    setFeedback(undefined);
    const displayName = lspName.trim();
    const executablePath = lspExecutable.trim();
    if (displayName.length === 0) {
      setFeedback("Enter a name for the language server.");
      return;
    }
    if (
      executablePath.length === 0 ||
      (!executablePath.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(executablePath))
    ) {
      setFeedback("Enter the full path of the language server.");
      return;
    }
    const rawLanguages = parseList(lspLanguages);
    if (rawLanguages.length === 0) {
      setFeedback("Enter at least one language id (for example: python, rust, go).");
      return;
    }
    let languages;
    try {
      languages = rawLanguages.map((id) => decodeExtensionLanguageId(id));
    } catch {
      setFeedback("Language ids must be lowercase letters, digits, or hyphens.");
      return;
    }
    const ok = await save({
      ...currentSettings,
      customLanguageServers: [
        ...customLanguageServers,
        {
          id: createCustomId(),
          displayName,
          executablePath,
          args: parseArgs(lspArgs),
          languages,
          launchClass: lspClass,
          enabled: true,
        },
      ],
    });
    if (ok) {
      setShowAddLsp(false);
      setLspName("");
      setLspExecutable("");
      setLspArgs("");
      setLspLanguages("");
      setLspClass("static");
    }
  }

  async function addCustomDebugAdapter() {
    setFeedback(undefined);
    const displayName = dapName.trim();
    const executablePath = dapExecutable.trim();
    if (displayName.length === 0) {
      setFeedback("Enter a name for the debug adapter.");
      return;
    }
    if (
      executablePath.length === 0 ||
      (!executablePath.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(executablePath))
    ) {
      setFeedback("Enter the full path of the debug adapter.");
      return;
    }
    let launchArguments: unknown;
    try {
      launchArguments = JSON.parse(dapLaunchJson);
    } catch {
      setFeedback("Launch arguments must be valid JSON.");
      return;
    }
    let declaration;
    try {
      declaration = decodeExtensionDebugAdapterDeclaration({
        runtimes: parseList(dapRuntimes),
        importTypes: parseList(dapImportTypes),
        debugPorts: JSON.stringify(launchArguments).includes("{{debugPort}}") ? 1 : 0,
        launchArguments,
      });
    } catch {
      setFeedback(
        "The debug adapter could not be added. The JSON must contain {{program}}, and every name under Runtimes must be valid.",
      );
      return;
    }
    const ok = await save({
      ...currentSettings,
      customDebugAdapters: [
        ...customDebugAdapters,
        {
          id: createCustomId(),
          displayName,
          executablePath,
          args: parseArgs(dapArgs),
          declaration,
          enabled: true,
        },
      ],
    });
    if (ok) {
      setShowAddDap(false);
      setDapName("");
      setDapExecutable("");
      setDapArgs("");
      setDapRuntimes("node");
      setDapImportTypes("node");
      setDapLaunchJson(DEFAULT_DEBUG_LAUNCH_JSON);
    }
  }

  if (readInventory === undefined && inventory === undefined) {
    return null;
  }

  const languageServers = inventory?.languageServers.filter((entry) => !isMissing(entry)) ?? [];
  const debugAdapters = inventory?.debugAdapters.filter((entry) => !isMissing(entry)) ?? [];
  const missing = (list: ToolList): ReadonlyArray<ListedTool> =>
    inventory?.[list].filter(isMissing) ?? [];
  const lookFailed = (list: ToolList, words: string) =>
    loadFailed ? (
      <OctantAlert
        layout="row"
        tone="danger"
        // Its own button, not the notice's: it keeps focus while it looks.
        action={
          missing(list).length > 0 ? undefined : (
            <OctantButton
              disabled={checking !== undefined}
              focusableWhenDisabled
              onClick={() => void checkAgain(list)}
              ref={retryButtons[list]}
              size="sm"
              type="button"
              variant="secondary"
            >
              Retry
            </OctantButton>
          )
        }
      >
        {words}
      </OctantAlert>
    ) : null;

  return (
    <>
      <SettingsSection
        description="Octant uses the language servers already on this computer and installs none."
        title="Language servers"
      >
        <div className="setgroup" id="code-toolchains-language-servers">
          {languageServers.map((entry) => {
            const checked =
              entry.source === "preset" ? !disabledPresets.has(entry.id) : entry.enabled;
            return (
              <SettingRow
                key={`${entry.source}:${entry.id}`}
                description={[
                  whereToolIs(entry),
                  ...(entry.available && entry.launchClass !== "static"
                    ? ["Asks before it starts"]
                    : []),
                ].join(" · ")}
                label={entry.displayName}
                scope="host"
                settingId={`code-toolchains-language-servers-${entry.id}`}
              >
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  <OctantSwitch
                    checked={checked}
                    disabled={saving}
                    label={entry.displayName}
                    onCheckedChange={(next) => {
                      if (entry.source === "preset") {
                        togglePreset(entry.id as CodeToolchainPresetId, next);
                      } else {
                        toggleCustomLsp(entry.id, next);
                      }
                    }}
                  />
                  {entry.source === "custom" ? (
                    <OctantButton
                      disabled={saving}
                      onClick={() => removeCustomLsp(entry.id)}
                      variant="ghost"
                    >
                      Remove
                    </OctantButton>
                  ) : null}
                </div>
              </SettingRow>
            );
          })}
          {missing("languageServers").length === 0 ? null : (
            <MissingToolsRow
              accessibleLabel="Language servers not found"
              buttonRef={checkButtons.languageServers}
              checkLabel="Check for language servers again"
              checking={checking === "languageServers"}
              held={checking !== undefined}
              more={whereToPutOne("Custom language server")}
              onCheckAgain={() => void checkAgain("languageServers")}
              settingId="code-toolchains-language-servers-missing"
              tools={missing("languageServers")}
            />
          )}
          {lookFailed("languageServers", "Couldn't look for language servers on this computer.")}
          <SettingRow
            description="Adds a language server of your own, by the full path of its program."
            focused={props.focusedSetting === "code-toolchains-language-servers"}
            label="Custom language server"
            scope="host"
            settingId="code-toolchains-language-servers"
          >
            <OctantButton
              disabled={saving}
              onClick={() => setShowAddLsp((open) => !open)}
              ref={addButtons.languageServers}
              variant="secondary"
            >
              {showAddLsp ? "Cancel" : "Add language server"}
            </OctantButton>
          </SettingRow>
          {showAddLsp ? (
            <div className="setgroup">
              <SettingRow label="Name" scope="host" settingId="code-toolchains-language-servers">
                <OctantInput
                  aria-label="Language server name"
                  className="settings-view__text-input"
                  onChange={(event) => setLspName(event.currentTarget.value)}
                  placeholder="Lua language server"
                  type="text"
                  value={lspName}
                />
              </SettingRow>
              <SettingRow
                description="The full path of the program."
                label="Executable path"
                scope="host"
                settingId="code-toolchains-language-servers"
              >
                <OctantInput
                  aria-label="Language server executable"
                  className="settings-view__text-input"
                  onChange={(event) => setLspExecutable(event.currentTarget.value)}
                  placeholder="/usr/local/bin/lua-language-server"
                  type="text"
                  value={lspExecutable}
                />
              </SettingRow>
              <SettingRow
                description="Leave this empty, or separate them with spaces."
                label="Arguments"
                scope="host"
                settingId="code-toolchains-language-servers"
              >
                <OctantInput
                  aria-label="Language server arguments"
                  className="settings-view__text-input"
                  onChange={(event) => setLspArgs(event.currentTarget.value)}
                  placeholder="--stdio"
                  type="text"
                  value={lspArgs}
                />
              </SettingRow>
              <SettingRow
                description="The languages it handles, separated by commas, such as python or lua."
                label="Languages"
                scope="host"
                settingId="code-toolchains-language-servers"
              >
                <OctantInput
                  aria-label="Language server languages"
                  className="settings-view__text-input"
                  onChange={(event) => setLspLanguages(event.currentTarget.value)}
                  placeholder="lua"
                  type="text"
                  value={lspLanguages}
                />
              </SettingRow>
              <SettingRow
                label="What it may do"
                scope="host"
                settingId="code-toolchains-language-servers"
              >
                <OctantSelectField
                  aria-label="Language server class"
                  className="settings-view__select window-no-drag"
                  onValueChange={(value) => {
                    if (value === "static" || value === "repo-tooling") setLspClass(value);
                  }}
                  options={LAUNCH_CLASS_OPTIONS}
                  value={lspClass}
                />
              </SettingRow>
              <SettingRow label="" scope="host" settingId="code-toolchains-language-servers">
                <OctantButton disabled={saving} onClick={() => void addCustomLanguageServer()}>
                  Save language server
                </OctantButton>
              </SettingRow>
            </div>
          ) : null}
        </div>
      </SettingsSection>

      <SettingsSection
        description="They run inside the checkout's sandbox and ask you before they start."
        title="Debug adapters"
      >
        <div className="setgroup" id="code-toolchains-debug-adapters">
          {debugAdapters.map((entry) => {
            const checked =
              entry.source === "preset" ? !disabledPresets.has(entry.id) : entry.enabled;
            return (
              <SettingRow
                key={`${entry.source}:${entry.id}`}
                description={whereToolIs(entry)}
                label={entry.displayName}
                scope="host"
                settingId={`code-toolchains-debug-adapters-${entry.id}`}
              >
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  <OctantSwitch
                    checked={checked}
                    disabled={saving}
                    label={entry.displayName}
                    onCheckedChange={(next) => {
                      if (entry.source === "preset") {
                        togglePreset(entry.id as CodeToolchainPresetId, next);
                      } else {
                        toggleCustomDap(entry.id, next);
                      }
                    }}
                  />
                  {entry.source === "custom" ? (
                    <OctantButton
                      disabled={saving}
                      onClick={() => removeCustomDap(entry.id)}
                      variant="ghost"
                    >
                      Remove
                    </OctantButton>
                  ) : null}
                </div>
              </SettingRow>
            );
          })}
          {missing("debugAdapters").length === 0 ? null : (
            <MissingToolsRow
              accessibleLabel="Debug adapters not found"
              buttonRef={checkButtons.debugAdapters}
              checkLabel="Check for debug adapters again"
              checking={checking === "debugAdapters"}
              held={checking !== undefined}
              more={`Octant installs none of them. ${whereToPutOne("Custom debug adapter")}`}
              onCheckAgain={() => void checkAgain("debugAdapters")}
              settingId="code-toolchains-debug-adapters-missing"
              tools={missing("debugAdapters")}
            />
          )}
          {lookFailed("debugAdapters", "Couldn't look for debug adapters on this computer.")}
          <SettingRow
            description="Adds a debug adapter of your own, by the full path of its program."
            focused={props.focusedSetting === "code-toolchains-debug-adapters"}
            label="Custom debug adapter"
            scope="host"
            settingId="code-toolchains-debug-adapters"
          >
            <OctantButton
              disabled={saving}
              onClick={() => setShowAddDap((open) => !open)}
              ref={addButtons.debugAdapters}
              variant="secondary"
            >
              {showAddDap ? "Cancel" : "Add debug adapter"}
            </OctantButton>
          </SettingRow>
          {showAddDap ? (
            <div className="setgroup">
              <SettingRow label="Name" scope="host" settingId="code-toolchains-debug-adapters">
                <OctantInput
                  aria-label="Debug adapter name"
                  className="settings-view__text-input"
                  onChange={(event) => setDapName(event.currentTarget.value)}
                  placeholder="Custom Python adapter"
                  type="text"
                  value={dapName}
                />
              </SettingRow>
              <SettingRow
                description="The full path of the program."
                label="Executable path"
                scope="host"
                settingId="code-toolchains-debug-adapters"
              >
                <OctantInput
                  aria-label="Debug adapter executable"
                  className="settings-view__text-input"
                  onChange={(event) => setDapExecutable(event.currentTarget.value)}
                  placeholder="/usr/local/bin/debugpy-adapter"
                  type="text"
                  value={dapExecutable}
                />
              </SettingRow>
              <SettingRow
                description="Leave this empty, or separate them with spaces."
                label="Arguments"
                scope="host"
                settingId="code-toolchains-debug-adapters"
              >
                <OctantInput
                  aria-label="Debug adapter arguments"
                  className="settings-view__text-input"
                  onChange={(event) => setDapArgs(event.currentTarget.value)}
                  placeholder="dap"
                  type="text"
                  value={dapArgs}
                />
              </SettingRow>
              <SettingRow
                description="The runtimes it handles, separated by commas, such as python."
                label="Runtimes"
                scope="host"
                settingId="code-toolchains-debug-adapters"
              >
                <OctantInput
                  aria-label="Debug adapter runtimes"
                  className="settings-view__text-input"
                  onChange={(event) => setDapRuntimes(event.currentTarget.value)}
                  placeholder="python"
                  type="text"
                  value={dapRuntimes}
                />
              </SettingRow>
              <SettingRow
                description="The launch.json types it takes over when you import configurations."
                label="Import types"
                scope="host"
                settingId="code-toolchains-debug-adapters"
              >
                <OctantInput
                  aria-label="Debug adapter import types"
                  className="settings-view__text-input"
                  onChange={(event) => setDapImportTypes(event.currentTarget.value)}
                  placeholder="python, debugpy"
                  type="text"
                  value={dapImportTypes}
                />
              </SettingRow>
              <SettingRow
                description="What Octant sends to start the program, as JSON that contains {{program}}."
                label="Launch template JSON"
                scope="host"
                settingId="code-toolchains-debug-adapters"
              >
                <OctantTextarea
                  aria-label="Debug adapter launch JSON"
                  className="settings-view__text-input"
                  onChange={(event) => setDapLaunchJson(event.currentTarget.value)}
                  value={dapLaunchJson}
                />
              </SettingRow>
              <SettingRow label="" scope="host" settingId="code-toolchains-debug-adapters">
                <OctantButton disabled={saving} onClick={() => void addCustomDebugAdapter()}>
                  Save debug adapter
                </OctantButton>
              </SettingRow>
            </div>
          ) : null}
        </div>
        {feedback !== undefined ? <OctantFieldError>{feedback}</OctantFieldError> : null}
      </SettingsSection>
    </>
  );
}
