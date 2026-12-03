import { useEffect, useState } from "react";

/**
 * Publishes a window cluster's measured width on the shell, so a header on the
 * sheet can keep exactly the room the rendered controls take. A cluster's width
 * depends on which controls it holds, so a constant goes stale the moment one
 * is added or hidden.
 *
 * The node arrives through a callback ref rather than an object ref: an effect
 * keyed on the property name alone never re-ran for a cluster that mounted
 * later, and it silently fell back to the stylesheet's literal.
 */
export function useMeasuredClusterWidth(property: string): (node: HTMLDivElement | null) => void {
  const [cluster, setCluster] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (cluster === null) return;
    const surface = (cluster.closest(".shell-frame") ?? document.documentElement) as HTMLElement;
    const publish = () => {
      const width = Math.ceil(cluster.getBoundingClientRect().width);
      if (width > 0) surface.style.setProperty(property, `${width}px`);
    };
    publish();
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(publish);
    // The whole box: entering full screen takes away the room before the
    // controls and leaves the controls as they were, which an observer of the
    // content box does not report.
    observer?.observe(cluster, { box: "border-box" });
    // The width describes a cluster that is no longer there, so it goes with
    // it, including when there was no observer to disconnect.
    return () => {
      observer?.disconnect();
      surface.style.removeProperty(property);
    };
  }, [cluster, property]);
  return setCluster;
}
