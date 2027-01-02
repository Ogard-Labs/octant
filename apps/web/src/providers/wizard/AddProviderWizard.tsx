import { Schema } from "effect";
import { OpenCodeServerUrl } from "@octant/contracts/providers";
import {
  ACP_AGENT_KINDS,
  acpAgentConfigurationKind,
  isAcpAgentKind,
  type ClaudeAccountAccent,
  type ProviderInstance,
} from "@octant/contracts";
import type { SubscriptionOAuthOffer } from "@octant/contracts/host-oauth";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { hostCredentialStore, useHostPlatform } from "../../platform";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantBadge } from "../../ui/base/OctantBadge";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantDialog } from "../../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../../ui/base/OctantDialogParts";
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
import { hasProviderLogo, ProviderGlyph } from "../ProviderGlyph";
import { emptyTransientCredential, transientCredential } from "../ProviderSettingsCredentials";
import type { ProviderSettingsViewProps } from "../ProviderSettingsView";
import { WizardConnectStep, WizardDoneStep } from "./WizardConnectSteps";
import {
  detectedBinaryPath,
  suggestedProviderName,
  WIZARD_STEPS,
  wizardAuthentication,
  wizardSteps,
  wizardProviderCards,
  wizardProviderName,
  wizardSignInChoices,
  type WizardProviderCard,
  type WizardStep,
} from "./addProviderWizardModel";
import {
  ENDPOINT_KINDS,
  ENDPOINT_PRESETS,
  type EndpointKind,
  type EndpointPreset,
} from "../../settings/harness/addEndpointSteps";
import { ENDPOINT_STEP_NAMES, type AddEndpointStep } from "../../settings/harness/AddEndpointFlow";
import { offeredSignIns, SIGN_IN_ENDPOINTS } from "../../settings/harness/AddModelEndpoint";
import { signInConsent } from "../ProviderOAuthSignIn";
import { SettingsDisclosure } from "../../settings/primitives";
import "../../ui/base/octant-form-dialog.css";
import "./add-provider-wizard.css";

/** Where an API provider's own steps begin: a named service, or a kind of endpoint by its address. */
export type EndpointStart = { readonly preset: EndpointPreset } | { readonly kind: EndpointKind };

/**
 * Octant Harness, offered beside the accounts on the first step, and where its
 * models come from: API providers and custom endpoints. An endpoint's own steps
 * (Connect, Models, Verify tools, Agents) run in this dialog, drawn by the host
 * that keeps the endpoint they add.
 */
export interface AddProviderEndpoints {
  /** A one-click sign-in (ChatGPT plan, OpenRouter): adds the endpoint and opens its page. */
  readonly onSignIn: (offer: SubscriptionOAuthOffer) => void;
  readonly renderFlow: (input: {
    readonly start: EndpointStart;
    readonly onStepChange: (step: AddEndpointStep) => void;
    readonly onBack: () => void;
    /** The dialog's fixed footer, where the flow draws each step's actions. */
    readonly actions: HTMLElement | null;
  }) => ReactNode;
  /** The flow has added its endpoint, so leaving keeps it: Cancel reads Close. */
  readonly added: boolean;
  /** Octant Harness is off, and adding an endpoint from here turns it on. */
  readonly turnsHarnessOn?: boolean;
}

type EndpointChoice =
  | { readonly id: string; readonly kind: "sign-in"; readonly offer: SubscriptionOAuthOffer }
  | { readonly id: string; readonly kind: "start"; readonly start: EndpointStart };

/**
 * Agent runtimes Octant drives: ACP agents, CLIs, the Agent SDK, and RPC
 * runtimes. The endpoints Octant calls over HTTP itself belong to Octant
 * Harness, and image profiles are added under Image generation.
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
    | "onBeginProviderAuthentication"
    | "onCompleteProviderAuthentication"
    | "onCancelProviderAuthentication"
    | "onOpenExternalUrl"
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
  /** Offers Octant Harness and its endpoints too, so one flow adds every kind. */
  readonly endpoints?: AddProviderEndpoints;
  /** Opened from Octant Harness's own page: the first step is where its models come from. */
  readonly startOn?: "endpoints";
};

type FirstStepView = "accounts" | "endpoints";

