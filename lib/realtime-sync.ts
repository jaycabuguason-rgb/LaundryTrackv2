"use client";

import { isOnline } from "@/lib/network-status";

type ChannelLike = {
  send?: (msg: { type: "broadcast"; event: string; payload?: unknown }) => Promise<unknown>;
};

const activeChannels = new Map<string, ChannelLike>();

export function registerRealtimeChannel(channelName: string, channel: unknown): void {
  if (channel && typeof channel === "object") {
    activeChannels.set(channelName, channel as ChannelLike);
  }
}

export function unregisterRealtimeChannel(channelName: string): void {
  activeChannels.delete(channelName);
}

/**
 * Broadcasts a sync event to other devices (via Supabase Realtime Broadcast)
 * and other tabs on the same device (via BroadcastChannel).
 */
export function broadcastRealtimeEvent(channelName: string, eventName: string, payload: unknown = {}): void {
  const channel = activeChannels.get(channelName);
  if (channel && typeof channel.send === "function") {
    void Promise.resolve(
      channel.send({
        type: "broadcast",
        event: eventName,
        payload,
      }),
    ).catch(() => undefined);
  }

  if (typeof BroadcastChannel !== "undefined") {
    try {
      const bc = new BroadcastChannel(channelName);
      bc.postMessage({ event: eventName, payload });
      bc.close();
    } catch {
      // Ignore BroadcastChannel errors
    }
  }
}

/**
 * Subscribes to same-browser BroadcastChannel events, window focus/visibility
 * recovery, and a periodic 30s fallback refresh when visible and online.
 */
export function subscribeFallbackSync(
  channelName: string,
  eventName: string,
  onSync: (payload?: unknown) => void,
  pollIntervalMs = 30_000,
): () => void {
  let bc: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      bc = new BroadcastChannel(channelName);
      bc.onmessage = (e) => {
        const data = e.data as { event?: string; payload?: unknown } | undefined;
        if (!data || data.event === eventName) {
          onSync(data?.payload);
        }
      };
    } catch {
      // Ignore BroadcastChannel initialization errors
    }
  }

  let focusTimeout: ReturnType<typeof setTimeout> | null = null;
  const handleRecheck = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (focusTimeout) clearTimeout(focusTimeout);
    focusTimeout = setTimeout(() => {
      onSync();
    }, 300);
  };

  const pollTimer = setInterval(() => {
    if (typeof document !== "undefined" && document.visibilityState === "visible" && isOnline()) {
      onSync();
    }
  }, pollIntervalMs);

  if (typeof window !== "undefined") {
    window.addEventListener("focus", handleRecheck);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleRecheck);
  }

  return () => {
    if (focusTimeout) clearTimeout(focusTimeout);
    clearInterval(pollTimer);
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", handleRecheck);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleRecheck);
    }
    bc?.close();
  };
}
