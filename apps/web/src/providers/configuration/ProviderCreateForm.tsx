import {
  ACP_AGENT_KINDS,
  acpAgentConfigurationKind,
  acpAgentProfile,
  isAcpAgentKind,
  type AcpAgentAuthentication,
  type AcpAgentKind,
  type ClaudeAccountAccent,
  type ClaudeAuthentication,
} from "@octant/contracts";
import { useRef, useState } from "react";
import { hostCredentialStore, useHostPlatform } from "../../platform";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import {
  ClaudeCreateAuthenticationFields,
  emptyTransientCredential,
  HttpCredentialFields,
  transientCredential,
} from "../ProviderSettingsCredentials";
import { driverLabel } from "../providerSettingsPresentation";
import type { ProviderSettingsViewProps } from "../ProviderSettingsView";
import {
  AcpAgentCreateAuthenticationFields,
  googleCloudFromForm,
  offeredAcpAuthentication,
} from "./AcpConfigurationForms";
import { ClaudeAccountSettingsFields, CodexAccountSettingsFields } from "./ClaudeAccountFields";
import { claudeConfigurationFromFields } from "./claudeAccountValues";
import {
  configurationFrom,
  anthropicConfigurationFrom,
  foundryConfigurationFrom,
  openAiImageConfigurationFrom,
  geminiImageConfigurationFrom,
  videoConfigurationFrom,
  bflImageConfigurationFrom,
  ideogramImageConfigurationFrom,
} from "./configurationValues";
import {
  BflImageFields,
  GeminiImageFields,
  VideoProfileFields,
  IdeogramImageFields,
  OpenAiImageFields,
} from "./ImageConfigurationForms";
import { OctantAlert } from "../../ui/base/OctantAlert";

export type ProviderCreateFormProps = Pick<
  ProviderSettingsViewProps,
  | "busy"
  | "credentialManagementAvailable"
  | "onCreate"
  | "onCreateOpenAiCompatible"
  | "onCreateAnthropicCompatible"
  | "onCreateAzureFoundry"
  | "onCreateOpenAiImage"
  | "onCreateGeminiImage"
  | "onCreateVideo"
  | "onCreateBflImage"
  | "onCreateIdeogramImage"
  | "onCreateClaude"
  | "onCreateAcpAgent"
  | "onCreateOllama"
>;

export type ProviderCreateProviderType =
  | "opencode"
  | "codex"
  | "claude"
  | "pi"
  | "oh-my-pi"
  | "ollama"
  | AcpAgentKind
  | "openai-compatible"
  | "anthropic-compatible"
  | "azure-foundry"
  | "openai-image"
  | "gemini-native-image"
  | "bfl-image"
  | "ideogram-image"
  | VideoProviderType;

/** The video profile kinds the create form offers, each one configuration shape. */
type VideoProviderType = "gemini-video" | "runway-video" | "fal-video";
const VIDEO_CONFIGURATION_KINDS = {
  "gemini-video": "gemini-video-http",
  "runway-video": "runway-video-http",
  "fal-video": "fal-video-http",
} as const satisfies Record<VideoProviderType, string>;
const VIDEO_PROFILE_LABELS: Record<VideoProviderType, string> = {
  "gemini-video": "Gemini video",
  "runway-video": "Runway video",
  "fal-video": "fal video",
};
function isVideoProviderType(value: string): value is VideoProviderType {
  return value in VIDEO_CONFIGURATION_KINDS;
}

/**
 * Optional presentation limits for embedded creation flows. Settings can
 * expose the same credential-authorized provider lifecycle in a focused
 * context (for example, image generation) without cloning the form or
 * inventing a second provider configuration path.
 */
export interface ProviderCreateFormPresentationProps {
  readonly initialProviderType?: ProviderCreateProviderType;
  readonly allowedProviderTypes?: ReadonlyArray<ProviderCreateProviderType>;
  readonly triggerLabel?: string;
  readonly heading?: string;
  readonly hint?: string;
  /**
   * The form is already the content of a dialog the person opened, so it has
   * no disclosure trigger of its own and stays open.
   */
  readonly embedded?: boolean;
  /** The submit button's words in place of "Add <kind> provider". */
  readonly submitLabel?: string;
  /**
   * Additional Claude accounts get a server-assigned directory. The create
   * form must not show the default-account sign-in command until that
   * directory is known, and must not invent a binary path.
   */
  /** A subscription account already holds Claude's host profile. */
  readonly claudeHostProfileTaken?: boolean;
  /** An account already holds Codex's host profile. */
  readonly codexHostProfileTaken?: boolean;
  /**
   * The form opens already expanded and moves focus to the provider name. A
   * provider card's "Add account" action opens it this way so the person lands
   * on the field to fill in.
   */
  readonly openWithNameFocused?: boolean;
  /** A name suggested for the new provider; the person can change it. */
  readonly initialDisplayName?: string;
  /** A binary path suggested for the new provider; the person can change it. */
  readonly initialBinaryPath?: string;
}

