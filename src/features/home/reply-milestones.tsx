"use client";

import { useEffect } from "react";
import { useCelebrate } from "@/components/celebration/celebration-provider";
import { replyMilestones } from "@/domain/celebrations/celebrations";

/**
 * Home's reply milestones (RF-05D): the first reply, and everyone invited having replied. Renders
 * nothing. Each moment is remembered in this browser per wedding, so it shows once and reloading
 * Home never replays it. The counts come from the server, only for members who may see them.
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
    // The later milestone wins the screen: one line at a time.
    for (const m of replyMilestones({ invited, replied })) {
      celebrate(m.kind, `${m.key}:${workspaceId}`, { remember: true });
    }
  }, [celebrate, workspaceId, invited, replied]);
  return null;
}
