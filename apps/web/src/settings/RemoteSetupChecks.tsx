import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import type { ShieldServersClient } from "@octant/client-runtime/shield-servers-client";
import type {
  RemoteSetupCheckReason,
  RemoteSetupCheckResult,
} from "@octant/contracts/remote-setup";
import type { ShieldServer } from "@octant/contracts/shield-servers";
import { useEffect, useId, useRef, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import type { PrivateListenerPublicStatus } from "../shell/hostBridge";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SettingRow } from "./primitives";
import type { RemoteSetupIntent } from "./RemoteSetupGuide";
import { useServerPicker } from "./useServerPicker";

const REMEDIES: Readonly<Record<RemoteSetupCheckReason, string>> = {
  ready:
    "The read-only SSH check completed. This proves this connection only; no thread was started.",
  "needs-person":
    "Run server checks at this computer or from a device its person paired. Restricted sessions cannot probe servers.",
  "needs-local-window":
    "Run server checks in the Octant window on the computer running Octant. A paired client cannot administer its servers.",
  "server-not-registered": "Register this server under Your servers before checking it.",
  "registration-changed":
    "The registered server changed during the check. Inspect its alias and login user, then check again.",
  "missing-agent":
    "No SSH agent is available to Octant. Start or unlock your agent on this computer and load the intended key, then check again.",
  "authentication-refused":
    "SSH could not authenticate. Check the agent's loaded key and the registered login user on this computer. Never paste a private key into a thread.",
  "key-confirmation-required": "This server's key needs a confirmation at this computer.",
  "kept-key-unsupported":
    "This check uses this computer's SSH agent. It cannot verify a key Octant keeps. Use the existing server key controls; no key was created or changed.",
  "unknown-identity":
    "SSH reports an unknown server identity. Make your own first SSH connection on this computer and verify its fingerprint independently, then check again. Octant cannot accept it for you.",
  "changed-identity":
    "SSH reports a changed or revoked server identity. Stop and verify the change with the server administrator before correcting your known hosts. Octant has accepted nothing.",
  "host-unavailable":
    "The server did not answer this check. Check its address, network and awake state, then check again. No uncertain command is restarted.",
  "directory-unavailable":
    "SSH answered, but that directory could not be opened. Correct the absolute path or its access on the server, then check again.",
  "unsupported-runtime":
    "Server Projects use Octant Harness. Native provider runtimes run on this computer and cannot execute this server Project. Choose Octant Harness; this does not test a provider installation.",
  "probe-unavailable":
    "The server did not return the expected POSIX shell and directory response. Check that its login can run sh and pwd. No thread was started.",
  cancelled:
    "The check stopped. Its last result does not establish connectivity. Check again when ready.",
  busy: "Other setup checks are still finishing. Wait briefly, then check again.",
};

