import { describe, expect, it, vi } from "vitest";
import { threadTakesPictures } from "./canvasTurnPictures";

const model = { providerInstanceId: "local", modelId: "words-only", projectId: "project-1" };

describe("whether a thread takes a picture", () => {
  it("takes one for a model that reads images without asking Sees images", async () => {
    const seesImages = vi.fn();
    expect(await threadTakesPictures({ model, readsImages: true, seesImages })).toBe(true);
    expect(seesImages).not.toHaveBeenCalled();
  });

  it("counts a model the picker never described as one that cannot read a picture, as the host does", async () => {
    const refused = vi.fn(async () => ({
      kind: "refused" as const,
      reason: "Nothing describes images here.",
    }));
    expect(await threadTakesPictures({ model, readsImages: undefined, seesImages: refused })).toBe(
      false,
    );
    expect(refused).toHaveBeenCalledWith(model);
  });

  it("asks Sees images for a model that cannot read one, and a missing answer is a no", async () => {
    const available = vi.fn(async () => ({
      kind: "available" as const,
      describedBy: { providerInstanceId: "local", modelId: "describer" },
    }));
    expect(
      await threadTakesPictures({
        model,
        readsImages: false,
        seesImages: available as never,
      }),
    ).toBe(true);
    expect(available).toHaveBeenCalledWith(model);
    expect(
      await threadTakesPictures({
        model,
        readsImages: false,
        seesImages: async () => ({ kind: "refused", reason: "Nothing describes images here." }),
      }),
    ).toBe(false);
    expect(
      await threadTakesPictures({
        model,
        readsImages: false,
        seesImages: async () => {
          throw new Error("offline");
        },
      }),
    ).toBe(false);
  });
});
