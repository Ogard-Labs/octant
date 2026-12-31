import type { ProviderToolingClient } from "@octant/client-runtime/provider-tooling-client";
import type {
  McpPlanReadOnlySettings,
  McpPlanServerProvider,
} from "@octant/contracts/mcp-plan-read-only";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import {
  SettingField,
  SettingsAddField,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";

const PROVIDERS = [
  "claude",
  "codex",
  "opencode",
] as const satisfies ReadonlyArray<McpPlanServerProvider>;

const PRODUCT: Readonly<Record<McpPlanServerProvider, string>> = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
};

/** The mark's own words, the same on every surface that sets it. */
export const PLAN_READ_ONLY_LABEL = "Read-only — allowed with Plan access";

export interface McpPlanReadOnlySectionProps {
  readonly client: Pick<ProviderToolingClient, "planReadOnly" | "setPlanReadOnly">;
  /** The servers the selected account lists, offered as switches; absent on a paired device. */
  readonly listed?: {
    readonly provider: McpPlanServerProvider;
    readonly names: ReadonlyArray<string>;
  };
}

type Loaded =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly settings: McpPlanReadOnlySettings };

/**
 * The provider MCP servers a person lets into Plan. Plan writes nothing, so it
 * starts none of a provider's own servers unless the person marks one here. A
 * server's own claim to be read-only is never taken: the mark is the
 * person's, and each call still asks them. Marks are per server and per host,
 * journaled, and may be changed from a window on this computer or a device
 * the person paired.
 */
export function McpPlanReadOnlySection(props: McpPlanReadOnlySectionProps) {
  const { client } = props;
  const ids = useId();
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const [refusal, setRefusal] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<McpPlanServerProvider>("opencode");
  const [name, setName] = useState("");

  const refresh = useCallback(async () => {
    try {
      setLoaded({ kind: "ready", settings: await client.planReadOnly() });
    } catch {
      setLoaded({ kind: "unavailable" });
    }
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const settings = loaded.kind === "ready" ? loaded.settings : undefined;
  const marked = (candidate: McpPlanServerProvider, serverName: string) =>
    settings?.servers.some(
      (server) => server.provider === candidate && server.serverName === serverName,
    ) === true;

  const set = async (
    candidate: McpPlanServerProvider,
    serverName: string,
    readOnly: boolean,
  ): Promise<boolean> => {
    if (settings === undefined) return false;
    setBusy(true);
    setRefusal(undefined);
    try {
      const result = await client.setPlanReadOnly({
        kind: "set-mcp-server-plan-read-only",
        provider: candidate,
        serverName,
        readOnly,
        expectedVersion: settings.version,
      });
      if (result.kind === "mcp-plan-read-only-refused") {
        setRefusal(result.message);
        void refresh();
        return false;
      }
      setLoaded({ kind: "ready", settings: result.settings });
      return true;
    } catch {
      setRefusal("Octant could not reach this computer. Nothing changed.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const serverName = name.trim();
    if (serverName.length === 0) return;
    if (await set(provider, serverName, true)) setName("");
  };

  return (
    <SettingsSection
      description="With Plan access, these programs start only the servers of their own that you mark here. Mark only a server whose tools just read. Each call still asks you."
      title="MCP servers with Plan access"
    >
      {loaded.kind === "loading" ? (
        <SettingsState kind="loading">Reading the servers allowed with Plan access…</SettingsState>
      ) : loaded.kind === "unavailable" ? (
        <SettingsState kind="error">
          The servers allowed with Plan access could not be read.
        </SettingsState>
      ) : (
        <>
          {props.listed === undefined || props.listed.names.length === 0 ? null : (
            <ul
              aria-label={`${PRODUCT[props.listed.provider]} servers with Plan access`}
              className="setgroup"
            >
              {props.listed.names.map((serverName) => {
                const listedProvider = props.listed?.provider ?? "claude";
                return (
                  <li className="setrow" key={serverName}>
                    <span className="setrow-label">{serverName}</span>
                    <p className="setrow-hint">{PLAN_READ_ONLY_LABEL}</p>
                    <div className="setrow-control">
                      <OctantSwitch
                        checked={marked(listedProvider, serverName)}
                        disabled={busy}
                        label={`${serverName}: ${PLAN_READ_ONLY_LABEL}`}
                        onCheckedChange={(checked) => void set(listedProvider, serverName, checked)}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {loaded.settings.servers.length === 0 ? (
            <SettingsState kind="empty">
              No server is allowed with Plan access. Plan starts only Octant&apos;s own tools.
            </SettingsState>
          ) : (
            <ul aria-label="Servers allowed with Plan access" className="setgroup">
              {loaded.settings.servers.map((server) => (
                <li className="setrow" key={`${server.provider}:${server.serverName}`}>
                  <span className="setrow-label">{server.serverName}</span>
                  <p className="setrow-hint">
                    {PRODUCT[server.provider]} · {PLAN_READ_ONLY_LABEL}
                  </p>
                  <div className="setrow-control">
                    <OctantButton
                      aria-label={`Withhold ${server.serverName} from Plan`}
                      disabled={busy}
                      onClick={() => void set(server.provider, server.serverName, false)}
                      variant="secondary"
                    >
                      Withhold from Plan
                    </OctantButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <form className="setgroup" noValidate onSubmit={(event) => void add(event)}>
            <SettingField
              hint="As the provider's settings name it."
              hintId={`${ids}-name-hint`}
              htmlFor={`${ids}-name`}
              label="Server name"
            >
              <SettingsAddField>
                <OctantInput
                  aria-describedby={`${ids}-name-hint`}
                  id={`${ids}-name`}
                  onChange={(event) => setName(event.target.value)}
                  value={name}
                />
                <OctantSelectField
                  aria-label="Provider"
                  id={`${ids}-provider`}
                  onValueChange={(value) => {
                    const next = PROVIDERS.find((id) => id === value);
                    if (next !== undefined) setProvider(next);
                  }}
                  options={PROVIDERS.map((id) => ({
                    id,
                    label: PRODUCT[id],
                  }))}
                  value={provider}
                />
                <OctantButton
                  disabled={busy || name.trim().length === 0}
                  type="submit"
                  variant="secondary"
                >
                  Allow with Plan access
                </OctantButton>
              </SettingsAddField>
            </SettingField>
          </form>
          <p className="settings-section-line">
            A hosted server works with Plan access. A server that runs on this computer may not
            start, because Plan&apos;s sandbox can refuse to start programs: OpenCode on macOS
            starts none.
          </p>
        </>
      )}
      {refusal === undefined ? null : <OctantAlert tone="warning">{refusal}</OctantAlert>}
    </SettingsSection>
  );
}
