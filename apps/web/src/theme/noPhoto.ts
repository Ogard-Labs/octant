import type { BackgroundImageFetcher } from "./AppBackdrop";

/** Stands in where there is no photo library to read, and for a background without a photo. */
export const NO_PHOTO: BackgroundImageFetcher = () =>
  Promise.reject(new Error("No photo library is available."));
