import { projectPullRequestKey } from "../checkout/projectPullRequestKey";
import { lazy, Suspense } from "react";
import type { DockProjectPullRequestReviewToolProps } from "../shell/DockProjectPullRequestReviewTool";
import { DockModuleBoundary } from "../shell/DockModuleBoundary";
import { loading } from "./moduleState";
const Review = lazy(() =>
  import("../shell/DockProjectPullRequestReviewTool").then((module) => ({
    default: module.DockProjectPullRequestReviewTool,
  })),
);
export function ProjectReviewModule(props: DockProjectPullRequestReviewToolProps) {
  return (
    <DockModuleBoundary key={projectPullRequestKey(props.query)}>
      <Suspense fallback={loading("review")}>
        <Review {...props} />
      </Suspense>
    </DockModuleBoundary>
  );
}
