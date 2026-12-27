import { useEffect, useRef, useState } from "react";
import { Alert } from "react-native";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import {
  answerPhoneContinuation,
  phoneWorkspace,
} from "@octant/client-runtime/continue-on-desktop";
import type { WorkspaceCommand, WorkspaceContinuity } from "@octant/contracts/continue-on-desktop";
import { nativeAppActivity } from "../runtime/usePolledResource";
import { ListRow } from "../ui/NativeChrome";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { t } from "../language/translate";

export function WorkspaceContinuityRows(props: {
  readonly transport: MobileRemoteTransport;
  readonly row: MobileInboxRow;
  readonly view: WorkspaceCommand["view"];
  readonly onOpen: (row: MobileInboxRow, view: WorkspaceCommand["view"]) => void;
}) {
  const {
    transport,
    view,
    row: { hostId, mode, threadId },
  } = props;
  const [state, setState] = useState<WorkspaceContinuity>();
  const [busy, setBusy] = useState(false);
  const active = useRef<MobileRemoteTransport | undefined>(undefined);
  useEffect(() => {
    active.current = transport;
    setState(undefined);
    setBusy(false);
    let current = true;
    void phoneWorkspace(transport, hostId, {
      kind: "workspace",
      action: "read",
      view,
      mode,
      threadId,
    }).then((result) => {
      if (current) setState(result);
    });
    return () => {
      active.current = undefined;
      current = false;
    };
  }, [transport, hostId, mode, threadId, view]);
  if (!state) return null;
  const recent = state.recent;
  async function update(action: "enable" | "disable") {
    setBusy(true);
    const result = await phoneWorkspace(transport, hostId, {
      kind: "workspace",
      action,
      view,
      mode,
      threadId,
    });
    if (active.current !== transport) return;
    setBusy(false);
    if (!nativeAppActivity.isActive()) return;
    if (result) setState(result);
    else Alert.alert(t("Couldn’t update workspace history"));
  }
  async function resume(requestId: string) {
    setBusy(true);
    const result = await answerPhoneContinuation(transport, hostId, "resume", requestId);
    if (active.current !== transport) return;
    setBusy(false);
    if (!nativeAppActivity.isActive()) return;
    if (!result) return Alert.alert(t("This view is no longer available."));
    const row: MobileInboxRow = {
      hostId,
      mode: result.target.mode,
      threadId: result.target.threadId,
      title: result.title,
      ...(result.projectId === undefined ? {} : { projectId: result.projectId }),
      status: "active",
      freshness: new Date(0).toISOString(),
    };
    props.onOpen(row, result.view ?? "conversation");
  }
  return (
    <>
      <ListRow
        label={t("Remember Project and view")}
        value={state.enabled ? t("On") : t("Off")}
        accessory="none"
        detail={
          state.lastDevice
            ? t`Last opened on ${formatScreenshotSafeLabel(state.lastDevice)}`
            : t(
                "Until this host restarts. Turn it on under Continue on phone on your computer too.",
              )
        }
        disabled={busy}
        onPress={() => void update(state.enabled ? "disable" : "enable")}
        testID="mobile-workspace-memory"
      />
      {recent && (
        <ListRow
          label={t`Resume ${recent.view} from ${formatScreenshotSafeLabel(recent.device)}`}
          detail={formatScreenshotSafeLabel(recent.title)}
          disabled={busy}
          onPress={() => void resume(recent.requestId)}
          testID="mobile-workspace-resume"
        />
      )}
    </>
  );
}
