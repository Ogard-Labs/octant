/** A host-held ask stays current only while its own service still holds it. */
export type WaitingAskListener = (
  ask: { readonly threadId: string; readonly askId: string },
  isPending: () => boolean,
) => void;
