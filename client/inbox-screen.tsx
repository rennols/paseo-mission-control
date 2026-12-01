/**
 * Mission Control, Review tab: agents on this host that finished with changes still in their
 * worktree. Renders what the server pushes on `inbox.watch` as the review board (./review-board.tsx).
 * Commit, push and open PR, Send back and a file's diff are one RPC each, from a click; nothing runs
 * on its own.
 */
import { useSubscription, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { inboxWatch, type InboxSnapshot } from "../shared/queue";
import { ScreenState } from "./parts";
import { ReviewBoard } from "./review-board";

export function InboxScreen({ theme, layout, navigation, host, focusId = null }: PluginScreenProps & { focusId?: string | null }) {
  const [snapshot, setSnapshot] = useState<InboxSnapshot | null>(null);
  const subscription = useSubscription(inboxWatch, {}, setSnapshot);

  if (!snapshot) {
    return <ScreenState theme={theme} hostLabel={host.label} error={subscription.status === "error" ? subscription.error.message : null} />;
  }
  const openChat = navigation ? (agentId: string) => navigation.openAgent({ agentId }) : null;
  return <ReviewBoard theme={theme} compact={layout.compact} snapshot={snapshot} hostId={host.id} onOpenChat={openChat} initialId={focusId} />;
}
