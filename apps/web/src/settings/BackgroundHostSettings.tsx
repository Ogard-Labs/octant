import { useEffect, useState, type ReactNode } from "react";
import type {
  BackgroundHostChange,
  BackgroundHostState,
  OctantHostBridge,
} from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow } from "./primitives";

/**
 * Settings › General › Starting and quitting: keep the host running in the background, and open the
 * app at login. Both are off until turned on. The rows exist only where the
 * desktop app offers them; a remote client and Octant Nightly have neither,
 * so a paired device can never change them. Each switch shows what the main
 * process read back from the operating system, never only what was asked.
 */
export function BackgroundHostSettings(props: {
  readonly bridge:
    | Pick<OctantHostBridge, "readBackgroundHost" | "changeBackgroundHost">
    | undefined;
  readonly focusedSetting?: string | undefined;
  /** Draws the group around the rows, or around none where they do not exist. */
  readonly frame?: (rows: ReactNode) => ReactNode;
}) {
  const read = props.bridge?.readBackgroundHost;
  const change = props.bridge?.changeBackgroundHost;
  const [state, setState] = useState<BackgroundHostState>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (read === undefined) return;
    let active = true;
    void read().then(
      (next) => {
        if (active) setState(next);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [read]);

  if (state === undefined || state.status !== "available" || change === undefined) {
    return props.frame?.(null) ?? null;
  }

  async function apply(request: BackgroundHostChange): Promise<void> {
    if (change === undefined) return;
    setBusy(true);
    try {
      setState(await change(request));
    } catch {
      // The bridge refused before main answered; read again so the switch
      // still shows what is installed.
      if (read !== undefined) setState(await read().catch(() => state));
    } finally {
      setBusy(false);
    }
  }

  const rows = (
    <>
      <SettingRow
        description="Starts Octant without a window when you sign in."
        more="Open a window from the Octant icon in the menu bar or system tray. Paired devices stay connected when you close the window. Choose Quit Octant to stop it."
        focused={props.focusedSetting === "background-host"}
        label="Keep Octant running in the background"
        scope="app"
        settingId="background-host"
      >
        <OctantSwitch
          checked={state.backgroundService}
          disabled={busy}
          label="Keep Octant running in the background"
          onCheckedChange={(checked) => void apply({ backgroundService: checked })}
        />
      </SettingRow>
      {state.openAtLogin === undefined ? null : (
        <SettingRow
          description="Opens Octant's window when you log in."
          focused={props.focusedSetting === "open-at-login"}
          label="Open Octant at login"
          scope="app"
          settingId="open-at-login"
        >
          <OctantSwitch
            checked={state.openAtLogin}
            disabled={busy}
            label="Open Octant at login"
            onCheckedChange={(checked) => void apply({ openAtLogin: checked })}
          />
        </SettingRow>
      )}
      {state.failure === undefined ? null : (
        <OctantAlert tone="danger">
          {state.failure === "background-service"
            ? "Octant could not change its background service. The switch shows what is installed now."
            : "Octant could not change its login item. The switch shows what is set now."}
        </OctantAlert>
      )}
    </>
  );
  return props.frame === undefined ? rows : props.frame(rows);
}
