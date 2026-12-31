import { browserProfileChoiceOf } from "@octant/domain";
import { browserProfileLabel } from "./browserProfileCopy";
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import {
  decodeBrowserCredentialCommand,
  type BrowserCredentialGrant,
  type BrowserCredentialItem,
  type BrowserCredentialMetadata,
  type BrowserCredentialResult,
  type BrowserCredentialTarget,
} from "@octant/contracts/browser-credential-use";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFormDialog } from "../ui/base/OctantFormDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantField, OctantFieldLabel, OctantFieldDescription } from "../ui/base/OctantField";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";

type FillReview = Extract<
  BrowserCredentialResult,
  { readonly kind: "browser-credential-fill-review" }
>;
type Review = Extract<BrowserCredentialResult, { readonly kind: "browser-credential-review" }>;
type Candidates = Extract<
  BrowserCredentialResult,
  { readonly kind: "browser-credential-candidates" }
>;
type CandidateList =
  | { readonly status: "loading" }
  | { readonly status: "listed"; readonly list: Candidates }
  | { readonly status: "refused"; readonly message: string };
const sameItem = (left: BrowserCredentialItem, right: BrowserCredentialItem) =>
  left.accountId === right.accountId &&
  left.vaultId === right.vaultId &&
  left.itemId === right.itemId;
export interface BrowserCredentialBindingControlProps {
  readonly client: Pick<BrowserAutomationClient, "manageCredentialUse">;
  readonly context: Pick<BrowserCredentialTarget, "contextId" | "threadId" | "mode">;
  readonly profile: BrowserCredentialTarget["profile"];
  readonly held: boolean;
  /**
   * The toolbar's more menu opens the review: each new number asks for it, and
   * the control then draws no button of its own. Focus returns to `restoreFocus`.
   */
  readonly openRequest?: number;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
  /**
   * A window on this computer may type an item's three ids when the list of
   * saved logins cannot help. A paired browser chooses from the list alone.
   */
  readonly offersTypedIds?: boolean;
}

