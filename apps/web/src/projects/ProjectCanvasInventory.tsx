import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasInventoryEntry, ProjectId } from "@octant/contracts";
import { useEffect, useMemo, useState } from "react";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";

export interface ProjectCanvasInventoryProps {
  readonly client?: CanvasClient;
  readonly onOpenCanvas: (entry: CanvasInventoryEntry) => void;
  readonly projectId: ProjectId;
}

export function ProjectCanvasInventory(props: ProjectCanvasInventoryProps) {
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<ReadonlyArray<CanvasInventoryEntry>>([]);
  const [status, setStatus] = useState("");
  // Filtering waits for typing to settle so each pause asks the host once.
  const debouncedQuery = useDebouncedValue(query, 250);
  const hideWhenEmpty =
    query.trim() === "" && entries.length === 0 && status === "No artifacts in this Project yet.";

  useEffect(() => {
    let alive = true;
    if (props.client === undefined) {
      setEntries([]);
      setStatus("Artifact inventory is unavailable.");
      return () => {
        alive = false;
      };
    }
    setStatus("Loading artifacts…");
    void props.client
      .inventory(props.projectId, debouncedQuery)
      .then((list) => {
        if (!alive) return;
        setEntries(list.entries);
        setStatus(list.entries.length === 0 ? "No artifacts in this Project yet." : "");
      })
      .catch(() => {
        if (!alive) return;
        setEntries([]);
        setStatus("Artifact inventory is unavailable.");
      });
    return () => {
      alive = false;
    };
  }, [props.client, props.projectId, debouncedQuery]);

  const visibleEntries = useMemo(() => entries, [entries]);

  if (hideWhenEmpty) return null;

  return (
    <section className="project-canvas-inventory" aria-label="Artifact inventory">
      <header className="project-canvas-inventory__header">
        <h2>Artifacts</h2>
        <label className="sr-only" htmlFor={`canvas-search-${String(props.projectId)}`}>
          Search artifacts
        </label>
        <OctantInput
          id={`canvas-search-${String(props.projectId)}`}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search artifacts"
          value={query}
        />
      </header>
      <p className="project-canvas-inventory__status" aria-live="polite" role="status">
        {status}
      </p>
      <ul className="project-canvas-inventory__list">
        {visibleEntries.map((entry) => (
          <li key={String(entry.canvasId)}>
            <div className="project-canvas-inventory__row">
              <div>
                <strong>{entry.title}</strong>
                <span>
                  v{entry.currentSequence} · {entry.versionCount} version
                  {entry.versionCount === 1 ? "" : "s"}
                </span>
              </div>
              <OctantButton
                onClick={() => props.onOpenCanvas(entry)}
                type="button"
                variant="secondary"
              >
                Open
              </OctantButton>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
