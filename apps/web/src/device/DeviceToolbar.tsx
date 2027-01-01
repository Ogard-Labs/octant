import {
  Activity,
  Camera,
  ChevronDown,
  ChevronLeft,
  ColumnsTwo,
  Ellipsis,
  EyeOff,
  House,
  Keyboard,
  Circle,
  Link,
  Lock,
  Power,
  RotateCw,
  Smartphone,
  Stop,
  Tablet,
  Volume1,
  Volume2,
} from "../ui/icons";
import type { KeyboardEvent, ReactNode } from "react";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { PaneBar } from "../shell/PaneBar";
import { useDockBarControls, type DockBarItem } from "../shell/dockBarControls";
import type { DeviceChoice } from "./deviceModel";

export type DeviceDot = "running" | "busy" | "lost" | "idle";

/**
 * What the toolbar may offer. Only what the host can do today appears; a
 * control the host cannot perform is left out rather than shown disabled.
 */
export interface DeviceToolbarControls {
  /**
   * A device is running, starting or chosen. Without one (being checked, set
   * up or picked) the bar names the tool and its state alone: Back, Home,
   * Screenshot, Lock and More beside "Not set up" offered nothing to press.
   */
  readonly device: boolean;
  /** Home, Lock, Back: the device's own buttons, sent through the input queue. */
  readonly hardware: boolean;
  readonly back: boolean;
  readonly screenshot: boolean;
  readonly typeText: boolean;
  /** Only once the host reports that it can open an address on this device. */
  readonly openUrl: boolean;
  /** Only once the host reports that it can record this device's screen. */
  readonly recordScreen: boolean;
  /** A recording is running, so the item stops it instead of starting one. */
  readonly recording: boolean;
  /** Only once the host reports that it can rotate this device. */
  readonly rotate: boolean;
  /** Only once the host reports that this device has a hinge. */
  readonly fold: boolean;
  /** Only once the host reports that it can press the volume keys. */
  readonly volume: boolean;
  readonly switchDevice: boolean;
  readonly stopLiveView: boolean;
  readonly shutdown: boolean;
}

