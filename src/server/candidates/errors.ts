/** Maps database errors from candidate RPCs to messages safe to show. */
export function friendlyCandidateError(error: { code?: string; message?: string }): string {
  switch (error.code) {
    case "42501":
      return "You don't have permission to change saved venues and vendors. Ask the workspace owner.";
    case "28000":
      return "Please sign in again to continue.";
    case "55000":
      return "Someone changed this while you were looking. Reload to see the latest, then try again.";
    case "23505":
      return "This form was already used with different details. Reload and try again.";
    case "23503":
      return "That region no longer exists. Reload, then choose another or none.";
    case "22023":
      if ((error.message ?? "").includes("candidate is booked"))
        return "This one has an active booking, so it can't be removed. Open the booking to change it first.";
      return "Please check the details and try again.";
    case "23514":
      return "Please check the details and try again.";
    default:
      return "We couldn't save this change. Your details are still here. Try again.";
  }
}
