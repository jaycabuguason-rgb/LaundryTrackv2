"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { isOnline } from "@/lib/network-status";

type ChannelLike = {
  state?: string;
  on?: (type: string, filter: Record<string, unknown>, callback: (payload: unknown) => void) => ChannelLike;
  subscribe?: () => ChannelLike;
  send?: (msg: { type: "broadcast"; event: string; payload?: unknown }) => Promise<unknown>;
};

const activeChannels = new Map<string, ChannelLike>();

interface SharedEntry {
  channel: ChannelLike;
  refCount: number;
  broadcastListeners: Set<(payload: unknown) => void>;
  postgresListeners: Set<(payload: unknown) => void>;
}

const sharedRegistry = new WeakMap<object, Map<string, SharedEntry>>();

export function registerRealtimeChannel(channelName: string, channel: unknown): void {
  if (channel && typeof channel === "object") {
    activeChannels.set(channelName, channel as ChannelLike);
  }
}

export function unregisterRealtimeChannel(channelName: string): void {
  activeChannels.delete(channelName);
}

/**
 * Ref-counted Supabase Realtime channel subscription that safely supports
 * multiple concurrent hook instances and React StrictMode without calling
 * `.on("postgres_changes", ...)` after `.subscribe()`.
 */
export function subscribeSharedRealtimeChannel(
  supabase: SupabaseClient,
  channelName: string,
  options: {
    broadcastEvent: string;
    onBroadcast?: (payload: unknown) => void;
    postgresFilter?: { event: "*" | "INSERT" | "UPDATE" | "DELETE"; schema: string; table: string };
    onPostgresChange?: (payload: unknown) => void;
  },
): () => void {
  let clientMap = sharedRegistry.get(supabase);
  if (!clientMap) {
    clientMap = new Map<string, SharedEntry>();
    sharedRegistry.set(supabase, clientMap);
  }

  let entry = clientMap.get(channelName);
  if (!entry) {
    const broadcastListeners = new Set<(payload: unknown) => void>();
    const postgresListeners = new Set<(payload: unknown) => void>();

    const channel = supabase.channel(channelName) as unknown as ChannelLike;
    const isAlreadySubscribed =
      channel.state === "joined" || channel.state === "joining";

    if (!isAlreadySubscribed && typeof channel.on === "function") {
      channel.on("broadcast", { event: options.broadcastEvent }, (msg) => {
        for (const listener of broadcastListeners) {
          listener(msg);
        }
      });

      if (options.postgresFilter) {
        channel.on("postgres_changes", options.postgresFilter, (payload) => {
          for (const listener of postgresListeners) {
            listener(payload);
          }
        });
      }

      if (typeof channel.subscribe === "function") {
        channel.subscribe();
      }
    }

    entry = {
      channel,
      refCount: 0,
      broadcastListeners,
      postgresListeners,
    };
    clientMap.set(channelName, entry);
    registerRealtimeChannel(channelName, channel);
  }

  entry.refCount += 1;
  if (options.onBroadcast) {
    entry.broadcastListeners.add(options.onBroadcast);
  }
  if (options.onPostgresChange) {
    entry.postgresListeners.add(options.onPostgresChange);
  }

  const currentEntry = entry;
  return () => {
    if (options.onBroadcast) {
      currentEntry.broadcastListeners.delete(options.onBroadcast);
    }
    if (options.onPostgresChange) {
      currentEntry.postgresListeners.delete(options.onPostgresChange);
    }
    currentEntry.refCount -= 1;

    if (currentEntry.refCount <= 0) {
      clientMap?.delete(channelName);
      unregisterRealtimeChannel(channelName);
      void supabase.removeChannel(currentEntry.channel as Parameters<SupabaseClient["removeChannel"]>[0]);
    }
  };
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
