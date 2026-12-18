import type { SettingsDeepLink, SidebarUsagePresentation } from "@octant/contracts";
import type { UserProfile } from "@octant/contracts/user-profile";
import {
  Archive,
  Puzzle,
  Bot,
  CalendarClock,
  ChartNoAxesColumn,
  ChevronUp,
  BotSparkle,
  Images,
  Layers,
  PanelLeft,
  Plug,
  Route,
  Settings,
  Sparkles,
  type IconComponent,
} from "../ui/icons";
import { UserAvatar } from "../profile/UserAvatar";
import { ProviderGlyph } from "../providers/ProviderGlyph";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { lazy, Suspense, useId, useRef, useState, useSyncExternalStore } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantPreviewCard } from "../ui/base/OctantPreviewCard";
import {
  tightestUsageLine,
  useAccountUsage,
  usageStandingWords,
  type AccountUsageLine,
} from "../usage/accountUsage";
import { RailUsage, RailUsageDetails } from "../usage/RailUsage";
import { openGuidedTour } from "../tour/guidedTourState";
import {
  OctantMenuGroup,
  OctantMenuGroupLabel,
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuSeparator,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import type { SidebarAppMenuDescriptorId } from "./navigationModel";

/**
 * The account control: the rail's face, or the profile row where no rail
 * stands. It stays put, so focus returns to it when a card above it, or a
 * dialog it opened, goes away.
 */
export const SIDEBAR_ACCOUNT_TRIGGER_SELECTOR =
  "[data-octant-sidebar] [aria-label^='Account menu'], [data-octant-sidebar-rail] [aria-label^='Account menu']";

const MaskedIdentity = lazy(async () => {
  const module = await import("../privacy/MaskedIdentity");
  return { default: module.MaskedIdentity };
});

// Same strings as `hideAccountIdentitiesKey.ts`. Duplicated so the privacy
// module stays off the first paint of the shell.
const hideAccountIdentitiesKey = "octant.display.hide-account-identities.v1";
const hideAccountIdentitiesEvent = "octant-hide-account-identities";

function readHideAccountIdentitiesPref(): boolean {
  try {
    return globalThis.localStorage.getItem(hideAccountIdentitiesKey) === "on";
  } catch {
    return false;
  }
}

/**
 * The shell's own read of the hide-account-identities choice. The React store
 * and reveal control stay off the first paint; this only watches the key and
 * the same-tab event the store fires when the setting changes.
 */
function useHideAccountIdentitiesPref(): boolean {
  return useSyncExternalStore(
    (onStoreChange) => {
      const onStorage = (event: StorageEvent) => {
        if (event.key === hideAccountIdentitiesKey || event.key === null) {
          onStoreChange();
        }
      };
      globalThis.addEventListener("storage", onStorage);
      globalThis.addEventListener(hideAccountIdentitiesEvent, onStoreChange);
      return () => {
        globalThis.removeEventListener("storage", onStorage);
        globalThis.removeEventListener(hideAccountIdentitiesEvent, onStoreChange);
      };
    },
    readHideAccountIdentitiesPref,
    () => false,
  );
}

export interface SidebarSecondaryAction {
  readonly id: SidebarAppMenuDescriptorId;
  readonly label: string;
  readonly onSelect: () => void;
}

export interface SidebarProfileProps {
  readonly onOpenArchive?: () => void;
  readonly onOpenNavigator: () => void;
  /** False in a window that has no Navigator; the row is then absent. */
  readonly navigatorAvailable?: boolean;
  readonly onOpenSettings: (deepLink?: SettingsDeepLink) => void;
  /** Absent on a window that cannot enter Zen, which keeps the row off entirely. */
  readonly onOpenZen?: () => void;
  readonly profile: UserProfile;
  /** The host's own key for Settings; absent where no key opens it (a browser). */
  readonly settingsShortcut?: string;
  readonly secondaryActions?: ReadonlyArray<SidebarSecondaryAction>;
  /** The More menu offers Customize sidebar, so this menu does not repeat it. */
  readonly customizeInMore?: boolean;
}

export const secondaryIcons: Record<SidebarAppMenuDescriptorId, IconComponent> = {
  agents: Bot,
  automations: CalendarClock,
  "artifact-library": Layers,
  "image-library": Images,
  plugins: Puzzle,
};

/**
 * The person using this host, at the foot of the sidebar.
 *
 * The row names them rather than naming a destination, because the settings it
 * opens are theirs. A profile with no name says so and still opens the menu:
 * refusing to open until a name exists would hide the very place a name is set.
 */
export function SidebarProfile(props: SidebarProfileProps) {
  const hideIdentities = useHideAccountIdentitiesPref();
  const label = profileLabel(props.profile);
  const spoken = accountMenuSpokenName(label, hideIdentities);
  return (
    <div className="sidebar-foot sidebar-profile">
      <OctantMenuRoot>
        {/*
          The trigger says what it opens and who for. The label span alone is
          not enough: the compact sidebar clips it, and the accessibility tree
          has reported the row as an unnamed button.
        */}
        <OctantMenuTrigger
          aria-label={`Account menu, ${spoken}`}
          className="sidebar-item window-no-drag justify-start"
        >
          <UserAvatar profile={accountFaceProfile(props.profile, hideIdentities)} size={20} />
          <span className="oct-nav-name sidebar-label">
            {label === "Set your name" || !hideIdentities ? (
              label
            ) : (
              <Suspense fallback={<span aria-hidden="true">••••</span>}>
                <MaskedIdentity interactive={false} kind="name" value={label} />
              </Suspense>
            )}
          </span>
          <ChevronUp aria-hidden="true" className="sidebar-profile__chevron" size={16} />
        </OctantMenuTrigger>
        <AccountMenuPopup {...props} side="top" />
      </OctantMenuRoot>
    </div>
  );
}

export interface RailAccountProps extends SidebarProfileProps {
  /** How plan usage shows at the rail's foot; the ring when absent. */
  readonly usagePresentation?: SidebarUsagePresentation;
}

/**
 * The same person at the foot of the icon rail: one round face, their picture
 * or initials, opening the account menu that holds Settings. Plan usage shows
 * there as the person chose (maintainer request, 2026-12-09): one ring round
 * the face for the plan that stops work first, across every account; a Usage
 * button above the face whose card lists every account; or nothing. With no
 * reading there is no ring. The face's name says who; the standing is its
 * description, in words, so the ring's ink is never the only way to read it.
 */
export function RailAccount(props: RailAccountProps) {
  const { usagePresentation = "ring", ...accountProps } = props;
  const hideIdentities = useHideAccountIdentitiesPref();
  const label = profileLabel(props.profile);
  const spoken = accountMenuSpokenName(label, hideIdentities);
  const usage = useAccountUsage();
  const line = usagePresentation === "ring" ? tightestUsageLine(usage) : undefined;
  const standingId = useId();
  // The usage card gives way to the face's menu: it closes as the menu opens
  // and stays closed while focus comes back to the face (Escape), until the
  // keyboard leaves the face or the pointer leaves or comes back to it. Focus returning from the menu is
  // not a request to see the card, and the card then stood over the face.
  const menuOpen = useRef(false);
  const [cardHeld, setCardHeld] = useState(false);
  const releaseCard = () => {
    if (!menuOpen.current) setCardHeld(false);
  };
  const trigger = (
    <OctantMenuTrigger
      aria-label={`Account menu, ${spoken}`}
      className="sidebar-rail__button rail-account window-no-drag"
      onBlur={releaseCard}
      onPointerEnter={releaseCard}
      onPointerLeave={releaseCard}
      {...(line === undefined ? {} : { "aria-describedby": standingId })}
    >
      <span aria-hidden="true" className="sidebar-rail__face rail-account__face">
        {line === undefined ? null : <RailUsage line={line} />}
        <UserAvatar profile={accountFaceProfile(props.profile, hideIdentities)} size={24} />
      </span>
    </OctantMenuTrigger>
  );
  return (
    <>
      {usagePresentation === "button" ? (
        <RailUsageButton lines={usage} onOpen={() => props.onOpenSettings({ section: "usage" })} />
      ) : null}
      <OctantMenuRoot
        onOpenChange={(next) => {
          menuOpen.current = next;
          if (next) setCardHeld(true);
        }}
      >
        {line === undefined ? (
          <OctantTooltip
            align="center"
            compact
            label={label === "Set your name" ? label : spoken}
            side="right"
          >
            {trigger}
          </OctantTooltip>
        ) : (
          <>
            <span className="sr-only" id={standingId}>
              {`Plan usage, ${usageStandingWords(line)}`}
            </span>
            <OctantPreviewCard
              align="end"
              content={<RailUsageDetails line={line} />}
              held={cardHeld}
              label={`${line.instance.displayName} plan usage`}
              side="right"
            >
              {trigger}
            </OctantPreviewCard>
          </>
        )}
        <AccountMenuPopup {...accountProps} side="right" />
      </OctantMenuRoot>
    </>
  );
}

/**
 * Plan usage as a rail button above the face: it opens Usage, and on hover or
 * keyboard focus shows every account that reports a reading, in the person's
 * order. With no reading it is named as any rail button is.
 */
function RailUsageButton(props: {
  readonly lines: ReadonlyArray<AccountUsageLine>;
  readonly onOpen: () => void;
}) {
  const button = (
    <OctantButton
      aria-label="Usage"
      className="sidebar-rail__button window-no-drag hover:no-underline"
      data-rail-item="usage"
      onClick={props.onOpen}
      type="button"
      variant="rail"
    >
      <span aria-hidden="true" className="sidebar-rail__face">
        <ChartNoAxesColumn size={24} weight="regular" />
      </span>
    </OctantButton>
  );
  if (props.lines.length === 0) {
    return (
      <OctantTooltip align="center" compact label="Usage" side="right">
        {button}
      </OctantTooltip>
    );
  }
  return (
    <OctantPreviewCard
      align="end"
      content={
        <div className="rail-usage-cards">
          {props.lines.map((line) => (
            <RailUsageDetails key={String(line.instance.id)} line={line} />
          ))}
        </div>
      }
      label="Plan usage of every account"
      side="right"
    >
      {button}
    </OctantPreviewCard>
  );
}

function profileLabel(profile: UserProfile): string {
  const name = profile.displayName ?? "";
  return name === "" ? "Set your name" : name;
}

/**
 * Initials are the name, drawn. While identities are hidden the account face
 * uses the person glyph instead, so the letters do not sit on screen next to
 * a masked name. A photo the person imported is left: it is not an email,
 * username or signed-in name. The profile editor still draws initials beside
 * the fields they type.
 */
function accountFaceProfile(profile: UserProfile, hideIdentities: boolean): UserProfile {
  if (!hideIdentities) return profile;
  const { displayName: _hidden, ...rest } = profile;
  return rest;
}

function accountMenuSpokenName(label: string, hideIdentities: boolean): string {
  return label === "Set your name" ? label : hideIdentities ? "hidden name" : label;
}

function AccountMenuPopup(props: SidebarProfileProps & { readonly side: "top" | "right" }) {
  const openZen = props.onOpenZen;
  const usage = useAccountUsage();
  const hideIdentities = useHideAccountIdentitiesPref();
  const openUsage = () => props.onOpenSettings({ section: "usage" });
  // The rail's one ring shows a single account, so the menu lists them all,
  // beside the rail and under a sidebar alike.
  const usageLines = usage;
  const name = props.profile.displayName ?? "";
  return (
    <OctantMenuPortal>
      <OctantMenuPositioner align={props.side === "right" ? "end" : "start"} side={props.side}>
        <OctantMenuPopup aria-label="Octant menu" className="w-[min(248px,calc(100vw-24px))]">
          <OctantMenuGroup aria-label="Account">
            {/*
              The rail's face shows no name, so the menu names the person.
              The row under a sidebar already does, except while identities
              are hidden: that placeholder is not a control (it sits in the
              trigger), so the menu is the place to reveal it.
            */}
            <OctantMenuGroupLabel>
              <span className="truncate">
                {hideIdentities && name !== "" ? (
                  <Suspense fallback={<span aria-hidden="true">••••</span>}>
                    <MaskedIdentity kind="name" value={name} />
                  </Suspense>
                ) : props.side === "right" && name !== "" ? (
                  name
                ) : (
                  "Account"
                )}
              </span>
            </OctantMenuGroupLabel>
            <ProfileAction
              icon={Settings}
              label="Settings"
              onClick={() => props.onOpenSettings()}
              shortcut={props.settingsShortcut}
            />
            <ProfileAction icon={ChartNoAxesColumn} label="Usage" onClick={openUsage} />
            <ProfileAction
              icon={Plug}
              label="Providers"
              onClick={() => props.onOpenSettings({ section: "providers" })}
            />
            {props.customizeInMore === true ? null : (
              <ProfileAction
                icon={PanelLeft}
                label="Customize sidebar"
                onClick={() =>
                  props.onOpenSettings({ section: "appearance", setting: "sidebar-destinations" })
                }
              />
            )}
          </OctantMenuGroup>
          <OctantMenuSeparator />
          {usageLines.length === 0 ? null : (
            <>
              <OctantMenuGroup aria-label="Plan usage">
                <OctantMenuGroupLabel>Plan usage</OctantMenuGroupLabel>
                {usageLines.map((line) => (
                  <OctantMenuItem
                    aria-label={`${line.instance.displayName}, ${line.lowest.short} ${line.lowest.standing}`}
                    key={String(line.instance.id)}
                    onClick={openUsage}
                  >
                    <ProviderGlyph
                      className="icon"
                      displayName={line.instance.displayName}
                      driverKind={line.instance.driverKind}
                      size={16}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate">{line.instance.displayName}</span>
                      {line.lowest.reset === undefined ? null : (
                        <span className="truncate oct-menu-detail">{line.lowest.reset}</span>
                      )}
                    </span>
                    <span className="rail-account__left" data-level={line.lowest.level}>
                      {line.lowest.short}{" "}
                      {line.lowest.level === "spent" ? "limit" : `${String(line.lowest.percent)}%`}
                    </span>
                  </OctantMenuItem>
                ))}
              </OctantMenuGroup>
              <OctantMenuSeparator />
            </>
          )}
          {props.secondaryActions === undefined || props.secondaryActions.length === 0 ? null : (
            <>
              <OctantMenuGroup aria-label="Workspace">
                <OctantMenuGroupLabel>Workspace</OctantMenuGroupLabel>
                {props.secondaryActions.map((action) => (
                  <ProfileAction
                    icon={secondaryIcons[action.id]}
                    key={action.id}
                    label={action.label}
                    onClick={action.onSelect}
                  />
                ))}
              </OctantMenuGroup>
              <OctantMenuSeparator />
            </>
          )}
          <OctantMenuGroup aria-label="Octant">
            <OctantMenuGroupLabel>Octant</OctantMenuGroupLabel>
            {props.navigatorAvailable === true ? (
              <ProfileAction
                icon={BotSparkle}
                label="Navigator"
                onClick={() => props.onOpenNavigator()}
              />
            ) : null}
            {props.onOpenArchive === undefined ? null : (
              <ProfileAction icon={Archive} label="Archive" onClick={props.onOpenArchive} />
            )}
            {openZen === undefined ? null : (
              <ProfileAction icon={Sparkles} label="Zen desk" onClick={openZen} />
            )}
          </OctantMenuGroup>
          <OctantMenuSeparator />
          <OctantMenuGroup aria-label="Help">
            <OctantMenuGroupLabel>Help</OctantMenuGroupLabel>
            <ProfileAction icon={Route} label="Take the tour" onClick={openGuidedTour} />
          </OctantMenuGroup>
        </OctantMenuPopup>
      </OctantMenuPositioner>
    </OctantMenuPortal>
  );
}

function ProfileAction(props: {
  readonly icon: IconComponent<16>;
  readonly label: string;
  readonly onClick: () => void;
  /** The key that does the same, as a quiet key cap at the row's end. */
  readonly shortcut?: string | undefined;
}) {
  const Icon = props.icon;
  return (
    <OctantMenuItem onClick={props.onClick}>
      <Icon aria-hidden={true} className="icon" size={16} />
      <span>{props.label}</span>
      {props.shortcut === undefined ? null : (
        <OctantKbd className="sidebar-item__key" decorative form="bare">
          {props.shortcut}
        </OctantKbd>
      )}
    </OctantMenuItem>
  );
}
