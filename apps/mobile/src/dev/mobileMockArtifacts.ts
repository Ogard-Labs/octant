import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { CANVAS_SCHEMA_VERSION, decodeCanvasVersion } from "@octant/contracts";
import { decodeArtifactLibraryQuery, type ArtifactKind } from "@octant/contracts/artifact-library";
import { kyotoRouteMapExample, opsDashboardExampleBlocks, supportFlowBlock } from "@octant/domain";
import {
  EXPORT_GRID,
  EXPORT_HALO,
  EXPORT_INK,
  EXPORT_MUTED,
  EXPORT_SERIES_COLORS,
} from "@octant/domain/canvas-export-chart";

// Two sample previews and two icon fallbacks, as in a partially illustrated library.
function samplePreview(kind: ArtifactKind) {
  if (kind !== "dashboard" && kind !== "table") return undefined;
  const chart = kind === "dashboard";
  const title = chart ? "Service health" : "Launch checklist";
  const content = chart
    ? `<text x="16" y="74" font-size="25" fill="${EXPORT_INK}">p95 latency</text>
      <text x="212" y="74" font-size="25" fill="${EXPORT_INK}">212 ms</text>
      <polyline points="16,98 112,126 208,150 304,162" fill="none" stroke="${EXPORT_SERIES_COLORS[0] ?? EXPORT_INK}" stroke-width="8"/>`
    : [0, 1, 2, 3, 4]
        .map(
          (n) =>
            `<rect x="16" y="${50 + n * 28}" width="288" height="20" fill="${n === 0 ? EXPORT_MUTED : EXPORT_GRID}"/>`,
        )
        .join("");
  return {
    format: "svg" as const,
    markup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="320" height="200"><rect width="320" height="200" rx="16" fill="${EXPORT_HALO}"/><text x="16" y="32" font-size="24" fill="${EXPORT_INK}">${title}</text>${content}</svg>`,
  };
}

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
    {
      kind: "dashboard",
      title: "Service health",
      blocks: opsDashboardExampleBlocks().map((block) =>
        block.blockId === "ops-latency-trend" ? { ...block, unit: "ms" } : block,
      ),
    },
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
    tags: kind === "dashboard" || kind === "table" ? ["Launch"] : [],
    version: decodeCanvasVersion({
      schemaVersion,
      canvasId: `20000000-0000-4000-8000-00000000011${i}`,
      versionId: `20000000-0000-4000-8000-00000000012${i}`,
      sequence: kind === "dashboard" ? 2 : 1,
      createdBy: actor,
      createdAt: now,
      definition: {
        schemaVersion,
        title,
        sourceManifest: [],
        blocks,
        provenance: {
          hostId: "local",
          mode: THREAD_ROUTE.text,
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
      const { source, query, tag } = decodeArtifactLibraryQuery(JSON.parse(body));
      const entries = versions
        .filter(
          ({ version, tags }) =>
            (!tag || tags.includes(tag)) &&
            (source === undefined || source === "canvas") &&
            version.definition.title.toLowerCase().includes(query?.toLowerCase() ?? ""),
        )
        .map(({ kind, version, tags }) => ({
          tags,
          canvasId: version.canvasId,
          title: version.definition.title,
          mode: THREAD_ROUTE.text,
          kind,
          versionCount: version.sequence,
          preview: samplePreview(kind),
          currentVersionId: version.versionId,
          currentSequence: version.sequence,
          updatedAt: now,
          shared: false,
        }));
      return {
        kind: "artifact-library-listing",
        entries,
        matchCount: entries.length,
        truncated: false,
        projects: [],
        tags: [
          {
            name: "Launch",
            artifactCount: versions.filter((item) => item.tags.includes("Launch")).length,
          },
        ],
        generatedAt: now,
      };
    },
    read(path: string) {
      const params = new URLSearchParams(path.split("?")[1]);
      const item = versions.find(({ version }) => version.canvasId === params.get("canvasId"));
      if (!item) return undefined;
      const { version } = item;
      const versionsOfItem = [version];
      if (version.sequence > 1) {
        versionsOfItem.push(
          decodeCanvasVersion({
            ...version,
            versionId: "20000000-0000-4000-8000-000000000130",
            sequence: 1,
            createdAt: new Date(Date.parse(now) - 600_000).toISOString(),
            definition: {
              ...version.definition,
              title: "Service health draft",
              blocks: version.definition.blocks.map((block) =>
                block.kind === "metric" && block.blockId === "ops-latency"
                  ? { ...block, value: 230, delta: -9, sparkline: [260, 248, 239, 230] }
                  : block,
              ),
            },
          }),
        );
      }
      if (path.startsWith("/api/canvas/history?"))
        return {
          kind: "ready",
          history: {
            canvasId: version.canvasId,
            currentVersionId: version.versionId,
            entries: versionsOfItem.map((revision) => ({
              versionId: revision.versionId,
              sequence: revision.sequence,
              schemaVersion,
              title: revision.definition.title,
              createdAt: revision.createdAt,
              createdBy: actor,
              providerInstanceId,
              modelId: "example",
            })),
          },
        };
      const id = params.get("versionId");
      const requested =
        id === null ? version : versionsOfItem.find((entry) => entry.versionId === id);
      return requested && { kind: "ready", version: requested };
    },
  };
}
