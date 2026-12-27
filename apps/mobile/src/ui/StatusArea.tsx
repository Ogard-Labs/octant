export interface StatusAreaProps {
  /** How far down the system's status items reach over the parent, in points. */
  readonly onHeight: (height: number) => void;
}

/** Only iOS says where its status items stand. */
export function StatusArea(_props: StatusAreaProps) {
  return null;
}
