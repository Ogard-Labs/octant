import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useHostNames, useSettingsDisplay } from "../privacy/displayMask";
import type { ServerProjectsClient } from "@octant/client-runtime/server-projects-client";
import type {
  CloudMachine,
  CloudMachinesCommand,
  CloudMachinesView,
} from "@octant/contracts/cloud-machines";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantField, OctantFieldDescription, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { THREAD_SCOPE_LABELS } from "../shell/threadScopeLabels";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { SettingsEmptyRow, SettingsFold } from "./primitives";
import { SettingsFormDialog } from "./SettingsFormDialog";
import { absoluteTimeFormatter } from "../lib/relativeTime";

export type CloudMachinesClient = Required<
  Pick<ServerProjectsClient, "cloudMachinesRead" | "cloudMachinesCommand">
>;

export const CLOUD_MACHINES_INTRO =
  "Octant can create machines in your Boat.dev account and bind each one to a server Project. The state and cost shown here come from your provider.";

/** What a suspended machine's Project says where its calls are refused. */
export const CLOUD_MACHINE_SUSPENDED_NOTICE =
  "This machine is suspended; resume it first. Its Project's turns and commands are refused until then.";

const STATE_LABELS: Readonly<Record<NonNullable<CloudMachine["state"]>, string>> = {
  provisioning: "Provisioning",
  running: "Running",
  suspending: "Suspending",
  suspended: "Suspended",
  resuming: "Resuming",
  destroying: "Destroying",
  destroyed: "Destroyed",
  unknown: "State unknown",
};

function stateLabel(machine: CloudMachine): string {
  switch (machine.lifecycle) {
    case "creating":
      return "Creating";
    case "creation-refused":
      return "Not created";
    case "creation-uncertain":
      return "Creation uncertain";
    case "destroyed":
      return "Destroyed";
    case "created":
      return machine.state === undefined ? "State unknown" : STATE_LABELS[machine.state];
  }
}

function isLive(machine: CloudMachine): boolean {
  return machine.lifecycle !== "destroyed" && machine.lifecycle !== "creation-refused";
}

function seen(at: string): string {
  return absoluteTimeFormatter.format(at);
}

/**
 * Settings › Computers & devices › Your servers: machines in the person's own cloud
 * account. Keep live machines and their controls available even when new
 * machines cannot be created. The host decides whether each act is allowed.
 */
