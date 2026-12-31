import { fileTreeKindOf } from "./fileTreeKinds";

/** The mark a file has from its name, in the tree and in its tab. */
export function FileGlyph(props: { readonly name: string }) {
  const { kind, glyph: Glyph } = fileTreeKindOf(props.name);
  return <Glyph aria-hidden="true" data-file-kind={kind} size={16} />;
}