/** What Octant Harness is, on its card. */
const OCTANT_HARNESS_CARD_DETAIL =
  "Octant's own agent, on models you connect: OpenAI, OpenRouter, Azure, Bedrock, Ollama or any compatible address.";

/**
 * One guided way to add a provider account, for every agent runtime. The
 * dialog keeps one size through every step; the steps scroll inside it. The
 * account is created by the Details step's "Add" and exists from the Connect
 * step on, so Cancel before that adds nothing.
 */
export function AddProviderWizard(props: AddProviderWizardProps) {
  const hostPlatform = useHostPlatform();
  // An API provider or custom endpoint chosen on the first step, and, once
  // Next started its own steps, where they are.
  const [endpointChoice, setEndpointChoice] = useState<EndpointChoice>();
  const [endpointFlow, setEndpointFlow] = useState<EndpointStart>();
  const [endpointStep, setEndpointStep] = useState<AddEndpointStep>("connect");
  const [flowActions, setFlowActions] = useState<HTMLElement | null>(null);
  // The first step asks one thing at a time, which provider and then, for
  // Octant Harness, where its models come from: every kind at once was one
  // scroll of about thirty cards.
  const endpointsOnly = props.endpoints !== undefined && props.startOn === "endpoints";
  const [firstView, setFirstView] = useState<FirstStepView>(
    endpointsOnly ? "endpoints" : "accounts",
  );
  const [harnessPicked, setHarnessPicked] = useState(false);
  const firstSection = useRef<HTMLElement>(null);
  const showFirstView = (view: FirstStepView) => {
    setFirstView(view);
    setEndpointChoice(undefined);
    setProblem(undefined);
    // The button pressed waits for a new choice or leaves, so focus goes to
    // the question that took its place: to its answer, or to the first one.
    requestAnimationFrame(() => {
      const section = firstSection.current;
      const answer =
        section?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
        section?.querySelector<HTMLElement>('[role="radio"]');
      answer?.focus();
    });
  };
  const endpointChoices = useMemo<ReadonlyArray<EndpointChoice>>(
    () =>
      props.endpoints === undefined
        ? []
        : [
            ...offeredSignIns().map((offer): EndpointChoice => ({
              id: `sign-in:${offer.descriptor.descriptorId}`,
              kind: "sign-in",
              offer,
            })),
            ...ENDPOINT_PRESETS.map((preset): EndpointChoice => ({
              id: `preset:${preset.id}`,
              kind: "start",
              start: { preset },
            })),
            ...ENDPOINT_KINDS.map((entry): EndpointChoice => ({
              id: `kind:${entry.kind}`,
              kind: "start",
              start: { kind: entry.kind },
            })),
          ],
    [props.endpoints],
  );
  const store = hostCredentialStore(hostPlatform);
  const [waiting, setWaiting] = useState(false);
  // From a provider's own Add account the provider is chosen, so the steps
  // start on the one after it; Back still reaches the cards to change it.
  const [step, setStep] = useState<WizardStep>(() =>
    props.preset === undefined
      ? "provider"
      : (wizardSteps(props.preset.providerType, hostCredentialStore(hostPlatform))[1] ?? "sign-in"),
  );
  // Nothing is chosen when the dialog opens: a card chosen for the person
  // (the first found) read as a decision the dialog had made for them.
  const [picked, setPicked] = useState(props.preset !== undefined);
  const [type, setType] = useState<ProviderCreateProviderType>(
    props.preset?.providerType ?? props.providerTypes[0] ?? "opencode",
  );
  const [choiceByType, setChoiceByType] = useState<Readonly<Record<string, string>>>(() => {
    if (props.preset === undefined || !isAcpAgentKind(props.preset.providerType)) return {};
    const initialChoices = wizardSignInChoices(props.preset.providerType, store);
    const isolated = initialChoices.find(
      (candidate) => candidate.id === "isolated-google" || candidate.id === "isolated-account",
    );
    return isolated === undefined ? {} : { [props.preset.providerType]: isolated.id };
  });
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
  // Counts the times a missing binary opened Advanced, so each one opens it
  // anew: a person who folded it after the first is shown the field again.
  const [advancedReveals, setAdvancedReveals] = useState(0);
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
  // A provider with one way to sign in and nothing to enter for it has no
  // sign-in step: a single chosen card over an empty step said nothing the
  // next step cannot say in a line.
  const steps = wizardSteps(type, store);
  const stepIndex = steps.indexOf(step);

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
    if (step === "provider" && firstView === "accounts" && harnessPicked) {
      showFirstView("endpoints");
      return;
    }
    if (step === "provider" && firstView === "endpoints" && endpointChoice === undefined) {
      setProblem("Choose where its models come from.");
      return;
    }
    if (step === "provider" && endpointChoice !== undefined && props.endpoints !== undefined) {
      setProblem(undefined);
      if (endpointChoice.kind === "sign-in") {
        props.endpoints.onSignIn(endpointChoice.offer);
        return;
      }
      setEndpointStep("connect");
      setEndpointFlow(endpointChoice.start);
      return;
    }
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
    const following = steps[stepIndex + 1];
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
      setAdvancedReveals((count) => count + 1);
      setBinaryEdit(binaryEdit ?? "");
      setProblem(
        type === "opencode"
          ? "Enter the OpenCode program path under Advanced or install Octant’s copy under OpenCode in Providers and Models."
          : `${providerName} program is required. Enter its path under Advanced.`,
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
  }, [step, firstView]);
  const observed = created === undefined ? undefined : props.observedByInstance.get(created.id);
  const probing = created !== undefined && props.probingIds.has(created.id);
  const onCard = step === "provider" && endpointFlow === undefined;
  const afterCreate = step === "connect" || step === "done";
  // A provider card's Add account adds an account to a provider the person
  // already has, so it names that provider; everywhere else the dialog adds a
  // provider.
  const title = endpointsOnly
    ? "Add endpoint"
    : props.preset === undefined
      ? "Add provider"
      : `Add ${providerName} account`;
  // What the question on the first step has for an answer; Next waits for it
  // and says so at the footer's leading edge.
  const chosen =
    !onCard || (firstView === "accounts" ? picked || harnessPicked : endpointChoice !== undefined);
  const heldReason = chosen
    ? undefined
    : firstView === "accounts"
      ? "Choose a provider."
      : "Choose where its models come from.";
  // One strip for both sides, shown from the start: its five names are true
  // of an account's steps and of an endpoint's, so it never changes with the
  // side or the card chosen; each step's own heading names the side's work.
  const headerSteps: ReadonlyArray<{ readonly id: string; readonly label: string }> =
    ENDPOINT_STEP_NAMES.map((entry) => ({ id: entry.step, label: entry.name }));
  const currentIndex =
    endpointFlow === undefined
      ? WIZARD_STEPS.indexOf(step)
      : endpointStep === "done"
        ? headerSteps.length
        : headerSteps.findIndex((candidate) => candidate.id === endpointStep);
  const endpointAdded = endpointFlow !== undefined && props.endpoints?.added === true;
  const selectedSignIn =
    endpointChoice?.kind === "sign-in"
      ? SIGN_IN_ENDPOINTS[endpointChoice.offer.descriptor.descriptorId]
      : undefined;
  const chooseAccount = (next: string) => {
    const card = cards.find((candidate) => candidate.type === next);
    if (card === undefined) return;
    // The key field outlives Back and Next, so a key typed for
    // one provider would otherwise be stored against the next
    // one chosen and handed to its runtime (review finding,
    // 2026-11-17).
    if (card.type !== type && credentialInput.current !== null) {
      credentialInput.current.value = "";
    }
    setEndpointChoice(undefined);
    setHarnessPicked(false);
    setType(card.type);
    setPicked(true);
    setProblem(undefined);
  };
  const chooseHarness = () => {
    setPicked(false);
    setHarnessPicked(true);
    setProblem(undefined);
  };
  const chooseEndpoint = (id: string) => {
    const choice = endpointChoices.find((candidate) => candidate.id === id);
    if (choice === undefined) return;
    setEndpointChoice(choice);
    setProblem(undefined);
  };
  return (
    <OctantDialog
      className="octant-form-dialog add-provider-wizard"
      label={title}
      labelledBy="add-provider-wizard-title"
      onClose={props.onClose}
      open
    >
      <OctantDialogHeader title={title} titleId="add-provider-wizard-title" />
      {/* The strip shows where the person is; the count is said
            only to a screen reader, as the step changes. */}
      <span className="sr-only" aria-live="polite">
        {currentIndex >= headerSteps.length
          ? "Done"
          : `Step ${currentIndex + 1} of ${headerSteps.length}`}
      </span>
      <ol aria-label="Steps" className="add-provider-wizard__steps">
        {headerSteps.map((candidate, index) => (
          <li
            aria-current={index === currentIndex ? "step" : undefined}
            data-state={index < currentIndex ? "done" : index === currentIndex ? "current" : "todo"}
            key={candidate.id}
          >
            {index < currentIndex ? <Check aria-hidden="true" size={12} /> : null}
            {candidate.label}
          </li>
        ))}
      </ol>
      <div className="octant-form-dialog__body add-provider-wizard__body" ref={body}>
        {endpointFlow === undefined || props.endpoints === undefined
          ? null
          : props.endpoints.renderFlow({
              start: endpointFlow,
              onStepChange: setEndpointStep,
              onBack: () => setEndpointFlow(undefined),
              actions: flowActions,
            })}
        <section hidden={!onCard} ref={firstSection}>
          {firstView === "accounts" ? (
            <>
              <p className="add-provider-wizard__lead">
                {props.endpoints === undefined
                  ? "Choose what to add an account for."
                  : "Choose what runs the agent."}
              </p>
              <AccountChoiceGroups
                cards={cards}
                label={props.endpoints === undefined ? "Provider" : "Accounts"}
                onChoose={chooseAccount}
                value={picked ? type : ""}
                {...(props.endpoints === undefined
                  ? {}
                  : { harness: { chosen: harnessPicked, onChoose: chooseHarness } })}
              />
            </>
          ) : (
            <>
              <p className="add-provider-wizard__lead">
                Where do Octant Harness's models come from?
              </p>
              {props.endpoints?.turnsHarnessOn === true ? (
                <p className="add-provider-wizard__hint" id={TURNS_HARNESS_ON}>
                  Adding one turns Octant Harness on.
                </p>
              ) : null}
              <EndpointChoiceGroups
                choices={endpointChoices}
                describedBy={
                  props.endpoints?.turnsHarnessOn === true ? TURNS_HARNESS_ON : undefined
                }
                onChoose={chooseEndpoint}
                value={endpointChoice?.id ?? ""}
              />
            </>
          )}
        </section>
        <section hidden={step !== "sign-in" || endpointFlow !== undefined}>
          <p className="add-provider-wizard__lead">How should {providerName} sign in?</p>
          <OctantRadioGroup
            aria-label="Sign-in"
            className="octant-options"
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
                className="octant-option"
                key={candidate.id}
                value={candidate.id}
              >
                <span className="octant-option__text">
                  {candidate.label}
                  <span className="octant-option__detail">{candidate.detail}</span>
                </span>
              </OctantRadioGroupItem>
            ))}
          </OctantRadioGroup>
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
          <p className="add-provider-wizard__lead">Name the {providerName} account.</p>
          {steps.includes("sign-in") ? null : (
            <p className="add-provider-wizard__hint">{choice?.detail}</p>
          )}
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
                Shown as a color on this account in the model picker.
              </span>
            </div>
          ) : null}
          {external ? (
            <p className="add-provider-wizard__hint">Server · {serverUrl}</p>
          ) : (
            <>
              {/* The disclosure Connect's Advanced uses, chevron first on the
                  labels' edge. It opens by itself when the binary is missing. */}
              <SettingsDisclosure
                className="add-provider-wizard__advanced"
                defaultOpen={advancedReveals > 0}
                key={advancedReveals}
                title="Advanced"
                variant="inline"
              >
                <div className="add-provider-wizard__advanced-body">
                  <div className="add-provider-wizard__field">
                    <span>{providerName} program</span>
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
                        aria-label={`${providerName} program`}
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
              </SettingsDisclosure>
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
                  key={created.version}
                  onWaitingChange={setWaiting}
                  disabled={props.busy || probing}
                  instance={created}
                  onBegin={props.authentication.onBeginProviderAuthentication}
                  onCancel={props.authentication.onCancelProviderAuthentication}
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
      {/* One footer for every step and both sides: Cancel and Back in
          outline, grouped with the solid main action at the trailing edge. */}
      <OctantDialogFooter reason={heldReason} reasonId="add-provider-wizard-reason">
        {step === "done" || (endpointFlow !== undefined && endpointStep === "done") ? null : (
          <OctantButton onClick={props.onClose} type="button" variant="secondary">
            {afterCreate || endpointAdded ? "Close" : "Cancel"}
          </OctantButton>
        )}
        {/* An API provider's steps draw their own actions into the slot
            below, Back on Connect among them, since each acts on the
            endpoint it adds. */}
        {endpointFlow !== undefined || afterCreate ? null : step !== "provider" ? (
          <OctantButton
            disabled={creating}
            onClick={() => {
              setProblem(undefined);
              const previous = steps[stepIndex - 1];
              if (previous !== undefined) setStep(previous);
            }}
            type="button"
            variant="secondary"
          >
            Back
          </OctantButton>
        ) : firstView === "endpoints" && !endpointsOnly ? (
          <OctantButton onClick={() => showFirstView("accounts")} type="button" variant="secondary">
            Back
          </OctantButton>
        ) : null}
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
        ) : endpointFlow !== undefined ? null : (
          <OctantButton
            {...(heldReason === undefined
              ? {}
              : { "aria-describedby": "add-provider-wizard-reason" })}
            disabled={(props.busy && endpointChoice !== undefined) || !chosen}
            onClick={next}
            type="button"
          >
            {selectedSignIn?.action ?? "Next"}
          </OctantButton>
        )}
        <span className="add-provider-wizard__flow-actions" ref={setFlowActions} />
      </OctantDialogFooter>
    </OctantDialog>
  );
}

