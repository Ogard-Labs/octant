import { describe, expect, it, vi } from "vitest";
import { threadTakesPictures } from "./canvasTurnPictures";

const model = { providerInstanceId: "local", modelId: "words-only", projectId: "project-1" };

describe("whether a thread takes a picture", () => {
  it("takes one for a model that reads images, or one the picker never described", async () => {
    const seesImages = vi.fn();
    expect(await threadTakesPictures({ model, readsImages: true, seesImages })).toBe(true);
    expect(await threadTakesPictures({ model, readsImages: undefined, seesImages })).toBe(true);
    expect(seesImages).not.toHaveBeenCalled();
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
