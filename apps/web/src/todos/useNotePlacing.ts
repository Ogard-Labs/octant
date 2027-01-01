import { useRef, useState } from "react";
import type { NoteRow } from "./savedNoteModel";

type Places = Pick<NoteRow, "projects" | "tags">;

/** What is still to be answered once the host has answered for `places`. */
function without(asked: Partial<Places>, places: Partial<Places>): Partial<Places> {
  const { projects, tags } = asked;
  return {
    ...(projects === undefined || projects === places.projects ? {} : { projects }),
    ...(tags === undefined || tags === places.tags ? {} : { tags }),
  };
}

/**
 * Where the open one belongs, as the person last chose it. The host is told one
 * choice at a time, and until it answers the next one is made on the last, so
 * two picked quickly both stay.
 */
export function useNotePlacing(
  row: Places,
  send: (places: Partial<Places>) => Promise<unknown>,
): Places & { readonly place: (places: Partial<Places>) => void } {
  const [asked, setAsked] = useState<Partial<Places>>({});
  const last = useRef<Promise<unknown>>(Promise.resolve());
  return {
    projects: asked.projects ?? row.projects,
    tags: asked.tags ?? row.tags,
    place: (places) => {
      setAsked((now) => ({ ...now, ...places }));
      last.current = last.current
        .then(() => send(places))
        .then(() => setAsked((now) => without(now, places)));
    },
  };
}
