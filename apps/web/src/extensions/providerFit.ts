import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { THREAD_SCOPE_LABELS } from "@octant/domain/thread-scope-labels";
import { ProviderDriverKind } from "@octant/contracts/providers";
import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { isExtensionComponentModeSafe } from "@octant/plugin-host";
import { driverLabel } from "../providers/providerSettingsPresentation";

type InstalledPackage = ExtensionSnapshot["packages"][number];

const MODE_ORDER = [THREAD_ROUTE.folder, THREAD_ROUTE.checkout, THREAD_ROUTE.text] as const;

export interface ProviderFit {
  /** The threads and providers that can run the package. */
  readonly sentence: string;
  /** One line per mode where only part of the package applies, in plain words. */
  readonly limits: ReadonlyArray<string>;
}

/**
 * Where a package works, in words a person can act on: the modes its
 * manifest allows, narrowed to the modes each of its components may run in,
 * and the provider families it names, or every provider when it names none.
 * The same rules the host applies at activation decide the words here; the
 * card never claims more than the host would allow.
 */
export function providerFit(pkg: InstalledPackage): ProviderFit {
  const modes = MODE_ORDER.filter((mode) => pkg.compatibility.modes.includes(mode));
  const components = pkg.components.map((state) => state.component);
  const full: string[] = [];
  const limits: string[] = [];
  const partial: { readonly mode: string; readonly kept: string }[] = [];
  for (const mode of modes) {
    const safe = components.filter((component) => isExtensionComponentModeSafe(mode, component));
    if (components.length === 0 || safe.length === components.length) {
      full.push(THREAD_SCOPE_LABELS[mode].toLowerCase());
      continue;
    }
    if (safe.length === 0) {
      limits.push(`No part of this package can run in ${THREAD_SCOPE_LABELS[mode].toLowerCase()}.`);
      continue;
    }
    const kept = describeKinds(safe.map((component) => component.kind));
    partial.push({ mode: THREAD_SCOPE_LABELS[mode].toLowerCase(), kept });
  }
  const providers =
    pkg.compatibility.providerFamilies.length === 0
      ? "every provider"
      : joinWords(pkg.compatibility.providerFamilies.map((family) => familyLabel(String(family))));
  // With no mode that takes the whole package, the partial modes carry the
  // sentence; otherwise each one is a limit under it.
  let sentence: string;
  if (full.length > 0) {
    const scope = full.length === MODE_ORDER.length ? "all threads" : joinWords(full);
    sentence = `Works in ${scope} with ${providers}.`;
    for (const { mode, kept } of partial) limits.push(`In ${mode}, ${kept} only.`);
  } else if (partial.length > 0) {
    const kinds = new Set(partial.map(({ kept }) => kept));
    const only = kinds.size === 1 ? `, ${[...kinds].join("")} only` : ", in part";
    sentence = `Works in ${joinWords(partial.map(({ mode }) => mode))} with ${providers}${only}.`;
  } else {
    sentence = "This package cannot run in any thread.";
  }
  if (components.some((component) => component.kind === "mcp-server")) {
    limits.push(
      "A provider that cannot carry Octant's tools refuses a turn that selects its servers.",
    );
  }
  return { sentence, limits };
}

function describeKinds(kinds: ReadonlyArray<string>): string {
  const names = new Set<string>();
  for (const kind of kinds) {
    if (kind === "skill-instructions") names.add("its skills");
    else if (kind === "mcp-server" || kind === "mcp-tool" || kind === "mcp-prompt") {
      names.add("its servers");
    } else names.add("some parts");
  }
  return joinWords([...names]);
}

function familyLabel(family: string): string {
  const known = ProviderDriverKind.literals.find((kind) => kind === family);
  return known === undefined ? family : driverLabel(known);
}

function joinWords(words: ReadonlyArray<string>): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
