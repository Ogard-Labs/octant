import type {
  PermissionMode,
  ProviderDriverKind,
  ProviderExecutionPolicy,
  ProviderInstanceId,
} from "@octant/contracts/providers";
import {
  AUTO_UNSUPPORTED_REASON,
  fullAccessSandboxSupported,
  hostProviderTurnRefusal,
  levelWithinProjectLimit,
  threadAccessOf,
} from "@octant/domain/guardrail-policy";
import { accessLevelName, clampTurnAccessPosture, type PickerGroup } from "@octant/domain";
import type { AutoReview } from "./autoReview";
import {
  ChevronDown,
  ChevronRight,
  Eye,
  Lightning,
  Pencil,
  ShieldCheck,
  Shield,
  SlidersHorizontal,
  type IconComponent,
} from "../ui/icons";
import type { SandboxRestrictionsSnapshot } from "@octant/contracts/sandbox-policy";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useReportOutsideContentFullAccess } from "../composer/OutsideContentNotice";
import { useComposerControl } from "../composer/composerControl";
import { useProjectAccessLimit } from "./GuardrailLevelIndicator";
import { TaskAccessContext } from "./TaskAccessContext";
import { useSandboxRestrictionsSnapshot } from "./useSandboxRestrictionsSnapshot";
import { useHostPlatform } from "../platform";
import { OctantButton } from "../ui/base/OctantButton";
import { useFullAccessWarning, type FullAccessWarningScope } from "./FullAccessWarning";
import {
  OctantMenuChoiceItem,
  OctantMenuChoiceList,
  OctantMenuItem,
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuSwitchItem,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { useSideWithRoom } from "../ui/base/popupSide";
import { composerPopupOffset } from "../composer/composerPopupOffset";

// What happens next, in one line each: as sentences they wrapped and left one
// word alone on Auto's last line.
const PROVIDER_REVIEW_DETAIL = "The provider's own reviewer approves";
const ABOVE_PROJECT_LIMIT_DETAIL = "Above this Project's highest level";
const SHIELD_REVIEW_DETAIL = "Octant's reviewer approves, asks if unsure";

/**
 * A description followed by a further sentence, as one line of text. The
 * modes' descriptions are short phrases without a full stop of their own, so
 * one is added before the next sentence.
 */
function followedBy(description: string | undefined, sentence: string): string {
  if (description === undefined) return sentence;
  return /[.!?…]$/.test(description) ? `${description} ${sentence}` : `${description}. ${sentence}`;
}

/** What Auto means for this thread, by who reviews it. */
export function autoDetail(review: AutoReview | undefined): string {
  if (review?.status === "none") return review.reason;
  return review?.status === "reviewer" && review.reviewer === "octant-shield"
    ? SHIELD_REVIEW_DETAIL
    : PROVIDER_REVIEW_DETAIL;
}

/**
 * Whether the thread's runtime can keep the sandbox at Full access, read from
 * the picker's provider list. A provider the list does not carry reads as no,
 * so the choice is disabled rather than offered and then refused by the host.
 */
export function threadKeepsFullAccessSandbox(
  groups: ReadonlyArray<PickerGroup>,
  providerInstanceId: ProviderInstanceId,
): boolean {
  const group = groups.find(
    (candidate) => String(candidate.instance.id) === String(providerInstanceId),
  );
  return group !== undefined && fullAccessSandboxSupported(group.instance.driverKind);
}

/** The thread's provider driver kind, read from the picker's provider list. */
export function threadProviderDriverKind(
  groups: ReadonlyArray<PickerGroup>,
  providerInstanceId: ProviderInstanceId,
): ProviderDriverKind | undefined {
  return groups.find((candidate) => String(candidate.instance.id) === String(providerInstanceId))
    ?.instance.driverKind;
}

/**
 * The modes in picker order, in the words the native apps use. Each detail
 * fits on one line beside its name in the Access menu; first run shows the
 * same words.
 */
export const PERMISSION_MODE_OPTIONS: ReadonlyArray<{
  readonly id: PermissionMode;
  readonly label: string;
  readonly detail: string;
}> = [
  { id: "auto", label: accessLevelName("auto"), detail: PROVIDER_REVIEW_DETAIL },
  {
    id: "ask-first",
    label: accessLevelName("ask-first"),
    detail: "You approve commands and edits",
  },
  {
    id: "accept-edits",
    label: accessLevelName("accept-edits"),
    detail: "Edits go through, asks before some commands",
  },
  { id: "plan", label: accessLevelName("plan"), detail: "Reads only: no commands or edits" },
  {
    id: "full-access",
    label: accessLevelName("full-access"),
    detail: "Nothing is asked. No sandbox, still recorded",
  },
];

/** One semantic icon per mode, shared between the composer trigger, the menu and first run. */
export const PERMISSION_MODE_ICON: Readonly<Record<PermissionMode, IconComponent>> = {
  auto: ShieldCheck,
  "ask-first": Shield,
  "accept-edits": Pencil,
  plan: Eye,
  "full-access": Lightning,
};

/**
 * Whether a running turn keeps a narrower posture than the thread now holds.
 * A narrower pick applies to the running turn at once; a wider one waits for
 * the next turn, which is what the mode's tooltip then says.
 */
export function runningTurnKeepsNarrowerMode(input: {
  readonly turnRunning: boolean;
  readonly turnPolicy: ProviderExecutionPolicy | undefined;
  readonly threadPolicy: ProviderExecutionPolicy;
}): boolean {
  if (!input.turnRunning || input.turnPolicy === undefined) return false;
  return (
    clampTurnAccessPosture({ requested: input.turnPolicy, thread: input.threadPolicy }) !==
    input.threadPolicy
  );
}

export interface PermissionModePickerProps {
  readonly value: PermissionMode;
  readonly onChange: (mode: PermissionMode) => void;
  /**
   * Whether the thread's provider has a reviewer of its own. Without one Auto
   * stays listed but disabled, with the reason, and a thread set to Auto runs
   * as Ask first and says so.
   */
  readonly autoSupported: boolean;
  /**
   * Who answers this thread's prompts at Auto, or why nobody can: the
   * provider's own reviewer or Octant Shield. Absent reads as the provider's
   * own when Auto is supported.
   */
  readonly autoReview?: AutoReview | undefined;
  /**
   * Which first Full access pick the one-time warning is for. The Project it
   * names is also the one whose highest level this menu keeps to.
   */
  readonly warningScope?: FullAccessWarningScope;
  readonly disabled?: boolean;
  readonly profileName?: string;
  /**
   * The modes this picker offers, in picker order. A coordinator proposal
   * caps them at the level it requested; absent lists every mode.
   */
  readonly modes?: ReadonlyArray<PermissionMode>;
  /**
   * The shared Strict preference, independent of autonomy. A previous sandbox
   * choice stays visibly marked as legacy until the person replaces it.
   */
  readonly strict?: boolean;
  readonly legacyStrict?: boolean;
  readonly onStrictChange?: (sandboxed: boolean | "inherit") => void;
  /**
   * Whether this thread's runtime can keep the sandbox at Full access. When it
   * cannot, the choice stays listed but disabled, with the reason.
   */
  readonly fullAccessSandboxSupported?: boolean;
  /** The thread's provider driver kind, used to judge Windows Strict phase 1 admission. */
  readonly driverKind?: ProviderDriverKind | undefined;
  /**
   * Whether a running turn still holds a narrower mode than the one shown. A
   * wider mode takes effect from the next turn, so the tooltip says so rather
   * than leave a running turn's asks reading as a broken Full access.
   */
  readonly appliesFromNextMessage?: boolean;
  /**
   * Registers an imperative opener for this Access menu so a read-only Plan-mode
   * pane can open the composer's Access menu without changing the level itself.
   */
  readonly onRegisterOpener?: (open: (() => void) | undefined) => void;
}

/**
 * The trade-off Strict makes, in the words the picker and Settings use: off,
 * the provider behaves as it does on its own; on, Octant adds its own limits
 * and some of the provider's workflows stop working.
 */
export const STRICT_DETAIL =
  "Adds Octant's own limits on top of the provider's: a fixed environment, provider telemetry off, secret files closed to every tool, and asks again after outside content. Some workflows that work in the provider's own app stop working.";
/**
 * The menu's one-line form of the same trade-off, said under the switch until
 * the host has said where this thread's value comes from. The full list took
 * five lines under a two-word name and outweighed every mode above it;
 * Settings, which has the room, keeps the list.
 */
const STRICT_MENU_DETAIL = "Octant's own limits on top of the provider's.";
const STRICT_WINDOWS_CODEX_DETAIL =
  "Runs native Codex at Full access, with its commands in Codex's own Windows sandbox.";

/** What a level below Full access runs with on Windows, said wherever it is offered. */
export const WINDOWS_PROVIDER_APPROVALS_DETAIL =
  "On Windows the provider's own approvals decide; Octant's sandbox does not run here.";

const SANDBOX_DETAIL =
  "Strict restores Octant's protection rules and required approvals. Some workflows that work in the provider's own app remain unavailable under Strict.";
const SANDBOX_UNSUPPORTED_DETAIL =
  "Strict at Full access needs Claude, Codex or an Octant model. Choose one to turn it on.";

/**
 * Where the thread's Strict value comes from (the thread, its Project or
 * Settings), read from the host's answer so it is never guessed; `null` when
 * nothing set it, where the switch alone says off. While a turn runs it keeps
 * the value it started with, which is the one the switch shows; a different
 * saved value takes over afterwards.
 */
function strictSourceLine(
  snapshot: SandboxRestrictionsSnapshot | undefined,
): string | null | undefined {
  if (snapshot?.strict === undefined) return undefined;
  if (
    snapshot.running &&
    snapshot.activeStrict !== undefined &&
    snapshot.activeStrict !== snapshot.strict
  ) {
    return snapshot.strict ? "On from your next message" : "Off from your next message";
  }
  switch (snapshot.strictSource) {
    case "thread":
      return "Set for this thread";
    case "project":
      return "From this Project";
    case "settings":
      return "From Settings";
    // The switch already shows off; "Off by default" under it said so twice.
    case "default":
      return null;
    case undefined:
      return undefined;
  }
}

/**
 * The width of the composer the control stands in, read when the menu opens.
 * The menu sits in a portal, so no stylesheet can size it from the composer.
 * A control outside a composer, or one not laid out, has none.
 */
function composerWidthOf(trigger: Element | null): number | undefined {
  const width = trigger?.closest(".composer")?.getBoundingClientRect().width;
  return width === undefined || width === 0 ? undefined : width;
}

/** A row that opens a settings panel: sliders before its words, a chevron after. */
function PanelItem(props: { readonly children: string; readonly onClick: () => void }) {
  return (
    <OctantMenuItem onClick={props.onClick}>
      <SlidersHorizontal aria-hidden="true" size={16} />
      <span>{props.children}</span>
      <ChevronRight aria-hidden="true" className="ml-auto text-muted-foreground" size={12} />
    </OctantMenuItem>
  );
}

/**
 * One click from the composer to any mode. Each choice is the thread's
 * mode from then on; the host journals it and decides what it may do.
 */
export function PermissionModePicker(props: PermissionModePickerProps) {
  const {
    side: popupMenuSide,
    area: popupArea,
    trigger: popupTrigger,
    settle: settlePopupSide,
  } = useSideWithRoom<HTMLButtonElement>("top");
  const [menuOpen, setMenuOpen] = useState(false);
  const [composerWidth, setComposerWidth] = useState<number | undefined>(undefined);
  const settleMenu = useCallback(
    (open: boolean) => {
      settlePopupSide(open);
      if (open) setComposerWidth(composerWidthOf(popupTrigger.current));
    },
    [popupTrigger, settlePopupSide],
  );
  const disabledRef = useRef(props.disabled === true);
  disabledRef.current = props.disabled === true;
  const openMenu = useCallback(() => {
    if (disabledRef.current) return;
    const trigger = popupTrigger.current;
    if (trigger !== null) {
      trigger.scrollIntoView?.({ block: "nearest" });
      trigger.focus();
    }
    settleMenu(true);
    setMenuOpen(true);
  }, [popupTrigger, settleMenu]);
  useComposerControl("access", () => {
    if (disabledRef.current || popupTrigger.current === null) return false;
    openMenu();
    return true;
  });
  const registerOpener = props.onRegisterOpener;
  useEffect(() => {
    if (registerOpener === undefined) return;
    registerOpener(openMenu);
    return () => registerOpener(undefined);
  }, [openMenu, registerOpener]);
  const taskAccess = useContext(TaskAccessContext);
  const sandboxThreadId = taskAccess?.subject.aggregateId;
  const { snapshot, refresh } = useSandboxRestrictionsSnapshot(
    taskAccess?.sandboxRestrictionsClient,
    sandboxThreadId === undefined ? undefined : { kind: "session", threadId: sandboxThreadId },
  );
  useEffect(() => {
    // A new thread reads on subscribe. A changed Strict value on a loaded
    // thread also warrants a refresh, without waiting for the next poll.
    if (snapshot !== undefined) refresh();
  }, [props.strict]);
  const autoSupported =
    props.autoReview === undefined ? props.autoSupported : props.autoReview.status === "reviewer";
  const unsupportedReason =
    props.autoReview?.status === "none" ? props.autoReview.reason : AUTO_UNSUPPORTED_REASON;
  const autoFallsBack = props.value === "auto" && !autoSupported;
  const warningScope = props.warningScope ?? "machine";
  const warning = useFullAccessWarning(warningScope);
  const accessLimit = useProjectAccessLimit(
    warningScope === "machine" ? undefined : warningScope.projectId,
  );
  // On Windows outside Strict, levels below Full access run with the provider's
  // own approvals and claim no Octant sandbox. Under canonical Strict, phase 1
  // admits Codex at Full access (in Codex's own sandbox) and refuses every
  // other Windows Strict provider or level by name.
  const hostPlatform = useHostPlatform();
  const effectiveStrict =
    snapshot?.strict === undefined
      ? (props.strict ?? false)
      : snapshot.running
        ? (snapshot.activeStrict ?? snapshot.strict)
        : snapshot.strict;
  const legacyStrict =
    snapshot?.strict === undefined
      ? props.legacyStrict === true
      : (snapshot.running ? snapshot.activeLegacyStrict : snapshot.legacyStrict) === true;
  const policySelected = snapshot?.strict === true && snapshot.policy !== undefined;
  const sandboxed = props.value === "full-access" && (effectiveStrict || policySelected);
  const modeLabel = accessLevelName(autoFallsBack ? "ask-first" : props.value);
  const triggerLabel = effectiveStrict
    ? `${modeLabel} · ${legacyStrict ? "Legacy sandbox" : "Strict"}`
    : modeLabel;
  const hostRefusalOf = (mode: PermissionMode) =>
    hostProviderTurnRefusal({
      platform: hostPlatform,
      access: threadAccessOf(mode),
      strict: effectiveStrict,
      driverKind: props.driverKind,
    });
  const strictHostRefusal = hostProviderTurnRefusal({
    platform: hostPlatform,
    access: threadAccessOf(props.value),
    strict: true,
    driverKind: props.driverKind,
  });
  const strictSource = strictSourceLine(snapshot);
  const strictMenuDetail =
    hostPlatform === "win32" && strictHostRefusal === undefined
      ? STRICT_WINDOWS_CODEX_DETAIL
      : strictSource === null
        ? undefined
        : (strictSource ?? STRICT_MENU_DETAIL);
  const withoutOctantSandbox = (mode: PermissionMode, detail: string | undefined) =>
    hostPlatform === "win32" && mode !== "full-access"
      ? followedBy(detail, WINDOWS_PROVIDER_APPROVALS_DETAIL)
      : detail;
  const detailOf = (id: PermissionMode) =>
    id === "auto"
      ? autoDetail(props.autoReview)
      : PERMISSION_MODE_OPTIONS.find((option) => option.id === id)?.detail;
  const modeDetail = autoFallsBack
    ? unsupportedReason
    : sandboxed
      ? SANDBOX_DETAIL
      : withoutOctantSandbox(props.value, detailOf(props.value));
  const nextMessageNote =
    props.appliesFromNextMessage === true
      ? `${triggerLabel} applies from your next message.`
      : undefined;
  const triggerDetail =
    nextMessageNote === undefined ? modeDetail : followedBy(modeDetail, nextMessageNote);
  useReportOutsideContentFullAccess(props.value === "full-access");
  const sandboxSupported = props.fullAccessSandboxSupported !== false;
  const strictDescription =
    strictHostRefusal ?? (sandboxSupported ? strictMenuDetail : SANDBOX_UNSUPPORTED_DETAIL);
  const shownMode: PermissionMode = autoFallsBack ? "ask-first" : props.value;
  const ModeIcon = PERMISSION_MODE_ICON[shownMode];
  const options =
    props.modes === undefined
      ? PERMISSION_MODE_OPTIONS
      : PERMISSION_MODE_OPTIONS.filter((option) => props.modes?.includes(option.id) === true);
  return (
    <>
      {/* A composer popup is Octant's float, never the system's menu: each mode
          carries a line of detail that a system menu cannot show. */}
      <OctantMenuRoot
        open={menuOpen}
        onOpenChange={(next) => {
          settleMenu(next);
          setMenuOpen(next);
        }}
      >
        {/* A mark and the level's word, so the access is read without
            hovering. Full access is in the danger ink. */}
        <OctantMenuTrigger
          ref={popupTrigger}
          aria-label={`Access: ${triggerLabel}`}
          aria-description={triggerDetail}
          className="checkout-composer-choice__trigger"
          data-mode={shownMode}
          disabled={props.disabled === true}
          render={<OctantButton size="sm" variant="ghost" />}
          title={
            triggerDetail === undefined
              ? `Access: ${triggerLabel}`
              : `Access: ${triggerLabel}. ${triggerDetail}`
          }
        >
          <ModeIcon aria-hidden="true" size={16} />
          <span
            className="checkout-composer-choice__word"
            data-sandboxed={sandboxed ? "true" : undefined}
          >
            {triggerLabel}
          </span>
          <ChevronDown aria-hidden="true" className="checkout-composer-choice__chevron" size={12} />
        </OctantMenuTrigger>
        <OctantMenuPortal>
          {/* Compact 332px card menu opening above on follow-up composers and
              below on start screens, shifting cleanly within available room. */}
          <OctantMenuPositioner
            align="end"
            collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
            {...(popupArea === undefined ? {} : { collisionBoundary: popupArea })}
            side={popupMenuSide}
            // Above a thread's composer it stands clear of the box and its
            // cards; from the button it hid the composer's top 42px.
            sideOffset={({ positioner }) =>
              popupMenuSide === "top"
                ? composerPopupOffset(popupTrigger.current, positioner.height)
                : 4
            }
          >
            <OctantMenuPopup
              className="w-[332px] max-w-(--available-width)"
              {...(composerWidth === undefined
                ? {}
                : { style: { maxWidth: `min(var(--available-width), ${composerWidth}px)` } })}
            >
              <OctantMenuChoiceList
                value={props.value}
                onValueChange={(value) => {
                  if (props.disabled === true || typeof value !== "string") return;
                  const next = options.find((option) => option.id === value);
                  if (next === undefined || next.id === props.value) return;
                  warning.guard(next.id, () => props.onChange(next.id));
                }}
              >
                {/* A caption, not an item: a menu opened from the keyboard
                    still starts on the chosen mode. */}
                <OctantMenuGroupLabel>Access</OctantMenuGroupLabel>
                {options.map((option) => {
                  const hostRefusal = levelWithinProjectLimit(option.id, accessLimit)
                    ? hostRefusalOf(option.id)
                    : ABOVE_PROJECT_LIMIT_DETAIL;
                  const unsupported =
                    hostRefusal !== undefined || (option.id === "auto" && !autoSupported);
                  const note =
                    hostRefusal ??
                    (option.id === "auto" && !autoSupported
                      ? unsupportedReason
                      : withoutOctantSandbox(option.id, detailOf(option.id)));
                  const OptionIcon = PERMISSION_MODE_ICON[option.id];
                  return (
                    <OctantMenuChoiceItem
                      {...(option.id === "auto" && autoSupported ? { badge: "Recommended" } : {})}
                      description={note}
                      disabled={props.disabled === true || unsupported}
                      icon={<OptionIcon aria-hidden="true" size={16} />}
                      key={option.id}
                      label={option.label}
                      tone={option.id === "full-access" ? "risk" : "default"}
                      value={option.id}
                    />
                  );
                })}
              </OctantMenuChoiceList>
              {/* The one thing that makes an unavailable Auto available. */}
              {!autoSupported &&
              options.some(({ id }) => id === "auto") &&
              taskAccess?.onOpenAccess !== undefined ? (
                <PanelItem onClick={taskAccess.onOpenAccess}>Choose a reviewer for Auto…</PanelItem>
              ) : null}
              {/* The switches are not modes: one rule between the radio choices
                  and them, so Strict does not read as another mode. */}
              {props.onStrictChange !== undefined ? <OctantMenuSeparator /> : null}
              {props.onStrictChange !== undefined ? (
                <OctantMenuGroup>
                  <OctantMenuSwitchItem
                    checked={effectiveStrict}
                    {...(strictDescription === undefined ? {} : { description: strictDescription })}
                    // Turning the sandbox on is refused where the runtime can't
                    // keep it; turning an inherited one off is always allowed,
                    // because that is what a refused turn asks the person to do.
                    disabled={
                      props.disabled === true ||
                      ((!sandboxSupported || strictHostRefusal !== undefined) && !effectiveStrict)
                    }
                    label={legacyStrict ? "Legacy sandbox" : "Strict"}
                    onCheckedChange={(checked) => {
                      if (props.disabled === true) return;
                      props.onStrictChange?.(checked);
                    }}
                  />
                </OctantMenuGroup>
              ) : null}
              {/* Offered while the thread sets its own value; once the host
                  says the value comes from the Project, Settings or the
                  default, there is nothing of the thread's to give back. */}
              {props.onStrictChange !== undefined &&
              (snapshot?.strictSource === undefined || snapshot.strictSource === "thread") ? (
                <OctantMenuItem
                  disabled={props.disabled === true}
                  onClick={() => props.onStrictChange?.("inherit")}
                >
                  Follow the Project’s Strict setting
                </OctantMenuItem>
              ) : null}
              {legacyStrict && props.onStrictChange !== undefined ? (
                <OctantMenuItem onClick={() => props.onStrictChange?.(true)}>
                  Replace the legacy sandbox with Strict
                </OctantMenuItem>
              ) : null}
              {taskAccess?.onOpenSandboxRestrictions === undefined ? null : (
                <>
                  <OctantMenuSeparator />
                  <PanelItem onClick={taskAccess.onOpenSandboxRestrictions}>
                    Configure protections…
                  </PanelItem>
                </>
              )}
              {props.profileName === undefined ? null : (
                <>
                  <OctantMenuSeparator />
                  <OctantMenuGroup>
                    <OctantMenuGroupLabel>Started under {props.profileName}</OctantMenuGroupLabel>
                  </OctantMenuGroup>
                </>
              )}
            </OctantMenuPopup>
          </OctantMenuPositioner>
        </OctantMenuPortal>
      </OctantMenuRoot>
      {warning.dialog}
    </>
  );
}
