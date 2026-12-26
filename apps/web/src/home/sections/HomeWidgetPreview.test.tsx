import { HOME_WIDGET_READS } from "@octant/contracts/home-widgets";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HomeWidgetPreview } from "./HomeWidgetPreview";

describe("HomeWidgetPreview", () => {
  it.each([...HOME_WIDGET_READS, "canvas-block" as const])(
    "draws %s with something in it, out of a screen reader's way",
    (read) => {
      const { container } = render(<HomeWidgetPreview read={read} />);
      const preview = container.querySelector(".home-preview");
      expect(preview).toHaveAttribute("aria-hidden", "true");
      expect(preview?.childElementCount).toBeGreaterThan(0);
      expect(preview?.querySelector("button, a, input")).toBeNull();
    },
  );
});