/**
 * The provider cards. Providers the host found come first under their own
 * heading and the rest wait under "More providers", so the list opens on what
 * can run here and the headings say what each card used to repeat; with none
 * found, or all of them, it is one list and each card says it. Octant Harness
 * is built in, so it is a group of its own over that fold. Being found
 * only orders the list: nothing is chosen for the person, and the fold opens
 * by itself only when the chosen card is in it.
 */
function AccountChoiceGroups(props: {
  readonly cards: ReadonlyArray<WizardProviderCard>;
  readonly label: string;
  readonly value: string;
  readonly onChoose: (type: string) => void;
  readonly harness?: { readonly chosen: boolean; readonly onChoose: () => void };
}) {
  const found = props.cards.filter((card) => card.found);
  const others = props.cards.filter((card) => !card.found);
  const card = (entry: WizardProviderCard, grouped: boolean) => (
    <OctantRadioGroupItem
      aria-describedby={`wizard-card-${entry.type}-detail`}
      className="octant-option"
      data-unavailable={entry.unavailable === undefined ? undefined : "true"}
      key={entry.type}
      value={entry.type}
    >
      <ProviderMark driverKind={entry.type} name={entry.name} />
      <span className="octant-option__text">
        {entry.name}
        <span className="octant-option__detail" id={`wizard-card-${entry.type}-detail`}>
          {entry.unavailable ??
            (grouped
              ? entry.description
              : `${entry.description} ${entry.found ? "Found on this computer." : "Not found on this computer yet."}`)}
        </span>
      </span>
    </OctantRadioGroupItem>
  );
  const group = (label: string, entries: ReadonlyArray<WizardProviderCard>, grouped: boolean) => (
    <OctantRadioGroup
      aria-label={label}
      className="octant-options"
      onValueChange={props.onChoose}
      value={entries.some((entry) => entry.type === props.value) ? props.value : ""}
    >
      {entries.map((entry) => card(entry, grouped))}
    </OctantRadioGroup>
  );
  const harness =
    props.harness === undefined ? null : (
      <>
        <h3 className="add-provider-wizard__group">Built into Octant</h3>
        <OctantRadioGroup
          aria-label="Built into Octant"
          className="octant-options"
          onValueChange={props.harness.onChoose}
          value={props.harness.chosen ? "octant-harness" : ""}
        >
          <OctantRadioGroupItem
            aria-describedby="wizard-card-octant-harness-detail"
            className="octant-option"
            value="octant-harness"
          >
            <ProviderMark driverKind="octant-harness" name="Octant Harness" />
            <span className="octant-option__text">
              <span className="add-provider-wizard__named">
                Octant Harness <OctantBadge variant="secondary">Experimental</OctantBadge>
              </span>
              <span className="octant-option__detail" id="wizard-card-octant-harness-detail">
                {OCTANT_HARNESS_CARD_DETAIL}
              </span>
            </span>
          </OctantRadioGroupItem>
        </OctantRadioGroup>
      </>
    );
  if (found.length === 0 || others.length === 0) {
    return (
      <>
        {group(props.label, props.cards, false)}
        {harness}
      </>
    );
  }
  return (
    <>
      <h3 className="add-provider-wizard__group">Found on this computer</h3>
      {group("Found on this computer", found, true)}
      {harness}
      <SettingsDisclosure
        className="add-provider-wizard__more"
        defaultOpen={others.some((entry) => entry.type === props.value)}
        title="More providers"
        variant="inline"
      >
        {group("More providers", others, true)}
      </SettingsDisclosure>
    </>
  );
}

