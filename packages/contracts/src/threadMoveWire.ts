// The two computers and the paired phone can upgrade independently. Only
// encode these fields on their own envelope. A message, file, provider or
// nested project with a matching name is never a candidate for renaming.
const targets = { folder: "work", checkout: "code" } as const;
export const MOVE_WIRE_KEYS = {
  confirm: {
    continueText: "continueChat",
    continueFolder: "continueWork",
    continueCheckout: "continueCode",
  },
  preview: { ...targets, canStartCheckout: "canContinueCode" },
  complete: { nextText: "nextChat", nextFolder: "nextWork", nextCheckout: "nextCode" },
  move: { ...targets, continueCheckout: "continueCode" },
  record: { checkoutStart: "codeStart" },
  check: { folder: "work", offerCheckoutStart: "offerCodeContinuation" },
  activate: { claimCheckoutStart: "claimCodeStart" },
  ready: { canStartCheckout: "canContinueCode", folderProject: "workProject" },
  activated: {
    textVersion: "newChatVersion",
    folderVersion: "newWorkVersion",
    newCheckout: "newCode",
  },
} as const;
