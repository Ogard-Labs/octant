import { Schema } from "effect";
import { OpenCodeServerUrl } from "@octant/contracts/providers";
import {
  ACP_AGENT_KINDS,
  acpAgentConfigurationKind,
  isAcpAgentKind,
  type ClaudeAccountAccent,
  type ProviderInstance,
} from "@octant/contracts";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { hostCredentialStore, useHostPlatform } from "../../platform";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { Check } from "../../ui/icons";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantRadioGroup, OctantRadioGroupItem } from "../../ui/base/OctantRadioGroup";
import { normalizeClaudeGatewayBaseUrl } from "@octant/domain";
import {
  ClaudeAccountAccentPicker,
  ClaudeGatewayAddressField,
} from "../configuration/ClaudeAccountFields";
import { claudeConfigurationFromFields } from "../configuration/claudeAccountValues";
import type { ProviderCreateProviderType } from "../configuration/ProviderCreateForm";
import { AccountSignIn, signsInWithOwnCli } from "../AccountSignIn";
import { ProviderGlyph } from "../ProviderGlyph";
import { emptyTransientCredential, transientCredential } from "../ProviderSettingsCredentials";
import type { ProviderSettingsViewProps } from "../ProviderSettingsView";
import { WizardConnectStep, WizardDoneStep } from "./WizardConnectSteps";
import {
  detectedBinaryPath,
  suggestedProviderName,
  WIZARD_STEPS,
  WIZARD_STEP_LABELS,
  wizardAuthentication,
  wizardProviderCards,
  wizardProviderName,
  wizardSignInChoices,
  type WizardStep,
} from "./addProviderWizardModel";
import "./add-provider-wizard.css";

/**
 * Agent runtimes Octant drives: ACP agents, CLIs, the Agent SDK, and RPC
 * runtimes. Model endpoints Octant calls over HTTP itself are added under
 * Octant Harness › Model endpoints, and image profiles under Image generation.
 */
export const GENERAL_PROVIDER_TYPES: ReadonlyArray<ProviderCreateProviderType> = [
  "opencode",
  "codex",
  "claude",
  "pi",
  "oh-my-pi",
  ...ACP_AGENT_KINDS,
];

export type AddProviderWizardProps = Pick<
  ProviderSettingsViewProps,
  | "busy"
  | "credentialManagementAvailable"
  | "instances"
  | "observedByInstance"
  | "probingIds"
  | "onCreate"
  | "onCreateClaude"
  | "onCreateAcpAgent"
  | "onProbe"
> & {
  readonly authentication?: Pick<
    ProviderSettingsViewProps,
    "onBeginProviderAuthentication" | "onCompleteProviderAuthentication" | "onOpenExternalUrl"
  >;
  readonly providerTypes: ReadonlyArray<ProviderCreateProviderType>;
  readonly discoverySnapshot: ProviderSettingsViewProps["discoverySnapshot"];
  /** The page's last provider message, said when the host refuses the add. */
  readonly message?: string;
  /** Opened from a provider card's "Add account": its provider and suggestions. */
  readonly preset?: {
    readonly providerType: ProviderCreateProviderType;
    readonly displayName: string;
    readonly binaryPath: string;
  };
  readonly onClose: () => void;
};

/**
 * One guided way to add a provider account, for every agent runtime. The
 * dialog keeps one size through every step; the steps scroll inside it. The
 * account is created by the Details step's "Add" and exists from the Connect
 * step on, so Cancel before that adds nothing.
 */
