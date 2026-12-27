import { BOT_AVATAR_COLORS, BOT_AVATAR_IDS, type BotAvatarColor } from "@octant/contracts";
import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DockToolIcon } from "../shell/dockToolIcons";
import { BotAvatar, NavigatorAvatarContext } from "./BotAvatar";

describe("bot avatars", () => {
  it("renders every picker and rail face without external SVG references", async () => {
    const { container } = render(
      <>
        {BOT_AVATAR_IDS.map((id) => (
          <div key={id}>
            <BotAvatar avatar={id} large />
            <BotAvatar avatar={id} />
          </div>
        ))}
      </>,
    );
    await act(() => vi.dynamicImportSettled());
    expect(container.querySelectorAll("svg[data-bot-avatar]")).toHaveLength(
      BOT_AVATAR_IDS.length * 2,
    );
    expect(container.querySelector("use, image, [href]")).toBeNull();
    for (const id of BOT_AVATAR_IDS) {
      const faces = container.querySelectorAll(`svg[data-bot-avatar="${id}"]`);
      expect(Array.from(faces, (face) => face.getAttribute("width"))).toEqual(["32", "16"]);
      for (const face of faces) {
        expect(face.querySelector("path")?.getAttribute("d"), id).toBeTruthy();
        expect(face).toHaveAttribute("fill", "currentColor");
      }
    }
  });

  it.each(BOT_AVATAR_COLORS)("uses the theme's %s for both picker and control sizes", (color) => {
    const { container } = render(
      <>
        <BotAvatar avatarColor={color} large />
        <BotAvatar avatarColor={color} />
        <BotAvatar avatar="iris" avatarColor={color} large />
        <BotAvatar avatar="iris" avatarColor={color} />
      </>,
    );
    const faces = container.querySelectorAll<SVGSVGElement>(":scope > svg");
    expect(faces).toHaveLength(4);
    for (const face of faces) expect(face.style.color).toContain(`--octant-palette-${color}`);
  });

  it("updates Navigator's shape and color independently without changing the Agents icon", async () => {
    const tools = (avatar: "kit" | "iris" | null, avatarColor: BotAvatarColor | null) => (
      <NavigatorAvatarContext value={{ avatar, avatarColor }}>
        <DockToolIcon surface="navigator" />
        <DockToolIcon surface="agents" />
      </NavigatorAvatarContext>
    );
    const { container, rerender } = render(tools("kit", "blue"));
    await act(() => vi.dynamicImportSettled());
    expect(container.querySelector('[data-bot-avatar="kit"] path')).toBeInTheDocument();
    rerender(tools("iris", "blue"));
    expect(container.querySelector('[data-bot-avatar="iris"] path')).toBeInTheDocument();
    expect(container.querySelector("svg")?.style.color).toContain("--octant-palette-blue");
    expect(container.querySelector<SVGSVGElement>(".octant-icon-bot")?.style.color).toBe("");
    rerender(tools("iris", null));
    expect(container.querySelector("[data-avatar-color]")).toBeNull();
    expect(container.querySelector("svg")?.style.color).toBe("");
    expect(container.querySelector('[data-bot-avatar="iris"] path')).toBeInTheDocument();
    rerender(tools(null, "pink"));
    expect(container.querySelector(".octant-icon-bot-sparkle")).toHaveAttribute(
      "data-avatar-color",
      "pink",
    );
    expect(container.querySelector("svg")?.style.color).toContain("--octant-palette-pink");
    expect(container.querySelector("[data-bot-avatar]")).toBeNull();
    rerender(tools(null, null));
    expect(container.querySelector("svg")?.style.color).toBe("");
  });
});
