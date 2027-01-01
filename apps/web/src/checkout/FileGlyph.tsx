import { FILE_MARKS, fileMarkOf } from "@octant/theme/file-marks";

/**
 * The mark a file has from its name, wherever a file is listed: a shape, and
 * under the Colour style a hue (`styles/colour.css`). The name beside it says
 * the rest.
 */
export function FileGlyph(props: { readonly path: string; readonly className?: string }) {
  const mark = fileMarkOf(props.path);
  return (
    <svg
      aria-hidden="true"
      className={props.className === undefined ? "file-glyph" : `file-glyph ${props.className}`}
      data-file-mark={mark}
      data-hue={FILE_MARKS[mark][0]}
      focusable="false"
      height={16}
      width={16}
    >
      <use href={`./file-marks.svg#${mark}`} />
    </svg>
  );
}
