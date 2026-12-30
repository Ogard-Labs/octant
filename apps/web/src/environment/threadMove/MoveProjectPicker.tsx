import { useEffect, useRef, useState } from "react";
import { useHostFederationStack } from "../../host/useHostFederationLifecycle";
import { OctantButton } from "../../ui/base/OctantButton";
import { directTransport } from "./directMoveTransport";
import type { MoveProjectChoice, PersonalMoveResult } from "@octant/contracts/thread-move-requests";
import { OctantSelectField } from "../../ui/base/OctantSelect";

export function MoveProjectPicker({
  result,
  selected,
  disabled,
  onChoose,
}: {
  readonly result: Extract<PersonalMoveResult, { status: "projects" | "scratch" }>;
  readonly selected?: string;
  readonly disabled: boolean;
  readonly onChoose: (choice: MoveProjectChoice) => void;
}) {
  if (result.status === "scratch")
    return (
      <NewScratchFolder
        key={result.destination}
        result={result}
        disabled={disabled}
        onChoose={onChoose}
      />
    );
  const { projects, name } = result;
  return (
    <>
      {!selected && <span>Choose a Project on {name}.</span>}
      <OctantSelectField
        aria-label={"Project on " + name}
        value={selected ?? ""}
        disabled={disabled}
        placeholder="Choose a Project"
        options={projects.map(({ projectId, name }) => {
          const prefix = projectId.slice(0, 8);
          const repeated = projects.some(
            (other) => other.projectId !== projectId && other.projectId.startsWith(prefix),
          );
          return { id: projectId, label: name + " · " + (repeated ? projectId : prefix) };
        })}
        onValueChange={(id) => {
          const selected = projects.find((project) => project.projectId === id);
          if (selected)
            onChoose({
              projectId: selected.projectId,
              bindingRevisionId: selected.bindingRevisionId,
            });
        }}
      />
    </>
  );
}

function NewScratchFolder({
  result,
  disabled,
  onChoose,
}: {
  readonly result: Extract<PersonalMoveResult, { status: "scratch" }>;
  readonly disabled: boolean;
  readonly onChoose: (choice: MoveProjectChoice) => void;
}) {
  const federation = useHostFederationStack();
  const { destination, name } = result;
  const [state, setState] = useState<"creating" | "failed">();
  const request = useRef<AbortController | undefined>(undefined);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = undefined;
    },
    [result],
  );
  async function create() {
    if (request.current || disabled) return;
    const current = new AbortController();
    request.current = current;
    setState("creating");
    try {
      const { createMoveScratchFolder } =
        await import("@octant/client-runtime/thread-move-request-client");
      const remote = directTransport(federation, destination);
      if (!remote || current.signal.aborted) return;
      const project = await createMoveScratchFolder(remote);
      if (project && !current.signal.aborted && directTransport(federation, destination)) {
        setState(undefined);
        onChoose(project);
        return;
      }
    } catch {
      // The folder may exist after a lost reply. Never repeat the request automatically.
    } finally {
      if (request.current === current) request.current = undefined;
    }
    if (!current.signal.aborted) setState("failed");
  }
  if (state === "failed")
    return (
      <span role="status">
        Couldn’t confirm the folder. Check {name} before creating another one.
      </span>
    );
  if (!directTransport(federation, destination))
    return <span>Pair directly with {name} with Full access to create a scratch folder.</span>;
  return (
    <>
      <span>
        This thread has no Project. Create a private scratch folder on {name}, then review the move.
        The folder stays there if you cancel.
      </span>
      <OctantButton
        size="sm"
        disabled={disabled || state === "creating"}
        onClick={() => void create()}
      >
        {state === "creating" ? "Creating folder…" : "Create folder on " + name}
      </OctantButton>
    </>
  );
}
