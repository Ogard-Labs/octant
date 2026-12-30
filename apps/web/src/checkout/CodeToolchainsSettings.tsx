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
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";
import { SettingRow, SettingsSection } from "../settings/primitives";
import { SettingsFormDialog } from "../settings/SettingsFormDialog";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantField,
  OctantFieldDescription,
  OctantFieldError,
  OctantFieldLabel,
} from "../ui/base/OctantField";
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

const NOT_SAVED =
  "This was not saved. Set up local tools in a window on the computer Octant runs on.";

function isFullPath(value: string): boolean {
  return value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value);
}

type LanguageServerProblems = Partial<Record<"name" | "path" | "languages", string>>;
type DebugAdapterProblems = Partial<Record<"name" | "path" | "runtimes" | "launch", string>>;

/** One field of an add form: its name, what to type, and what is wrong under it. */
function FormField(props: {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly problem?: string | undefined;
  readonly children: (field: {
    readonly id: string;
    readonly "aria-describedby"?: string;
    readonly "aria-invalid"?: true;
  }) => ReactNode;
}) {
  const id = useId();
  const described =
    props.problem !== undefined
      ? `${id}-problem`
      : props.hint === undefined
        ? undefined
        : `${id}-hint`;
  return (
    <OctantField>
      <OctantFieldLabel htmlFor={id}>{props.label}</OctantFieldLabel>
      {props.children({
        id,
        ...(described === undefined ? {} : { "aria-describedby": described }),
        ...(props.problem === undefined ? {} : { "aria-invalid": true as const }),
      })}
      {props.problem !== undefined ? (
        <OctantFieldError id={`${id}-problem`}>{props.problem}</OctantFieldError>
      ) : props.hint === undefined ? null : (
        <OctantFieldDescription id={`${id}-hint`}>{props.hint}</OctantFieldDescription>
      )}
    </OctantField>
  );
}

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
  // A change that did not save is said under the row that made it.
  const [rowProblem, setRowProblem] = useState<{ readonly row: string; readonly text: string }>();
  const [formProblem, setFormProblem] = useState<string>();
  const [lspProblems, setLspProblems] = useState<LanguageServerProblems>({});
  const [dapProblems, setDapProblems] = useState<DebugAdapterProblems>({});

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

  async function save(next: CodeToolchainSettings, row?: string): Promise<boolean> {
    setSaving(true);
    setRowProblem(undefined);
    setFormProblem(undefined);
    try {
      const ok = await props.onUpdate(next);
      if (!ok) {
        if (row === undefined) setFormProblem(NOT_SAVED);
        else setRowProblem({ row, text: NOT_SAVED });
        return false;
      }
      await refresh();
      return true;
    } finally {
      setSaving(false);
    }
  }

  function togglePreset(row: string, id: CodeToolchainPresetId, enabled: boolean) {
    const nextDisabled = new Set<CodeToolchainPresetId>(currentSettings.disabledPresetIds ?? []);
    if (enabled) nextDisabled.delete(id);
    else nextDisabled.add(id);
    void save(
      {
        ...currentSettings,
        disabledPresetIds: [...nextDisabled],
      },
      row,
    );
  }

  function toggleCustomLsp(row: string, id: string, enabled: boolean) {
    void save(
      {
        ...currentSettings,
        customLanguageServers: customLanguageServers.map((entry) =>
          entry.id === id ? { ...entry, enabled } : entry,
        ),
      },
      row,
    );
  }

  function removeCustomLsp(row: string, id: string) {
    void save(
      {
        ...currentSettings,
        customLanguageServers: customLanguageServers.filter((entry) => entry.id !== id),
      },
      row,
    );
  }

  function toggleCustomDap(row: string, id: string, enabled: boolean) {
    void save(
      {
        ...currentSettings,
        customDebugAdapters: customDebugAdapters.map((entry) =>
          entry.id === id ? { ...entry, enabled } : entry,
        ),
      },
      row,
    );
  }

  function removeCustomDap(row: string, id: string) {
    void save(
      {
        ...currentSettings,
        customDebugAdapters: customDebugAdapters.filter((entry) => entry.id !== id),
      },
      row,
    );
  }

  function closeLanguageServerForm() {
    setShowAddLsp(false);
    setFormProblem(undefined);
    setLspProblems({});
    setLspName("");
    setLspExecutable("");
    setLspArgs("");
    setLspLanguages("");
    setLspClass("static");
  }

  function closeDebugAdapterForm() {
    setShowAddDap(false);
    setFormProblem(undefined);
    setDapProblems({});
    setDapName("");
    setDapExecutable("");
    setDapArgs("");
    setDapRuntimes("node");
    setDapImportTypes("node");
    setDapLaunchJson(DEFAULT_DEBUG_LAUNCH_JSON);
  }

  async function addCustomLanguageServer() {
    const displayName = lspName.trim();
    const executablePath = lspExecutable.trim();
    const rawLanguages = parseList(lspLanguages);
    let languages: ReturnType<typeof decodeExtensionLanguageId>[] | undefined;
    try {
      languages = rawLanguages.map((id) => decodeExtensionLanguageId(id));
    } catch {
      languages = undefined;
    }
    const problems: LanguageServerProblems = {
      ...(displayName === "" ? { name: "Enter a name." } : {}),
      ...(isFullPath(executablePath)
        ? {}
        : { path: "Enter the full path of the program, starting with /." }),
      ...(rawLanguages.length === 0
        ? { languages: "Enter at least one language, such as python or lua." }
        : languages === undefined
          ? { languages: "Use lowercase letters, digits or hyphens." }
          : {}),
    };
    setLspProblems(problems);
    if (Object.keys(problems).length > 0 || languages === undefined) return;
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
    if (ok) closeLanguageServerForm();
  }

  async function addCustomDebugAdapter() {
    const displayName = dapName.trim();
    const executablePath = dapExecutable.trim();
    let launchArguments: unknown;
    let launchProblem: string | undefined;
    try {
      launchArguments = JSON.parse(dapLaunchJson);
      if (!dapLaunchJson.includes("{{program}}")) {
        launchProblem = "The template must contain {{program}}.";
      }
    } catch {
      launchProblem = "This is not valid JSON.";
    }
    let declaration: ReturnType<typeof decodeExtensionDebugAdapterDeclaration> | undefined;
    let runtimesProblem: string | undefined;
    if (launchProblem === undefined) {
      try {
        declaration = decodeExtensionDebugAdapterDeclaration({
          runtimes: parseList(dapRuntimes),
          importTypes: parseList(dapImportTypes),
          debugPorts: JSON.stringify(launchArguments).includes("{{debugPort}}") ? 1 : 0,
          launchArguments,
        });
      } catch {
        runtimesProblem =
          "Enter at least one runtime, with lowercase letters, digits or hyphens. Import types take the same.";
      }
    }
    const problems: DebugAdapterProblems = {
      ...(displayName === "" ? { name: "Enter a name." } : {}),
      ...(isFullPath(executablePath)
        ? {}
        : { path: "Enter the full path of the program, starting with /." }),
      ...(runtimesProblem === undefined ? {} : { runtimes: runtimesProblem }),
      ...(launchProblem === undefined ? {} : { launch: launchProblem }),
    };
    setDapProblems(problems);
    if (Object.keys(problems).length > 0 || declaration === undefined) return;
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
    if (ok) closeDebugAdapterForm();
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
        description="More languages for the editor, from the programs already on this computer. Octant installs none, and Language services above covers TypeScript and JavaScript."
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
                problem={rowProblem?.row === entry.id ? rowProblem.text : undefined}
              >
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  <OctantSwitch
                    checked={checked}
                    disabled={saving}
                    label={entry.displayName}
                    onCheckedChange={(next) => {
                      if (entry.source === "preset") {
                        togglePreset(entry.id, entry.id as CodeToolchainPresetId, next);
                      } else {
                        toggleCustomLsp(entry.id, entry.id, next);
                      }
                    }}
                  />
                  {entry.source === "custom" ? (
                    <OctantButton
                      disabled={saving}
                      onClick={() => removeCustomLsp(entry.id, entry.id)}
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
              onClick={() => setShowAddLsp(true)}
              ref={addButtons.languageServers}
              variant="secondary"
            >
              Add language server
            </OctantButton>
          </SettingRow>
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
                problem={rowProblem?.row === entry.id ? rowProblem.text : undefined}
              >
                <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                  <OctantSwitch
                    checked={checked}
                    disabled={saving}
                    label={entry.displayName}
                    onCheckedChange={(next) => {
                      if (entry.source === "preset") {
                        togglePreset(entry.id, entry.id as CodeToolchainPresetId, next);
                      } else {
                        toggleCustomDap(entry.id, entry.id, next);
                      }
                    }}
                  />
                  {entry.source === "custom" ? (
                    <OctantButton
                      disabled={saving}
                      onClick={() => removeCustomDap(entry.id, entry.id)}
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
              onClick={() => setShowAddDap(true)}
              ref={addButtons.debugAdapters}
              variant="secondary"
            >
              Add debug adapter
            </OctantButton>
          </SettingRow>
        </div>
      </SettingsSection>

      <SettingsFormDialog
        description="A language server already installed on this computer."
        onClose={closeLanguageServerForm}
        onSubmit={() => void addCustomLanguageServer()}
        open={showAddLsp}
        pending={saving}
        problem={
          formProblem === undefined ? null : <OctantAlert tone="danger">{formProblem}</OctantAlert>
        }
        submitLabel="Add language server"
        title="Add language server"
      >
        <FormField label="Name" problem={lspProblems.name}>
          {(field) => (
            <OctantInput
              {...field}
              onChange={(event) => {
                setLspName(event.currentTarget.value);
                setLspProblems(({ name: _fixed, ...rest }) => rest);
              }}
              placeholder="Lua language server"
              type="text"
              value={lspName}
            />
          )}
        </FormField>
        <FormField
          hint="The full path of the program."
          label="Executable path"
          problem={lspProblems.path}
        >
          {(field) => (
            <OctantInput
              {...field}
              onChange={(event) => {
                setLspExecutable(event.currentTarget.value);
                setLspProblems(({ path: _fixed, ...rest }) => rest);
              }}
              placeholder="/usr/local/bin/lua-language-server"
              spellCheck={false}
              type="text"
              value={lspExecutable}
            />
          )}
        </FormField>
        <FormField hint="Leave this empty, or separate them with spaces." label="Arguments">
          {(field) => (
            <OctantInput
              {...field}
              onChange={(event) => setLspArgs(event.currentTarget.value)}
              placeholder="--stdio"
              spellCheck={false}
              type="text"
              value={lspArgs}
            />
          )}
        </FormField>
        <FormField
          hint="The languages it handles, separated by commas, such as python or lua."
          label="Languages"
          problem={lspProblems.languages}
        >
          {(field) => (
            <OctantInput
              {...field}
              onChange={(event) => {
                setLspLanguages(event.currentTarget.value);
                setLspProblems(({ languages: _fixed, ...rest }) => rest);
              }}
              placeholder="lua"
              spellCheck={false}
              type="text"
              value={lspLanguages}
            />
          )}
        </FormField>
        <FormField label="What it may do">
          {({ id }) => (
            <OctantSelectField
              aria-label="What it may do"
              id={id}
              onValueChange={(value) => {
                if (value === "static" || value === "repo-tooling") setLspClass(value);
              }}
              options={LAUNCH_CLASS_OPTIONS}
              value={lspClass}
            />
          )}
        </FormField>
      </SettingsFormDialog>

      <SettingsFormDialog
        description="A debug adapter already installed on this computer."
        onClose={closeDebugAdapterForm}
        onSubmit={() => void addCustomDebugAdapter()}
        open={showAddDap}
        pending={saving}
        problem={
          formProblem === undefined ? null : <OctantAlert tone="danger">{formProblem}</OctantAlert>
        }
        submitLabel="Add debug adapter"
        title="Add debug adapter"
      >
        <FormField label="Name" problem={dapProblems.name}>
          {(field) => (
            <OctantInput
              {...field}
              onChange={(event) => {
                setDapName(event.currentTarget.value);
                setDapProblems(({ name: _fixed, ...rest }) => rest);
              }}
              placeholder="Custom Python adapter"
              type="text"
              value={dapName}
            />
          )}
        </FormField>
        <FormField
          hint="The full path of the program."
          label="Executable path"
          problem={dapProblems.path}
        >
          {(field) => (
            <OctantInput
              {...field}
              onChange={(event) => {
                setDapExecutable(event.currentTarget.value);
                setDapProblems(({ path: _fixed, ...rest }) => rest);
              }}
              placeholder="/usr/local/bin/debugpy-adapter"
              spellCheck={false}
              type="text"
              value={dapExecutable}
            />
          )}
        </FormField>
        <FormField hint="Leave this empty, or separate them with spaces." label="Arguments">
          {(field) => (
            <OctantInput
              {...field}
              onChange={(event) => setDapArgs(event.currentTarget.value)}
              placeholder="dap"
              spellCheck={false}
              type="text"
              value={dapArgs}
            />
          )}
        </FormField>
        <FormField
          hint="The runtimes it handles, separated by commas, such as python."
          label="Runtimes"
          problem={dapProblems.runtimes}
        >
          {(field) => (
            <OctantInput
              {...field}
              onChange={(event) => {
                setDapRuntimes(event.currentTarget.value);
                setDapProblems(({ runtimes: _fixed, ...rest }) => rest);
              }}
              placeholder="python"
              spellCheck={false}
              type="text"
              value={dapRuntimes}
            />
          )}
        </FormField>
        <FormField
          hint="The launch.json types it takes over when you import configurations."
          label="Import types"
        >
          {(field) => (
            <OctantInput
              {...field}
              onChange={(event) => {
                setDapImportTypes(event.currentTarget.value);
                setDapProblems(({ runtimes: _fixed, ...rest }) => rest);
              }}
              placeholder="python, debugpy"
              spellCheck={false}
              type="text"
              value={dapImportTypes}
            />
          )}
        </FormField>
        <FormField
          hint="What Octant sends to start the program, as JSON that contains {{program}}."
          label="Launch template JSON"
          problem={dapProblems.launch}
        >
          {(field) => (
            <OctantTextarea
              {...field}
              onChange={(event) => {
                setDapLaunchJson(event.currentTarget.value);
                setDapProblems(({ launch: _fixed, ...rest }) => rest);
              }}
              spellCheck={false}
              value={dapLaunchJson}
            />
          )}
        </FormField>
      </SettingsFormDialog>
    </>
  );
}