/** The line that says what adding an endpoint does to Octant Harness's switch. */
const TURNS_HARNESS_ON = "add-provider-wizard-turns-harness-on";

/**
 * Where Octant Harness's models come from: API providers (a one-click sign-in
 * or a named service added with its key) and custom endpoints (any service by
 * its address).
 */
function EndpointChoiceGroups(props: {
  readonly choices: ReadonlyArray<EndpointChoice>;
  readonly value: string;
  readonly onChoose: (id: string) => void;
  /** What holds for every choice, read out with each group: the focus starts past its line. */
  readonly describedBy: string | undefined;
}) {
  const services = props.choices.filter(
    (choice) => choice.kind === "sign-in" || "preset" in choice.start,
  );
  const custom = props.choices.filter(
    (choice) => choice.kind === "start" && "kind" in choice.start,
  );
  const card = (choice: EndpointChoice) => {
    const text = endpointChoiceText(choice);
    const detailId = `wizard-card-${choice.id.replace(/[^a-z0-9-]/gi, "-")}-detail`;
    return (
      <OctantRadioGroupItem
        aria-describedby={detailId}
        className="octant-option"
        key={choice.id}
        value={choice.id}
      >
        <ProviderMark driverKind={text.glyph} name={text.name} />
        <span className="octant-option__text">
          {text.name}
          <span className="octant-option__detail" id={detailId}>
            {text.detail}
            {choice.kind === "sign-in" && props.value === choice.id
              ? ` ${signInConsent(choice.offer.termsSummary)}`
              : ""}
          </span>
        </span>
      </OctantRadioGroupItem>
    );
  };
  return (
    <>
      <h3 className="add-provider-wizard__group">API providers</h3>
      <OctantRadioGroup
        aria-describedby={props.describedBy}
        aria-label="API providers"
        className="octant-options"
        onValueChange={props.onChoose}
        value={services.some((choice) => choice.id === props.value) ? props.value : ""}
      >
        {services.map(card)}
      </OctantRadioGroup>
      <h3 className="add-provider-wizard__group">Custom endpoint</h3>
      <OctantRadioGroup
        aria-describedby={props.describedBy}
        aria-label="Custom endpoint"
        className="octant-options"
        onValueChange={props.onChoose}
        value={custom.some((choice) => choice.id === props.value) ? props.value : ""}
      >
        {custom.map(card)}
      </OctantRadioGroup>
    </>
  );
}