export function AddProviderWizard(props: AddProviderWizardProps) {
  const hostPlatform = useHostPlatform();
  const store = hostCredentialStore(hostPlatform);
  const [waiting, setWaiting] = useState(false);
  const [step, setStep] = useState<WizardStep>("provider");
  const [type, setType] = useState<ProviderCreateProviderType>(
    props.preset?.providerType ?? props.providerTypes[0] ?? "opencode",
  );
  const [choiceByType, setChoiceByType] = useState<Readonly<Record<string, string>>>({});
  const [name, setName] = useState(props.preset?.displayName ?? "");
  const [nameEdited, setNameEdited] = useState(props.preset !== undefined);
  // A card's own binary is the detected one unless it is a different path.
  const [binaryEdit, setBinaryEdit] = useState<string | undefined>(() =>
    props.preset === undefined ||
    props.preset.binaryPath === "" ||
    props.preset.binaryPath ===
      detectedBinaryPath(props.preset.providerType, props.instances, props.discoverySnapshot)
      ? undefined
      : props.preset.binaryPath,
  );
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [accent, setAccent] = useState<ClaudeAccountAccent | "">("");
  const [gatewayAddress, setGatewayAddress] = useState("");
  const [serverUrl, setServerUrl] = useState("");
  const [googleCloudProject, setGoogleCloudProject] = useState("");
  const [googleCloudLocation, setGoogleCloudLocation] = useState("");
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const knownIds = useRef<ReadonlySet<string>>(new Set());
  const [createdName, setCreatedName] = useState<string | undefined>(undefined);
  const credentialInput = useRef<HTMLInputElement>(null);
  const googleCloudProjectInput = useRef<HTMLInputElement>(null);
  const googleCloudLocationInput = useRef<HTMLInputElement>(null);
  const [googleCloudMissing, setGoogleCloudMissing] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const binaryInput = useRef<HTMLInputElement>(null);
  const latestMessage = useRef(props.message);
  latestMessage.current = props.message;

  const cards = useMemo(
    () =>
      wizardProviderCards({
        types: props.providerTypes,
        instances: props.instances,
        snapshot: props.discoverySnapshot,
        credentialManagementAvailable: props.credentialManagementAvailable,
      }),
    [
      props.providerTypes,
      props.instances,
      props.discoverySnapshot,
      props.credentialManagementAvailable,
    ],
  );
  const providerName = wizardProviderName(type);
  const choices = wizardSignInChoices(type, store);
  const choice = choices.find((candidate) => candidate.id === choiceByType[type]) ?? choices[0];
  const detected = detectedBinaryPath(type, props.instances, props.discoverySnapshot);
  const binary = binaryEdit ?? detected ?? "";
  const hasAccount = type === "claude" || type === "codex";
  const external = type === "opencode" && choice?.id === "external";
  const gateway = type === "claude" && choice?.id === "gateway";
  const agentPlatform = isAcpAgentKind(type) && choice?.id === "agent-platform";
  // A Claude profile may be added from a browser without its key or token;
  // the person then stores it on the host (Providers: Claude API-key
  // profiles on a headless host).
  const claudeKeyLater =
    type === "claude" && choice?.needsKey === true && !props.credentialManagementAvailable;
  const shownName = nameEdited ? name : suggestedProviderName(type, props.instances);
  const selectedCard = cards.find((card) => card.type === type);
  const stepIndex = WIZARD_STEPS.indexOf(step);

  const validate = (target: WizardStep): string | undefined => {
    if (target === "provider" && selectedCard?.unavailable !== undefined) {
      return selectedCard.unavailable;
    }
    if (target === "sign-in" && external && !Schema.is(OpenCodeServerUrl)(serverUrl.trim())) {
      return "Enter the server URL without a path or sign-in details. Use HTTPS unless the server is on this computer.";
    }
    if (target === "sign-in" && gateway) {
      if (gatewayAddress.trim() === "") return "Enter the gateway's address.";
      try {
        normalizeClaudeGatewayBaseUrl(gatewayAddress);
      } catch (refusal) {
        return refusal instanceof Error ? refusal.message : "Gateway address is not valid.";
      }
    }
    if (
      target === "sign-in" &&
      agentPlatform &&
      (googleCloudProject.trim() === "" || googleCloudLocation.trim() === "")
    ) {
      return "Enter the Google Cloud project and location.";
    }
    if (target === "sign-in" && choice?.needsKey === true && !claudeKeyLater) {
      if (!props.credentialManagementAvailable) {
        if (external) return "Use the Octant desktop app to store the server password.";
        return `${providerName} needs an API key, and this browser cannot store one. Choose another sign-in or add it in the Octant desktop app.`;
      }
      if (
        (isAcpAgentKind(type) || type === "claude" || external) &&
        (credentialInput.current?.value.trim() ?? "") === ""
      ) {
        return `${choice.keyLabel ?? choice.label} is required.`;
      }
    }
    return undefined;
  };

  const next = () => {
    const refusal = validate(step);
    const cloudMissing =
      step === "sign-in" &&
      agentPlatform &&
      (googleCloudProject.trim() === "" || googleCloudLocation.trim() === "");
    setGoogleCloudMissing(cloudMissing);
    if (cloudMissing) {
      // Move to the first empty field, which the scrolling sign-in step may
      // have below the fold, so the refusal names something the person sees.
      (googleCloudProject.trim() === ""
        ? googleCloudProjectInput.current
        : googleCloudLocationInput.current
      )?.focus();
    }
    if (refusal !== undefined) {
      setProblem(refusal);
      return;
    }
    setProblem(undefined);
    const following = WIZARD_STEPS[stepIndex + 1];
    if (following !== undefined) setStep(following);
  };

  const create = () => {
    const trimmedName = shownName.trim();
    if (trimmedName === "") {
      setProblem("Provider name is required.");
      nameInput.current?.focus();
      return;
    }
    if (!external && binary.trim() === "") {
      setAdvancedOpen(true);
      setBinaryEdit(binaryEdit ?? "");
      setProblem(
        type === "opencode"
          ? "Enter the OpenCode binary path under Advanced or install Octant’s copy under OpenCode in Providers and Models."
          : `${providerName} binary is required. Enter its path under Advanced.`,
      );
      return;
    }
    setProblem(undefined);
    knownIds.current = new Set(props.instances.map((instance) => String(instance.id)));
    const authentication = wizardAuthentication(type, choice?.id ?? "");
    let operation: Promise<boolean>;
    if (external) {
      operation = props.onCreate("opencode", trimmedName, "", undefined, {
        serverUrl: serverUrl.trim(),
        credential: transientCredential(credentialInput.current),
      });
    } else if (type === "opencode" || type === "pi" || type === "oh-my-pi") {
      operation = props.onCreate(type, trimmedName, binary);
    } else if (type === "codex") {
      operation = props.onCreate(type, trimmedName, binary, ...(accent === "" ? [] : [accent]));
    } else if (type === "claude") {
      const entered = transientCredential(credentialInput.current);
      const storesKey = choice?.needsKey === true;
      operation = props.onCreateClaude(
        trimmedName,
        claudeConfigurationFromFields({
          binaryPath: binary,
          authentication: authentication.claude ?? "subscription",
          gatewayBaseUrl: gatewayAddress,
          accent,
        }),
        storesKey ? entered : emptyTransientCredential(entered),
      );
    } else if (isAcpAgentKind(type)) {
      const entered = transientCredential(credentialInput.current);
      operation = props.onCreateAcpAgent(
        trimmedName,
        {
          kind: acpAgentConfigurationKind(type),
          binaryPath: binary,
          ...(authentication.acp === undefined ? {} : { authentication: authentication.acp }),
          ...(authentication.acp === "agent-platform"
            ? {
                googleCloud: {
                  project: googleCloudProject.trim(),
                  location: googleCloudLocation.trim(),
                },
              }
            : {}),
        },
        authentication.acp === "api-key" ? entered : emptyTransientCredential(entered),
      );
    } else {
      setProblem(`${providerName} is added from its own settings page.`);
      return;
    }
    setCreating(true);
    void operation
      .then((ok) => {
        if (!ok) {
          setProblem(
            latestMessage.current ?? "Octant could not add this provider. Nothing was changed.",
          );
          return;
        }
        if (credentialInput.current !== null) credentialInput.current.value = "";
        setCreatedName(trimmedName);
        setStep("connect");
      })
      .finally(() => setCreating(false));
  };

  // The new account is the one the list gained under the name just created.
  const created: ProviderInstance | undefined =
    createdName === undefined
      ? undefined
      : props.instances.find(
          (instance) =>
            !knownIds.current.has(String(instance.id)) && instance.displayName === createdName,
        );

  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current !== null) body.current.scrollTop = 0;
  }, [step]);
  const observed = created === undefined ? undefined : props.observedByInstance.get(created.id);
  const probing = created !== undefined && props.probingIds.has(created.id);
  const onCard = step === "provider";
  const afterCreate = step === "connect" || step === "done";
  return (
    <OctantDialog
      className="add-provider-wizard"
      label="Add provider account"
      labelledBy="add-provider-wizard-title"
      onClose={props.onClose}
      open
    >
      <header className="add-provider-wizard__head">
        <div className="add-provider-wizard__title">
          <h2 id="add-provider-wizard-title">Add provider account</h2>
          <span className="add-provider-wizard__hint" aria-live="polite">
            Step {stepIndex + 1} of {WIZARD_STEPS.length}
          </span>
        </div>
        <ol aria-label="Steps" className="add-provider-wizard__steps">
          {WIZARD_STEPS.map((candidate, index) => (
            <li
              aria-current={candidate === step ? "step" : undefined}
              data-state={index < stepIndex ? "done" : candidate === step ? "current" : "todo"}
              key={candidate}
            >
              <span aria-hidden="true">{index < stepIndex ? <Check size={12} /> : index + 1}</span>
              {WIZARD_STEP_LABELS[candidate]}
            </li>
          ))}
        </ol>
      </header>
      <div className="add-provider-wizard__body" ref={body}>
        <section hidden={!onCard}>
          <p className="add-provider-wizard__lead">Choose what to add an account for.</p>
          <OctantRadioGroup
            aria-label="Provider"
            className="add-provider-wizard__cards"
            onValueChange={(next) => {
              const card = cards.find((candidate) => candidate.type === next);
              if (card === undefined) return;
              // The key field outlives Back and Next, so a key typed for
              // one provider would otherwise be stored against the next
              // one chosen and handed to its runtime (review finding,
              // 2026-11-17).
              if (card.type !== type && credentialInput.current !== null) {
                credentialInput.current.value = "";
              }
              setType(card.type);
              setProblem(undefined);
            }}
            value={type}
          >
            {cards.map((card) => (
              <OctantRadioGroupItem
                aria-describedby={`wizard-card-${card.type}-detail`}
                className="add-provider-wizard__card"
                data-unavailable={card.unavailable === undefined ? undefined : "true"}
                key={card.type}
                value={card.type}
              >
                <ProviderGlyph driverKind={card.type} displayName={card.name} size={20} />
                <span className="add-provider-wizard__card-text">
                  <span className="add-provider-wizard__card-name">{card.name}</span>
                  <span
                    className="add-provider-wizard__card-detail"
                    id={`wizard-card-${card.type}-detail`}
                  >
                    {card.unavailable ??
                      `${card.description} ${card.found ? "Found on this computer." : "Not found on this computer yet."}`}
                  </span>
                </span>
              </OctantRadioGroupItem>
            ))}
          </OctantRadioGroup>
        </section>
        <section hidden={step !== "sign-in"}>
          {type === "opencode" ? null : (
            <p className="add-provider-wizard__lead">How should {providerName} sign in?</p>
          )}
          <OctantRadioGroup
            aria-label="Sign-in"
            className="add-provider-wizard__cards"
            data-methods={type === "opencode" ? "compact" : undefined}
            onValueChange={(next) => {
              const candidate = choices.find((item) => item.id === next);
              if (candidate === undefined) return;
              setChoiceByType((current) => ({ ...current, [type]: candidate.id }));
              // A secret typed for one sign-in is never kept for another:
              // an Anthropic API key must not be saved as a gateway's
              // token and sent to that gateway (review finding, 2026-11-18).
              if (candidate.id !== choice?.id && credentialInput.current !== null) {
                credentialInput.current.value = "";
              }
              setProblem(undefined);
            }}
            value={choice?.id ?? ""}
          >
            {choices.map((candidate) => (
              <OctantRadioGroupItem
                className="add-provider-wizard__card"
                key={candidate.id}
                value={candidate.id}
              >
                <span className="add-provider-wizard__card-text">
                  <span className="add-provider-wizard__card-name">
                    {type === "opencode" && choice?.id === candidate.id ? (
                      <Check aria-hidden="true" size={16} />
                    ) : null}
                    {candidate.label}
                  </span>
                  {type === "opencode" ? null : (
                    <span className="add-provider-wizard__card-detail">{candidate.detail}</span>
                  )}
                </span>
              </OctantRadioGroupItem>
            ))}
          </OctantRadioGroup>
          {type === "opencode" ? (
            <p className="add-provider-wizard__hint">{choice?.detail}</p>
          ) : null}
          {external ? (
            <label key="external-origin" className="add-provider-wizard__field">
              <span>OpenCode server URL</span>
              <OctantInput
                aria-label="OpenCode server URL"
                inputMode="url"
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://agent.example.com"
                value={serverUrl}
                onChange={(event) => {
                  setServerUrl(event.currentTarget.value);
                  setProblem(undefined);
                  if (credentialInput.current !== null) credentialInput.current.value = "";
                }}
              />
              <span className="add-provider-wizard__hint">
                Use HTTPS, or HTTP on this computer only.
              </span>
            </label>
          ) : null}
          {gateway ? (
            <div className="add-provider-wizard__field">
              <ClaudeGatewayAddressField
                id="add-provider-wizard-gateway-address"
                onChange={(value) => {
                  setGatewayAddress(value);
                  setProblem(undefined);
                }}
                value={gatewayAddress}
                {...(props.discoverySnapshot?.claudeHostGateway === undefined
                  ? {}
                  : { hostGateway: props.discoverySnapshot.claudeHostGateway })}
              />
            </div>
          ) : null}
          {agentPlatform ? (
            <>
              <label className="add-provider-wizard__field">
                <span>Google Cloud project</span>
                <OctantInput
                  aria-invalid={
                    googleCloudMissing && googleCloudProject.trim() === "" ? true : undefined
                  }
                  aria-label="Google Cloud project"
                  onChange={(event) => {
                    setGoogleCloudProject(event.currentTarget.value);
                    setProblem(undefined);
                  }}
                  ref={googleCloudProjectInput}
                  spellCheck={false}
                  value={googleCloudProject}
                />
              </label>
              <label className="add-provider-wizard__field">
                <span>Google Cloud location</span>
                <OctantInput
                  aria-invalid={
                    googleCloudMissing && googleCloudLocation.trim() === "" ? true : undefined
                  }
                  aria-label="Google Cloud location"
                  onChange={(event) => {
                    setGoogleCloudLocation(event.currentTarget.value);
                    setProblem(undefined);
                  }}
                  ref={googleCloudLocationInput}
                  placeholder="us-central1"
                  spellCheck={false}
                  value={googleCloudLocation}
                />
              </label>
            </>
          ) : null}
          {/* Mounted for every step so a typed key survives Back and Next; it
              is read from the field only when the account is created. */}
          <label
            key="provider-credential"
            className="add-provider-wizard__field"
            hidden={choice?.needsKey !== true}
          >
            <span>{choice?.keyLabel ?? choice?.label ?? "API key"}</span>
            <OctantInput
              aria-label={choice?.keyLabel ?? choice?.label ?? "API key"}
              autoComplete="new-password"
              onChange={() => setProblem(undefined)}
              disabled={!props.credentialManagementAvailable}
              ref={credentialInput}
              spellCheck={false}
              type="password"
            />
          </label>
          {external && props.credentialManagementAvailable ? (
            <p className="add-provider-wizard__hint">
              Octant signs in as <code>opencode</code> and saves the password in {store}.
            </p>
          ) : null}
          {claudeKeyLater ? (
            <p className="add-provider-wizard__hint">
              This browser cannot save keys, so the account is added without one. Then, on that
              computer, run <code>octant provider key set &quot;Profile name&quot;</code> with the
              account&apos;s exact name, or open the account in Octant desktop to add it, and check
              the connection.
            </p>
          ) : choice?.needsKey === true && !props.credentialManagementAvailable ? (
            <p className="add-provider-wizard__hint">
              {external
                ? "Use the Octant desktop app to store the server password."
                : "This browser cannot store API keys. Add the account in the Octant desktop app, or choose another sign-in."}
            </p>
          ) : null}
        </section>
        <section hidden={step !== "details"}>
          <label className="add-provider-wizard__field">
            <span>Provider name</span>
            <OctantInput
              aria-label="Provider name"
              onChange={(event) => {
                setName(event.currentTarget.value);
                setNameEdited(true);
              }}
              ref={nameInput}
              value={shownName}
            />
          </label>
          {hasAccount ? (
            <div className="add-provider-wizard__field">
              <span>Account accent</span>
              <ClaudeAccountAccentPicker
                id="add-provider-wizard-accent"
                label="Account accent"
                onChange={setAccent}
                value={accent}
              />
              <span className="add-provider-wizard__hint">
                Shown as a colour on this account in the model picker.
              </span>
            </div>
          ) : null}
          {external ? (
            <p className="add-provider-wizard__hint">Server · {serverUrl}</p>
          ) : (
            <>
              <OctantButton
                aria-expanded={advancedOpen}
                className="add-provider-wizard__advanced"
                onClick={() => setAdvancedOpen((open) => !open)}
                size="sm"
                type="button"
                variant="ghost"
              >
                Advanced
              </OctantButton>
              {advancedOpen ? (
                <div className="add-provider-wizard__advanced-body">
                  <div className="add-provider-wizard__field">
                    <span>{providerName} binary</span>
                    {binaryEdit === undefined && detected !== undefined ? (
                      <div className="add-provider-wizard__binary">
                        <code>{detected}</code>
                        <OctantButton
                          onClick={() => {
                            setBinaryEdit(detected);
                            queueMicrotask(() => binaryInput.current?.focus());
                          }}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Change…
                        </OctantButton>
                      </div>
                    ) : (
                      <OctantInput
                        aria-label={`${providerName} binary`}
                        onChange={(event) => setBinaryEdit(event.currentTarget.value)}
                        placeholder="/absolute/path/to/binary"
                        ref={binaryInput}
                        value={binary}
                      />
                    )}
                  </div>
                  {hasAccount ? (
                    <div className="add-provider-wizard__field">
                      <span>Account directory</span>
                      <OctantInput
                        aria-label="Account directory"
                        readOnly
                        value="Assigned by Octant when the account is added"
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </section>
        {step === "connect" ? (
          <WizardConnectStep
            signIn={
              created?.enabled &&
              signsInWithOwnCli(created) &&
              props.authentication !== undefined ? (
                <AccountSignIn
                  onWaitingChange={setWaiting}
                  disabled={props.busy || probing}
                  displayName={created.displayName}
                  instanceId={created.id}
                  onBegin={props.authentication.onBeginProviderAuthentication}
                  onComplete={props.authentication.onCompleteProviderAuthentication}
                  onSignedIn={() => void props.onProbe(created.id, { quiet: true })}
                  {...(props.authentication.onOpenExternalUrl === undefined
                    ? {}
                    : { onOpenExternalUrl: props.authentication.onOpenExternalUrl })}
                />
              ) : null
            }
            instance={created}
            observed={observed}
            probing={probing}
            providerName={providerName}
          />
        ) : null}
        {step === "done" ? (
          <WizardDoneStep instance={created} observed={observed} providerName={providerName} />
        ) : null}
      </div>
      <div aria-live="polite" className="add-provider-wizard__problem">
        {problem === undefined ? null : <OctantAlert tone="warning">{problem}</OctantAlert>}
        {step === "connect" && props.message !== undefined && props.authentication !== undefined ? (
          <p role="status">{props.message}</p>
        ) : null}
      </div>
      <footer className="add-provider-wizard__foot">
        {step === "done" ? null : (
          <OctantButton onClick={props.onClose} type="button" variant="outline">
            {afterCreate ? "Close" : "Cancel"}
          </OctantButton>
        )}
        <span className="add-provider-wizard__spacer" />
        {step === "provider" || afterCreate ? null : (
          <OctantButton
            disabled={creating}
            onClick={() => {
              setProblem(undefined);
              const previous = WIZARD_STEPS[stepIndex - 1];
              if (previous !== undefined) setStep(previous);
            }}
            type="button"
            variant="secondary"
          >
            Back
          </OctantButton>
        )}
        {step === "connect" && (probing || observed?.readiness !== "ready") ? (
          <>
            <OctantButton
              onClick={next}
              disabled={waiting || probing || !created}
              type="button"
              variant="ghost"
            >
              Skip for now
            </OctantButton>
            <OctantButton
              disabled={waiting || probing || !created}
              onClick={() => {
                if (created) void props.onProbe(created.id);
              }}
              type="button"
            >
              {probing ? "Checking…" : "Check connection"}
            </OctantButton>
          </>
        ) : step === "details" ? (
          <OctantButton disabled={props.busy || creating} onClick={create} type="button">
            {creating ? "Adding…" : `Add ${providerName}`}
          </OctantButton>
        ) : step === "done" ? (
          <OctantButton onClick={props.onClose} type="button">
            Finish
          </OctantButton>
        ) : (
          <OctantButton onClick={next} type="button">
            Next
          </OctantButton>
        )}
      </footer>
    </OctantDialog>
  );
}
