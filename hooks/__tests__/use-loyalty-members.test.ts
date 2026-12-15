import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { createClient } from "@supabase/supabase-js";
import { useLoyaltyMembers } from "@/hooks/use-loyalty-members";
import * as supabaseClientModule from "@/lib/supabase/client";
import * as browserSession from "@/lib/supabase/browser-session";

vi.mock("@/lib/supabase/browser-session", () => ({
  getBrowserAccessToken: vi.fn().mockResolvedValue("test-token"),
  refreshBrowserSession: vi.fn().mockResolvedValue({ access_token: "test-token" }),
}));

describe("useLoyaltyMembers realtime subscription", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(browserSession, "getBrowserAccessToken").mockResolvedValue("test-token");
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ members: [] }),
    } as Response);
  });

  it("does not throw when multiple components mount useLoyaltyMembers concurrently with a real Supabase client", async () => {
    const realClient = createClient("https://example.supabase.co", "public-anon-key");
    vi.spyOn(supabaseClientModule, "getSupabaseBrowserClient").mockReturnValue(realClient);

    const first = renderHook(() => useLoyaltyMembers());
    const second = renderHook(() => useLoyaltyMembers());

    await act(async () => {});

    expect(first.result.current.error).toBeNull();
    expect(second.result.current.error).toBeNull();

    first.unmount();
    second.unmount();
  });
});