function endpointChoiceText(choice: EndpointChoice): {
  readonly name: string;
  readonly detail: string;
  readonly glyph: string;
} {
  if (choice.kind === "sign-in") {
    const presentation = SIGN_IN_ENDPOINTS[choice.offer.descriptor.descriptorId];
    return {
      name: presentation?.displayName ?? String(choice.offer.accountLabel),
      detail: presentation?.description ?? "",
      glyph: presentation?.glyph ?? "model-endpoint",
    };
  }
  if ("preset" in choice.start) {
    return {
      name: choice.start.preset.displayName,
      detail: choice.start.preset.detail,
      glyph: choice.start.preset.glyph,
    };
  }
  const kind = choice.start.kind;
  const entry = ENDPOINT_KINDS.find((candidate) => candidate.kind === kind);
  return { name: entry?.title ?? kind, detail: entry?.detail ?? "", glyph: kind };
}

/**
 * A choice's mark: the provider's logo or, where there is none, its two
 * letters, both in the name's ink and at one width.
 */
function ProviderMark(props: { readonly driverKind: string; readonly name: string }) {
  return (
    <span aria-hidden="true" className="add-provider-wizard__mark">
      <ProviderGlyph
        driverKind={props.driverKind}
        displayName={props.name}
        size={hasProviderLogo(props.driverKind) ? 16 : 20}
      />
    </span>
  );
}