type Phase = "idle" | "checking" | "reconnecting" | "connected" | "disconnected" | "stopped";
export function RemoteSetupChecks(props: {
  readonly intent: RemoteSetupIntent;
  readonly client?: Pick<ServerProjectsClient, "check"> | undefined;
  readonly servers?: Pick<ShieldServersClient, "read"> | undefined;
  readonly readHostStatus?: (() => Promise<PrivateListenerPublicStatus>) | undefined;
}) {
  const id = useId();
  const display = useSettingsDisplay();
  const [servers, setServers] = useState<ReadonlyArray<ShieldServer>>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [registryRevision, setRegistryRevision] = useState(0);
  const [serverId, setServerId] = useState<ShieldServer["serverId"]>();
  const picker = useServerPicker(servers);
  const selected = servers?.find((entry) => entry.serverId === serverId);
  const [folder, setFolder] = useState("");
  const [runtime, setRuntime] = useState("octant-harness");
  const [phase, setPhase] = useState<Phase>("idle");
  const [result, setResult] = useState<RemoteSetupCheckResult>();
  const [hostMessage, setHostMessage] = useState<string>();
  const active = useRef<AbortController>(undefined);
  const sequence = useRef(0);
  const host = props.intent === "control-host";
  const busy = phase === "checking" || phase === "reconnecting";
  const invalidate = () => {
    sequence.current++;
    active.current?.abort();
    active.current = undefined;
    setResult(undefined);
    setHostMessage(undefined);
    setPhase("idle");
  };
  useEffect(() => {
    if (host || props.servers === undefined) return;
    const abort = new AbortController();
    let current = true;
    const timer = setTimeout(() => {
      abort.abort();
      if (current) setLoadFailed(true);
    }, 5_000);
    void props.servers
      .read(undefined, abort.signal)
      .then((view) => {
        if (!current || abort.signal.aborted) return;
        setServers(view.servers);
        setServerId((current) =>
          view.servers.some((entry) => entry.serverId === current) ? current : undefined,
        );
        setLoadFailed(false);
      })
      .catch(() => {
        if (current) setLoadFailed(true);
      })
      .finally(() => clearTimeout(timer));
    return () => {
      current = false;
      abort.abort();
      clearTimeout(timer);
    };
  }, [host, props.servers, registryRevision]);
  useEffect(
    () => () => {
      sequence.current++;
      active.current?.abort();
    },
    [],
  );

  const run = async () => {
    if (busy) return;
    if (!host && (selected === undefined || props.client?.check === undefined)) return;
    const attempt = ++sequence.current;
    const abort = new AbortController();
    active.current = abort;
    setPhase(phase === "disconnected" || phase === "stopped" ? "reconnecting" : "checking");
    setResult(undefined);
    setHostMessage(undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => {
          abort.abort();
          resolve("timeout");
        }, 15_000);
      });
      if (host) {
        const read = props.readHostStatus;
        if (read === undefined) return;
        const answer = await Promise.race([read(), timeout]);
        if (sequence.current !== attempt) return;
        const ready = answer !== "timeout" && answer.enabled && answer.state === "ready";
        setPhase(ready ? "connected" : "stopped");
        setHostMessage(
          ready
            ? "This computer reports its private listener ready now. Pair a device through the existing controls to verify access from that device; this is not a remote reachability test."
            : "This computer's listener is stopped or unavailable. Check its network and awake state, then use the listener controls below. Rechecking does not enable or restart it.",
        );
      } else if (selected !== undefined && props.client?.check !== undefined) {
        const answer = await Promise.race([
          props.client.check(
            {
              serverId: selected.serverId,
              runtime: runtime === "octant-harness" ? "octant-harness" : "native-provider",
              ...(props.intent === "server-folder" ? { folder: folder.trim() } : {}),
            },
            abort.signal,
          ),
          timeout,
        ]);
        if (sequence.current !== attempt) return;
        const checked: RemoteSetupCheckResult =
          answer === "timeout" ? { status: "disconnected", reason: "host-unavailable" } : answer;
        setResult(checked);
        setPhase(checked.status);
      }
    } catch {
      if (sequence.current !== attempt) return;
      setPhase("disconnected");
      setHostMessage(
        "Octant on this computer could not answer. Check that it is running, awake and reachable, then recheck. No thread or command is restarted.",
      );
    } finally {
      clearTimeout(timer);
      if (sequence.current === attempt) active.current = undefined;
    }
  };
  const phaseWord =
    phase === "idle"
      ? "Not checked"
      : phase === "checking"
        ? "Checking…"
        : phase === "reconnecting"
          ? "Reconnecting…"
          : phase === "connected"
            ? host
              ? "Ready"
              : "Connected"
            : phase === "disconnected"
              ? "Disconnected"
              : "Stopped";
  // Why the check cannot run here, as the row's sentence and what to do instead.
  const unavailable: readonly [string, string] | undefined = host
    ? props.readHostStatus === undefined
      ? [
          "These checks need the Octant desktop app on that computer.",
          "Open Computers & devices in its Settings and check the listener there.",
        ]
      : undefined
    : props.client?.check === undefined
      ? [
          "Read-only connection checks are unavailable from this Octant version or client.",
          "Use the existing server controls; no connection has been proved.",
        ]
      : undefined;
  const steps = host ? undefined : (
    <ol className="remote-setup__steps">
      <li>Check registration, runtime support and this computer’s SSH agent.</li>
      <li>
        Open a fresh SSH connection with strict identity checking and noninteractive authentication.
      </li>
      <li>
        Read the server’s current directory
        {props.intent === "server-folder" ? " after opening the directory above" : ""}.
      </li>
    </ol>
  );
  const answer = [
    result === undefined ? undefined : REMEDIES[result.reason],
    result?.folder === undefined
      ? undefined
      : `Server directory: ${display.text(result.folder, "host")}`,
    hostMessage,
  ].filter((line): line is string => line !== undefined);
  // The checks are rows of the guide's group: what to check, then the check
  // with its state and its button at the row's end, then what it found. As a
  // sentence, two loose buttons and a bare "Not checked" under one another
  // they read as a form dropped into the card.
  return (
    <>
      {host ? null : (
        <SettingRow
          description={
            props.servers === undefined
              ? "Servers cannot be registered here. Use the Octant app on the computer running Octant."
              : servers === undefined && !loadFailed
                ? "Loading registered servers…"
                : servers !== undefined && servers.length === 0
                  ? "Register a server under Your servers first, then check it here."
                  : "The SSH alias and login user registered under Your servers."
          }
          htmlFor={`${id}-server`}
          label="Registered server to check"
          scope="host"
          settingId="remote-setup-server"
        >
          {props.servers === undefined ? null : (
            <div className="host-settings__controls">
              {servers === undefined || servers.length === 0 ? null : (
                <OctantSelectField
                  id={`${id}-server`}
                  value={selected === undefined ? "" : picker.optionId(selected.serverId)}
                  placeholder="Choose a server"
                  options={picker.options}
                  onValueChange={(value) => {
                    const choice = picker.serverForOption(value);
                    if (choice === undefined) return;
                    invalidate();
                    setServerId(choice.serverId);
                  }}
                  disabled={busy}
                />
              )}
              <OctantButton
                aria-label="Reload registered servers"
                size="sm"
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  invalidate();
                  setLoadFailed(false);
                  setServers(undefined);
                  setRegistryRevision((value) => value + 1);
                }}
              >
                Reload
              </OctantButton>
            </div>
          )}
        </SettingRow>
      )}
      {!host && loadFailed ? (
        <OctantAlert layout="row" tone="danger">
          This computer could not load registered servers. Reload to recheck; no SSH connection was
          started.
        </OctantAlert>
      ) : null}
      {!host && props.intent === "server-folder" && servers !== undefined && servers.length > 0 ? (
        <>
          <SettingRow
            description="An absolute path the server Project would use."
            htmlFor={`${id}-folder`}
            label="Directory to check on the server"
            scope="host"
            settingId="remote-setup-folder"
          >
            <OctantInput
              id={`${id}-folder`}
              {...display.field(
                folder,
                (value) => {
                  invalidate();
                  setFolder(value);
                },
                "host",
              )}
              placeholder="/srv/website"
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
            />
          </SettingRow>
          <SettingRow
            description="Server Projects run on Octant Harness."
            htmlFor={`${id}-runtime`}
            label="Runtime for this server Project"
            scope="host"
            settingId="remote-setup-runtime"
          >
            <OctantSelectField
              id={`${id}-runtime`}
              value={runtime}
              options={[
                { id: "octant-harness", label: "Octant Harness" },
                { id: "native-provider", label: "Native provider runtime" },
              ]}
              onValueChange={(value) => {
                invalidate();
                setRuntime(value);
              }}
              disabled={busy}
            />
          </SettingRow>
        </>
      ) : null}
      <SettingRow
        description={
          unavailable?.[0] ??
          "Check readiness without starting a thread or changing registration, keys or SSH trust."
        }
        label="Read-only checks"
        {...(unavailable === undefined && steps === undefined
          ? {}
          : {
              more: (
                <>
                  {unavailable === undefined ? null : <p>{unavailable[1]}</p>}
                  {steps}
                </>
              ),
            })}
        scope="host"
        settingId="remote-setup-checks"
      >
        <div className="host-settings__controls">
          {/* The state is the row's meta text, as Computer use's Working test
              says it: a chip of the same 7% fill beside the button read as a
              second, dimmed button. Once a check has answered, the answer
              under the row says it, so the word gives way: "Stopped" beside
              the button and again in the answer said one thing twice. The
              element stays, emptied, so the next "Checking…" is a change
              to a live region that already stands and is read aloud. */}
          <span aria-busy={busy} aria-live="polite" className="oct-meta remote-setup__phase">
            {answer.length > 0 && !busy ? null : phaseWord}
          </span>
          {busy ? (
            <OctantButton
              size="sm"
              type="button"
              variant="secondary"
              onClick={() => {
                sequence.current++;
                active.current?.abort();
                active.current = undefined;
                setPhase("stopped");
                setResult({ status: "stopped", reason: "cancelled" });
              }}
            >
              Stop check
            </OctantButton>
          ) : null}
          <OctantButton
            size="sm"
            type="button"
            variant="secondary"
            onClick={() => void run()}
            disabled={
              busy ||
              (host
                ? props.readHostStatus === undefined
                : props.client?.check === undefined ||
                  selected === undefined ||
                  (props.intent === "server-folder" && !folder.trim().startsWith("/")))
            }
          >
            {phase === "idle" ? "Run read-only checks" : "Check again"}
          </OctantButton>
        </div>
      </SettingRow>
      {answer.length === 0 ? null : (
        <OctantAlert
          layout="row"
          role="status"
          tone={phase === "connected" ? "success" : phase === "stopped" ? "neutral" : "warning"}
        >
          {answer.join(" ")}
        </OctantAlert>
      )}
    </>
  );
}