/** The person's selected-item permission, separate from Continue and from store unlock. */
export function BrowserCredentialBindingControl(props: BrowserCredentialBindingControlProps) {
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [vaultId, setVaultId] = useState("");
  const [itemId, setItemId] = useState("");
  const [scope, setScope] = useState<"project" | "task">(
    props.profile.kind === "private" ? "task" : "project",
  );
  const [review, setReview] = useState<Review>();
  const [fillReview, setFillReview] = useState<FillReview>();
  const [fillState, setFillState] = useState<"review" | "filled" | "done">("review");
  const [progress, setProgress] = useState("Checking the selected item…");
  const fillPlan = useRef<string | undefined>(undefined);
  const [grants, setGrants] = useState<ReadonlyArray<BrowserCredentialGrant>>([]);
  const [message, setMessage] = useState<string>();
  const [candidates, setCandidates] = useState<CandidateList>();
  const [chosen, setChosen] = useState("");
  const [typing, setTyping] = useState(false);
  const [streamlinedDisabled, setStreamlinedDisabled] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | undefined>(undefined);
  const candidateRequest = useRef<AbortController | undefined>(undefined);
  const cancelling = useRef(false);
  const autoReviewed = useRef(false);
  useEffect(
    () => () => {
      request.current?.abort();
      candidateRequest.current?.abort();
      if (fillPlan.current !== undefined)
        void props.client
          .manageCredentialUse?.(
            decodeBrowserCredentialCommand({
              kind: "cancel-browser-credential-fill",
              contextId: props.context.contextId,
              threadId: props.context.threadId,
              mode: props.context.mode,
              planId: fillPlan.current,
            }),
          )
          .catch(() => undefined);
    },
    [],
  );

  const openReview = useRef<() => void>(() => undefined);
  const autoReviewFill = useRef<(item: BrowserCredentialItem) => void>(() => undefined);
  const { openRequest } = props;
  // A request made before this control mounted (the person asked once, then the
  // page's context changed and the control remounted) is not a new ask: only a
  // number that arrives while it is mounted opens the review.
  const handledRequest = useRef(openRequest);
  useEffect(() => {
    if (openRequest === undefined || openRequest === handledRequest.current) return;
    handledRequest.current = openRequest;
    openReview.current();
  }, [openRequest]);

  const listed = candidates?.status === "listed" ? candidates.list : undefined;
  const streamlined = listed?.streamlinedFill === true && !streamlinedDisabled;
  // Outside Strict, when one exact-site login matches and no permission is
  // saved yet, inspect the top-frame login form right away so the person can
  // review and fill in a single click.
  useEffect(() => {
    if (
      !open ||
      !props.held ||
      loading ||
      pending ||
      typing ||
      !streamlined ||
      autoReviewed.current ||
      review !== undefined ||
      fillReview !== undefined ||
      grants.length > 0 ||
      listed?.candidates.length !== 1
    )
      return;
    const only = listed.candidates[0];
    if (only === undefined) return;
    autoReviewed.current = true;
    autoReviewFill.current(only.item);
  }, [
    open,
    props.held,
    loading,
    pending,
    typing,
    streamlined,
    review,
    fillReview,
    grants.length,
    listed,
  ]);

  const manage = props.client.manageCredentialUse;
  if (manage === undefined) return null;
  const validIds = [accountId, vaultId, itemId].every((id) => /^[a-z0-9]{26}$/i.test(id));
  const picked =
    typing || chosen === "" || listed === undefined ? undefined : listed.candidates[Number(chosen)];
  const canReview = typing ? validIds : picked !== undefined;
  const streamlinedPendingGrant =
    fillReview !== undefined && fillReview.grantId === undefined && fillState === "review";
  const namesOf = (item: BrowserCredentialItem) =>
    listed?.candidates.find((candidate) => sameItem(candidate.item, item));
  const itemLines = (metadata: BrowserCredentialMetadata) => {
    const names = namesOf(metadata.item);
    return (
      <>
        <p className="break-all">Selected item: {metadata.title}</p>
        {names === undefined ? (
          <>
            <p className="break-all">Account: {metadata.item.accountId}</p>
            <p className="break-all">Vault: {metadata.item.vaultId}</p>
            <p className="break-all">Item: {metadata.item.itemId}</p>
          </>
        ) : (
          <>
            <p className="break-all">Vault: {names.vaultName}</p>
            <p className="break-all">Account: {names.accountName}</p>
          </>
        )}
      </>
    );
  };
  const context = {
    contextId: props.context.contextId,
    threadId: props.context.threadId,
    mode: props.context.mode,
  };
  // The list answers on its own request, so reading permissions never waits
  // for the store to list its items.
  const loadCandidates = () => {
    candidateRequest.current?.abort();
    const controller = new AbortController();
    candidateRequest.current = controller;
    setCandidates({ status: "loading" });
    setChosen("");
    const unlisted = "Saved logins could not be listed.";
    void manage
      .call(
        props.client,
        decodeBrowserCredentialCommand({ kind: "list-browser-credential-candidates", ...context }),
        controller.signal,
      )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind !== "browser-credential-candidates") {
          setCandidates({
            status: "refused",
            message: result.kind === "browser-credential-refused" ? result.message : unlisted,
          });
          return;
        }
        setCandidates({ status: "listed", list: result });
        setStreamlinedDisabled(false);
        if (result.streamlinedFill === true) setScope("task");
        if (result.candidates.length === 1) setChosen("0");
      })
      .catch(() => {
        if (!controller.signal.aborted) setCandidates({ status: "refused", message: unlisted });
      });
  };
  const close = () => {
    if (cancelling.current) return;
    request.current?.abort();
    candidateRequest.current?.abort();
    const planId = fillPlan.current;
    if (planId !== undefined) {
      fillPlan.current = undefined;
      cancelling.current = true;
      const cancelController = new AbortController();
      request.current = cancelController;
      setPending(true);
      setProgress("Cancelling the selected fill…");
      void manage
        .call(
          props.client,
          decodeBrowserCredentialCommand({
            kind: "cancel-browser-credential-fill",
            contextId: props.context.contextId,
            threadId: props.context.threadId,
            mode: props.context.mode,
            planId,
          }),
          cancelController.signal,
        )
        .then((result) => {
          setPending(false);
          setFillState("done");
          if (result.kind !== "browser-credential-fill-outcome") {
            setMessage(
              "Cancellation could not be confirmed. Check the page; a credential effect may already have started.",
            );
            return;
          }
          if (result.effect !== "none") {
            setMessage(result.message);
            return;
          }
          setFillReview(undefined);
          setOpen(false);
        })
        .catch(() => {
          setPending(false);
          setFillState("done");
          setMessage(
            "Cancellation could not be confirmed. Check the page; a credential effect may already have started.",
          );
        })
        .finally(() => {
          cancelling.current = false;
        });
      return;
    }
    setFillReview(undefined);
    setPending(false);
    setLoading(false);
    setReview(undefined);
    setMessage(undefined);
    setOpen(false);
  };
  const send = async (
    kind:
      | "review"
      | "review-fill"
      | "allow"
      | "allow-and-fill"
      | "list"
      | "revoke"
      | "prepare-fill"
      | "confirm-fill"
      | "submit-fill",
    grantId?: string,
    overrideItem?: BrowserCredentialItem,
  ) => {
    if (pending) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setMessage(undefined);
    setProgress(
      kind === "prepare-fill" || kind === "review-fill"
        ? "Reviewing the selected login form…"
        : kind === "confirm-fill" || kind === "allow-and-fill"
          ? "Filling the reviewed fields…"
          : kind === "submit-fill"
            ? "Submitting the reviewed form…"
            : "Checking the selected item…",
    );
    if (kind === "list") setGrants([]);
    try {
      const selectedItem =
        overrideItem ??
        (typing ? { store: "onepassword" as const, accountId, vaultId, itemId } : picked?.item);
      const command =
        kind === "prepare-fill"
          ? { kind: "prepare-browser-credential-fill", ...context, grantId }
          : kind === "allow-and-fill"
            ? {
                kind: "allow-and-fill-browser-credential",
                ...context,
                planId: fillPlan.current,
                scope,
              }
            : kind === "confirm-fill" || kind === "submit-fill"
              ? {
                  kind:
                    kind === "confirm-fill"
                      ? "confirm-browser-credential-fill"
                      : "submit-browser-credential-fill",
                  ...context,
                  planId: fillPlan.current,
                }
              : kind === "review-fill"
                ? {
                    kind: "review-browser-credential-fill",
                    ...context,
                    item: selectedItem,
                  }
                : kind === "review"
                  ? {
                      kind: "review-browser-credential",
                      ...context,
                      item: selectedItem,
                    }
                  : kind === "allow"
                    ? {
                        kind: "allow-browser-credential",
                        ...context,
                        reviewId: review?.reviewId,
                        scope,
                      }
                    : kind === "revoke"
                      ? { kind: "revoke-browser-credential", ...context, grantId }
                      : { kind: "list-browser-credential-grants", ...context };
      const result = await manage.call(
        props.client,
        decodeBrowserCredentialCommand(command),
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (result.kind === "browser-credential-fill-review") {
        setFillReview(result);
        fillPlan.current = result.planId;
        setFillState("review");
        setReview(undefined);
      } else if (result.kind === "browser-credential-fill-outcome") {
        setMessage(result.message);
        setFillState(
          result.status === "filled" && result.effect === "completed" ? "filled" : "done",
        );
        if (result.status !== "filled") fillPlan.current = undefined;
      } else if (result.kind === "browser-credential-review") setReview(result);
      else if (result.kind === "browser-credential-grants") {
        setGrants(result.grants);
        setReview(undefined);
        if (kind === "allow")
          setMessage(
            "Login permission recorded. It must be checked again before use. Review the login form to approve a fill.",
          );
        if (kind === "revoke") setMessage("Login permission revoked.");
      } else if (result.kind === "browser-credential-refused") {
        if (
          result.reason === "unsupported" &&
          result.message.includes("Strict") &&
          (kind === "review-fill" || kind === "allow-and-fill")
        ) {
          // Strict turned on mid-flow: drop streamlined state so the person sees
          // the separate Strict Allow -> Review -> Fill controls immediately.
          fillPlan.current = undefined;
          setFillReview(undefined);
          setFillState("review");
          setStreamlinedDisabled(true);
          setReview(undefined);
          setMessage(result.message);
        } else {
          if (kind === "review-fill" || kind === "allow-and-fill") {
            fillPlan.current = undefined;
            setFillReview(undefined);
            setFillState("review");
          }
          setGrants([]);
          setMessage(result.message);
          setReview(undefined);
        }
      }
    } catch {
      if (!controller.signal.aborted) {
        setGrants([]);
        setMessage("The request could not finish. Review the item again before allowing it.");
        setReview(undefined);
      }
    } finally {
      if (request.current === controller) {
        setPending(false);
        setLoading(false);
      }
    }
  };
  const cancelPendingPlanAndChooseAnother = () => {
    const planId = fillPlan.current;
    fillPlan.current = undefined;
    setFillReview(undefined);
    setFillState("review");
    setReview(undefined);
    setMessage(undefined);
    if (planId !== undefined) {
      void manage
        .call(
          props.client,
          decodeBrowserCredentialCommand({
            kind: "cancel-browser-credential-fill",
            ...context,
            planId,
          }),
        )
        .catch(() => undefined);
    }
  };
  autoReviewFill.current = (item) => {
    void send("review-fill", undefined, item);
  };
  const openDialog = () => {
    autoReviewed.current = false;
    setOpen(true);
    setLoading(true);
    setTyping(false);
    void send("list");
    loadCandidates();
  };
  openReview.current = openDialog;
  return (
    <>
      {props.openRequest === undefined ? (
        <OctantButton ref={trigger} type="button" size="sm" variant="ghost" onClick={openDialog}>
          Login permission
        </OctantButton>
      ) : null}
      <OctantDialogPresence>
        {open ? (
          <OctantFormDialog
            title="Browser login permission"
            restoreFocus={props.restoreFocus ?? trigger}
            confirmLabel={
              fillReview !== undefined
                ? fillState === "review"
                  ? streamlinedPendingGrant
                    ? "Fill login"
                    : "Fill selected fields"
                  : fillState === "filled"
                    ? "Submit sign-in form"
                    : "Close"
                : review === undefined
                  ? streamlined
                    ? "Review login form"
                    : "Review item"
                  : streamlined
                    ? "Allow without filling"
                    : "Allow selected item"
            }
            confirmDisabled={
              pending || loading || !props.held || (!review && !fillReview && !canReview)
            }
            onCancel={close}
            onConfirm={() => {
              if (fillReview !== undefined) {
                if (fillState === "done") close();
                else if (fillState === "review")
                  void send(streamlinedPendingGrant ? "allow-and-fill" : "confirm-fill");
                else void send("submit-fill");
              } else if (review === undefined) {
                void send(streamlined ? "review-fill" : "review");
              } else {
                void send("allow");
              }
            }}
            details={
              <div className="host-settings__controls">
                {pending ? (
                  <p role="status">{loading ? "Checking current login permissions…" : progress}</p>
                ) : null}
                {message === undefined ? null : <OctantAlert>{message}</OctantAlert>}
                {!props.held ? (
                  <p>
                    Take over this page or wait for the agent's sign-in handoff to review an item.
                  </p>
                ) : null}
                {fillReview === undefined && grants.length === 0 && !loading ? (
                  <p>No current login permission for this page.</p>
                ) : null}
                {(fillReview === undefined ? grants : []).map((grant) => (
                  <div key={grant.grantId}>
                    <p className="break-all">
                      {grant.metadata.title} · {grant.target.topOrigin} ·{" "}
                      {grant.scope.kind === "project" ? "This Project" : "This thread"}
                    </p>
                    <OctantButton
                      size="sm"
                      type="button"
                      variant="secondary"
                      disabled={pending || !props.held}
                      onClick={() => void send("prepare-fill", grant.grantId)}
                    >
                      Review login form
                    </OctantButton>
                    <OctantButton
                      size="sm"
                      type="button"
                      variant="secondary"
                      disabled={pending}
                      onClick={() => void send("revoke", grant.grantId)}
                    >
                      Revoke permission
                    </OctantButton>
                  </div>
                ))}
                {fillReview !== undefined ? (
                  <div>
                    {itemLines(fillReview.metadata)}
                    <p>
                      Profile:{" "}
                      {browserProfileLabel(browserProfileChoiceOf(fillReview.target.profile))}
                    </p>
                    <p className="break-all">Exact site: {fillReview.target.topOrigin}</p>
                    <p>Top frame only. Iframes are not included.</p>
                    <p>
                      Fields: {fillReview.usernameLabel} and {fillReview.passwordLabel}
                    </p>
                    <p className="break-all">Submit to: {fillReview.submissionOrigin}</p>
                    <p>
                      Both sites must be saved on this item. If either is missing, sign in manually
                      or correct the item’s saved websites, then review again.
                    </p>
                    <p className="break-all">Return site: {fillReview.target.topOrigin}</p>
                    <p>
                      The website receives this credential and can retain or reflect it. Browser
                      observations are paused during fill and submission. Fill does not confirm
                      sign-in. Complete MFA or CAPTCHA yourself, then check the page before handing
                      it back.
                    </p>
                    {streamlinedPendingGrant ? (
                      <>
                        <p>Ends eight hours after you fill it, or when Octant restarts.</p>
                        <OctantSelectField
                          aria-label="Login permission scope"
                          value={scope}
                          disabled={pending}
                          options={
                            props.profile.kind === "private"
                              ? [{ id: "task", label: "This thread and page only" }]
                              : [
                                  { id: "project", label: "This Project's eligible threads" },
                                  { id: "task", label: "This thread and page only" },
                                ]
                          }
                          onValueChange={(value) =>
                            setScope(value === "project" ? "project" : "task")
                          }
                        />
                        <OctantButton
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={cancelPendingPlanAndChooseAnother}
                        >
                          Choose another item
                        </OctantButton>
                      </>
                    ) : null}
                  </div>
                ) : review === undefined && !typing ? (
                  <>
                    {candidates?.status === "loading" ? (
                      <p role="status">Finding saved logins for this site…</p>
                    ) : null}
                    {candidates?.status === "refused" ? (
                      <OctantAlert>{candidates.message}</OctantAlert>
                    ) : null}
                    {listed === undefined ? null : listed.candidates.length === 0 ? (
                      <p className="break-all">
                        No saved login in 1Password lists {listed.topOrigin}. Add this exact site
                        and port to an item’s saved websites, then open this again.
                      </p>
                    ) : (
                      <>
                        <p className="break-all">Saved logins for {listed.topOrigin}</p>
                        <OctantRadioGroup
                          aria-label="Saved logins for this site"
                          className="flex flex-col gap-1"
                          value={chosen}
                          onValueChange={(value) => {
                            if (pending || loading) return;
                            setChosen(value);
                            if (streamlined && props.held) {
                              const selected = listed.candidates[Number(value)];
                              if (selected !== undefined) {
                                autoReviewed.current = true;
                                void send("review-fill", undefined, selected.item);
                              }
                            }
                          }}
                        >
                          {listed.candidates.map((candidate, index) => (
                            <OctantRadioGroupItem
                              key={`${candidate.item.accountId}/${candidate.item.vaultId}/${candidate.item.itemId}`}
                              className="h-auto justify-start text-left whitespace-normal"
                              value={String(index)}
                              disabled={pending || loading}
                              variant={chosen === String(index) ? "secondary" : "ghost"}
                            >
                              {candidate.title} · {candidate.vaultName} · {candidate.accountName}
                            </OctantRadioGroupItem>
                          ))}
                        </OctantRadioGroup>
                        {listed.truncated ? (
                          <p>
                            More saved logins exist for this site than are listed. Correct an item's
                            saved websites in 1Password to narrow them.
                          </p>
                        ) : null}
                      </>
                    )}
                    {props.offersTypedIds === true ? (
                      <OctantButton
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => setTyping(true)}
                      >
                        Type item IDs instead
                      </OctantButton>
                    ) : null}
                  </>
                ) : review === undefined ? (
                  <>
                    <OctantField>
                      <OctantFieldLabel htmlFor={`${fieldId}-account`}>
                        1Password account ID
                      </OctantFieldLabel>
                      <OctantInput
                        id={`${fieldId}-account`}
                        autoComplete="off"
                        spellCheck={false}
                        value={accountId}
                        disabled={pending}
                        maxLength={26}
                        onChange={(event) => setAccountId(event.target.value.trim())}
                      />
                      <OctantFieldDescription>
                        Use the exact 26-character account ID, not an account name.
                      </OctantFieldDescription>
                    </OctantField>
                    <OctantField>
                      <OctantFieldLabel htmlFor={`${fieldId}-vault`}>Vault ID</OctantFieldLabel>
                      <OctantInput
                        id={`${fieldId}-vault`}
                        autoComplete="off"
                        spellCheck={false}
                        value={vaultId}
                        disabled={pending}
                        maxLength={26}
                        onChange={(event) => setVaultId(event.target.value.trim())}
                      />
                    </OctantField>
                    <OctantField>
                      <OctantFieldLabel htmlFor={`${fieldId}-item`}>Item ID</OctantFieldLabel>
                      <OctantInput
                        id={`${fieldId}-item`}
                        autoComplete="off"
                        spellCheck={false}
                        value={itemId}
                        disabled={pending}
                        maxLength={26}
                        onChange={(event) => setItemId(event.target.value.trim())}
                      />
                      <OctantFieldDescription>
                        Review only this item. Never paste a password or one-time code.
                      </OctantFieldDescription>
                    </OctantField>
                    <OctantButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      onClick={() => setTyping(false)}
                    >
                      Choose from saved logins
                    </OctantButton>
                  </>
                ) : (
                  <div>
                    {itemLines(review.metadata)}
                    <p className="break-all">Exact site: {review.target.topOrigin}</p>
                    <p>Top frame only. Iframes are not included.</p>
                    <p>
                      Profile: {browserProfileLabel(browserProfileChoiceOf(review.target.profile))}
                    </p>
                    <p>Ends eight hours after you allow it, or when Octant restarts.</p>
                    <OctantSelectField
                      aria-label="Login permission scope"
                      value={scope}
                      disabled={pending}
                      options={
                        props.profile.kind === "private"
                          ? [{ id: "task", label: "This thread and page only" }]
                          : [
                              { id: "project", label: "This Project's eligible threads" },
                              { id: "task", label: "This thread and page only" },
                            ]
                      }
                      onValueChange={(value) => setScope(value === "project" ? "project" : "task")}
                    />
                    <OctantButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={pending}
                      onClick={() => setReview(undefined)}
                    >
                      Choose another item
                    </OctantButton>
                  </div>
                )}
              </div>
            }
          >
            Review an item before saving permission for this exact website and Browser profile.
            Permission lasts up to eight hours, ends when Octant restarts, and does not renew from
            website cookies. Unlocking the password manager and signing in to the website are
            separate. Saving permission fills nothing; filling and submitting each need your
            separate approval.
          </OctantFormDialog>
        ) : null}
      </OctantDialogPresence>
    </>
  );
}
