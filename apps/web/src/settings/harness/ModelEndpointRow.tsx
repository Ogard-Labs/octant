import { subscriptionDescriptorIdOf } from "@octant/domain";
import { ChevronRight } from "../../ui/icons";
import { useId, type ReactNode } from "react";
import { VerifyModelTools } from "../../providers/VerifyModelTools";
import { ProviderGlyph } from "../../providers/ProviderGlyph";
import { signInConsent } from "../../providers/ProviderOAuthSignIn";
import { OctantButton } from "../../ui/base/OctantButton";
import { SettingsStateWord, type SettingsStateTone } from "../primitives";
import type {
  EndpointFixKind,
  EndpointStatus,
  EndpointTone,
  ModelEndpointInstance,
} from "./endpointStatus";

/**
 * The OpenAI mark for the ChatGPT plan, keyed by its sign-in rather than its
 * driver: an OpenAI-compatible endpoint that is not the plan keeps a monogram.
 * OpenRouter stays a monogram until a licensed mark is bundled.
 */
const SIGN_IN_GLYPHS: Readonly<Record<string, string>> = { "chatgpt-plan": "openai-image" };

function EndpointMark(props: { readonly instance: ModelEndpointInstance }) {
  const descriptorId =
    props.instance.driverKind === "openai-compatible" ||
    props.instance.driverKind === "anthropic-compatible"
      ? subscriptionDescriptorIdOf(props.instance.configuration)
      : undefined;
  const glyph =
    descriptorId === undefined
      ? props.instance.driverKind === "ollama" || props.instance.driverKind === "azure-foundry"
        ? props.instance.driverKind
        : "model-endpoint"
      : (SIGN_IN_GLYPHS[descriptorId] ?? "model-endpoint");
  return (
    <span aria-hidden="true" className="endpoint-mark">
      <ProviderGlyph displayName={props.instance.displayName} driverKind={glyph} size={20} />
    </span>
  );
}

const STATE_TONE: Readonly<Record<EndpointTone, SettingsStateTone>> = {
  ready: "ok",
  "needs-you": "attention",
  failed: "failed",
  checking: "running",
  unchecked: "off",
  off: "off",
};

/** An endpoint's state in the mark and the word every list in Settings uses. */
export function EndpointState(props: { readonly status: Pick<EndpointStatus, "tone" | "label"> }) {
  return (
    <SettingsStateWord tone={STATE_TONE[props.status.tone]}>{props.status.label}</SettingsStateWord>
  );
}

export interface ModelEndpointRowProps {
  readonly instance: ModelEndpointInstance;
  readonly status: EndpointStatus;
  readonly subLine: ReactNode;
  /** Model count, or "kept, not offered" for an endpoint that is off. */
  readonly meta?: string;
  /** The consent line a sign-in fix carries while the terms are unacknowledged. */
  readonly signInTerms?: string;
  readonly disabled: boolean;
  readonly onOpen: () => void;
  readonly onFix: (kind: EndpointFixKind) => void;
  /**
   * Set when none of the endpoint's shown models is verified for tools, so
   * the row says Chat only the way the model pickers do; verifying opens the
   * endpoint's models.
   */
  readonly onVerifyTools?: () => void;
}

/**
 * One endpoint in the list: a single link to its details named with its
 * state, and, when it needs you, the sentence and its one fix beside it.
 */
export function ModelEndpointRow(props: ModelEndpointRowProps) {
  const name = props.instance.displayName;
  const fix = props.status.fix;
  const accessibleName = [name, props.status.label.toLowerCase(), props.meta]
    .filter((part) => part !== undefined)
    .join(", ");
  const consentId = useId();
  const showConsent = fix?.kind === "sign-in" && props.signInTerms !== undefined;
  // With nothing to explain, the one thing to press stands in the row itself.
  const fixBeside = fix !== undefined && props.status.sentence === undefined && !showConsent;
  let fixArea: ReactNode = null;
  if (props.status.sentence !== undefined || fix !== undefined) {
    fixArea = (
      <div aria-label={`Fix ${name}`} className="endpoint-row__fix" role="group">
        {props.status.sentence === undefined ? null : (
          <p className="endpoint-row__sentence">{props.status.sentence}</p>
        )}
        {fix === undefined ? null : (
          <OctantButton
            {...(showConsent ? { "aria-describedby": consentId } : {})}
            aria-label={`${fix.label} for ${name}`}
            disabled={props.disabled}
            onClick={() => props.onFix(fix.kind)}
            size="sm"
            type="button"
            variant="secondary"
          >
            {fix.label}
          </OctantButton>
        )}
        {showConsent && props.signInTerms !== undefined ? (
          <p className="endpoint-row__consent" id={consentId}>
            {signInConsent(props.signInTerms)}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <li
      className="endpoint-row"
      data-tone={props.status.tone}
      {...(fixBeside ? { "data-fix": "beside" } : {})}
    >
      <a
        aria-label={`${accessibleName}. Open details`}
        className="endpoint-row__link window-no-drag"
        data-endpoint-id={String(props.instance.id)}
        href={`#endpoint-${String(props.instance.id)}`}
        onClick={(event) => {
          event.preventDefault();
          props.onOpen();
        }}
      >
        <EndpointMark instance={props.instance} />
        <span className="endpoint-row__text">
          <span className="endpoint-row__name">{name}</span>
          <span className="endpoint-row__facts">
            <EndpointState status={props.status} />
            {props.meta === undefined ? null : (
              <span className="endpoint-row__meta">{props.meta}</span>
            )}
            <span className="endpoint-row__sub">{props.subLine}</span>
          </span>
        </span>
        <ChevronRight aria-hidden="true" className="endpoint-row__chevron" size={16} />
      </a>
      {/* The check result is announced here, on the row it is about, rather
          than through a page-level alert. */}
      <div aria-live="polite" className="endpoint-row__live">
        {fixArea}
        {fixArea !== null || props.onVerifyTools === undefined ? null : (
          <div className="endpoint-row__tools">
            <VerifyModelTools
              disabled={props.disabled}
              onVerify={props.onVerifyTools}
              subject={name}
              verifying={false}
            />
          </div>
        )}
      </div>
    </li>
  );
}
