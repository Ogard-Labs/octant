import { lazy, Suspense, useContext, useEffect, useId, useState, type RefObject } from "react";
import { useHostProviderAccounts } from "../providers/hostProviderAccounts";
import { handoffEndpointLabel } from "../transcript/TranscriptHandoff";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { Monitor } from "../ui/icons";
import type { ContinueElsewhereProps } from "./ContinueElsewhere";
import { ContinuityScreenContext } from "./continuityScreen";
import { continuationLink } from "./continuationLink";
import "../styles/conversation-inputs.css";

const LazyModelPicker = lazy(() =>
  import("../providers/ModelPicker").then((module) => ({ default: module.ModelPicker })),
);

export default function ContinueElsewhereDialog(
  props: ContinueElsewhereProps & {
    readonly open: boolean;
    readonly source: string;
    readonly opener: RefObject<HTMLButtonElement | null>;
    readonly onClose: () => void;
  },
) {
  const { open } = props;
  const screen = useContext(ContinuityScreenContext);
  const accounts = useHostProviderAccounts();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [screens, setScreens] = useState<ReadonlyArray<string>>([]);
  const [origin, setOrigin] = useState(screen.origin);
  const [destinationScreen, setDestinationScreen] = useState<string>();
  const titleId = useId();
  useEffect(() => {
    if (open) {
      setDestinationScreen(undefined);
      setNotice(undefined);
    }
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setOrigin(screen.origin);
    setScreens([]);
    if (screen.bridge !== undefined)
      void Promise.all([
        screen.bridge.getPrivateListenerStatus(),
        screen.bridge.getRemoteDeviceInventory(),
      ])
        .then(([listener, devices]) => {
          if (cancelled) return;
          setScreens(
            devices
              .filter((device) => device.state === "active")
              .map((device) => device.deviceLabel),
          );
          if (
            listener.state === "ready" &&
            listener.certificateSource === "pasted" &&
            listener.origin !== null
          )
            setOrigin(listener.origin);
        })
        .catch(() => {
          if (!cancelled)
            setNotice("Paired screens could not be read. The provider choice remains available.");
        });
    return () => {
      cancelled = true;
    };
  }, [open, screen.bridge, screen.origin]);
  const link =
    origin === undefined ? undefined : continuationLink(origin, props.mode, props.threadId);
  async function copyTaskLink(destination: string) {
    if (link === undefined || navigator.clipboard === undefined) {
      setNotice(
        "The link could not be copied. Use the thread link or select the thread in the paired app.",
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      setDestinationScreen(destination);
      setNotice(
        `Thread link copied for ${destination}. Open it there; execution remains on this computer and no writer was cloned.`,
      );
    } catch {
      setNotice("The link could not be copied. Use the thread link above.");
    }
  }
  return (
    <OctantDialog
      label="Continue elsewhere"
      labelledBy={titleId}
      open={open}
      onClose={props.onClose}
      restoreFocus={props.opener}
      className="continuation-dialog"
    >
      <OctantDialogHeader title="Continue elsewhere" titleId={titleId} />
      <dl>
        <dt>Computer</dt>
        <dd>{screen.hostLabel ?? "This computer"}</dd>
        <dt>Controlling screen</dt>
        <dd>{screen.screenLabel ?? "This screen"}</dd>
        <dt>Source provider</dt>
        <dd>{props.source}</dd>
        <dt>Destination provider</dt>
        <dd>{handoffEndpointLabel(props.groups, accounts, props.selected)}</dd>
      </dl>
      <p>
        The same thread keeps its conversation, thread state, checkout and pending feedback on this
        computer. Nothing sends automatically.
      </p>
      <h3>Another provider</h3>
      <p>
        The next turn uses the existing handoff path. Original inputs are checked before sending;
        unsupported native continuity starts a disclosed handoff. Hidden reasoning and native writer
        identity do not move to another provider.
      </p>
      <OctantRadioGroup<ContinueElsewhereProps["policy"]>
        aria-label="Original inputs for next continuation"
        className="octant-options"
        onValueChange={props.onPolicyChange}
        value={props.policy}
      >
        <OctantRadioGroupItem<ContinueElsewhereProps["policy"]>
          className="octant-option"
          value="preserve"
        >
          <span className="octant-option__text">
            Preserve original files and images
            <span className="octant-option__detail">
              A missing or unsupported input refuses the turn before sending.
            </span>
          </span>
        </OctantRadioGroupItem>
        <OctantRadioGroupItem<ContinueElsewhereProps["policy"]>
          className="octant-option"
          value="text-only"
        >
          <span className="octant-option__text">
            Text only: omit files and images
            <span className="octant-option__detail">
              Only the next continuation leaves them out, by your explicit choice.
            </span>
          </span>
        </OctantRadioGroupItem>
      </OctantRadioGroup>
      {open ? (
        <Suspense fallback={null}>
          <LazyModelPicker
            groups={props.groups}
            selectedProviderInstanceId={props.selected.providerInstanceId}
            selectedModelId={props.selected.modelId}
            disabled={busy || props.disabled === true}
            onSelect={(selection) => {
              setBusy(true);
              void Promise.resolve(props.onProviderChange(selection))
                .then(() =>
                  setNotice(
                    "Provider selection requested. Review the current destination in the composer; your draft remains unsent.",
                  ),
                )
                .catch(() =>
                  setNotice("The provider change was refused. Your draft and inputs are kept."),
                )
                .finally(() => setBusy(false));
            }}
          />
        </Suspense>
      ) : null}
      <h3>Another screen, same computer</h3>
      {destinationScreen === undefined ? null : (
        <p>
          Destination screen: {destinationScreen}. Computer: {screen.hostLabel ?? "This computer"}.
        </p>
      )}
      <p>
        Open this exact thread from an already paired screen. Execution and the native writer stay
        on this computer. Unsent drafts and local view state stay on this screen; inputs kept on
        this computer and pending feedback remain with the thread.
      </p>
      {screens.length === 0 ? (
        <p>No paired screens are listed here.</p>
      ) : (
        <ul className="continuation-dialog__screens">
          {screens.map((label, index) => (
            <li className="continuation-dialog__screen" key={`${label}:${index}`}>
              <Monitor aria-hidden="true" size={16} />
              {label}
              <span className="continuation-dialog__screen-state">paired</span>
              <OctantButton
                aria-label={`Copy thread link for ${label}`}
                variant="secondary"
                size="sm"
                disabled={link === undefined}
                onClick={() => void copyTaskLink(label)}
              >
                Copy thread link
              </OctantButton>
            </li>
          ))}
        </ul>
      )}
      {link === undefined ? (
        <p>
          A browser thread link is unavailable for this connection. Use the existing paired app and
          select this thread: {props.threadId}.
        </p>
      ) : (
        <div className="continuation-dialog__links">
          <OctantButton
            variant="secondary"
            size="sm"
            onClick={() => void copyTaskLink("another paired screen")}
          >
            Copy thread link
          </OctantButton>
          <a href={link} target="_blank" rel="noreferrer">
            Open thread link
          </a>
        </div>
      )}
      {notice === undefined ? null : <p role="status">{notice}</p>}
      <OctantDialogFooter>
        <OctantButton variant="secondary" onClick={props.onClose}>
          Close
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
