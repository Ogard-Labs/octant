import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PackageDownloadDisclosure, PackageDownloadSettings } from "./PackageDownloadSettings";

describe("PackageDownloadSettings", () => {
  it("turns package downloads off in Settings", () => {
    const onEnabledChange = vi.fn();
    render(<PackageDownloadSettings enabled onEnabledChange={onEnabledChange} />);
    fireEvent.click(screen.getByRole("switch", { name: "Allow package downloads" }));
    expect(onEnabledChange).toHaveBeenCalledWith(false);
  });

  it("keeps network details collapsed until they are requested", () => {
    render(<PackageDownloadDisclosure />);
    const disclosure = screen.getByText("Network details").closest("details");
    expect(disclosure).not.toHaveAttribute("open");
    expect(screen.getByText(/Checking provider versions/i)).not.toBeVisible();
    fireEvent.click(screen.getByText("Network details"));
    expect(screen.getByText(/Checking provider versions/i)).toBeVisible();
  });
});
