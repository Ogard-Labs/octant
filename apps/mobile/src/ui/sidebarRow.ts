/**
 * The sidebar's one content edge. A thread row stands 4 in from the side and
 * keeps a 14 gutter, so headings, plain rows and loading rows start at 18, and
 * their words at 48: after a 20 mark and its 10 gap.
 */
export const SIDEBAR_ROW = { gutter: 14, edge: 18, mark: 20, gap: 10 } as const;
