import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "./utils";

export function Empty({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "grid w-full max-w-[480px] grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-2 rounded-xl bg-(--oct-fill-4) p-4 text-left text-card-foreground outline outline-1 -outline-offset-1 outline-(--oct-part-line)",
        className,
      )}
      data-slot="empty"
      {...props}
    />
  );
}

const emptyStateMediaVariants = cva(
  "grid size-[round(1.714rem,2px)] shrink-0 place-items-center rounded-lg border border-border bg-secondary text-muted-foreground",
  {
    variants: {
      tone: {
        // One tone. A state, empty, or error message's mark says what happened
        // by its shape; ink never does, in any theme. The warning and
        // destructive tones made one yellow or red glyph the loudest thing on
        // an otherwise neutral screen, and nothing asks for them any more.
        neutral: "",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export type EmptyMediaProps = ComponentProps<"span"> & VariantProps<typeof emptyStateMediaVariants>;

export function EmptyMedia({ className, tone, ...props }: EmptyMediaProps) {
  return (
    <span
      className={cn(emptyStateMediaVariants({ tone }), className)}
      data-slot="empty-media"
      {...props}
    />
  );
}

export function EmptyHeader({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("min-w-0", className)} data-slot="empty-header" {...props} />;
}

export function EmptyEyebrow({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      // The interface face, like the title under it. In the code face this was
      // the one line of chrome not set in the font a person chose.
      className={cn("mb-1 block text-xs text-muted-foreground", className)}
      data-slot="empty-eyebrow"
      {...props}
    />
  );
}

export function EmptyTitle({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      // An empty state fills a region of a page that already owns the level-1
      // heading, so claiming that level again would give the page two roots.
      // A caller that really is the page can still say so through `aria-level`.
      aria-level={2}
      className={cn("m-0 text-base leading-none font-semibold", className)}
      data-slot="empty-title"
      role="heading"
      {...props}
    />
  );
}

export function EmptyDescription({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      className={cn(
        "m-0 mt-1 max-w-[420px] text-[length:var(--oct-text-detail)] leading-relaxed text-muted-foreground",
        className,
      )}
      data-slot="empty-description"
      {...props}
    />
  );
}

export function EmptyContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("col-start-2 flex items-center gap-2", className)}
      data-slot="empty-content"
      {...props}
    />
  );
}
