import { readFileSync } from "node:fs";
import { BOT_AVATAR_COLORS, BOT_AVATAR_IDS, type BotAvatarColor } from "@octant/contracts";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DockToolIcon } from "../shell/dockToolIcons";
import { BotAvatar, NavigatorAvatarContext } from "./BotAvatar";

describe("bot avatars", () => {
  it("ships both the picker artwork and the rail drawing for every saved choice", () => {
    const sprite = new DOMParser().parseFromString(
      readFileSync("public/bot-avatars.svg", "utf8"),
      "image/svg+xml",
    );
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
    const references = Array.from(container.querySelectorAll("use"), (use) =>
      use.getAttribute("href"),
    );
    expect(references).toEqual(
      BOT_AVATAR_IDS.flatMap((id) => [`./bot-avatars.svg#${id}`, `./bot-avatars.svg#${id}-16`]),
    );
    for (const id of BOT_AVATAR_IDS) {
      for (const drawing of [id, `${id}-16`]) {
        expect(sprite.getElementById(drawing)?.querySelector("path"), drawing).toBeTruthy();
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

  it("updates Navigator's shape and color independently without changing the Agents icon", () => {
    const tools = (avatar: "kit" | "iris" | null, avatarColor: BotAvatarColor | null) => (
      <NavigatorAvatarContext value={{ avatar, avatarColor }}>
        <DockToolIcon surface="navigator" />
        <DockToolIcon surface="agents" />
      </NavigatorAvatarContext>
    );
    const { container, rerender } = render(tools("kit", "blue"));
    expect(container.querySelector("use")).toHaveAttribute("href", "./bot-avatars.svg#kit-16");
    rerender(tools("iris", "blue"));
    expect(container.querySelector("use")).toHaveAttribute("href", "./bot-avatars.svg#iris-16");
    expect(container.querySelector("svg")?.style.color).toContain("--octant-palette-blue");
    expect(container.querySelector<SVGSVGElement>(".octant-icon-bot")?.style.color).toBe("");
    rerender(tools("iris", null));
    expect(container.querySelector("[data-avatar-color]")).toBeNull();
    expect(container.querySelector("svg")?.style.color).toBe("");
    expect(container.querySelector("use")).toHaveAttribute("href", "./bot-avatars.svg#iris-16");
    rerender(tools(null, "pink"));
    expect(container.querySelector(".octant-icon-bot-sparkle")).toHaveAttribute(
      "data-avatar-color",
      "pink",
    );
    expect(container.querySelector("svg")?.style.color).toContain("--octant-palette-pink");
    expect(container.querySelector("use")).toBeNull();
    rerender(tools(null, null));
    expect(container.querySelector("svg")?.style.color).toBe("");
  });
});
