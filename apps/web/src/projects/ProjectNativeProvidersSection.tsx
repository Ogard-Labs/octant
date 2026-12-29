import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { ProjectSummary } from "@octant/contracts/projects";
import {
  KEY_PROVIDER_DRIVER_KINDS,
  type KeyProviderDriverKind,
  type KeyProviderDriverKinds,
} from "@octant/contracts/providers";
import { useState } from "react";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { keyProviderLabel } from "../providers/providerSettingsPresentation";

type BoundProjectSummary = Extract<ProjectSummary, { readonly type: FolderBoundRoute }>;

export interface ProjectNativeProvidersSectionProps {
  readonly project: BoundProjectSummary;
  readonly onChange: (providers: KeyProviderDriverKinds) => Promise<boolean>;
  readonly disabled?: boolean;
}

/**
 * Which key providers this Project trusts to run as themselves here: each
 * one checked loads its own setup in this Project's threads and the
 * Project's own settings, hooks, MCP servers, plugins, and tools, at every
 * level but Plan. Unchecked, a provider loads none of the Project's code,
 * even at Full access. Only the host's own person can change it, at a window
 * on this host or on a device they paired.
 */
export function ProjectNativeProvidersSection(props: ProjectNativeProvidersSectionProps) {
  const trusted = new Set(props.project.nativeProviders ?? []);
  // Each command asserts the Project version it read, so a second change sent
  // before the first returns would be refused as stale; the boxes wait.
  const [pending, setPending] = useState(false);
  const disabled = props.disabled === true || pending;

  async function toggle(kind: KeyProviderDriverKind): Promise<void> {
    const next = new Set(trusted);
    if (next.has(kind)) next.delete(kind);
    else next.add(kind);
    setPending(true);
    try {
      await props.onChange(KEY_PROVIDER_DRIVER_KINDS.filter((candidate) => next.has(candidate)));
    } finally {
      setPending(false);
    }
  }

  return (
    <section
      aria-labelledby={`native-providers-${props.project.id}`}
      className="project-provider-policy"
    >
      <div className="project-provider-policy__header">
        <div>
          <h2 id={`native-providers-${props.project.id}`}>Trusted providers</h2>
          <p>
            Every agent already trusts this Project, because you added it, and loads its own
            settings, hooks, MCP servers, and plugins. Under Strict, only a provider checked here
            loads them, and a provider checked here also runs as itself when you turned that off for
            its account. That code runs under the provider’s sandbox and the thread’s access level,
            without an Octant review. Plan stays read-only.
          </p>
        </div>
        <span className="project-provider-policy__default">Default: none</span>
      </div>
      <div className="project-provider-policy__providers" aria-label="Trusted providers">
        {KEY_PROVIDER_DRIVER_KINDS.map((kind) => (
          <label className="project-provider-policy__provider" key={kind}>
            <OctantCheckbox
              checked={trusted.has(kind)}
              disabled={disabled}
              onChange={() => void toggle(kind)}
            />
            <span>{keyProviderLabel(kind)}</span>
          </label>
        ))}
      </div>
    </section>
  );
}
