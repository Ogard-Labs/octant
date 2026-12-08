import type { ReactNode } from "react";

/**
 * Mount once above every rendered surface, portals included. Icons carry their
 * own drawing at each size, so this renders its children unchanged; it stays
 * so the surfaces that mount it need no edit.
 */
export function IconDefaults(props: { readonly children: ReactNode }) {
  return props.children;
}