function isMediaProviderType(value: ProviderCreateProviderType): boolean {
  return (
    value === "openai-image" ||
    value === "gemini-native-image" ||
    value === "bfl-image" ||
    value === "ideogram-image" ||
    isVideoProviderType(value)
  );
}

export function ProviderCreateForm(
  props: ProviderCreateFormProps & ProviderCreateFormPresentationProps,
) {
  const hostPlatform = useHostPlatform();
  const [creating, setCreating] = useState(false);
  const [validationMessage, setValidationMessage] = useState<string | undefined>(undefined);
  const [manualOpenState, setManualOpen] = useState(props.openWithNameFocused === true);
  const manualOpen = props.embedded === true || manualOpenState;
  const initialProviderType =
    props.initialProviderType ?? props.allowedProviderTypes?.[0] ?? "opencode";
  const [providerType, setProviderType] = useState<ProviderCreateProviderType>(initialProviderType);
  const [claudeAuthentication, setClaudeAuthentication] =
    useState<ClaudeAuthentication>("subscription");
  const [claudeAccent, setClaudeAccent] = useState<ClaudeAccountAccent | "">("");
  const [claudeBinaryPath, setClaudeBinaryPath] = useState(props.initialBinaryPath ?? "");
  const [codexAccent, setCodexAccent] = useState<ClaudeAccountAccent | "">("");
  const [codexBinaryPath, setCodexBinaryPath] = useState(props.initialBinaryPath ?? "");
  // The posture a person picked for an ACP agent, kept only while that agent
  // stays selected; any other agent opens on its profile's first offer.
  const [acpAuthenticationChoice, setAcpAuthenticationChoice] = useState<
    { readonly kind: AcpAgentKind; readonly authentication: AcpAgentAuthentication } | undefined
  >(undefined);
  const acpAuthentication = !isAcpAgentKind(providerType)
    ? undefined
    : acpAuthenticationChoice?.kind === providerType
      ? acpAuthenticationChoice.authentication
      : offeredAcpAuthentication(providerType)[0];
  const credentialInput = useRef<HTMLInputElement>(null);
  const selectedDriverLabel = driverLabel(providerType);
  // Whether the chosen provider can be added without a key, so a browser that
  // cannot store one says so before the form is filled in rather than after.
  const keyAccess: "required" | "optional" | "none" =
    providerType === "azure-foundry" ||
    providerType === "openai-image" ||
    providerType === "gemini-native-image" ||
    providerType === "bfl-image" ||
    providerType === "ideogram-image" ||
    isVideoProviderType(providerType) ||
    acpAuthentication === "api-key"
      ? "required"
      : providerType === "openai-compatible" || providerType === "anthropic-compatible"
        ? "optional"
        : "none";
  const allowedProviderTypes = props.allowedProviderTypes;
  // An image or video profile is connected on Voice, images & video, whose fields
  // stand as Settings rows: label at the start, control on the content edge.
  const mediaProfile = isMediaProviderType(providerType);
  // An image or video provider always needs a key, so a browser that cannot
  // save one draws no fields to fill in and never send. A list that holds other
  // kinds keeps the choice between them.
  const cannotAddHere = !props.credentialManagementAvailable && mediaProfile;
  const nothingToAddHere =
    cannotAddHere && allowedProviderTypes?.every(isMediaProviderType) === true;
  const selectedBinaryName = isAcpAgentKind(providerType)
    ? acpAgentProfile(providerType).executable
    : providerType === "oh-my-pi"
      ? "omp"
      : providerType;
  return (
    <section className="provider-settings__manual" data-expanded={manualOpen ? "true" : "false"}>
      {props.embedded === true ? null : (
        <OctantButton
          size="sm"
          aria-expanded={manualOpen}
          className="window-no-drag"
          onClick={() => setManualOpen((current) => !current)}
          type="button"
          variant="secondary"
        >
          {/* Words alone, as every Settings button that adds a thing: it opens
              the form below it, not a menu, so it carries no chevron. It is
              also the form's way out, and says so while the form is open. */}
          {manualOpen ? "Cancel" : (props.triggerLabel ?? "Add provider manually")}
        </OctantButton>
      )}
      {manualOpen ? (
        <div className="provider-settings__manual-body" data-embedded={props.embedded === true}>
          <div className="provider-settings__create-heading">
            {props.embedded === true ? null : (
              <h3>{props.heading ?? "Custom endpoint or program"}</h3>
            )}
            <p className="provider-settings__hint">
              {props.hint ??
                "Installed runtimes are detected automatically. Use this only for a custom HTTP endpoint or an unusual executable location."}
            </p>
          </div>
          {props.credentialManagementAvailable || keyAccess === "none" ? null : (
            <OctantAlert
              testId="provider-keys-desktop-only"
              title="API keys are added from the Octant desktop app"
              tone="warning"
            >
              {keyAccess === "required"
                ? `${selectedDriverLabel} needs an API key, and this browser cannot store one. Add this provider in the desktop app.`
                : "This browser cannot store an API key. Add a provider that needs one in the desktop app; here you can connect an endpoint that needs no key, such as a server on this computer."}
            </OctantAlert>
          )}
          {nothingToAddHere ? null : (
            <form
              aria-label={
                providerType === "openai-compatible"
                  ? "Add OpenAI-compatible provider"
                  : providerType === "anthropic-compatible"
                    ? "Add Anthropic-compatible provider"
                    : providerType === "azure-foundry"
                      ? "Add Azure AI Foundry provider"
                      : providerType === "openai-image"
                        ? "Add OpenAI image provider"
                        : providerType === "gemini-native-image"
                          ? "Add Gemini image provider"
                          : providerType === "bfl-image"
                            ? "Add Black Forest Labs image provider"
                            : providerType === "ideogram-image"
                              ? "Add Ideogram image provider"
                              : isVideoProviderType(providerType)
                                ? `Add ${VIDEO_PROFILE_LABELS[providerType]} provider`
                                : providerType === "ollama"
                                  ? "Add Ollama provider"
                                  : providerType === "claude"
                                    ? "Add Claude provider"
                                    : isAcpAgentKind(providerType)
                                      ? `Add ${acpAgentProfile(providerType).name} provider`
                                      : "Add provider"
              }
              className={`provider-settings__create provider-settings__create--${providerType}${
                mediaProfile ? " provider-settings__create--rows" : ""
              }`}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                if (!form.checkValidity()) {
                  const invalid = form.querySelector(":invalid");
                  const field =
                    invalid instanceof HTMLInputElement ||
                    invalid instanceof HTMLSelectElement ||
                    invalid instanceof HTMLTextAreaElement
                      ? invalid
                      : undefined;
                  const label =
                    field?.getAttribute("aria-label") ??
                    field?.getAttribute("name") ??
                    "This field";
                  setValidationMessage(
                    field === undefined || field.validity.valueMissing
                      ? `${label} is required.`
                      : `${label} isn't valid.`,
                  );
                  field?.focus();
                  return;
                }
                setValidationMessage(undefined);
                const data = new FormData(form);
                setCreating(true);
                let operation: Promise<boolean>;
                if (
                  providerType === "opencode" ||
                  providerType === "pi" ||
                  providerType === "oh-my-pi"
                ) {
                  operation = props.onCreate(
                    providerType,
                    String(data.get("displayName") ?? ""),
                    String(data.get("binaryPath") ?? ""),
                  );
                } else if (providerType === "codex") {
                  const accent = String(data.get("accent") ?? "").trim();
                  operation = props.onCreate(
                    providerType,
                    String(data.get("displayName") ?? ""),
                    String(data.get("binaryPath") ?? ""),
                    ...(accent === "" ? [] : [accent]),
                  );
                } else if (providerType === "claude") {
                  const configuration = claudeConfigurationFromFields({
                    binaryPath: String(data.get("binaryPath") ?? ""),
                    authentication: claudeAuthentication,
                    accent: String(data.get("accent") ?? ""),
                  });
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateClaude(
                    String(data.get("displayName") ?? ""),
                    configuration,
                    claudeAuthentication === "api-key"
                      ? enteredCredential
                      : emptyTransientCredential(enteredCredential),
                  );
                } else if (isAcpAgentKind(providerType)) {
                  const profile = acpAgentProfile(providerType);
                  const omitAuthentication =
                    profile.allowsOmittedAuthentication === true &&
                    acpAuthentication === "provider-owned";
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateAcpAgent(
                    String(data.get("displayName") ?? ""),
                    {
                      kind: acpAgentConfigurationKind(providerType),
                      binaryPath: String(data.get("binaryPath") ?? ""),
                      ...(acpAuthentication === undefined || omitAuthentication
                        ? {}
                        : { authentication: acpAuthentication }),
                      ...(acpAuthentication === "agent-platform"
                        ? { googleCloud: googleCloudFromForm(data) }
                        : {}),
                    },
                    acpAuthentication === "api-key"
                      ? enteredCredential
                      : emptyTransientCredential(enteredCredential),
                  );
                } else if (providerType === "ollama") {
                  operation = props.onCreateOllama(String(data.get("displayName") ?? ""), {
                    kind: "ollama-native-http",
                    baseUrl: String(data.get("baseUrl") ?? ""),
                  });
                } else if (providerType === "anthropic-compatible") {
                  const configuration = anthropicConfigurationFrom(data);
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateAnthropicCompatible(
                    String(data.get("displayName") ?? ""),
                    configuration,
                    configuration.authentication !== "none"
                      ? enteredCredential
                      : emptyTransientCredential(enteredCredential),
                  );
                } else if (providerType === "azure-foundry") {
                  const configuration = foundryConfigurationFrom(data);
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateAzureFoundry(
                    String(data.get("displayName") ?? ""),
                    configuration,
                    enteredCredential,
                  );
                } else if (providerType === "openai-image") {
                  const configuration = openAiImageConfigurationFrom(data);
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateOpenAiImage(
                    String(data.get("displayName") ?? ""),
                    configuration,
                    enteredCredential,
                  );
                } else if (providerType === "gemini-native-image") {
                  const configuration = geminiImageConfigurationFrom(data);
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateGeminiImage(
                    String(data.get("displayName") ?? ""),
                    configuration,
                    enteredCredential,
                  );
                } else if (providerType === "bfl-image") {
                  const configuration = bflImageConfigurationFrom(data);
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateBflImage(
                    String(data.get("displayName") ?? ""),
                    configuration,
                    enteredCredential,
                  );
                } else if (providerType === "ideogram-image") {
                  const configuration = ideogramImageConfigurationFrom(data);
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateIdeogramImage(
                    String(data.get("displayName") ?? ""),
                    configuration,
                    enteredCredential,
                  );
                } else if (isVideoProviderType(providerType)) {
                  const configuration = videoConfigurationFrom(
                    data,
                    VIDEO_CONFIGURATION_KINDS[providerType],
                  );
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateVideo(
                    String(data.get("displayName") ?? ""),
                    configuration,
                    enteredCredential,
                  );
                } else {
                  const configuration = configurationFrom(data);
                  const enteredCredential = transientCredential(credentialInput.current);
                  operation = props.onCreateOpenAiCompatible(
                    String(data.get("displayName") ?? ""),
                    configuration,
                    configuration.authentication === "bearer"
                      ? enteredCredential
                      : emptyTransientCredential(enteredCredential),
                  );
                }
                void operation
                  .then((created) => {
                    if (created) {
                      form.reset();
                      setClaudeAuthentication("subscription");
                      setClaudeAccent("");
                      setClaudeBinaryPath("");
                      setCodexAccent("");
                      setCodexBinaryPath("");
                    }
                  })
                  .finally(() => setCreating(false));
              }}
            >
              <label>
                <span>Provider type</span>
                <OctantSelectField
                  aria-label="Provider type"
                  className="settings-view__select window-no-drag"
                  disabled={props.busy || creating}
                  onValueChange={(value) => setProviderType(value as typeof providerType)}
                  options={[
                    { id: "opencode", group: "Coding agents", label: "OpenCode" },
                    { id: "codex", group: "Coding agents", label: "Codex" },
                    { id: "claude", group: "Coding agents", label: "Claude Code" },
                    { id: "pi", group: "Coding agents", label: "Pi RPC" },
                    { id: "oh-my-pi", group: "Coding agents", label: "Oh My Pi" },
                    ...ACP_AGENT_KINDS.map((kind) => ({
                      id: kind,
                      group: "Coding agents",
                      label: `${acpAgentProfile(kind).name} ACP`,
                    })),
                    {
                      id: "openai-compatible",
                      group: "Chat, voice & custom image APIs",
                      label: "OpenAI-compatible HTTP",
                    },
                    {
                      id: "anthropic-compatible",
                      group: "Chat, voice & custom image APIs",
                      label: "Anthropic-compatible HTTP",
                    },
                    {
                      id: "azure-foundry",
                      group: "Chat, voice & custom image APIs",
                      label: "Azure AI Foundry",
                    },
                    {
                      id: "ollama",
                      group: "Chat, voice & custom image APIs",
                      label: "Ollama native HTTP",
                    },
                    { id: "openai-image", group: "Image generation", label: "OpenAI Image" },
                    {
                      id: "gemini-native-image",
                      group: "Image generation",
                      label: "Gemini Image",
                    },
                    {
                      id: "bfl-image",
                      group: "Image generation",
                      label: "Black Forest Labs Image",
                    },
                    { id: "ideogram-image", group: "Image generation", label: "Ideogram Image" },
                    { id: "gemini-video", group: "Video generation", label: "Gemini Video" },
                    { id: "runway-video", group: "Video generation", label: "Runway Video" },
                    { id: "fal-video", group: "Video generation", label: "fal Video" },
                  ].filter(
                    (option) =>
                      allowedProviderTypes === undefined ||
                      allowedProviderTypes.includes(option.id as ProviderCreateProviderType),
                  )}
                  value={providerType}
                />
              </label>
              {cannotAddHere ? null : (
                <>
                  <label>
                    <span>Provider name</span>
                    <OctantInput
                      aria-label="Provider name"
                      className="settings-view__text-input window-no-drag"
                      name="displayName"
                      required
                      {...(props.initialDisplayName === undefined
                        ? {}
                        : { defaultValue: props.initialDisplayName })}
                      {...(props.openWithNameFocused === true ? { autoFocus: true } : {})}
                    />
                  </label>
                  {providerType !== "openai-compatible" &&
                  providerType !== "anthropic-compatible" &&
                  providerType !== "azure-foundry" &&
                  providerType !== "openai-image" &&
                  providerType !== "gemini-native-image" &&
                  providerType !== "bfl-image" &&
                  providerType !== "ideogram-image" &&
                  !isVideoProviderType(providerType) &&
                  providerType !== "ollama" ? (
                    <label>
                      <span>{selectedDriverLabel} program</span>
                      <OctantInput
                        key={providerType}
                        aria-label={`${selectedDriverLabel} program`}
                        className="settings-view__text-input window-no-drag"
                        name="binaryPath"
                        onChange={
                          providerType === "claude"
                            ? (event) => setClaudeBinaryPath(event.currentTarget.value)
                            : providerType === "codex"
                              ? (event) => setCodexBinaryPath(event.currentTarget.value)
                              : undefined
                        }
                        placeholder={`/absolute/path/to/${selectedBinaryName}`}
                        required
                        {...(providerType === "claude"
                          ? { value: claudeBinaryPath }
                          : providerType === "codex"
                            ? { value: codexBinaryPath }
                            : {})}
                      />
                    </label>
                  ) : providerType === "ollama" ? (
                    <>
                      <label>
                        <span>Ollama API base URL</span>
                        <OctantInput
                          aria-describedby="ollama-create-endpoint-guidance"
                          aria-label="Ollama API base URL"
                          className="settings-view__text-input window-no-drag"
                          defaultValue="http://127.0.0.1:11434"
                          name="baseUrl"
                          required
                          type="url"
                        />
                      </label>
                      <p
                        className="provider-settings__field-guidance"
                        id="ollama-create-endpoint-guidance"
                      >
                        Connects to an existing user-managed Ollama service on this computer or your
                        network; a public address needs HTTPS. Octant does not install, start, stop,
                        update, or authenticate Ollama.
                      </p>
                    </>
                  ) : providerType === "anthropic-compatible" ? (
                    <>
                      <label>
                        <span>API base URL</span>
                        <OctantInput
                          aria-describedby="anthropic-create-endpoint-guidance"
                          aria-label="API base URL"
                          className="settings-view__text-input window-no-drag"
                          name="baseUrl"
                          placeholder="https://api.anthropic.com/v1"
                          required
                          type="url"
                        />
                      </label>
                      {/* Keyed by type so switching from an OpenAI-compatible form,
                    which the Model endpoints list opens on, starts Anthropic
                    at its own API-key default rather than the bearer choice
                    the shared field remembered. */}
                      <HttpCredentialFields
                        key={`create-anthropic-compatible-${providerType}`}
                        authentication="api-key"
                        authenticationLabel="Authentication"
                        controlClassName="window-no-drag"
                        credentialInput={credentialInput}
                        credentialLabel="API key"
                        credentialManagementAvailable={props.credentialManagementAvailable}
                        supportsApiKey
                      />
                      <label>
                        <span>Anthropic protocol version</span>
                        <OctantInput
                          aria-label="Anthropic protocol version"
                          className="settings-view__text-input window-no-drag"
                          name="protocolVersion"
                          placeholder="2023-06-01"
                          required
                        />
                      </label>
                      <label>
                        <span>Protocol preference</span>
                        <OctantSelectField
                          aria-label="Protocol preference"
                          className="settings-view__select window-no-drag"
                          defaultValue="auto"
                          name="protocol"
                          options={[
                            { id: "auto", label: "Automatic" },
                            { id: "messages", label: "Messages" },
                          ]}
                        />
                      </label>
                      <label className="provider-settings__models-field">
                        <span>Manual model IDs</span>
                        <OctantTextarea
                          aria-label="Manual model IDs"
                          className="settings-view__text-input window-no-drag"
                          name="manualModelIds"
                          placeholder="claude-3-5-sonnet, claude-3-opus"
                          rows={2}
                        />
                      </label>
                      <p
                        className="provider-settings__field-guidance"
                        id="anthropic-create-endpoint-guidance"
                      >
                        Remote endpoints require HTTPS. HTTP is allowed only for loopback hosts such
                        as localhost or 127.0.0.1.
                      </p>
                      {!props.credentialManagementAvailable ? (
                        <p className="provider-settings__field-guidance">
                          Manage credentials in the Octant desktop app. Credential changes are
                          unavailable in this browser.
                        </p>
                      ) : null}
                    </>
                  ) : providerType === "azure-foundry" ? (
                    <>
                      <label>
                        <span>Foundry OpenAI v1 base URL</span>
                        <OctantInput
                          aria-describedby="foundry-create-endpoint-guidance"
                          aria-label="Foundry OpenAI v1 base URL"
                          className="settings-view__text-input window-no-drag"
                          name="baseUrl"
                          placeholder="https://<resource>.openai.azure.com/openai/v1/"
                          required
                          type="url"
                        />
                      </label>
                      <HttpCredentialFields
                        key={`create-azure-foundry-${providerType}`}
                        authentication="api-key"
                        authenticationLabel="Authentication"
                        controlClassName="window-no-drag"
                        credentialInput={credentialInput}
                        credentialLabel="API key"
                        credentialManagementAvailable={props.credentialManagementAvailable}
                        fixedAuthentication
                        supportsApiKey
                      />
                      <label>
                        <span>Protocol preference</span>
                        <OctantSelectField
                          aria-label="Protocol preference"
                          className="settings-view__select window-no-drag"
                          defaultValue="auto"
                          name="protocol"
                          options={[
                            { id: "auto", label: "Automatic" },
                            { id: "responses", label: "Responses" },
                            { id: "chat-completions", label: "Chat Completions" },
                          ]}
                        />
                      </label>
                      <label className="provider-settings__models-field">
                        <span>Deployment IDs</span>
                        <OctantTextarea
                          aria-label="Deployment IDs"
                          className="settings-view__text-input window-no-drag"
                          name="manualModelIds"
                          placeholder="deployment-a, deployment-b"
                          rows={2}
                        />
                      </label>
                      <p
                        className="provider-settings__field-guidance"
                        id="foundry-create-endpoint-guidance"
                      >
                        Reuses the OpenAI-compatible transport against the documented /openai/v1/
                        endpoint. Octant keeps API keys in {hostCredentialStore(hostPlatform)},
                        never shows them again, and sends them as the api-key header. List
                        deployments in the order you want them to appear.
                      </p>
                      {!props.credentialManagementAvailable ? (
                        <p className="provider-settings__field-guidance">
                          Manage credentials in the Octant desktop app. Credential changes are
                          unavailable in this browser.
                        </p>
                      ) : null}
                    </>
                  ) : providerType === "openai-image" ? (
                    <OpenAiImageFields
                      credentialInput={credentialInput}
                      credentialManagementAvailable={props.credentialManagementAvailable}
                    />
                  ) : providerType === "gemini-native-image" ? (
                    <GeminiImageFields
                      credentialInput={credentialInput}
                      credentialManagementAvailable={props.credentialManagementAvailable}
                    />
                  ) : providerType === "bfl-image" ? (
                    <BflImageFields
                      credentialInput={credentialInput}
                      credentialManagementAvailable={props.credentialManagementAvailable}
                    />
                  ) : providerType === "ideogram-image" ? (
                    <IdeogramImageFields
                      credentialInput={credentialInput}
                      credentialManagementAvailable={props.credentialManagementAvailable}
                    />
                  ) : isVideoProviderType(providerType) ? (
                    <VideoProfileFields
                      key={providerType}
                      driverKind={providerType}
                      credentialInput={credentialInput}
                      credentialManagementAvailable={props.credentialManagementAvailable}
                    />
                  ) : (
                    <>
                      <label>
                        <span>API base URL</span>
                        <OctantInput
                          aria-describedby="provider-create-endpoint-guidance"
                          aria-label="API base URL"
                          className="settings-view__text-input window-no-drag"
                          name="baseUrl"
                          placeholder="https://gateway.example/v1"
                          required
                          type="url"
                        />
                      </label>
                      <HttpCredentialFields
                        authentication="bearer"
                        authenticationLabel="Authentication"
                        controlClassName="window-no-drag"
                        credentialInput={credentialInput}
                        credentialLabel="API key"
                        credentialManagementAvailable={props.credentialManagementAvailable}
                      />
                      <label>
                        <span>Protocol preference</span>
                        <OctantSelectField
                          aria-label="Protocol preference"
                          className="settings-view__select window-no-drag"
                          defaultValue="auto"
                          name="protocol"
                          options={[
                            { id: "auto", label: "Automatic" },
                            { id: "responses", label: "Responses" },
                            { id: "chat-completions", label: "Chat Completions" },
                          ]}
                        />
                      </label>
                      <label className="provider-settings__models-field">
                        <span>Manual model IDs</span>
                        <OctantTextarea
                          aria-label="Manual model IDs"
                          className="settings-view__text-input window-no-drag"
                          name="manualModelIds"
                          placeholder="model-a, model-b"
                          rows={2}
                        />
                      </label>
                      <p
                        className="provider-settings__field-guidance"
                        id="provider-create-endpoint-guidance"
                      >
                        Remote endpoints require HTTPS. HTTP is allowed only for loopback hosts such
                        as localhost or 127.0.0.1.
                      </p>
                      {!props.credentialManagementAvailable ? (
                        <p className="provider-settings__field-guidance">
                          Manage credentials in the Octant desktop app. Credential changes are
                          unavailable in this browser.
                        </p>
                      ) : null}
                    </>
                  )}
                  {providerType === "claude" ? (
                    <>
                      <ClaudeCreateAuthenticationFields
                        authentication={claudeAuthentication}
                        credentialInput={credentialInput}
                        credentialManagementAvailable={props.credentialManagementAvailable}
                        onAuthenticationChange={(next) => {
                          if (next === "subscription" && credentialInput.current !== null) {
                            credentialInput.current.value = "";
                          }
                          setClaudeAuthentication(next);
                        }}
                      />
                      <ClaudeAccountSettingsFields
                        accent={claudeAccent}
                        binaryPath={claudeBinaryPath}
                        extraAccount={
                          claudeAuthentication === "api-key" ||
                          props.claudeHostProfileTaken === true
                        }
                        onAccentChange={setClaudeAccent}
                        showSignInCommand={claudeAuthentication === "subscription"}
                      />
                    </>
                  ) : null}
                  {providerType === "codex" ? (
                    <CodexAccountSettingsFields
                      accent={codexAccent}
                      binaryPath={codexBinaryPath}
                      extraAccount={props.codexHostProfileTaken === true}
                      onAccentChange={setCodexAccent}
                    />
                  ) : null}
                  {isAcpAgentKind(providerType) ? (
                    <AcpAgentCreateAuthenticationFields
                      key={`create-${providerType}`}
                      authentication={acpAuthentication}
                      credentialInput={credentialInput}
                      credentialManagementAvailable={props.credentialManagementAvailable}
                      kind={providerType}
                      onAuthenticationChange={(authentication) =>
                        setAcpAuthenticationChoice({ kind: providerType, authentication })
                      }
                    />
                  ) : null}
                  {providerType === "pi" ? (
                    <p className="provider-settings__field-guidance">
                      Uses provider-owned authentication and model credentials through Pi.
                      Authenticate with the official Pi CLI, then check the connection.
                    </p>
                  ) : null}
                  {providerType === "oh-my-pi" ? (
                    <p className="provider-settings__field-guidance">
                      Uses provider-owned authentication through Oh My Pi (`omp`). Octant treats Oh
                      My Pi as distinct from Pi, pins a supported version for the fail-closed probe,
                      and does not treat discovery as turn readiness.
                    </p>
                  ) : null}
                  {validationMessage === undefined ? null : (
                    <OctantAlert className="provider-settings__alert" tone="warning">
                      {validationMessage}
                    </OctantAlert>
                  )}
                  <OctantButton
                    className="settings-view__action window-no-drag"
                    disabled={
                      props.busy ||
                      creating ||
                      (acpAuthentication === "api-key" && !props.credentialManagementAvailable) ||
                      ((providerType === "openai-image" ||
                        providerType === "gemini-native-image" ||
                        providerType === "bfl-image" ||
                        providerType === "ideogram-image" ||
                        isVideoProviderType(providerType)) &&
                        !props.credentialManagementAvailable)
                    }
                    type="submit"
                  >
                    {creating
                      ? "Adding…"
                      : props.submitLabel !== undefined
                        ? props.submitLabel
                        : providerType === "openai-compatible"
                          ? "Add OpenAI-compatible provider"
                          : providerType === "anthropic-compatible"
                            ? "Add Anthropic-compatible provider"
                            : providerType === "azure-foundry"
                              ? "Add Azure AI Foundry provider"
                              : providerType === "openai-image"
                                ? "Add OpenAI image provider"
                                : providerType === "gemini-native-image"
                                  ? "Add Gemini image provider"
                                  : providerType === "bfl-image"
                                    ? "Add Black Forest Labs image provider"
                                    : providerType === "ideogram-image"
                                      ? "Add Ideogram image provider"
                                      : isVideoProviderType(providerType)
                                        ? `Add ${VIDEO_PROFILE_LABELS[providerType]} provider`
                                        : `Add ${selectedDriverLabel}`}
                  </OctantButton>
                </>
              )}
            </form>
          )}
          {providerType === "openai-compatible" ? <BedrockMantleGuide /> : null}
        </div>
      ) : null}
    </section>
  );
}

