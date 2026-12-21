/** Maps database errors from ledger RPCs to messages safe to show. */
export function friendlyLedgerError(error: { code?: string; message?: string }): string {
  const m = error.message ?? "";
  switch (error.code) {
    case "42501":
      return "You don't have permission to change bookings or payments. Ask the workspace owner.";
    case "28000":
      return "Please sign in again to continue.";
    case "55000":
      return "Someone changed this while you were looking. Reload to see the latest, then try again.";
    case "23505":
      if (m.includes("invoices_number_idx"))
        return "This booking already has an invoice with that number. Check for a double entry.";
      return "That reference or form was already used with different details. Reload and try again.";
    case "22023":
      if (m.includes("cost already booked"))
        return "One of those costs is already covered by another booking.";
      if (m.includes("cost has payments"))
        return "One of those costs already has payments recorded on its own. Reload and choose it again to move them onto this booking.";
      if (m.includes("booking has payments"))
        return "It has payments recorded. Mark them as entered by mistake first, or cancel the booking instead.";
      if (m.includes("booking has invoices"))
        return "It has invoices recorded. Mark them as entered by mistake first, or cancel the booking instead.";
      if (m.includes("invalid cancellation"))
        return "Enter what you still owe, or choose that you don't know yet.";
      if (m.includes("invalid reason")) return "Say briefly why it was a mistake.";
      if (m.includes("invalid deposit"))
        return "Check the deposit: an amount above zero, paid today or earlier.";
      if (m.includes("cost is booked"))
        return "That cost is covered by a booking now. Record the payment on the booking instead.";
      if (m.includes("category removed"))
        return "Its budget category was removed. Add the category again, then bring the cost back.";
      if (m.includes("too many costs"))
        return "Your budget already has 300 costs. Remove one first, then bring this back.";
      if (m.includes("cost not available"))
        return "One of those costs is no longer available. Reload and choose again.";
      if (m.includes("allocations must add up"))
        return "The costs you list must add up to the total amount.";
      if (m.includes("stage not available"))
        return "This venue or vendor can't be booked from its current status. Reopen it from Passed, or it may already be booked.";
      if (m.includes("quote not available"))
        return "That quote isn't available to book from. Reload and choose again.";
      if (m.includes("invoice not available"))
        return "That invoice isn't available for this booking. Reload and choose again.";
      if (m.includes("invalid invoice"))
        return "Please check the invoice details. The amount must be above zero and the due date can't be before the issue date.";
      if (m.includes("refund exceeds paid"))
        return "A refund can't be more than what's been paid so far.";
      if (m.includes("refunds depend on this payment"))
        return "Later refunds depend on this payment. Void those refunds first.";
      return "Please check the details and try again.";
    case "54000":
      return "Your budget has the most categories it can hold. Choose an existing category for this cost.";
    case "55006":
      return "The currency can't change once bookings or payments exist.";
    default:
      return "We couldn't save this change. Your details are still here. Try again.";
  }
}
