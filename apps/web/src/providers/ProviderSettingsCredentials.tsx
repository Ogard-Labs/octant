import type {
  ClaudeAuthentication,
  HostPlatform,
  ProviderCredentialStatus,
  ProviderInstanceId,
  ProviderObservedState,
} from "@octant/contracts";
import { useEffect, useRef, useState, type RefObject } from "react";
import { credentialStoreName, hostCredentialStore, useHostPlatform } from "../platform";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SettingRow } from "../settings/primitives";
import type { TransientProviderCredential } from "./useProviderController";

export function ClaudeCreateAuthenticationFields(props: {
  readonly authentication: ClaudeAuthentication;
  readonly credentialInput: RefObject<HTMLInputElement | null>;
  readonly credentialManagementAvailable: boolean;
  readonly onAuthenticationChange: (authentication: ClaudeAuthentication) => void;
}) {
  const hostPlatform = useHostPlatform();
  return (
    <>
      <label>
        <span>Authentication</span>
        <OctantSelectField
          aria-label="Claude authentication"
          className="settings-view__select window-no-drag"
          onValueChange={(value) => props.onAuthenticationChange(value as ClaudeAuthentication)}
          options={[
            { id: "subscription", label: "Claude subscription" },
            { id: "api-key", label: "Anthropic API key" },
          ]}
          value={props.authentication}
        />
      </label>
      {props.authentication === "api-key" ? (
        <>
          <label>
            <span>Anthropic API key</span>
            <OctantInput
              aria-label="Anthropic API key"
              autoComplete="new-password"
              className="settings-view__text-input window-no-drag"
              disabled={!props.credentialManagementAvailable}
              ref={props.credentialInput}
              spellCheck={false}
              type="password"
            />
          </label>
          {!props.credentialManagementAvailable ? (
            // A host that has said which it is gets only its own route; one
            // that has not yet gets both rather than a guess.
            <p className="provider-settings__field-guidance">
              Add this profile without a key.{" "}
              {hostPlatform === "darwin" ? null : (
                <>
                  On the Linux computer, run{" "}
                  <code>octant provider key set &quot;Profile name&quot;</code> using its exact
                  name, then check the connection.{" "}
                </>
              )}
              {hostPlatform === "linux"
                ? null
                : "On macOS, open this profile in Octant desktop to add its key. "}
              This browser cannot save API keys.
            </p>
          ) : null}
        </>
      ) : (
        <p className="provider-settings__field-guidance">
          Sign in with the official Claude Code CLI using the unmodified claude auth login command
          in a terminal for this account, then check the connection.
        </p>
      )}
    </>
  );
}

interface HttpCredentialFieldsProps {
  readonly authentication: "api-key" | "bearer" | "none";
  readonly authenticationLabel: string;
  readonly controlClassName?: string;
  readonly credentialInput: RefObject<HTMLInputElement | null>;
  readonly credentialLabel: string;
  readonly credentialManagementAvailable: boolean;
  readonly supportsApiKey?: boolean;
  readonly fixedAuthentication?: boolean;
  /**
   * Draws the two fields as Settings rows of the endpoint with this id, label
   * beside the control, for an endpoint's Connection group. Without it they
   * stand as labelled fields, as a create form lays them out.
   */
  readonly rowsFor?: string;
}

export function HttpCredentialFields(props: HttpCredentialFieldsProps) {
  const [authentication, setAuthentication] = useState(props.authentication);
  const fixed = props.fixedAuthentication === true;
  // When auth is fixed (e.g. Azure AI Foundry), always derive the effective
  // value from the prop so a stale internal `none` state from a prior form
  // cannot disable the API-key input. The selector is also disabled so the
  // user cannot change it away from the fixed value.
  const effectiveAuthentication = fixed
    ? props.authentication
    : !props.supportsApiKey && authentication === "api-key"
      ? "bearer"
      : authentication;
  const authenticationControl = (
    <OctantSelectField
      aria-label={props.authenticationLabel}
      className={`settings-view__select ${props.controlClassName ?? ""}`}
      disabled={fixed}
      name="authentication"
      onValueChange={(value) => {
        const next = value as "api-key" | "bearer" | "none";
        if (next === "none" && props.credentialInput.current !== null) {
          props.credentialInput.current.value = "";
        }
        setAuthentication(next);
      }}
      options={[
        ...(props.supportsApiKey
          ? [
              {
                id: "api-key",
                label: `API key (${fixed ? "api-key header" : "x-api-key header"})`,
              },
            ]
          : []),
        ...(fixed
          ? []
          : [
              { id: "bearer", label: "Bearer API key" },
              { id: "none", label: "No authentication (trusted loopback only)" },
            ]),
      ]}
      value={effectiveAuthentication}
    />
  );
  const credentialControl = (
    <OctantInput
      aria-label={props.credentialLabel}
      autoComplete="new-password"
      className={`settings-view__text-input ${props.controlClassName ?? ""}`}
      disabled={!props.credentialManagementAvailable || effectiveAuthentication === "none"}
      name="credential"
      ref={props.credentialInput}
      spellCheck={false}
      type="password"
    />
  );
  if (props.rowsFor !== undefined) {
    return (
      <>
        <SettingRow
          label="Authentication"
          scope="host"
          settingId={`provider-${props.rowsFor}-authentication`}
        >
          {authenticationControl}
        </SettingRow>
        <SettingRow
          description="Leave it blank to keep the saved key."
          label="API key"
          scope="host"
          settingId={`provider-${props.rowsFor}-api-key`}
        >
          {credentialControl}
        </SettingRow>
      </>
    );
  }
  return (
    <>
      <label>
        <span>Authentication</span>
        {authenticationControl}
      </label>
      <label>
        <span>API key (leave blank to preserve)</span>
        {credentialControl}
      </label>
    </>
  );
}

