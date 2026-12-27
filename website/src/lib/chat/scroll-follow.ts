export const CHAT_AUTO_SCROLL_THRESHOLD_PX = 24;

export interface ChatScrollMetrics {
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
}

export function isChatViewportNearBottom(
  metrics: ChatScrollMetrics,
  thresholdPx = CHAT_AUTO_SCROLL_THRESHOLD_PX
): boolean {
  const distanceFromBottom =
    metrics.scrollHeight - metrics.clientHeight - metrics.scrollTop;

  return distanceFromBottom <= Math.max(0, thresholdPx);
}

/**
 * Tracks whether streamed output should continue following the bottom of the
 * chat. Viewport observations are never ignored: a scrollbar drag or touch
 * scroll must be able to interrupt a programmatic follow in the same frame.
 */
export class ChatScrollFollowController {
  private isFollowing = true;

  shouldFollowOutput(): boolean {
    return this.isFollowing;
  }

  pause(): void {
    this.isFollowing = false;
  }

  resume(): void {
    this.isFollowing = true;
  }

  observeViewport(metrics: ChatScrollMetrics): boolean {
    this.isFollowing = isChatViewportNearBottom(metrics);
    return this.isFollowing;
  }
}
