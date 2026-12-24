"use client";

import { useEffect } from "react";
import { useCelebrate } from "@/components/celebration/celebration-provider";
import {
  REPLY_COUNTS_STORAGE_KEY,
  newReplyMilestones,
  type ReplyCounts,
  parseReplyCounts,
  rememberReplyCounts,
} from "@/domain/celebrations/celebrations";

/**
 * Home's reply milestones (RF-05D): the first reply, and everyone invited having replied. Renders
 * nothing. A milestone shows only when it was reached after this browser last saw the wedding's
 * counts, so replies that came in before celebrations shipped (or before this browser first opened
 * Home) are never replayed. Each moment is also remembered per wedding, so it shows once and
 * reloading Home never replays it. The counts come from the server, only for members who may see
 * them.
 */
export function ReplyMilestones({
  workspaceId,
  invited,
  replied,
}: {
  workspaceId: string;
  invited: number;
  replied: number;
}) {
  const celebrate = useCelebrate();
  useEffect(() => {
    const now = { invited, replied };
    let all: Record<string, ReplyCounts>;
    try {
      all = parseReplyCounts(window.localStorage.getItem(REPLY_COUNTS_STORAGE_KEY));
    } catch {
      // Storage blocked: no earlier counts, so nothing is celebrated.
      return;
    }
    // The later milestone wins the screen: one line at a time.
    for (const m of newReplyMilestones(all[workspaceId] ?? null, now)) {
      celebrate(m.kind, `${m.key}:${workspaceId}`, { remember: true });
    }
    try {
      window.localStorage.setItem(
        REPLY_COUNTS_STORAGE_KEY,
        JSON.stringify(rememberReplyCounts(all, workspaceId, now)),
      );
    } catch {
      // Storage full or blocked: the next visit compares with nothing and stays quiet.
    }
  }, [celebrate, workspaceId, invited, replied]);
  return null;
}
