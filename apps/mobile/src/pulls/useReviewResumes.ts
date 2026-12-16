import { useSyncExternalStore } from "react";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import type { ReviewResume } from "./reviewDrafts";

export type { ReviewResume } from "./reviewDrafts";

export function useReviewResumes(): ReadonlyArray<ReviewResume> {
  const { reviewDrafts } = useMobileThreads();
  return useSyncExternalStore(reviewDrafts.subscribe, reviewDrafts.resumes, reviewDrafts.resumes);
}
