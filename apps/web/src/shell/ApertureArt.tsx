/** The Octant aperture in the ink around it. Decorative. */
export function ApertureMark(props: { readonly className: string }) {
  return (
    <svg
      aria-hidden="true"
      className={props.className}
      focusable="false"
      height={24}
      viewBox="0 0 100 100"
      width={24}
    >
      <use href="./icons.svg#aperture" />
    </svg>
  );
}

/**
 * The aperture centred on a soft wash made from theme tokens: the picture of
 * an announcement that brings none, so it holds no brand colour of its own.
 */
export function ApertureArt(props: { readonly className: string }) {
  return (
    <div aria-hidden="true" className={`aperture-art ${props.className}`}>
      <ApertureMark className="aperture-art__mark" />
    </div>
  );
}