export function CloudMachinesSettings(props: {
  readonly client: CloudMachinesClient;
  readonly provisioningEnabled: boolean;
  /** Bumped when a change elsewhere (a Project row's Resume) may have moved a machine. */
  readonly revision?: number;
  /** A machine's server Project may have been bound or changed. */
  readonly onChanged?: () => void;
}) {
  const display = useSettingsDisplay();
  const { client, onChanged } = props;
  const fieldId = useId();
  const [view, setView] = useState<CloudMachinesView | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [createProblem, setCreateProblem] = useState<string | undefined>(undefined);
  const [confirming, setConfirming] = useState<
    | {
        readonly machineId: CloudMachine["id"];
        readonly name: string;
        readonly confirmation: string;
      }
    | undefined
  >(undefined);
  const [targetId, setTargetId] = useState("");
  const [name, setName] = useState("");
  const [folder, setFolder] = useState("");
  const [mode, setMode] = useState<FolderBoundRoute>(THREAD_ROUTE.checkout);
  const [image, setImage] = useState("");
  const [size, setSize] = useState("");
  const [region, setRegion] = useState("");
  const [environment, setEnvironment] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [credentialReference, setCredentialReference] = useState("");
  const [setupScript, setSetupScript] = useState("");
  const [creating, setCreating] = useState(false);
  const createOpener = useRef<HTMLButtonElement>(null);

  const revision = props.revision ?? 0;
  const load = useCallback(async () => {
    try {
      setView(await client.cloudMachinesRead());
    } catch {
      // Refused here (a restricted device) or unavailable: the section stays absent.
      setView(undefined);
    }
  }, [client]);
  useEffect(() => {
    void load();
  }, [load, revision]);

  async function send(
    command: CloudMachinesCommand,
    report: (message: string | undefined) => void = setProblem,
  ): Promise<boolean> {
    report(undefined);
    setBusy(true);
    try {
      const result = await client.cloudMachinesCommand(command);
      if (result.kind === "cloud-machines-updated") {
        setView(result.view);
        onChanged?.();
        return true;
      }
      if (result.kind === "cloud-machine-destroy-confirmation") {
        setConfirming({
          machineId: result.machineId,
          name: result.name,
          confirmation: result.confirmation,
        });
        return true;
      }
      if (result.kind === "cloud-machines-refused") {
        report(result.message);
        // A refused act may still have recorded what the provider said.
        void load();
        return false;
      }
      return true;
    } catch {
      report("The cloud machine change could not be sent to this computer.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  const machineName = useHostNames(view?.machines.map((machine) => machine.id) ?? [], "Machine");
  if (view === undefined) return null;
  const targets = props.provisioningEnabled ? view.targets : [];
  if (targets.length === 0 && !view.machines.some(isLive)) return null;

  const chosenTarget = targets.find((target) => target.targetId === targetId) ?? targets[0];
  const ready =
    chosenTarget !== undefined &&
    name.trim() !== "" &&
    folder.trim().startsWith("/") &&
    image.trim() !== "" &&
    size.trim() !== "" &&
    region.trim() !== "" &&
    (apiKey.trim() !== "" || credentialReference.trim() !== "");
  // What Create machine waits for, the first missing value in the form's order.
  const heldBecause =
    name.trim() === ""
      ? "Name the machine and its Project."
      : !folder.trim().startsWith("/")
        ? "Give the folder on the machine as a path from /."
        : image.trim() === "" || size.trim() === "" || region.trim() === ""
          ? "Fill in the image, size and region."
          : apiKey.trim() === "" && credentialReference.trim() === ""
            ? "Paste an API key or a saved reference."
            : undefined;

  async function createMachine() {
    if (!ready || chosenTarget === undefined) return;
    let reference = credentialReference.trim();
    if (apiKey.trim() !== "") {
      setCreateProblem(undefined);
      setBusy(true);
      let stored;
      try {
        stored = await client.cloudMachinesCommand({
          kind: "store-cloud-machine-credential",
          credential: apiKey.trim(),
        });
      } catch {
        setCreateProblem("The cloud account API key could not be stored on this computer.");
        setBusy(false);
        return;
      }
      if (stored.kind !== "cloud-machine-credential-stored") {
        setCreateProblem(
          stored.kind === "cloud-machines-refused"
            ? stored.message
            : "The cloud account API key could not be stored.",
        );
        setBusy(false);
        return;
      }
      reference = String(stored.credentialReference);
      setApiKey("");
      setCredentialReference(reference);
      setBusy(false);
    }
    const created = await send(
      {
        kind: "create-cloud-machine",
        targetId: chosenTarget.targetId,
        name: name.trim(),
        folder: folder.trim(),
        credentialReference: reference,
        recipe: {
          image: image.trim(),
          size: size.trim(),
          region: region.trim(),
          ...(environment.trim() === "" ? {} : { environment: environment.trim() }),
          ...(setupScript.trim() === "" ? {} : { setupScript }),
        },
        ...(mode === THREAD_ROUTE.folder ? { mode: THREAD_ROUTE.folder } : {}),
      },
      setCreateProblem,
    );
    if (!created) return;
    setName("");
    setFolder("");
    setEnvironment("");
    setSetupScript("");
    setCreating(false);
  }

  return (
    // A fold row of the group it is placed in, so its dialogs live inside it.
    <SettingsFold
      defaultOpen={view.machines.length > 0}
      state={
        view.machines.length === 0
          ? "No cloud machines"
          : view.machines.length === 1
            ? "1 cloud machine"
            : `${view.machines.length} cloud machines`
      }
      title="Machines in your cloud account"
    >
      <p className="shield-servers__note">{CLOUD_MACHINES_INTRO}</p>
      {view.machines.length === 0 ? (
        <SettingsEmptyRow>No machines were created.</SettingsEmptyRow>
      ) : (
        <ul aria-label="Cloud machines" className="shield-servers__list">
          {view.machines.map((machine) => {
            const name = machineName(machine.id, machine.name);
            const machineId = machine.id;
            const created = machine.lifecycle === "created";
            // Turning off provisioning still lets people manage existing machines.
            const target = view.targets.find((entry) => entry.targetId === machine.targetId);
            const manageable = created && target !== undefined;
            const unanswered = machine.lifecycle === "creation-uncertain" && target !== undefined;
            return (
              <li className="shield-servers__server" key={String(machineId)}>
                <span className="shield-servers__name">{name}</span>
                <span className="shield-servers__login">
                  {stateLabel(machine)} ·{" "}
                  {display.text(target?.displayName ?? machine.targetId, "account")}
                  {machine.stateObservedAt === undefined
                    ? ""
                    : ` · last seen ${seen(machine.stateObservedAt)}`}
                </span>
                <span className="shield-servers__row-actions">
                  {unanswered ? (
                    <OctantButton
                      aria-label={`Check again for ${name}`}
                      disabled={busy}
                      onClick={() => void send({ kind: "refresh-cloud-machine", machineId })}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Check again
                    </OctantButton>
                  ) : null}
                  {manageable ? (
                    <OctantButton
                      aria-label={`Refresh ${name}`}
                      disabled={busy}
                      onClick={() => void send({ kind: "refresh-cloud-machine", machineId })}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Refresh
                    </OctantButton>
                  ) : null}
                  {manageable && machine.state === "running" ? (
                    <OctantButton
                      aria-label={`Suspend ${name}`}
                      disabled={busy}
                      onClick={() => void send({ kind: "suspend-cloud-machine", machineId })}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Suspend
                    </OctantButton>
                  ) : null}
                  {manageable && machine.state === "suspended" ? (
                    <OctantButton
                      aria-label={`Resume ${name}`}
                      disabled={busy}
                      onClick={() => void send({ kind: "resume-cloud-machine", machineId })}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Resume
                    </OctantButton>
                  ) : null}
                  {created && machine.projectId === undefined ? (
                    <OctantButton
                      aria-label={`Bind a Project on ${name}`}
                      disabled={busy}
                      onClick={() => void send({ kind: "bind-cloud-machine-project", machineId })}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Bind Project
                    </OctantButton>
                  ) : null}
                  {manageable ? (
                    <OctantButton
                      aria-label={`Destroy ${name}`}
                      disabled={busy}
                      onClick={() =>
                        void send({ kind: "request-cloud-machine-destroy", machineId })
                      }
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Destroy…
                    </OctantButton>
                  ) : null}
                </span>
                <div className="basis-full min-w-0">
                  {target === undefined && isLive(machine) ? (
                    <p className="shield-servers__login">
                      This provider is unavailable in Octant. Check the machine directly in your
                      cloud account. Charges may continue.
                    </p>
                  ) : null}
                  {machine.costPerHour === undefined ? null : (
                    <p className="shield-servers__login">
                      {display.text(
                        `${machine.costPerHour.amount} ${machine.costPerHour.currency}`,
                        "billing",
                      )}{" "}
                      per hour, as reported by {display.text(machine.costPerHour.source, "billing")}{" "}
                      at {seen(machine.costPerHour.observedAt)}
                    </p>
                  )}
                  {created && machine.endpoint !== undefined ? (
                    <p className="shield-servers__login">
                      {display.text(`${machine.endpoint.user}@${machine.endpoint.host}`, "host")} ·{" "}
                      {machine.endpoint.hostKeys === undefined
                        ? "host key not reported; your known hosts decide"
                        : "host key pinned as the provider reported it"}
                    </p>
                  ) : null}
                  {created && machine.endpoint === undefined ? (
                    <p className="shield-servers__login">
                      This machine exists and may cost money, but Octant is not connected to it yet.
                      Choose Bind Project to connect, or destroy it.
                    </p>
                  ) : null}
                  {isLive(machine) && machine.recipe.environment !== undefined ? (
                    <p className="shield-servers__login">
                      Account environment: {display.text(machine.recipe.environment, "account")}.
                      Anything running on this machine can read what it holds.
                    </p>
                  ) : null}
                  {machine.detail === undefined ? null : (
                    <p className="shield-servers__login">{display.text(machine.detail, "host")}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div aria-live="polite">
        {problem === undefined ? null : (
          <OctantAlert className="shield-servers__problem" tone="danger">
            {display.text(problem)}
          </OctantAlert>
        )}
      </div>
      {chosenTarget === undefined ? null : (
        <div className="shield-servers__actions">
          <OctantButton
            disabled={busy}
            onClick={() => setCreating(true)}
            ref={createOpener}
            size="sm"
            type="button"
            variant="secondary"
          >
            Create a machine…
          </OctantButton>
        </div>
      )}
      <OctantDialogPresence>
        {confirming === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Destroy machine"
            destructive
            onCancel={() => setConfirming(undefined)}
            onConfirm={() => {
              const answer = confirming;
              setConfirming(undefined);
              void send({
                kind: "destroy-cloud-machine",
                machineId: answer.machineId,
                confirmation: answer.confirmation,
              });
            }}
            pending={busy}
            title={`Destroy ${machineName(confirming.machineId, confirming.name)}?`}
          >
            Your provider deletes this machine and everything on it, and it stops costing your
            account money. This cannot be undone. Its server Project and server registration stay
            for you to remove.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      {chosenTarget === undefined ? null : (
        <SettingsFormDialog
          description="Your provider makes the machine from this recipe. Octant links a server Project to the folder once it answers."
          onClose={() => {
            setCreateProblem(undefined);
            setCreating(false);
          }}
          onSubmit={() => void createMachine()}
          open={creating}
          pending={busy}
          problem={
            createProblem === undefined ? undefined : (
              <OctantAlert className="shield-servers__problem" tone="danger">
                {display.text(createProblem)}
              </OctantAlert>
            )
          }
          reason={heldBecause}
          restoreFocus={createOpener}
          submitDisabled={!ready}
          submitLabel={busy ? "Asking your provider…" : "Create machine"}
          title="Create a cloud machine"
        >
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-target`}>Cloud</OctantFieldLabel>
            <OctantSelectField
              aria-label="Cloud"
              id={`${fieldId}-target`}
              onValueChange={(next) => setTargetId(next)}
              options={targets.map((target) => ({
                id: target.targetId,
                label: display.text(target.displayName, "account"),
              }))}
              value={chosenTarget.targetId}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-name`}>
              Machine and Project name
            </OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={`${fieldId}-name`}
              placeholder="For example, Build box"
              type="text"
              {...display.field(name, setName, "host")}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-mode`}>Project kind</OctantFieldLabel>
            <OctantSelectField
              aria-label="Project kind"
              id={`${fieldId}-mode`}
              onValueChange={(next) =>
                setMode(next === THREAD_ROUTE.folder ? THREAD_ROUTE.folder : THREAD_ROUTE.checkout)
              }
              options={[
                { id: THREAD_ROUTE.checkout, label: THREAD_SCOPE_LABELS[THREAD_ROUTE.checkout] },
                { id: THREAD_ROUTE.folder, label: THREAD_SCOPE_LABELS[THREAD_ROUTE.folder] },
              ]}
              value={mode}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-folder`}>Folder on the machine</OctantFieldLabel>
            <OctantInput
              autoCapitalize="off"
              autoComplete="off"
              id={`${fieldId}-folder`}
              placeholder="/home/octant/work"
              spellCheck={false}
              type="text"
              {...display.field(folder, setFolder)}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-image`}>Image</OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={`${fieldId}-image`}
              spellCheck={false}
              type="text"
              {...display.field(image, setImage)}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-size`}>Size</OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={`${fieldId}-size`}
              spellCheck={false}
              type="text"
              {...display.field(size, setSize)}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-region`}>Region</OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={`${fieldId}-region`}
              spellCheck={false}
              type="text"
              {...display.field(region, setRegion)}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-environment`}>
              Account environment (optional)
            </OctantFieldLabel>
            <OctantInput
              aria-describedby={`${fieldId}-environment-note`}
              autoCapitalize="off"
              autoComplete="off"
              id={`${fieldId}-environment`}
              spellCheck={false}
              type="text"
              {...display.field(environment, setEnvironment, "account")}
            />
            <OctantFieldDescription id={`${fieldId}-environment-note`}>
              Leave blank to keep your account's secrets, GitHub login and AI sign-ins off the
              machine. Name an environment to put what it holds on the machine, where anything
              running there can read it.
            </OctantFieldDescription>
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-api-key`}>
              Cloud account API key
            </OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={`${fieldId}-api-key`}
              placeholder="Paste a new API key, or leave blank to reuse a saved reference below"
              spellCheck={false}
              type="password"
              {...display.field(apiKey, setApiKey, "secret")}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-credential`}>
              Cloud account credential reference
            </OctantFieldLabel>
            <OctantInput
              autoComplete="off"
              id={`${fieldId}-credential`}
              placeholder="Filled automatically after you save an API key"
              spellCheck={false}
              type="text"
              {...display.field(credentialReference, setCredentialReference, "secret")}
            />
          </OctantField>
          <OctantField>
            <OctantFieldLabel htmlFor={`${fieldId}-setup`}>
              Setup script (optional)
            </OctantFieldLabel>
            <OctantTextarea
              id={`${fieldId}-setup`}
              rows={3}
              spellCheck={false}
              {...display.field(setupScript, setSetupScript, "secret")}
            />
          </OctantField>
        </SettingsFormDialog>
      )}
    </SettingsFold>
  );
}