export function BedrockMantleGuide() {
  const hostPlatform = useHostPlatform();
  return (
    <section aria-labelledby="bedrock-mantle-heading" className="bedrock-mantle-guide">
      <h3 id="bedrock-mantle-heading">Amazon Bedrock Mantle setup</h3>
      <p>
        Mantle exposes Bedrock models through a regional OpenAI-compatible <code>/v1</code>{" "}
        endpoint. Add an OpenAI-compatible provider with the regional base URL and a Bedrock API
        key.
      </p>
      <ol className="bedrock-mantle-guide__steps">
        <li>
          Pick a regional Mantle base URL, for example
          <span className="bedrock-mantle-guide__code">
            {" "}
            https://mantle.us-east-1.amazonaws.com/v1
          </span>
          .
        </li>
        <li>
          Create a Bedrock API key in IAM under your user or role and enter it as this
          provider&apos;s key. Octant keeps it in {hostCredentialStore(hostPlatform)}.
        </li>
        <li>
          Add the provider with authentication set to{" "}
          <span className="bedrock-mantle-guide__code">bearer</span> and protocol{" "}
          <span className="bedrock-mantle-guide__code">responses</span>, then probe to confirm model
          discovery.
        </li>
      </ol>
      <p className="bedrock-mantle-guide__note">
        Mantle does not currently expose the full Bedrock Converse API or IAM role-session
        authentication. Tool calling and streaming are available only for models Mantle has
        verified.
      </p>
    </section>
  );
}
