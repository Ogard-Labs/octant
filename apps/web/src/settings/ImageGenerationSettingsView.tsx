import "../styles/provider-settings.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import {
  IMAGE_GENERATION_MAX_CUSTOM_SOURCES,
  type ImageGenerationCustomSource,
  type ImageGenerationSettings,
  type ProviderInstanceId,
  type ProviderModelId,
  type SettingsSettingId,
} from "@octant/contracts";
import type { ProviderDriverKind, ProviderRegistrySnapshot } from "@octant/contracts/providers";
import type { ShellSettings } from "@octant/contracts/shell";
import {
  isImageProfileDriverKind,
  listEligibleImageProfiles,
  admitsListedOutsideImageDriver,
  listImageSourceEligibleInstances,
  resolveImageCustomSources,
} from "@octant/domain";
import { useId, useRef, useState, type ReactNode } from "react";
import type { ProviderController } from "../providers/useProviderController";
import { ProviderCreateForm } from "../providers/ProviderSettingsConfiguration";
import { ProviderSettingsList } from "../providers/ProviderSettingsList";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantField, OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SettingRow, SettingsEmptyRow, SettingsSection, useRevealedFocus } from "./primitives";
import { settingId } from "./registry";
import { SettingsFormDialog } from "./SettingsFormDialog";
import { OctantAlert } from "../ui/base/OctantAlert";

// Matches ImageGenerationCustomSource.label's Schema.maxLength(120): reject
// here so a too-long label never reaches the replace-settings command that
// would otherwise refuse the whole patch after the form already cleared.
const MAX_LABEL_LENGTH = 120;

export interface ImageGenerationSettingsViewProps {
  readonly settings: ImageGenerationSettings;
  readonly providerSnapshot?: ProviderRegistrySnapshot | undefined;
  readonly providerController?: ProviderController;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly onOpenModelEndpoints?: () => void;
  readonly focusedSetting?: SettingsSettingId | undefined;
}

function sourceKey(source: {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}): string {
  return `${String(source.providerInstanceId)}:${String(source.modelId)}`;
}

/**
 * Image generation settings section: any number of (provider, model) pairs on
 * an OpenAI-compatible instance that may also generate images. Unlike Voice's two named slots, this is a bounded
 * list — a person may register Recraft for one model and an Azure OpenAI
 * deployment for another, alongside any dedicated OpenAI Image or Gemini
 * Image profile.
 */
