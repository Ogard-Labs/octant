import "../styles/canvas-forms.css";
import { useEffect, useRef, useState } from "react";

/**
 * One generated picture's thumbnail in a picker. Its bytes are read from the
 * host once it is scrolled to, and let go when it leaves, so a long list
 * reads only what the person looks at.
 */
export function CanvasPictureThumb<Source>(props: {
  readonly source: Source;
  readonly read: (source: Source) => Promise<Blob>;
}) {
  const { read, source } = props;
  const [url, setUrl] = useState<string | undefined>(undefined);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  const place = useRef<HTMLSpanElement>(null);
  // The reader may be made anew each time its owner draws; the picture is not
  // read again for that.
  const reader = useRef(read);
  useEffect(() => {
    reader.current = read;
  }, [read]);

  useEffect(() => {
    const element = place.current;
    if (near || element === null) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let made: string | undefined;
    void reader
      .current(source)
      .then((blob) => {
        if (cancelled) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (made !== undefined) URL.revokeObjectURL(made);
    };
  }, [near, source]);

  return url === undefined ? (
    <span
      aria-hidden="true"
      className="canvas-image-picker__thumb canvas-image-picker__thumb--empty"
      ref={place}
    />
  ) : (
    <img alt="" className="canvas-image-picker__thumb" src={url} />
  );
}
