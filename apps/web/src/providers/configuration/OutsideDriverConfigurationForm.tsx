import {
  OutsideHarnessEndpointProviderConfiguration,
  OutsideImageProviderConfiguration,
  OutsideVideoProviderConfiguration,
  type OutsideProviderDriverListing,
  type ProviderInstance,
} from "@octant/contracts";
import { normalizeOpenAiCompatibleBaseUrl } from "@octant/domain";
import { Schema } from "effect";
import { useCallback, useEffect, useRef, useState } from "react";
import { hostCredentialStore, useHostPlatform } from "../../platform";
import { OctantAlert } from "../../ui/base/OctantAlert";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantCheckbox } from "../../ui/base/OctantCheckbox";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantSelectField } from "../../ui/base/OctantSelect";
import { OctantTextarea } from "../../ui/base/OctantTextarea";
import { SettingRow } from "../../settings/primitives";
import { transientCredential } from "../ProviderSettingsCredentials";
import type { ProviderSettingsViewProps } from "../ProviderSettingsView";

type KeyChoice = "none" | "bearer" | "header";

const decodeHarnessConfiguration = Schema.decodeUnknownResult(
  OutsideHarnessEndpointProviderConfiguration,
);
const decodeImageConfiguration = Schema.decodeUnknownResult(OutsideImageProviderConfiguration);
const decodeVideoConfiguration = Schema.decodeUnknownResult(OutsideVideoProviderConfiguration);

type OutsideHarnessInstance = Extract<ProviderInstance, { driverKind: "outside-harness-endpoint" }>;
type OutsideImageInstance = Extract<ProviderInstance, { driverKind: "outside-image" }>;
type OutsideVideoInstance = Extract<ProviderInstance, { driverKind: "outside-video" }>;
type OutsideInstance = OutsideHarnessInstance | OutsideImageInstance | OutsideVideoInstance;
type OutsideConfiguration =
  | OutsideHarnessEndpointProviderConfiguration
  | OutsideImageProviderConfiguration
  | OutsideVideoProviderConfiguration;

interface OutsideDriverFormCoreProps {
  readonly instance: OutsideInstance;
  readonly listing?: OutsideProviderDriverListing | undefined;
  readonly disabled: boolean;
  readonly credentialManagementAvailable: boolean;
  readonly onChange: (
    instanceId: ProviderInstance["id"],
    configuration: OutsideConfiguration,
    credential: ReturnType<typeof transientCredential>,
  ) => Promise<boolean>;
}

function savedKeyChoice(instance: OutsideInstance): KeyChoice {
  const key = instance.configuration.key;
  if (key === undefined) return "none";
  return key.header === "authorization" && key.scheme === "Bearer" ? "bearer" : "header";
}

function savedKeyHeader(instance: OutsideInstance): string {
  const key = instance.configuration.key;
  return key !== undefined && savedKeyChoice(instance) === "header" ? key.header : "x-api-key";
}

function sameAddress(left: string, right: string): boolean {
  try {
    return normalizeOpenAiCompatibleBaseUrl(left) === normalizeOpenAiCompatibleBaseUrl(right);
  } catch {
    return false;
  }
}

function perImagePrice(usdMicros: number | undefined): string {
  if (usdMicros === undefined) return "No published price";
  const dollars = usdMicros / 1_000_000;
  return `$${dollars.toFixed(dollars < 0.01 ? 4 : 2)} per image`;
}

interface MediaModelOption {
  readonly id: string;
  readonly label: string;
  readonly price?: string;
}

function mediaModelOptionsFor(
  instance: OutsideImageInstance | OutsideVideoInstance,
  listing: OutsideProviderDriverListing | undefined,
): ReadonlyArray<MediaModelOption> {
  const declared: Array<MediaModelOption> =
    instance.driverKind === "outside-image" && listing?.imageGeneration !== undefined
      ? listing.imageGeneration.models.map((model) => ({
          id: String(model.modelId),
          label: String(model.modelId),
          price: perImagePrice(model.usdMicrosPerImage),
        }))
      : instance.driverKind === "outside-video" && listing?.videoGeneration !== undefined
        ? listing.videoGeneration.models.map((model) => ({
            id: String(model.modelId),
            label: model.displayName,
            price: model.publishesPrice ? "Price shown on each card" : "No published price",
          }))
        : [];
  const seen = new Set(declared.map((model) => model.id));
  for (const savedId of instance.configuration.modelAllowlist) {
    const id = String(savedId);
    if (!seen.has(id)) {
      seen.add(id);
      declared.push({ id, label: id });
    }
  }
  return declared;
}