export function DeviceToolbar(props: {
  readonly label: string;
  readonly title: string;
  readonly os?: string;
  readonly state: string;
  readonly dot: DeviceDot;
  readonly devices: ReadonlyArray<DeviceChoice>;
  readonly currentId?: string;
  readonly onSelectDevice?: (deviceId: string) => void;
  readonly controls: DeviceToolbarControls;
  /**
   * Nothing is set up yet. The pane's own state says so under the tab, so the
   * strip is not drawn: a full row holding a dot and two grey words pushed
   * nothing useful above that state.
   */
  readonly resting?: boolean;
  /** A wide pane has room for Lock beside Home; a narrow one keeps it in More. */
  readonly wide: boolean;
  readonly viewOnly?: { readonly onShowApproval: () => void };
  readonly onKey: (key: "home" | "lock" | "back") => void;
  readonly onScreenshot: () => void;
  readonly onMenu: (item: DeviceMenuItem) => void;
}) {
  const { controls } = props;
  const menu = controls.device ? deviceMenuItems(props) : [];
  // A tile's bar, the single row or the bottom panel's bar hosts the controls
  // when there is one; the toolbar below is for a pane that stands on its own.
  const switchable =
    props.onSelectDevice !== undefined &&
    props.devices.filter((device) => device.state !== "unavailable").length >= 2;
  // With no device chosen the title is the tool's own name, which the tab
  // above already says: the strip then holds the state alone ("Not set up").
  const named = switchable || props.title !== props.label;
  const items: DockBarItem[] = [
    ...(named
      ? [
          switchable
            ? ({
                kind: "choice",
                id: "device",
                label: "Switch device",
                compact: true,
                options: props.devices
                  .filter((device) => device.state !== "unavailable")
                  .map((device) => ({
                    id: device.id,
                    label: device.name,
                    description: [device.os, deviceStateWord(device.state)]
                      .filter(Boolean)
                      .join(" · "),
                  })),
                value: props.currentId ?? "",
                onChange: (id: string) => props.onSelectDevice?.(id),
              } satisfies DockBarItem)
            : // The separator keeps the name and its state apart: the bar's gap
              // alone read "Android emulator Not set up" as one phrase. The state
              // folds last, so the name never stands alone with a trailing dot.
              ({
                kind: "text",
                id: "device",
                text: `${props.title} ·`,
                dot: props.dot,
              } satisfies DockBarItem),
        ]
      : []),
    {
      kind: "text",
      id: "state",
      text: props.os === undefined ? props.state : `${props.os} · ${props.state}`,
      live: true,
      // The device's live state is the tool's must-read cue: it folds last,
      // and into the More menu's first row with its badge.
      cue: true,
      ...(switchable || !named ? { dot: props.dot } : {}),
    },
  ];
  if (props.viewOnly !== undefined) {
    const showApproval = props.viewOnly.onShowApproval;
    items.push({
      kind: "button",
      id: "view-only",
      label: "View only",
      title: "Show the input approval again",
      icon: EyeOff,
      words: true,
      onSelect: showApproval,
    });
  }
  if (controls.device && controls.back)
    items.push({
      kind: "button",
      id: "back",
      label: "Back",
      icon: ChevronLeft,
      disabled: !controls.hardware,
      onSelect: () => props.onKey("back"),
    });
  if (controls.device)
    items.push(
      {
        kind: "button",
        id: "home",
        label: "Home",
        icon: House,
        disabled: !controls.hardware,
        onSelect: () => props.onKey("home"),
      },
      {
        kind: "button",
        id: "screenshot",
        label: "Screenshot",
        title: "Screenshot (saved to evidence)",
        icon: Camera,
        disabled: !controls.screenshot,
        onSelect: props.onScreenshot,
      },
    );
  if (controls.device && props.wide)
    items.push({
      kind: "button",
      id: "lock",
      label: "Lock",
      icon: Lock,
      disabled: !controls.hardware,
      onSelect: () => props.onKey("lock"),
    });
  if (menu.length > 0)
    items.push({
      kind: "menu",
      id: "more",
      label: "More",
      icon: Ellipsis,
      items: menu.map((entry) => ({ id: entry.value, label: entry.label })),
      onSelect: (id) => {
        const item = menu.find((one) => one.value === id);
        if (item !== undefined) props.onMenu(item.value);
      },
    });
  const rests =
    props.resting === true && !named && props.viewOnly === undefined && menu.length === 0;
  const hosted = useDockBarControls(rests ? [] : items);
  if (rests || hosted !== undefined) return null;
  return (
    <PaneBar
      className="device-toolbar"
      lead={
        <>
          <DeviceSwitcher {...props} />
          <span className="device-toolbar__meta" aria-live="polite">
            {props.os === undefined ? null : (
              <span className="device-toolbar__os">{props.os} · </span>
            )}
            <span>{props.state}</span>
          </span>
        </>
      }
      onKeyDown={moveAlongToolbar}
      toolbarLabel={`${props.label} controls`}
    >
      {props.viewOnly === undefined ? null : (
        <OctantButton
          className="device-chip"
          onClick={props.viewOnly.onShowApproval}
          title="Show the input approval again"
          type="button"
          variant="bare"
        >
          <EyeOff aria-hidden="true" size={16} />
          View only
        </OctantButton>
      )}
      {controls.device && controls.back ? (
        <ToolbarButton
          disabled={!controls.hardware}
          icon={<ChevronLeft aria-hidden="true" size={16} />}
          label="Back"
          onClick={() => props.onKey("back")}
        />
      ) : null}
      {controls.device ? (
        <>
          <ToolbarButton
            disabled={!controls.hardware}
            icon={<House aria-hidden="true" size={16} />}
            label="Home"
            onClick={() => props.onKey("home")}
          />
          <ToolbarButton
            disabled={!controls.screenshot}
            icon={<Camera aria-hidden="true" size={16} />}
            label="Screenshot"
            onClick={props.onScreenshot}
            title="Screenshot (saved to evidence)"
          />
        </>
      ) : null}
      {controls.device && props.wide ? (
        <ToolbarButton
          disabled={!controls.hardware}
          icon={<Lock aria-hidden="true" size={16} />}
          label="Lock"
          onClick={() => props.onKey("lock")}
        />
      ) : null}
      {menu.length === 0 ? null : (
        <OctantMenu
          items={menu}
          onValueChange={(value) => {
            const item = menu.find((one) => one.value === value);
            if (item !== undefined) props.onMenu(item.value);
          }}
          selectionMode="action"
          trigger={<Ellipsis aria-hidden="true" size={16} />}
          triggerClassName="device-toolbar__more"
          triggerLabel="More"
          value=""
        />
      )}
    </PaneBar>
  );
}

export type DeviceMenuItem =
  | "type-text"
  | "open-url"
  | "record-screen"
  | "rotate"
  | "fold-shut"
  | "fold-half"
  | "fold-flat"
  | "lock"
  | "volume-up"
  | "volume-down"
  | "switch-device"
  | "diagnostics"
  | "stop-live-view"
  | "shutdown";

type DeviceMenuEntry = OctantMenuItem & { readonly value: DeviceMenuItem };

