import { useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import type { AgentEndpoint } from "./agentEndpoints";
import { CLIENT_SETUPS } from "./mcpClientSetups";

/** Copies text and reports whether the clipboard took it. */
export function useCopy() {
  const [copied, setCopied] = useState<string>();
  return {
    copied,
    copy: (key: string, value: string) => {
      void navigator.clipboard
        ?.writeText(value)
        .then(() => setCopied(key))
        .catch(() => undefined);
    },
  };
}

/** Each MCP client's exact setup for an address, one Copy per block. */
export function ConnectAnApp(props: {
  readonly endpoints: ReadonlyArray<AgentEndpoint>;
  /** The host refuses every agent request while Remote access is off, loopback included. */
  readonly listenerOff?: boolean;
}) {
  const [clientId, setClientId] = useState(CLIENT_SETUPS[0]?.id ?? "");
  const [endpointId, setEndpointId] = useState<string>();
  const { copied, copy } = useCopy();
  const setup = CLIENT_SETUPS.find((entry) => entry.id === clientId) ?? CLIENT_SETUPS[0];
  const endpoint = props.endpoints.find((entry) => entry.id === endpointId) ?? props.endpoints[0];
  if (setup === undefined) return null;
  const needsAddress = setup.usesAddress && endpoint === undefined;
  return (
    <div className="settings-panel__stack">
      <OctantField>
        <OctantFieldLabel htmlFor="connect-an-app-client">App</OctantFieldLabel>
        <OctantSelectField
          id="connect-an-app-client"
          onValueChange={setClientId}
          options={CLIENT_SETUPS.map((entry) => ({ id: entry.id, label: entry.label }))}
          value={setup.id}
        />
      </OctantField>
      {setup.usesAddress && props.endpoints.length > 1 ? (
        <OctantField>
          <OctantFieldLabel htmlFor="connect-an-app-address">Address</OctantFieldLabel>
          <OctantSelectField
            id="connect-an-app-address"
            onValueChange={setEndpointId}
            options={props.endpoints.map((entry) => ({ id: entry.id, label: entry.label }))}
            value={endpoint?.id ?? ""}
          />
        </OctantField>
      ) : null}
      {needsAddress ? (
        <p className="oct-meta">
          Octant has no address to give yet. Turn on Remote access with Tailscale HTTPS, then come
          back.
        </p>
      ) : (
        setup.blocks(endpoint?.url ?? "").map((block) => (
          <OctantField key={block.label}>
            <OctantFieldLabel>{block.label}</OctantFieldLabel>
            <OctantTextarea
              aria-label={block.label}
              readOnly
              rows={Math.min(block.text.split("\n").length, 10)}
              spellCheck={false}
              value={block.text}
            />
            <div className="host-settings__controls">
              <OctantButton
                aria-label={`Copy ${block.label}`}
                onClick={() => copy(`${setup.id}:${block.label}`, block.text)}
                size="sm"
                type="button"
                variant="secondary"
              >
                {copied === `${setup.id}:${block.label}` ? "Copied" : "Copy"}
              </OctantButton>
            </div>
          </OctantField>
        ))
      )}
      <p className="oct-meta">{setup.then}</p>
      {props.listenerOff === true ? (
        <p className="oct-meta">Agents can connect only while Remote access is on.</p>
      ) : null}
    </div>
  );
}
