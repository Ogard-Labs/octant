import { lazyOr } from "../../lib/lazyOr";
import type { InlineReferenceLinkProps } from "./InlineReferenceLink";

/** The reference, its checks and its styles load when a document first names a Canvas or a thread. */
export const LazyInlineReferenceLink = lazyOr<InlineReferenceLinkProps>(
  async () => (await import("./InlineReferenceLink")).InlineReferenceLink,
  ({ children }) => <>{children}</>,
);