function deviceMenuItems(props: {
  readonly title: string;
  readonly wide: boolean;
  readonly controls: DeviceToolbarControls;
}): ReadonlyArray<DeviceMenuEntry> {
  const { controls } = props;
  const items: DeviceMenuEntry[] = [];
  if (controls.typeText) {
    items.push({ value: "type-text", label: "Type text…", icon: <Keyboard size={16} /> });
  }
  if (controls.openUrl) {
    items.push({ value: "open-url", label: "Open URL…", icon: <Link size={16} /> });
  }
  if (controls.rotate) {
    items.push({ value: "rotate", label: "Rotate", icon: <RotateCw size={16} /> });
  }
  if (controls.fold) {
    items.push(
      { value: "fold-shut", label: "Fold shut", icon: <Smartphone size={16} /> },
      { value: "fold-half", label: "Fold half open", icon: <ColumnsTwo size={16} /> },
      { value: "fold-flat", label: "Open flat", icon: <Tablet size={16} /> },
    );
  }
  if (controls.recordScreen) {
    items.push({
      value: "record-screen",
      label: controls.recording ? "Stop recording" : "Record screen",
      icon: controls.recording ? <Stop size={16} weight="fill" /> : <Circle size={16} />,
    });
  }
  if (controls.hardware && !props.wide) {
    items.push({ value: "lock", label: "Lock", icon: <Lock size={16} /> });
  }
  if (controls.volume) {
    items.push(
      { value: "volume-up", label: "Volume up", icon: <Volume2 size={16} /> },
      { value: "volume-down", label: "Volume down", icon: <Volume1 size={16} /> },
    );
  }
  if (controls.switchDevice) {
    items.push({ value: "switch-device", label: "Switch device…", icon: <Smartphone size={16} /> });
  }
  items.push({ value: "diagnostics", label: "Diagnostics", icon: <Activity size={16} /> });
  if (controls.stopLiveView) {
    items.push({ value: "stop-live-view", label: "Stop live view", icon: <EyeOff size={16} /> });
  }
  if (controls.shutdown) {
    items.push({ value: "shutdown", label: `Shut down ${props.title}`, icon: <Power size={16} /> });
  }
  return items;
}

function DeviceSwitcher(props: {
  readonly title: string;
  readonly dot: DeviceDot;
  readonly devices: ReadonlyArray<DeviceChoice>;
  readonly currentId?: string;
  readonly onSelectDevice?: (deviceId: string) => void;
}) {
  const name = (
    <>
      <span aria-hidden="true" className="device-dot" data-dot={props.dot} />
      <strong className="device-toolbar__name">{props.title}</strong>
    </>
  );
  const choices = props.devices.filter((device) => device.state !== "unavailable");
  if (props.onSelectDevice === undefined || choices.length < 2) {
    return <span className="device-toolbar__device">{name}</span>;
  }
  const onSelectDevice = props.onSelectDevice;
  return (
    <OctantMenu
      items={choices.map((device) => ({
        value: device.id,
        label: device.name,
        description: [device.os, deviceStateWord(device.state)].filter(Boolean).join(" · "),
      }))}
      onValueChange={onSelectDevice}
      trigger={
        <>
          {name}
          <ChevronDown aria-hidden="true" className="device-toolbar__chevron" size={12} />
        </>
      }
      triggerClassName="device-toolbar__device device-toolbar__device--switch"
      triggerLabel={`${props.title}, switch device`}
      value={props.currentId ?? ""}
    />
  );
}

function ToolbarButton(props: {
  readonly label: string;
  readonly icon: ReactNode;
  readonly onClick: () => void;
  readonly disabled: boolean;
  readonly title?: string;
}) {
  return (
    <OctantIconButton
      disabled={props.disabled}
      label={props.label}
      onClick={props.onClick}
      title={props.title ?? props.label}
      type="button"
    >
      {props.icon}
    </OctantIconButton>
  );
}

export function deviceStateWord(state: DeviceChoice["state"]): string {
  switch (state) {
    case "booted":
      return "Running";
    case "booting":
      return "Booting";
    case "shutting-down":
      return "Shutting down";
    case "shutdown":
      return "Shut down";
    case "unavailable":
      return "Unavailable";
  }
}

/**
 * Arrow keys move between the toolbar's controls, as a toolbar should; Tab
 * still leaves it. Disabled controls are skipped.
 */
function moveAlongToolbar(event: KeyboardEvent<HTMLElement>) {
  const forward = event.key === "ArrowRight";
  if (!forward && event.key !== "ArrowLeft" && event.key !== "Home" && event.key !== "End") return;
  const controls = [...event.currentTarget.querySelectorAll("button")].filter(
    (button) => !button.disabled,
  );
  const at = controls.findIndex((button) => button === document.activeElement);
  if (at < 0) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? controls.length - 1
        : (at + (forward ? 1 : -1) + controls.length) % controls.length;
  controls[next]?.focus();
}
