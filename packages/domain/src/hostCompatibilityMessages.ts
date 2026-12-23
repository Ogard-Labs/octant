// Connections need recovery text at startup. Keep it separate so the
// renderer can load the update policy with the views that manage updates.
export const UPDATE_CLIENT_MESSAGE =
  "This computer needs a newer Octant client. Update this client first, then reconnect.";
export const MANUAL_HOST_UPDATE_MESSAGE =
  "This version of Octant cannot update over the paired connection. Run octant update on the remote computer, then reconnect.";
export const UNKNOWN_HOST_PROTOCOL_MESSAGE =
  "Octant could not verify this computer's protocol versions. Check both versions before trying again.";