/**
 * Changes where an outside driver provider sends its requests, how its key is
 * sent, and which models it lists. The driver itself is not editable here: a
 * different driver is a new provider. The host stops the driver and forgets
 * the saved key when the address changes, so the form asks for the key again
 * then; the host's own refusals (an active session, an address it won't use)
 * appear in the Settings message.
 */
export function OutsideDriverConfigurationForm(props: {
  readonly instance: OutsideHarnessInstance;
  readonly disabled: boolean;
  readonly credentialManagementAvailable: boolean;
  readonly onChange: NonNullable<
    ProviderSettingsViewProps["onChangeOutsideHarnessEndpointConfiguration"]
  >;
}) {
  return (
    <OutsideDriverFormCore
      credentialManagementAvailable={props.credentialManagementAvailable}
      disabled={props.disabled}
      instance={props.instance}
      onChange={(instanceId, configuration, credential) => {
        if (configuration.kind !== "outside-harness-endpoint") return Promise.resolve(false);
        return props.onChange(instanceId, configuration, credential);
      }}
    />
  );
}

export function OutsideImageDriverConfigurationForm(props: {
  readonly instance: OutsideImageInstance;
  readonly listing?: OutsideProviderDriverListing | undefined;
  readonly disabled: boolean;
  readonly credentialManagementAvailable: boolean;
  readonly onChange: NonNullable<ProviderSettingsViewProps["onChangeOutsideImageConfiguration"]>;
}) {
  return (
    <OutsideDriverFormCore
      credentialManagementAvailable={props.credentialManagementAvailable}
      disabled={props.disabled}
      instance={props.instance}
      listing={props.listing}
      onChange={(instanceId, configuration, credential) => {
        if (configuration.kind !== "outside-image") return Promise.resolve(false);
        return props.onChange(instanceId, configuration, credential);
      }}
    />
  );
}

export function OutsideVideoDriverConfigurationForm(props: {
  readonly instance: OutsideVideoInstance;
  readonly listing?: OutsideProviderDriverListing | undefined;
  readonly disabled: boolean;
  readonly credentialManagementAvailable: boolean;
  readonly onChange: NonNullable<ProviderSettingsViewProps["onChangeOutsideVideoConfiguration"]>;
}) {
  return (
    <OutsideDriverFormCore
      credentialManagementAvailable={props.credentialManagementAvailable}
      disabled={props.disabled}
      instance={props.instance}
      listing={props.listing}
      onChange={(instanceId, configuration, credential) => {
        if (configuration.kind !== "outside-video") return Promise.resolve(false);
        return props.onChange(instanceId, configuration, credential);
      }}
    />
  );
}

