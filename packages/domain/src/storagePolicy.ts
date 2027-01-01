/** A capability is an upper bound. A model's edit never grants permission to send. */
export function storageWritePolicy(input: {
  readonly canEdit: boolean;
  readonly local: boolean;
  readonly plan: boolean;
  readonly strict: boolean;
  readonly remembered: boolean;
  readonly mayAutomate: boolean;
  readonly baselineCurrent: boolean;
}) {
  const maySave = input.canEdit && !input.plan && input.baselineCurrent;
  const mayRemember = maySave && input.local && !input.strict;
  return { maySave, mayRemember, automatic: mayRemember && input.remembered && input.mayAutomate };
}

export function storageCopyName(name: string) {
  return (
    name === name.trim() &&
    name.length > 0 &&
    name.length <= 255 &&
    !name.startsWith(".") &&
    !/[. ]$|[<>:"/\\|?*\p{Cc}]/u.test(name) &&
    !/^(con|nul|aux|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
  );
}