export function ImageGenerationSettingsView(props: ImageGenerationSettingsViewProps) {
  const instances = props.providerSnapshot?.instances ?? [];
  const eligible = listImageSourceEligibleInstances(instances);
  const eligibleIds = new Set(eligible.map((instance) => String(instance.id)));
  const hasImageProvider = instances.some(
    (instance) =>
      instance.enabled &&
      (eligibleIds.has(String(instance.id)) || isImageProfileDriverKind(instance.driverKind)),
  );
  const resolved = resolveImageCustomSources(props.settings.customSources, instances);
  const atLimit = props.settings.customSources.length >= IMAGE_GENERATION_MAX_CUSTOM_SOURCES;
  const limitId = useId();
  const [adding, setAdding] = useState(false);
  // A link to the custom sources lands on Add image source. With nothing to
  // add from yet there is no such button, so it lands on the list, whose
  // first line says what to do. One ref, held by whichever of the two is
  // drawn: with a ref for each, the first endpoint to arrive later moved the
  // focus a second time, away from whatever the person had gone on to.
  const landingRef = useRef<HTMLDivElement>(null);
  useRevealedFocus(landingRef, props.focusedSetting === settingId("custom-image-sources"));

  const apply = (customSources: ReadonlyArray<ImageGenerationCustomSource>) =>
    props.onSettingsChange({ imageGeneration: { ...props.settings, customSources } });
  const readyProfiles = listEligibleImageProfiles(
    instances,
    props.settings.customSources,
    admitsListedOutsideImageDriver(props.providerSnapshot?.outsideDrivers),
  );
  const firstReady = readyProfiles[0]?.displayName;

  const imageProviderSettings =
    props.providerController === undefined ? null : (
      <ImageProviderSettings controller={props.providerController} />
    );

  return (
    <section
      aria-label="Image generation"
      className="image-generation-settings"
      id="settings-image-generation"
    >
      {!hasImageProvider && props.settings.customSources.length === 0 ? (
        <>
          <OctantEmpty
            layout="line"
            action={
              props.onOpenModelEndpoints === undefined ? null : (
                <OctantButton onClick={props.onOpenModelEndpoints} size="sm" variant="secondary">
                  Open Model endpoints
                </OctantButton>
              )
            }
            detail="No image provider is on. Add a provider or custom endpoint below."
            title="No eligible provider yet"
            tone="page"
          />
          {imageProviderSettings}
        </>
      ) : (
        <>
          {hasImageProvider ? null : (
            <p className="settings-state settings-state--empty" role="status">
              No image provider is on. Add a provider or custom endpoint below.
            </p>
          )}
          {imageProviderSettings}
          <SettingsSection
            title="Custom image sources"
            description="Connect an OpenAI-compatible image API, such as Recraft, as a custom image source."
          >
            <div
              className="setgroup"
              data-setting-id="custom-image-sources"
              ref={eligible.length === 0 ? landingRef : null}
              tabIndex={-1}
            >
              {resolved.map((resolution, index) => {
                const source = props.settings.customSources[index];
                if (source === undefined) return null;
                return (
                  <SettingRow
                    description={
                      resolution.status === "ready"
                        ? `Runs ${resolution.instance.displayName} with ${String(resolution.modelId)}.`
                        : `Unavailable: ${resolution.reason}`
                    }
                    key={sourceKey(source)}
                    label={resolution.label}
                    scope="app"
                    settingId={`custom-image-source-${String(index)}`}
                  >
                    <OctantButton
                      aria-label={`Remove ${resolution.label}`}
                      onClick={() =>
                        apply(
                          props.settings.customSources.filter(
                            (candidate) => sourceKey(candidate) !== sourceKey(source),
                          ),
                        )
                      }
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Remove
                    </OctantButton>
                  </SettingRow>
                );
              })}
              {/* Add image source stands at the group's end, as Add image
                  provider and Add video provider do: a row named for it with
                  an "Add…" button was a fourth way to draw an add action. */}
              {resolved.length === 0 ? (
                <SettingsEmptyRow>
                  {eligible.length === 0
                    ? "Add an OpenAI-compatible custom endpoint above, then choose its model here."
                    : "No custom image source yet."}
                </SettingsEmptyRow>
              ) : null}
              {eligible.length === 0 ? null : (
                <div className="image-sources__foot" ref={landingRef} tabIndex={-1}>
                  {atLimit ? (
                    <span className="oct-row-detail" id={`${limitId}-reason`}>
                      Up to {IMAGE_GENERATION_MAX_CUSTOM_SOURCES} custom image sources are
                      supported. Remove one to add another.
                    </span>
                  ) : null}
                  <OctantButton
                    {...(atLimit ? { "aria-describedby": `${limitId}-reason` } : {})}
                    disabled={atLimit}
                    onClick={() => setAdding(true)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Add image source
                  </OctantButton>
                </div>
              )}
            </div>
            {eligible.length === 0 ? null : (
              <CustomImageSourceForm
                eligible={eligible}
                existing={props.settings.customSources}
                onAdd={(source) => {
                  setAdding(false);
                  apply([...props.settings.customSources, source]);
                }}
                onClose={() => setAdding(false)}
                open={adding}
              />
            )}
          </SettingsSection>
          {readyProfiles.length < 2 ? null : (
            <SettingsSection title="Used without asking">
              <div className="setgroup">
                <SettingRow
                  description="A thread at Full access, or outside Strict, whose Project keeps no choice makes images with this profile without asking."
                  more={`It uses this profile's default model. First ready profile is ${firstReady ?? "the first one listed"} now. With First ready profile, a thread outside Strict uses a ready profile the agent names before that one. A choice the Project keeps comes first, and reference images always ask. Under Strict below Full access the thread asks.`}
                  label="Image profile used without asking"
                  scope="host"
                  settingId="image-profile-full-access"
                >
                  <OctantSelectField
                    aria-label="Image profile used without asking"
                    className="settings-view__select window-no-drag"
                    onValueChange={(value) => {
                      const { defaultProfileInstanceId: _previous, ...rest } = props.settings;
                      props.onSettingsChange({
                        imageGeneration:
                          value === ""
                            ? rest
                            : {
                                ...rest,
                                defaultProfileInstanceId: value as ProviderInstanceId,
                              },
                      });
                    }}
                    options={[
                      { id: "", label: "First ready profile" },
                      ...readyProfiles.map((profile) => ({
                        id: String(profile.instanceId),
                        label: profile.displayName,
                      })),
                    ]}
                    value={
                      readyProfiles.some(
                        (profile) =>
                          String(profile.instanceId) ===
                          String(props.settings.defaultProfileInstanceId),
                      )
                        ? String(props.settings.defaultProfileInstanceId)
                        : ""
                    }
                  />
                </SettingRow>
              </div>
            </SettingsSection>
          )}
        </>
      )}
    </section>
  );
}

function ImageProviderSettings(props: { readonly controller: ProviderController }): ReactNode {
  return (
    <MediaProviderSettings
      controller={props.controller}
      createForm={<ImageProviderCreateForm controller={props.controller} />}
      heading="Image providers"
      includes={(driverKind) =>
        isImageProfileDriverKind(driverKind) || driverKind === "openai-compatible"
      }
      note="Connect, configure, and choose models for dedicated image APIs or custom endpoints."
    />
  );
}

/**
 * The provider list for one kind of media: the profiles it includes, with the
 * same connect, configure and model controls the provider list gives
 * everywhere. Image and video Settings each show their own.
 */
export function MediaProviderSettings(props: {
  readonly controller: ProviderController;
  readonly includes: (driverKind: ProviderDriverKind) => boolean;
  readonly heading: string;
  readonly note: string;
  readonly createForm: ReactNode;
}): ReactNode {
  const controller = props.controller;
  const imageInstances = controller.instances.filter((instance) =>
    props.includes(instance.driverKind),
  );
  return (
    <div className="provider-settings">
      <div aria-live="polite" className="provider-settings__message-slot">
        {controller.message === undefined ? null : (
          <OctantAlert className="provider-settings__alert" tone="warning">
            {controller.message}
          </OctantAlert>
        )}
      </div>
      <ProviderSettingsList
        busy={controller.busy}
        createForm={props.createForm}
        credentialManagementAvailable={controller.credentialManagementAvailable}
        defaults={controller.defaults}
        discoverySnapshot={undefined}
        heading={props.heading}
        instances={imageInstances}
        note={props.note}
        observedByInstance={controller.observedByInstance}
        onAgentEligibleModelsChange={controller.updateAgentEligibleModels}
        onBeginProviderAuthentication={controller.beginProviderAuthentication}
        onChangeAnthropicCompatibleConfiguration={controller.changeAnthropicCompatibleConfiguration}
        onChangeAzureFoundryConfiguration={controller.changeAzureFoundryConfiguration}
        onChangeBflImageConfiguration={controller.changeBflImageConfiguration}
        onChangeBinary={controller.changeBinary}
        onChangeClaudeConfiguration={controller.changeClaudeConfiguration}
        onChangeCodexConfiguration={controller.changeCodexConfiguration}
        onChangeAcpAgentConfiguration={controller.changeAcpAgentConfiguration}
        onChangeGeminiImageConfiguration={controller.changeGeminiImageConfiguration}
        onChangeVideoConfiguration={controller.changeVideoConfiguration}
        onChangeIdeogramImageConfiguration={controller.changeIdeogramImageConfiguration}
        onChangeOhMyPiConfiguration={controller.changeOhMyPiConfiguration}
        onChangeOllamaConfiguration={controller.changeOllamaConfiguration}
        onChangeOutsideImageConfiguration={controller.changeOutsideImageConfiguration}
        onChangeOutsideVideoConfiguration={controller.changeOutsideVideoConfiguration}
        {...(controller.snapshot?.outsideDrivers === undefined
          ? {}
          : { outsideDrivers: controller.snapshot.outsideDrivers })}
        onChangeOpenAiCompatibleConfiguration={controller.changeOpenAiCompatibleConfiguration}
        onChangeOpenAiImageConfiguration={controller.changeOpenAiImageConfiguration}
        onChangePiConfiguration={controller.changePiConfiguration}
        onClearProviderCredential={controller.clearProviderCredential}
        onCompleteProviderAuthentication={controller.completeProviderAuthentication}
        onHiddenModelsChange={controller.updateHiddenModels}
        onProbe={controller.probe}
        onProviderCredentialStatus={controller.providerCredentialStatus}
        onProviderOrderChange={controller.updateProviderOrder}
        onRemove={controller.remove}
        onRename={controller.rename}
        onSetEnabled={controller.setEnabled}
        onDataTagsChange={controller.setDataTags}
        onModelDataTagsChange={controller.setModelDataTags}
        onVerifyModelTools={controller.verifyModelTools}
        presentationObservedByInstance={controller.presentationObservedByInstance}
        probingIds={controller.probingIds}
        showAgentEligibleModels={false}
        showReorder={false}
        status={controller.status}
      />
    </div>
  );
}

function ImageProviderCreateForm(props: { readonly controller: ProviderController }): ReactNode {
  const controller = props.controller;
  return (
    <ProviderCreateForm
      allowedProviderTypes={[
        "openai-image",
        "gemini-native-image",
        "bfl-image",
        "ideogram-image",
        "openai-compatible",
      ]}
      busy={controller.busy}
      credentialManagementAvailable={controller.credentialManagementAvailable}
      heading="Connect an image provider"
      hint="Use an OpenAI, Gemini, Black Forest Labs, or Ideogram image API. Keys stay in this computer's secure store."
      initialProviderType="openai-image"
      onCreate={controller.create}
      onCreateAnthropicCompatible={controller.createAnthropicCompatible}
      onCreateAzureFoundry={controller.createAzureFoundry}
      onCreateBflImage={controller.createBflImage}
      onCreateAcpAgent={controller.createAcpAgent}
      onCreateClaude={controller.createClaude}
      onCreateGeminiImage={controller.createGeminiImage}
      onCreateVideo={controller.createVideo}
      onCreateIdeogramImage={controller.createIdeogramImage}
      onCreateOllama={controller.createOllama}
      onCreateOpenAiCompatible={controller.createOpenAiCompatible}
      onCreateOpenAiImage={controller.createOpenAiImage}
      triggerLabel="Add image provider"
    />
  );
}

function CustomImageSourceForm(props: {
  readonly eligible: ReadonlyArray<ProviderRegistrySnapshot["instances"][number]>;
  readonly existing: ReadonlyArray<ImageGenerationCustomSource>;
  readonly onAdd: (source: ImageGenerationCustomSource) => void;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const fieldId = useId();
  // A wrong or missing value is said under its own field, which is marked
  // invalid until it changes.
  const [problem, setProblem] = useState<
    { readonly field: "label" | "provider" | "model"; readonly text: string } | undefined
  >(undefined);
  const invalid = (field: "label" | "model") =>
    problem?.field === field
      ? { "aria-describedby": `${fieldId}-${field}-error`, "aria-invalid": true as const }
      : {};
  const fieldError = (field: "label" | "provider" | "model") =>
    problem?.field === field ? (
      <OctantFieldError id={`${fieldId}-${field}-error`}>{problem.text}</OctantFieldError>
    ) : null;
  const options = props.eligible.map((instance) => ({
    id: String(instance.id),
    label: instance.displayName,
  }));
  const canAdd = options.length > 0;
  const [label, setLabel] = useState("");
  const [providerInstanceId, setProviderInstanceId] = useState(options[0]?.id ?? "");
  const [modelId, setModelId] = useState("");
  const resolvedProviderId = options.some((option) => option.id === providerInstanceId)
    ? providerInstanceId
    : (options[0]?.id ?? "");

  return (
    <SettingsFormDialog
      description="An OpenAI-compatible image API, such as Recraft, and the model to use on it. Saved profiles in Image generator choose defaults for a generation, such as the model, size, and quality."
      onClose={() => {
        setProblem(undefined);
        props.onClose();
      }}
      open={props.open}
      reason="Add an OpenAI-compatible custom endpoint first."
      submitDisabled={!canAdd}
      submitLabel="Add image source"
      title="Add image source"
      onSubmit={() => {
        const trimmedLabel = label.trim();
        const trimmedProviderId = resolvedProviderId.trim();
        const trimmedModelId = modelId.trim();
        if (trimmedLabel.length === 0) {
          setProblem({ field: "label", text: "Enter a label." });
          return;
        }
        if (trimmedLabel.length > MAX_LABEL_LENGTH) {
          setProblem({
            field: "label",
            text: `The label must be ${MAX_LABEL_LENGTH} characters or fewer.`,
          });
          return;
        }
        if (trimmedProviderId.length === 0) {
          setProblem({ field: "provider", text: "Choose a provider." });
          return;
        }
        if (trimmedModelId.length === 0) {
          setProblem({ field: "model", text: "Enter a model ID." });
          return;
        }
        const isDuplicate = props.existing.some(
          (source) =>
            String(source.providerInstanceId) === trimmedProviderId &&
            String(source.modelId) === trimmedModelId,
        );
        if (isDuplicate) {
          setProblem({
            field: "model",
            text: "This provider and model is already a custom image source.",
          });
          return;
        }
        setProblem(undefined);
        props.onAdd({
          providerInstanceId: trimmedProviderId as ProviderInstanceId,
          modelId: trimmedModelId as ProviderModelId,
          label: trimmedLabel,
        });
        setLabel("");
        setModelId("");
      }}
    >
      <OctantField>
        <OctantFieldLabel htmlFor={`${fieldId}-label`}>Label</OctantFieldLabel>
        <OctantInput
          aria-label="Image source label"
          {...invalid("label")}
          className="window-no-drag"
          id={`${fieldId}-label`}
          maxLength={MAX_LABEL_LENGTH}
          name="label"
          onChange={(event) => {
            setLabel(event.currentTarget.value);
            if (problem?.field === "label") setProblem(undefined);
          }}
          placeholder="Recraft"
          spellCheck={false}
          value={label}
        />
        {fieldError("label")}
      </OctantField>
      <OctantField>
        <OctantFieldLabel htmlFor={`${fieldId}-provider`}>Provider</OctantFieldLabel>
        <OctantSelectField
          aria-label="Image source provider"
          {...(problem?.field === "provider"
            ? { "aria-describedby": `${fieldId}-provider-error` }
            : {})}
          className="settings-view__select window-no-drag"
          disabled={!canAdd}
          id={`${fieldId}-provider`}
          name="providerInstanceId"
          onValueChange={(value) => {
            setProviderInstanceId(value);
            if (problem?.field !== "label") setProblem(undefined);
          }}
          options={canAdd ? options : [{ id: "", label: "No eligible provider" }]}
          value={resolvedProviderId}
        />
        {fieldError("provider")}
      </OctantField>
      <OctantField>
        <OctantFieldLabel htmlFor={`${fieldId}-model`}>Model</OctantFieldLabel>
        <OctantInput
          aria-label="Image source model"
          {...invalid("model")}
          className="window-no-drag"
          id={`${fieldId}-model`}
          name="modelId"
          onChange={(event) => {
            setModelId(event.currentTarget.value);
            if (problem?.field === "model") setProblem(undefined);
          }}
          placeholder="Any model ID the endpoint accepts"
          spellCheck={false}
          value={modelId}
        />
        {fieldError("model")}
      </OctantField>
    </SettingsFormDialog>
  );
}