function OutsideDriverFormCore(props: OutsideDriverFormCoreProps) {
  const saved = props.instance.configuration;
  const hostPlatform = useHostPlatform();
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState(saved.baseUrl);
  const [keyChoice, setKeyChoice] = useState<KeyChoice>(savedKeyChoice(props.instance));
  const [header, setHeader] = useState(savedKeyHeader(props.instance));
  const [models, setModels] = useState(
    props.instance.driverKind === "outside-harness-endpoint"
      ? props.instance.configuration.modelIds.join(", ")
      : "",
  );
  const [chosenModels, setChosenModels] = useState<ReadonlyArray<string>>(
    props.instance.driverKind === "outside-harness-endpoint"
      ? []
      : props.instance.configuration.modelAllowlist.map((model) => String(model)),
  );
  const [defaultModel, setDefaultModel] = useState<string>(
    props.instance.driverKind === "outside-harness-endpoint"
      ? ""
      : String(props.instance.configuration.defaultModel),
  );
  const [problem, setProblem] = useState<string>();
  const credentialInput = useRef<HTMLInputElement>(null);
  const id = `provider-${props.instance.id}-outside`;
  const name = props.instance.displayName;

  const resetFromSaved = useCallback(() => {
    setAddress(props.instance.configuration.baseUrl);
    setKeyChoice(savedKeyChoice(props.instance));
    setHeader(savedKeyHeader(props.instance));
    if (props.instance.driverKind === "outside-harness-endpoint") {
      setModels(props.instance.configuration.modelIds.join(", "));
      setChosenModels([]);
      setDefaultModel("");
    } else {
      setModels("");
      setChosenModels(props.instance.configuration.modelAllowlist.map((model) => String(model)));
      setDefaultModel(String(props.instance.configuration.defaultModel));
    }
    if (credentialInput.current !== null) credentialInput.current.value = "";
    setProblem(undefined);
  }, [props.instance]);

  useEffect(() => {
    if (!open) resetFromSaved();
  }, [open, resetFromSaved]);

  const close = () => {
    setOpen(false);
    resetFromSaved();
  };

  if (!open) {
    return (
      <div className="provider-card__edit-actions">
        <OctantButton
          aria-label={`Edit connection for ${name}`}
          disabled={props.disabled}
          onClick={() => {
            resetFromSaved();
            setOpen(true);
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          Edit
        </OctantButton>
      </div>
    );
  }

  const addressChanged = !sameAddress(address.trim(), saved.baseUrl);
  const mediaOptions =
    props.instance.driverKind === "outside-harness-endpoint"
      ? undefined
      : mediaModelOptionsFor(props.instance, props.listing);
  const effectiveDefaultModel = chosenModels.includes(defaultModel)
    ? defaultModel
    : (chosenModels[0] ?? "");

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const key =
      keyChoice === "none"
        ? undefined
        : keyChoice === "bearer"
          ? { header: "authorization", scheme: "Bearer" as const }
          : {
              header: header.trim().toLowerCase(),
              ...(saved.key?.header === header.trim().toLowerCase() && saved.key.scheme
                ? { scheme: saved.key.scheme }
                : {}),
            };
    const common = {
      driver: saved.driver,
      baseUrl: address.trim(),
      ...(key === undefined ? {} : { key }),
    };

    const entered = credentialInput.current?.value ?? "";
    const forgotten = key !== undefined && (addressChanged || saved.key === undefined);
    const checkKey = (): boolean => {
      if (forgotten && entered.length === 0 && props.credentialManagementAvailable) {
        setProblem(
          addressChanged
            ? "The address changed, so Octant forgets the saved key. Enter the key again."
            : "Enter the key this provider now sends.",
        );
        return false;
      }
      return true;
    };

    if (props.instance.driverKind === "outside-harness-endpoint") {
      const decoded = decodeHarnessConfiguration({
        kind: "outside-harness-endpoint",
        ...common,
        modelIds: [
          ...new Set(
            models
              .split(/[\s,]+/)
              .map((value) => value.trim())
              .filter((value) => value.length > 0),
          ),
        ],
      });
      if (decoded._tag === "Failure") {
        setProblem(
          "Give it an address, at least one model ID, and a key header other than proxy-authorization, cookie, or host.",
        );
        return;
      }
      if (!checkKey()) return;
      setProblem(undefined);
      const credential = transientCredential(credentialInput.current);
      void props
        .onChange(
          props.instance.id,
          decoded.success,
          key === undefined ? { value: "", clear: credential.clear } : credential,
        )
        .then((updated) => {
          if (updated) close();
        });
      return;
    }

    if (props.instance.driverKind === "outside-image") {
      const decoded = decodeImageConfiguration({
        kind: "outside-image",
        ...common,
        modelAllowlist: chosenModels,
        defaultModel: effectiveDefaultModel,
      });
      if (decoded._tag === "Failure") {
        setProblem(
          "Give it an address, at least one model, and a key header other than proxy-authorization, cookie, or host.",
        );
        return;
      }
      if (!checkKey()) return;
      setProblem(undefined);
      const credential = transientCredential(credentialInput.current);
      void props
        .onChange(
          props.instance.id,
          decoded.success,
          key === undefined ? { value: "", clear: credential.clear } : credential,
        )
        .then((updated) => {
          if (updated) close();
        });
      return;
    }

    const decoded = decodeVideoConfiguration({
      kind: "outside-video",
      ...common,
      modelAllowlist: chosenModels,
      defaultModel: effectiveDefaultModel,
    });
    if (decoded._tag === "Failure") {
      setProblem(
        "Give it an address, at least one model, and a key header other than proxy-authorization, cookie, or host.",
      );
      return;
    }
    if (!checkKey()) return;
    setProblem(undefined);
    const credential = transientCredential(credentialInput.current);
    void props
      .onChange(
        props.instance.id,
        decoded.success,
        key === undefined ? { value: "", clear: credential.clear } : credential,
      )
      .then((updated) => {
        if (updated) close();
      });
  };

  return (
    <form
      aria-label={`Edit connection for ${name}`}
      className="provider-card__edit"
      noValidate
      onSubmit={submit}
    >
      <SettingRow
        htmlFor={`${id}-address`}
        description="HTTPS, or HTTP on this computer; Octant sends the driver's requests only here."
        label="Address"
        scope="host"
        settingId={`provider-${props.instance.id}-base-url`}
      >
        <OctantInput
          aria-label={`Address for ${name}`}
          className="settings-view__text-input"
          id={`${id}-address`}
          inputMode="url"
          onChange={(event) => setAddress(event.currentTarget.value)}
          spellCheck={false}
          value={address}
        />
      </SettingRow>
      <SettingRow
        htmlFor={`${id}-key-choice`}
        label="How the key is sent"
        scope="host"
        settingId={`provider-${props.instance.id}-authentication`}
      >
        <OctantSelectField
          aria-label={`How the key is sent for ${name}`}
          className="settings-view__select"
          id={`${id}-key-choice`}
          onValueChange={(value) =>
            setKeyChoice(value === "none" ? "none" : value === "header" ? "header" : "bearer")
          }
          options={[
            { id: "bearer", label: "Bearer token" },
            { id: "header", label: "A header of its own" },
            { id: "none", label: "No key (this computer only)" },
          ]}
          value={keyChoice}
        />
      </SettingRow>
      {keyChoice === "header" ? (
        <SettingRow
          htmlFor={`${id}-header`}
          label="Key header"
          scope="host"
          settingId={`provider-${props.instance.id}-key-header`}
        >
          <OctantInput
            aria-label={`Key header for ${name}`}
            className="settings-view__text-input"
            id={`${id}-header`}
            onChange={(event) => setHeader(event.currentTarget.value)}
            spellCheck={false}
            value={header}
          />
        </SettingRow>
      ) : null}
      {keyChoice === "none" ? null : props.credentialManagementAvailable ? (
        <SettingRow
          htmlFor={`${id}-key`}
          description={
            addressChanged
              ? `Required: a new address means the saved key is forgotten; the new one is saved in ${hostCredentialStore(hostPlatform)}.`
              : "Leave empty to keep the saved key."
          }
          label="API key"
          scope="host"
          settingId={`provider-${props.instance.id}-api-key`}
        >
          <OctantInput
            aria-label={`API key for ${name}`}
            autoComplete="new-password"
            className="settings-view__text-input"
            id={`${id}-key`}
            ref={credentialInput}
            spellCheck={false}
            type="password"
          />
        </SettingRow>
      ) : (
        <p className="endpoint-flow__note">
          This browser can&apos;t store keys. Save the change here, then add the key in the Octant
          desktop app.
        </p>
      )}
      {mediaOptions === undefined ? (
        <SettingRow
          htmlFor={`${id}-models`}
          description="Separated by commas or spaces; Octant offers only the ones the driver also reports."
          label="Model IDs"
          scope="host"
          settingId={`provider-${props.instance.id}-manual-model-ids`}
        >
          <OctantTextarea
            aria-label={`Model IDs for ${name}`}
            className="settings-view__text-input"
            id={`${id}-models`}
            onChange={(event) => setModels(event.currentTarget.value)}
            rows={2}
            spellCheck={false}
            value={models}
          />
        </SettingRow>
      ) : (
        <>
          <SettingRow
            description="Choose among the models this driver's package declares."
            label="Models"
            scope="host"
            settingId={`provider-${props.instance.id}-media-models`}
          >
            <fieldset className="endpoint-flow__field">
              <legend className="sr-only">Models for {name}</legend>
              {mediaOptions.map((model) => (
                <label className="endpoint-flow__check" key={model.id}>
                  <OctantCheckbox
                    checked={chosenModels.includes(model.id)}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      const next = checked
                        ? mediaOptions
                            .map((entry) => entry.id)
                            .filter(
                              (candidate) =>
                                candidate === model.id || chosenModels.includes(candidate),
                            )
                        : chosenModels.filter((chosen) => chosen !== model.id);
                      setChosenModels(next);
                      if (!next.includes(defaultModel)) {
                        setDefaultModel(next[0] ?? "");
                      }
                    }}
                  />
                  <span>
                    <span>{model.label}</span>
                    {model.price === undefined ? null : (
                      <span className="endpoint-flow__hint">{model.price}</span>
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          </SettingRow>
          {chosenModels.length === 0 ? null : (
            <SettingRow
              htmlFor={`${id}-default-model`}
              label="Default model"
              scope="host"
              settingId={`provider-${props.instance.id}-default-model`}
            >
              <OctantSelectField
                aria-label={`Default model for ${name}`}
                className="settings-view__select"
                id={`${id}-default-model`}
                onValueChange={setDefaultModel}
                options={chosenModels.map((modelId) => {
                  const option = mediaOptions.find((entry) => entry.id === modelId);
                  return { id: modelId, label: option?.label ?? modelId };
                })}
                value={effectiveDefaultModel}
              />
            </SettingRow>
          )}
        </>
      )}
      {problem === undefined ? null : <OctantAlert tone="warning">{problem}</OctantAlert>}
      <div className="provider-card__edit-actions">
        <OctantButton
          aria-label={`Save connection for ${name}`}
          disabled={props.disabled}
          size="sm"
          type="submit"
          variant="secondary"
        >
          Save
        </OctantButton>
        <OctantButton onClick={close} size="sm" type="button" variant="ghost">
          Cancel
        </OctantButton>
      </div>
    </form>
  );
}
