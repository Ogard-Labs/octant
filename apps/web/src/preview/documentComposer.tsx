import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { CodeCheckoutId } from "@octant/contracts/checkout-threads";
import type { ProjectId } from "@octant/contracts/projects";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import type { ComposerQuote } from "../composer/composerQuote";
import type { ComposerQuoteTools } from "../composer/composerQuoteMark";

interface Destination {
  readonly mode: FolderBoundRoute;
  readonly threadId: string;
  readonly checkoutId: CodeCheckoutId | undefined;
  readonly projectId: ProjectId | undefined;
}

interface DocumentComposer extends Destination {
  readonly scope?: string;
  readonly reconnecting?: boolean;
  readonly canEditOffice?: boolean;
  readonly officeOpen?: RefObject<boolean>;
  readonly append: (tools: ComposerQuoteTools, quote: ComposerQuote) => boolean;
}

export const DocumentPaneActive = createContext(false);
export const DocumentComposerContext = createContext<DocumentComposer | undefined>(undefined);
const Register = createContext<Dispatch<SetStateAction<DocumentComposer | undefined>> | undefined>(
  undefined,
);
const Scope = createContext("");

/** The dock and the active pane share one destination in this window only. */
export function DocumentComposerProvider(props: {
  readonly scope: string;
  readonly children: ReactNode;
}) {
  const [composer, register] = useState<DocumentComposer>();
  return (
    <Scope value={props.scope}>
      <Register value={register}>
        <DocumentComposerContext value={composer}>{props.children}</DocumentComposerContext>
      </Register>
    </Scope>
  );
}

export function useDocumentComposer(
  options: Destination & {
    readonly enabled: boolean;
    readonly reconnecting?: boolean;
    readonly canEditOffice?: boolean;
    readonly officeOpen?: RefObject<boolean>;
    readonly input: RefObject<(HTMLElement & { readonly value: string }) | null>;
    readonly typedScope: string;
    readonly setDraft: (text: string, caret: number) => void;
  },
) {
  const active = useContext(DocumentPaneActive);
  const register = useContext(Register);
  const scope = useContext(Scope);
  const {
    enabled,
    input,
    mode,
    threadId,
    projectId,
    checkoutId,
    typedScope,
    setDraft,
    reconnecting = false,
    canEditOffice = true,
    officeOpen,
  } = options;
  const write = useRef(setDraft);
  useLayoutEffect(() => {
    write.current = setDraft;
  }, [setDraft]);
  useLayoutEffect(() => {
    if (!register || !active || !enabled || !projectId) return;
    let live = true;
    const composer: DocumentComposer = {
      mode,
      threadId,
      projectId,
      checkoutId,
      reconnecting,
      canEditOffice,
      ...(officeOpen ? { officeOpen } : {}),
      scope,
      append: (tools, quote) => {
        const element = input.current;
        if (
          reconnecting ||
          !live ||
          !element?.isConnected ||
          element.matches('[aria-disabled="true"], [aria-readonly="true"]')
        )
          return false;
        const next = tools.appendComposerQuote(element.value, quote, { threadId: typedScope });
        write.current(next, next.length);
        element.focus();
        return true;
      },
    };
    register(composer);
    // Even a return to the same pane must not revive a pending handoff.
    return () => {
      live = false;
      register((current) => (current === composer ? undefined : current));
    };
  }, [
    active,
    enabled,
    reconnecting,
    canEditOffice,
    officeOpen,
    scope,
    input,
    register,
    mode,
    threadId,
    projectId,
    checkoutId,
    typedScope,
  ]);
}
