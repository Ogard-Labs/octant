import { CANVAS_SCHEMA_VERSION, decodeCanvasVersion } from "@octant/contracts";
import { decodeArtifactLibraryQuery, type ArtifactKind } from "@octant/contracts/artifact-library";
import { kyotoRouteMapExample, opsDashboardExampleBlocks, supportFlowBlock } from "@octant/domain";

/** Offline examples use the same reads, validation and rendering as a paired library. */
export function mockArtifactLibrary(now: string) {
  const actor = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" };
  const providerInstanceId = "10000000-0000-4000-8000-000000000001";
  const schemaVersion = CANVAS_SCHEMA_VERSION;
  const examples: ReadonlyArray<{
    readonly kind: ArtifactKind;
    readonly title: string;
    readonly blocks: ReadonlyArray<unknown>;
  }> = [
    { kind: "dashboard", title: "Service health", blocks: opsDashboardExampleBlocks() },
    {
      kind: "table",
      title: "Launch checklist",
      blocks: [
        {
          schemaVersion,
          blockId: "milestones",
          kind: "table",
          columns: [
            { id: "task", label: "Milestone", type: "text" },
            { id: "owner", label: "Owner", type: "text" },
            { id: "count", label: "Devices", type: "number" },
          ],
          rows: Array.from({ length: 42 }, (_, i) => [
            `Release check ${i + 1}`,
            i % 2 === 0 ? "Jo" : "Ari",
            i + 2,
          ]),
        },
      ],
    },
    { kind: "diagram", title: "Support triage", blocks: [supportFlowBlock()] },
    { kind: "document", title: "A day in Kyoto", blocks: [kyotoRouteMapExample()] },
  ];
  const versions = examples.map(({ title, blocks, kind }, i) => ({
    kind,
    version: decodeCanvasVersion({
      schemaVersion,
      canvasId: `20000000-0000-4000-8000-00000000011${i}`,
      versionId: `20000000-0000-4000-8000-00000000012${i}`,
      sequence: 1,
      createdBy: actor,
      createdAt: now,
      definition: {
        schemaVersion,
        title,
        sourceManifest: [],
        blocks,
        provenance: {
          hostId: "local",
          mode: "chat",
          projectId: null,
          threadId: "40000000-0000-4000-8000-000000000001",
          actor,
          providerInstanceId,
          modelId: "example",
          createdAt: now,
        },
      },
    }),
  }));
  return {
    list(body: string) {
      const { source, query } = decodeArtifactLibraryQuery(JSON.parse(body));
      const entries = versions
        .filter(
          ({ version }) =>
            (source === undefined || source === "canvas") &&
            version.definition.title.toLowerCase().includes(query?.toLowerCase() ?? ""),
        )
        .map(({ kind, version }) => ({
          canvasId: version.canvasId,
          title: version.definition.title,
          mode: "chat",
          kind,
          versionCount: 1,
          currentVersionId: version.versionId,
          currentSequence: 1,
          updatedAt: now,
          shared: false,
        }));
      return {
        kind: "artifact-library-listing",
        entries,
        matchCount: entries.length,
        truncated: false,
        projects: [],
        generatedAt: now,
      };
    },
    read(path: string) {
      const params = new URLSearchParams(path.split("?")[1]);
      const item = versions.find(({ version }) => version.canvasId === params.get("canvasId"));
      if (!item) return undefined;
      const { version } = item;
      if (path.startsWith("/api/canvas/history?"))
        return {
          kind: "ready",
          history: {
            canvasId: version.canvasId,
            currentVersionId: version.versionId,
            entries: [
              {
                versionId: version.versionId,
                sequence: 1,
                schemaVersion,
                title: version.definition.title,
                createdAt: now,
                createdBy: actor,
                providerInstanceId,
                modelId: "example",
              },
            ],
          },
        };
      return !params.has("versionId") || params.get("versionId") === version.versionId
        ? { kind: "ready", version }
        : undefined;
    },
  };
}
