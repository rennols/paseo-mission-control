/**
 * Your manual review of a spec: which sections you read, the checklist you ticked and the comments
 * you left. Kept in the plugin's state file, never in the spec. Nothing here ticks a check or
 * writes a comment for you.
 */
import { randomUUID } from "node:crypto";
import type { ReviewComment, ReviewPatch, SpecReview } from "../../shared/specs";
import type { PluginLogger } from "../log";
import type { StateStore } from "../state/store";

const MAX_COMMENTS = 100;

export interface ReviewService {
  all(): Record<string, SpecReview>;
  get(key: string): SpecReview | null;
  update(key: string, patch: ReviewPatch, now?: number): { ok: boolean; message: string };
  /** Comments not sent to the spec agent yet. */
  unsent(key: string): ReviewComment[];
  markSent(key: string, ids: readonly string[], at: number): void;
  addWatcher(push: (reviews: Record<string, SpecReview>) => void): () => void;
}

export function emptyReview(editedAt: number): SpecReview {
  return { editedAt, read: [], checks: {}, why: {}, comments: [] };
}

/** Applies one change. Marking a section read against a newer file un-reads the others first. */
export function applyReviewPatch(current: SpecReview | null, patch: ReviewPatch, now: number, id: () => string = randomUUID): SpecReview | null {
  if (patch.op === "reset") return null;
  const review: SpecReview = current ? { ...current, read: [...current.read], checks: { ...current.checks }, why: { ...current.why }, comments: [...current.comments] } : emptyReview(0);
  switch (patch.op) {
    case "read": {
      if (review.editedAt !== patch.editedAt) {
        review.editedAt = patch.editedAt;
        review.read = [];
      }
      review.read = patch.on ? [...new Set([...review.read, patch.section])] : review.read.filter((section) => section !== patch.section);
      break;
    }
    case "check": {
      if (patch.mark === null) {
        delete review.checks[patch.check];
        delete review.why[patch.check];
      } else {
        review.checks[patch.check] = patch.mark;
        if (patch.mark === "no" && patch.why.trim()) review.why[patch.check] = patch.why.trim();
        else delete review.why[patch.check];
      }
      break;
    }
    case "comment": {
      review.comments.push({ id: id(), target: patch.target, quote: patch.quote, kind: patch.kind, text: patch.text, at: now, sentAt: null });
      review.comments = review.comments.slice(-MAX_COMMENTS);
      break;
    }
    case "uncomment":
      review.comments = review.comments.filter((comment) => comment.id !== patch.commentId);
      break;
  }
  return review;
}

export function createReviews(store: StateStore, log: PluginLogger): ReviewService {
  const watchers = new Set<(reviews: Record<string, SpecReview>) => void>();
  const all = () => store.state.specReviews;

  function push() {
    for (const send of watchers) {
      try {
        send(all());
      } catch (error) {
        log.warn("specs", "Could not push reviews", error instanceof Error ? error.message : String(error));
      }
    }
  }

  return {
    all,
    get: (key) => all()[key] ?? null,
    update(key, patch, now = Date.now()) {
      const next = applyReviewPatch(all()[key] ?? null, patch, now);
      if (next) store.state.specReviews[key] = next;
      else delete store.state.specReviews[key];
      store.changed();
      push();
      return { ok: true, message: "" };
    },
    unsent: (key) => (all()[key]?.comments ?? []).filter((comment) => comment.sentAt === null),
    markSent(key, ids, at) {
      const review = all()[key];
      if (!review) return;
      review.comments = review.comments.map((comment) => (ids.includes(comment.id) ? { ...comment, sentAt: at } : comment));
      store.changed();
      push();
    },
    addWatcher(send) {
      watchers.add(send);
      send(all());
      return () => watchers.delete(send);
    },
  };
}
