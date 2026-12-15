"use client";

import { useState, useEffect, useCallback } from "react";
import { type LoyaltyMember } from "@/lib/data";
import { getBrowserAccessToken, refreshBrowserSession } from "@/lib/supabase/browser-session";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import {
  registerRealtimeChannel,
  subscribeFallbackSync,
  unregisterRealtimeChannel,
} from "@/lib/realtime-sync";

interface UseLoyaltyMembersResult {
  members: LoyaltyMember[];
  setMembers: React.Dispatch<React.SetStateAction<LoyaltyMember[]>>;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useLoyaltyMembers(): UseLoyaltyMembersResult {
  const [members, setMembers] = useState<LoyaltyMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    const load = async () => {
      let accessToken = await getBrowserAccessToken();
      if (!accessToken) {
        const refreshed = await refreshBrowserSession();
        accessToken = refreshed?.access_token ?? null;
      }

      const headers: Record<string, string> = {};
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }

      return fetch("/api/loyalty", { headers });
    };

    load()
      .then(async (res) => {
        const data = await res.json() as { members?: LoyaltyMember[]; error?: string };
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error ?? "Failed to load members");
        setMembers(data.members ?? []);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Failed to load members");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [tick]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (supabase) {
      const channel = supabase
        .channel("laundrytrack-loyalty")
        .on("broadcast", { event: "loyalty-sync" }, () => {
          refetch();
        })
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "loyalty_members",
          },
          () => {
            refetch();
          },
        )
        .subscribe();

      registerRealtimeChannel("laundrytrack-loyalty", channel);
      const unsubscribeFallback = subscribeFallbackSync("laundrytrack-loyalty", "loyalty-sync", refetch);

      return () => {
        unregisterRealtimeChannel("laundrytrack-loyalty");
        unsubscribeFallback();
        void supabase.removeChannel(channel);
      };
    }

    return subscribeFallbackSync("laundrytrack-loyalty", "loyalty-sync", refetch);
  }, [refetch]);

  return { members, setMembers, loading, error, refetch };
}
