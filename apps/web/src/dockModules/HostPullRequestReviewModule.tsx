import { lazy, Suspense } from "react";
import type { HostPullRequestReviewProps } from "../app/HostPullRequestReview";
import { projectPullRequestKey } from "../checkout/projectPullRequestKey";
import { DockModuleBoundary } from "../shell/DockModuleBoundary";
import { loading } from "./moduleState";
const Review = lazy(() =>
  import("../app/HostPullRequestReview").then((module) => ({
    default: module.HostPullRequestReview,
  })),
);
export function HostPullRequestReviewModule(props: HostPullRequestReviewProps) {
  return (
    <DockModuleBoundary key={projectPullRequestKey(props.query)}>
      <Suspense fallback={loading("review")}>
        <Review {...props} />
      </Suspense>
    </DockModuleBoundary>
  );
}
