import { decodeProjectWorkingFolderId } from "@octant/contracts";
import { decodeProjectId, type ProjectId, type ProjectSummary } from "@octant/contracts/projects";

const uuid = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, "0")}`;

export const PROJECT_IDS = {
  home: decodeProjectId(uuid(701)),
  docs: decodeProjectId(uuid(702)),
  site: decodeProjectId(uuid(703)),
  api: decodeProjectId(uuid(704)),
};

export const folderIdOf = (index: number) =>
  decodeProjectWorkingFolderId(`folder_${index.toString(16).padStart(64, "0")}`);

/** A Project of this computer. The first of `workingFolders` is its main folder. */
export function projectOf(
  id: ProjectId,
  name: string,
  over: {
    readonly type?: string;
    readonly lifecycle?: string;
    readonly origin?: string;
    readonly crossProjectThreadReads?: string;
    readonly workingFolders?: ReadonlyArray<string>;
    readonly firstFolder?: number;
  } = {},
): ProjectSummary {
  const { workingFolders, firstFolder = 0, ...fields } = over;
  return {
    id,
    type: "code",
    name,
    lifecycle: "active",
    ...fields,
    ...(workingFolders === undefined
      ? {}
      : {
          workingFolders: workingFolders.map((label, index) => ({
            id: folderIdOf(firstFolder + index),
            label,
            kind: index === 0 ? "main" : "extra",
          })),
        }),
  } as unknown as ProjectSummary;
}
