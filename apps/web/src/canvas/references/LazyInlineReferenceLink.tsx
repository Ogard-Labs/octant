import { lazyCanvasPart } from "../lazyCanvasPart";
import type { InlineReferenceLinkProps } from "./InlineReferenceLink";

/** The reference, its checks and its styles load when a document first names a Canvas or a thread. */
export const LazyInlineReferenceLink = lazyCanvasPart<InlineReferenceLinkProps>(
  async () => (await import("./InlineReferenceLink")).InlineReferenceLink,
  ({ children }) => <>{children}</>,
);