export function transientCredential(input: HTMLInputElement | null): TransientProviderCredential {
  return {
    value: input?.value ?? "",
    clear: () => {
      if (input !== null) input.value = "";
    },
  };
}

export function emptyTransientCredential(
  credential: TransientProviderCredential,
): TransientProviderCredential {
  credential.clear();
  return { value: "", clear: credential.clear };
}

export type CredentialStatusView = ProviderCredentialStatus | "checking";

export interface CredentialStatusController {
  readonly status: CredentialStatusView;
  readonly beginMutation: () => number;
  readonly finishMutation: (
    generation: number,
    succeeded: boolean,
    successStatus: ProviderCredentialStatus,
  ) => void;
}

export function useCredentialStatus(
  props: {
    readonly instance: { readonly id: ProviderInstanceId };
    readonly observed?: Pick<ProviderObservedState, "credentialStatus">;
    readonly credentialManagementAvailable: boolean;
    readonly onProviderCredentialStatus: (
      instanceId: ProviderInstanceId,
    ) => Promise<ProviderCredentialStatus>;
  },
  credentialless: boolean,
): CredentialStatusController {
  const requestGeneration = useRef(0);
  const [status, setStatus] = useState<CredentialStatusView>(
    props.observed?.credentialStatus ??
      (props.credentialManagementAvailable ? "checking" : "unavailable"),
  );

  const requestStatus = (expectedGeneration: number) => {
    if (requestGeneration.current !== expectedGeneration) return;
    const generation = ++requestGeneration.current;
    setStatus("checking");
    void props.onProviderCredentialStatus(props.instance.id).then(
      (nextStatus) => {
        if (requestGeneration.current === generation) setStatus(nextStatus);
      },
      () => {
        if (requestGeneration.current === generation) setStatus("unavailable");
      },
    );
  };

  useEffect(
    () => () => {
      requestGeneration.current += 1;
    },
    [],
  );
  useEffect(() => {
    const generation = ++requestGeneration.current;
    if (credentialless) return undefined;
    if (!props.credentialManagementAvailable) {
      setStatus("unavailable");
      return undefined;
    }
    if (props.observed?.credentialStatus !== undefined) {
      setStatus(props.observed.credentialStatus);
      return undefined;
    }
    setStatus("checking");
    void props.onProviderCredentialStatus(props.instance.id).then(
      (nextStatus) => {
        if (requestGeneration.current === generation) setStatus(nextStatus);
      },
      () => {
        if (requestGeneration.current === generation) setStatus("unavailable");
      },
    );
    return () => {
      if (requestGeneration.current === generation) requestGeneration.current += 1;
    };
  }, [
    credentialless,
    props.credentialManagementAvailable,
    props.instance.id,
    props.observed?.credentialStatus,
    props.onProviderCredentialStatus,
  ]);

  return {
    status,
    beginMutation: () => {
      const generation = ++requestGeneration.current;
      setStatus("checking");
      return generation;
    },
    finishMutation: (generation, succeeded, successStatus) => {
      if (requestGeneration.current !== generation) return;
      if (succeeded) setStatus(successStatus);
      else requestStatus(generation);
    },
  };
}

export function credentialStatusLabel(
  status: CredentialStatusView,
  hostPlatform: HostPlatform | undefined,
): string {
  if (status === "checking") return `Checking the ${credentialStoreName(hostPlatform)}…`;
  if (status === "stored") return `Stored in ${hostCredentialStore(hostPlatform)}`;
  if (status === "missing") return "Not configured";
  return "Unavailable";
}
