import "server-only";
import { createRateLimiter } from "@/server/links/rate-limit";

/**
 * Search runs as the member types (the page waits a moment between keystrokes), so the budget is
 * generous for a person and small for a script: per member, in memory, per server instance
 * (the same limitation as ADR-029's link lookups).
 */
export const searchLimiter = createRateLimiter(120, 60_000);
