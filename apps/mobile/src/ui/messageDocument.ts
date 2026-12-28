/**
 * Mobile re-exports Distilled message-document helpers from domain so
 * web/desktop can share the same resolver later.
 */
export {
  parseFolderlessMessageBody as parseMessageDocument,
  parseMarkdownBlocks,
  resolveFolderlessMessageParts,
  type MarkdownBlock,
} from "@octant/domain/folderless-message-parts";
export type { FolderlessMessagePart as MessageDocPart } from "@octant/contracts";
