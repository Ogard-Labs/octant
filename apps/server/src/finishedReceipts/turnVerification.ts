import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FinishedReceiptRecorded } from "@octant/contracts";
import type { GitObservationPort } from "../checkout/gitObservationPort";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

type ScreenshotSource = NonNullable<
  NonNullable<FinishedReceiptRecorded["verification"]>["screenshot"]
>;
interface ChangeScope {
  readonly paths: ReadonlyArray<string>;
  readonly revision?: string;
  readonly incomplete?: boolean;
}

export interface VerificationScope extends ChangeScope {
  readonly screenshot?: { readonly source: ScreenshotSource; readonly revision?: string };
}

/** The Git state token covers the working tree, including untracked contents. */
export async function folderVerification(
  git: Pick<GitObservationPort, "observe" | "coveredByCheckout">,
  folders: ReadonlyArray<string>,
  signal?: AbortSignal,
): Promise<ChangeScope> {
  const observations = await Promise.all(
    folders.map((folder) =>
      git.observe(folder, signal, { untrackedFiles: "all" }).catch(() => undefined),
    ),
  );
  const ready = observations.filter((observation) => observation?.status === "ready");
  const roots = ready.map((status) => status.checkoutRoot);
  const paths = ready.flatMap((status) => status.changedPaths);
  for (const [index, observation] of observations.entries()) {
    if (observation?.status === "ready") continue;
    const folder = folders[index];
    if (
      observation?.status !== "unavailable" ||
      folder === undefined ||
      !(await git.coveredByCheckout(folder, roots, signal))
    )
      return { paths, incomplete: true };
  }
  return {
    paths,
    ...(ready.length === 0
      ? {}
      : { revision: JSON.stringify(ready.map((status) => status.stateToken)) }),
    incomplete: false,
  };
}

/** Only a successful image returned by an Octant screen tool can witness a render.
 * Keep no image, URL, provider argument or page content in the receipt. */
export function turnVerification(
  observe: (purpose: "capture" | "report", signal?: AbortSignal) => Promise<ChangeScope>,
) {
  let screenshot: VerificationScope["screenshot"];
  return {
    scope: async (signal?: AbortSignal): Promise<VerificationScope> => {
      const changes = await observe("report", signal);
      return { ...changes, ...(screenshot === undefined ? {} : { screenshot }) };
    },
    track: (tools: AppManagedToolSet): AppManagedToolSet => ({
      ...tools,
      execute: async (call) => {
        const source = call.name;
        if (
          source !== "octant_browser" &&
          source !== "octant_computer" &&
          source !== "octant_apple" &&
          source !== "octant_android"
        )
          return tools.execute(call);
        const readRevision = async () =>
          (await observe("capture", call.signal).catch(() => undefined))?.revision;
        const before = await readRevision();
        const answer = await tools.execute(call);
        if (!answer.isError && answer.images?.some((image) => image.data.length > 0)) {
          const after = await readRevision();
          screenshot = {
            source,
            ...(before !== undefined && before === after && !call.signal?.aborted
              ? { revision: before }
              : {}),
          };
        }
        return answer;
      },
    }),
  };
}

export function verificationNeeds(mode: FolderBoundRoute, scope?: VerificationScope) {
  const paths =
    scope?.paths
      .map((path) => path.replaceAll("\\", "/"))
      .filter(
        (path) =>
          !/(?:^|\/)(?:__tests__|tests?|specs?|__fixtures__)\/|\.(?:test|spec)\.|\.(?:mdx?|rst|txt)$/i.test(
            path,
          ),
      ) ?? [];
  const ui = paths.some((path) =>
    /\.(?:[jt]sx|vue|svelte|astro|html?|s[ca]ss|css|less|xib|storyboard|axml|qml)$|(?:^|\/)(?:views?|components?|screens?|ui|res\/layout[^/]*)\/|(?:view|screen|page|activity|fragment)\.(?:swift|kt|java|dart)$/i.test(
      path,
    ),
  );
  return {
    ui,
    journey:
      ui ||
      (mode === THREAD_ROUTE.checkout &&
        (scope === undefined ||
          scope.incomplete === true ||
          paths.length > 0 ||
          scope.paths.length === 0)),
  };
}
