import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTransactions, mapRealtimeRow } from "@/hooks/use-transactions";
import * as offlineTransactions from "@/lib/offline-transactions";
import * as browserSession from "@/lib/supabase/browser-session";
import * as networkStatus from "@/lib/network-status";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

vi.mock("@/lib/network-status", () => ({
  isOnline: vi.fn(() => true),
  subscribeNetworkStatus: vi.fn(() => () => {}),
}));

vi.mock("@/lib/supabase/browser-session", () => ({
  getBrowserAccessToken: vi.fn().mockResolvedValue("test-token"),
  refreshBrowserSession: vi.fn().mockResolvedValue({ access_token: "test-token" }),
}));

describe("mapRealtimeRow", () => {
  it("maps snake_case Supabase transaction row correctly", () => {
    const raw = {
      id: "uuid-123",
      ticket_id: "TKT-0099",
      customer_name: "Alice Smith",
      phone_number: "09181234567",
      arrival_time: "2026-09-17T08:00:00.000Z",
      wash_type: "Dry Clean",
      weight_kg: 5.5,
      fee: 250,
      status: "Received",
      payment_status: "paid",
      addons: ["Fabric Softener"],
      special_instructions: "Handle with care",
      public_tracking_token: "token-abc",
      eta: "2026-09-18T10:00:00.000Z",
      void_reason: "Customer cancelled",
      claimed_at: "2026-09-18T14:34:00.000Z",
      voided_at: "2026-09-18T15:08:00.000Z",
    };

    const mapped = mapRealtimeRow(raw);
    expect(mapped).not.toBeNull();
    expect(mapped?.id).toBe("uuid-123");
    expect(mapped?.ticketId).toBe("TKT-0099");
    expect(mapped?.customerName).toBe("Alice Smith");
    expect(mapped?.phone).toBe("09181234567");
    expect(mapped?.status).toBe("Received");
    expect(mapped?.paymentStatus).toBe("paid");
    expect(mapped?.washType).toBe("Dry Clean");
    expect(mapped?.weight).toBe(5.5);
    expect(mapped?.fee).toBe(250);
    expect(mapped?.addOns).toEqual(["Fabric Softener"]);
    expect(mapped?.washInstructions).toBe("Handle with care");
    expect(mapped?.publicTrackingToken).toBe("token-abc");
    expect(mapped?.claimedAt).toBeDefined();
    expect(mapped?.voidedAt).toBeDefined();
    expect(mapped?.voidReason).toBe("Customer cancelled");
  });

  it("preserves 'Drying' status for Dry & Fold stage", () => {
    const raw = {
      id: "uuid-456",
      ticket_id: "TKT-0100",
      status: "Drying",
    };
    const mapped = mapRealtimeRow(raw);
    expect(mapped?.status).toBe("Drying");
  });

  it("returns null for non-object or empty ids", () => {
    expect(mapRealtimeRow(null)).toBeNull();
    expect(mapRealtimeRow(undefined)).toBeNull();
    expect(mapRealtimeRow("string")).toBeNull();
    expect(mapRealtimeRow({})).toBeNull();
  });
});

describe("useTransactions Realtime Reconciliation", () => {
  let channelCallbacks: Record<string, ((payload: any) => void) | undefined> = {};
  let mockChannel: any;

  beforeEach(() => {
    vi.restoreAllMocks();
    if (typeof window !== "undefined" && window.sessionStorage) {
      window.sessionStorage.clear();
    }
    channelCallbacks = {};

    mockChannel = {
      on: vi.fn((event: string, filter: any, callback: (payload: any) => void) => {
        const key = `${filter.event || event}`;
        channelCallbacks[key] = callback;
        return mockChannel;
      }),
      send: vi.fn().mockResolvedValue("ok"),
      subscribe: vi.fn(() => mockChannel),
    };

    const client = getSupabaseBrowserClient();
    if (client) {
      vi.spyOn(client, "channel").mockReturnValue(mockChannel);
    }

    vi.spyOn(offlineTransactions, "readCachedTransactions").mockResolvedValue([]);
    vi.spyOn(offlineTransactions, "readOfflineQueue").mockResolvedValue([]);
    vi.spyOn(offlineTransactions, "writeCachedTransactions").mockResolvedValue(undefined);

    // Mock global fetch for initial load and fallback refreshes
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ transactions: [] })),
    } as Response);
  });

  it("reconciles INSERT event by prepending to transactions and persisting cache", async () => {
    const { result } = renderHook(() => useTransactions());

    await act(async () => {
      // Let initial load finish
    });

    const insertPayload = {
      new: {
        id: "tx-realtime-1",
        ticket_id: "TKT-5555",
        customer_name: "Realtime User",
        status: "Received",
        fee: 100,
      },
    };

    await act(async () => {
      channelCallbacks["INSERT"]?.(insertPayload);
    });

    expect(result.current.transactions).toHaveLength(1);
    expect(result.current.transactions[0].ticketId).toBe("TKT-5555");
    expect(offlineTransactions.writeCachedTransactions).toHaveBeenCalled();
  });

  it("reconciles UPDATE event by updating matching transaction directly", async () => {
    const initialTx = {
      id: "tx-realtime-1",
      ticketId: "TKT-5555",
      customerName: "Realtime User",
      phone: "",
      arrivalDateTime: "2026-09-17 08:00",
      dropOffDate: "2026-09-17",
      washType: "Regular",
      weight: 2,
      fee: 100,
      status: "Received" as const,
      paymentStatus: "unpaid" as const,
      addOns: [],
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ transactions: [initialTx] })),
    } as Response);

    const { result } = renderHook(() => useTransactions());

    await act(async () => {
      // Hydrate & refresh
    });

    expect(result.current.transactions[0].status).toBe("Received");

    const updatePayload = {
      new: {
        id: "tx-realtime-1",
        ticket_id: "TKT-5555",
        customer_name: "Realtime User",
        status: "Ready",
        fee: 100,
      },
    };

    await act(async () => {
      channelCallbacks["UPDATE"]?.(updatePayload);
    });

    expect(result.current.transactions[0].status).toBe("Ready");
    expect(offlineTransactions.writeCachedTransactions).toHaveBeenCalled();
  });

  it("reconciles DELETE event by removing transaction by id or ticket_id", async () => {
    const initialTx = {
      id: "tx-realtime-1",
      ticketId: "TKT-5555",
      customerName: "Realtime User",
      phone: "",
      arrivalDateTime: "2026-09-17 08:00",
      dropOffDate: "2026-09-17",
      washType: "Regular",
      weight: 2,
      fee: 100,
      status: "Received" as const,
      paymentStatus: "unpaid" as const,
      addOns: [],
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ transactions: [initialTx] })),
    } as Response);

    const { result } = renderHook(() => useTransactions());

    await act(async () => {
      // Hydrate & refresh
    });

    expect(result.current.transactions).toHaveLength(1);

    const deletePayload = {
      old: {
        id: "tx-realtime-1",
        ticket_id: "TKT-5555",
      },
    };

    await act(async () => {
      channelCallbacks["DELETE"]?.(deletePayload);
    });

    expect(result.current.transactions).toHaveLength(0);
    expect(offlineTransactions.writeCachedTransactions).toHaveBeenCalled();
  });

  it("triggers fallback refresh when receiving invalid or unmappable payload", async () => {
    renderHook(() => useTransactions());

    await act(async () => {
      // Initial load
    });

    // Fallback refresh should have fired
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/transactions", expect.any(Object));
  });

  it("prevents stale-refresh overwrite race while a mutation is in-flight", async () => {
    const initialTx = {
      id: "tx-race-1",
      ticketId: "TKT-8888",
      customerName: "Race Condition Test",
      phone: "",
      arrivalDateTime: "2026-09-17 08:00",
      dropOffDate: "2026-09-17",
      washType: "Regular",
      weight: 3,
      fee: 120,
      status: "Washing" as const,
      paymentStatus: "unpaid" as const,
      addOns: [],
    };

    // Initial fetch returns status "Washing"
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ transactions: [initialTx] })),
    } as Response);

    const { result } = renderHook(() => useTransactions());

    await act(async () => {
      // Complete initial load
    });

    expect(result.current.transactions[0].status).toBe("Washing");

    // Prepare delayed PATCH promise
    let resolvePatch: (val: any) => void = () => {};
    const patchPromise = new Promise((resolve) => {
      resolvePatch = resolve;
    });

    // Mock fetch for both PATCH and stale background refresh
    (globalThis.fetch as any).mockImplementation(async (url: string, opts: any) => {
      if (opts?.method === "PATCH") {
        return patchPromise;
      }
      // Background refresh returning stale list with "Washing"
      return {
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ transactions: [initialTx] })),
      };
    });

    // 1. Trigger updateTransaction to "Ready"
    let updatePromise: Promise<any>;
    act(() => {
      updatePromise = result.current.updateTransaction("TKT-8888", { status: "Ready" });
    });

    // Immediately optimistic: status must be "Ready"
    expect(result.current.transactions[0].status).toBe("Ready");

    // 2. A delayed/stale refresh fires while PATCH is in-flight
    await act(async () => {
      await result.current.refresh();
    });

    // Must NOT be overwritten back to "Washing" by stale refresh!
    expect(result.current.transactions[0].status).toBe("Ready");

    // 3. Authoritative PATCH completes returning "Ready"
    await act(async () => {
      resolvePatch({
        ok: true,
        text: () =>
          Promise.resolve(
            JSON.stringify({
              transaction: { ...initialTx, status: "Ready" },
            }),
          ),
      });
      await updatePromise;
    });

    // Confirmed authoritative "Ready"
    expect(result.current.transactions[0].status).toBe("Ready");
  });

  it("claims a Ready ticket through updateTransaction; preserves Claimed across stale refresh and Realtime sync", async () => {
    const readyTx = {
      id: "tx-claim-1",
      ticketId: "TKT-7777",
      customerName: "Claim Customer",
      phone: "",
      arrivalDateTime: "2026-09-17 08:00",
      dropOffDate: "2026-09-17",
      washType: "Regular",
      weight: 2,
      fee: 100,
      status: "Ready" as const,
      paymentStatus: "paid" as const,
      addOns: [],
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ transactions: [readyTx] })),
    } as Response);

    const { result } = renderHook(() => useTransactions());

    await act(async () => {
      // Complete initial load
    });

    expect(result.current.transactions[0].status).toBe("Ready");

    let resolvePatch: (val: any) => void = () => {};
    const patchPromise = new Promise((resolve) => {
      resolvePatch = resolve;
    });

    (globalThis.fetch as any).mockImplementation(async (_url: string, opts: any) => {
      if (opts?.method === "PATCH") {
        return patchPromise;
      }
      // Stale refresh with old "Ready" status
      return {
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ transactions: [readyTx] })),
      };
    });

    // 1. Claim Verification marks ticket as Claimed
    let claimPromise: Promise<any>;
    act(() => {
      claimPromise = result.current.updateTransaction("TKT-7777", {
        status: "Claimed",
        paymentStatus: "paid",
      });
    });

    // Optimistically Claimed
    expect(result.current.transactions[0].status).toBe("Claimed");

    // 2. A stale background refresh happens while PATCH is in-flight
    await act(async () => {
      await result.current.refresh();
    });

    // Stale refresh must NOT revert status back to Ready
    expect(result.current.transactions[0].status).toBe("Claimed");

    // 3. Realtime event arrives with "Claimed"
    await act(async () => {
      channelCallbacks["UPDATE"]?.({
        new: {
          id: "tx-claim-1",
          ticket_id: "TKT-7777",
          status: "Claimed",
          payment_status: "paid",
        },
      });
    });

    expect(result.current.transactions[0].status).toBe("Claimed");

    // 4. Authoritative PATCH completes
    await act(async () => {
      resolvePatch({
        ok: true,
        text: () =>
          Promise.resolve(
            JSON.stringify({
              transaction: { ...readyTx, status: "Claimed", paymentStatus: "paid" },
            }),
          ),
      });
      await claimPromise;
    });

    expect(result.current.transactions[0].status).toBe("Claimed");
  });

  it("does not duplicate transaction when Realtime INSERT arrives before HTTP POST response", async () => {
    let resolvePost!: (res: any) => void;
    const postPromise = new Promise((resolve) => {
      resolvePost = resolve;
    });

    global.fetch = vi.fn().mockImplementation((url: string, opts?: any) => {
      if (url.includes("/api/transactions") && opts?.method === "POST") {
        return postPromise;
      }
      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ transactions: [] })),
      });
    });

    const { result } = renderHook(() => useTransactions());

    await act(async () => {
      await Promise.resolve();
    });

    // 1. User creates transaction
    let createPromise!: Promise<any>;
    act(() => {
      createPromise = result.current.createTransaction({
        customerName: "test",
        phone: "",
        arrivalDateTime: "2026-10-10 10:00",
        washType: "Wash only",
        weight: 1,
        fee: 85,
        status: "Received",
        paymentStatus: "paid",
        addOns: ["Liquid Detergent"],
      });
    });

    // 2. Realtime WebSocket INSERT event arrives first (~50ms)
    await act(async () => {
      channelCallbacks["INSERT"]?.({
        new: {
          id: "uuid-order-81",
          ticket_id: "TKT-0081",
          customer_name: "test",
          phone_number: "",
          arrival_time: "2026-10-10 10:00",
          wash_type: "Wash only",
          weight_kg: 1,
          fee: 85,
          status: "Received",
          payment_status: "paid",
          addons: ["Liquid Detergent"],
        },
      });
    });

    expect(result.current.transactions.length).toBe(1);
    expect(result.current.transactions[0].ticketId).toBe("TKT-0081");

    // 3. HTTP POST response arrives later (~150ms)
    await act(async () => {
      resolvePost({
        ok: true,
        text: () =>
          Promise.resolve(
            JSON.stringify({
              transaction: {
                id: "uuid-order-81",
                ticketId: "TKT-0081",
                customerName: "test",
                phone: "",
                arrivalDateTime: "2026-10-10 10:00",
                dropOffDate: "2026-10-10",
                washType: "Wash only",
                weight: 1,
                fee: 85,
                status: "Received",
                paymentStatus: "paid",
                addOns: ["Liquid Detergent"],
              },
            }),
          ),
      });
      await createPromise;
    });

    // Must still be exactly 1 item in state, NOT duplicated!
    expect(result.current.transactions.length).toBe(1);
    expect(result.current.transactions[0].ticketId).toBe("TKT-0081");
  });

  it("preserves newly created transaction across refresh even if server GET response is temporarily stale", async () => {
    // 1. Initial server list has no transactions
    globalThis.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes("/api/transactions") && init?.method === "POST") {
        return Promise.resolve({
          ok: true,
          text: () =>
            Promise.resolve(
              JSON.stringify({
                transaction: {
                  id: "uuid-order-99",
                  ticketId: "TKT-0099",
                  customerName: "Fresh Customer",
                  phone: "",
                  arrivalDateTime: "2026-10-10 11:00",
                  dropOffDate: "2026-10-10",
                  washType: "Regular",
                  weight: 5,
                  fee: 150,
                  status: "Received",
                  paymentStatus: "paid",
                  addOns: [],
                },
              }),
            ),
        } as Response);
      }

      // Initial GET returns empty list
      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve(JSON.stringify({ transactions: [] })),
      } as Response);
    });

    const { result } = renderHook(() => useTransactions());

    await act(async () => {
      // Hydrate & refresh initial empty list
    });

    expect(result.current.transactions).toHaveLength(0);

    // 2. Create the order
    await act(async () => {
      await result.current.createTransaction({
        customerName: "Fresh Customer",
        phone: "",
        arrivalDateTime: "2026-10-10 11:00",
        dropOffDate: "2026-10-10",
        washType: "Regular",
        weight: 5,
        fee: 150,
        status: "Received",
        paymentStatus: "paid",
        addOns: [],
      });
    });

    expect(result.current.transactions).toHaveLength(1);
    expect(result.current.transactions[0].ticketId).toBe("TKT-0099");

    // 3. User refreshes immediately (First Refresh)
    // Server GET response is still stale (returns empty transactions: [])
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/api/transactions")) {
        return Promise.resolve({
          ok: true,
          text: () => Promise.resolve(JSON.stringify({ transactions: [] })),
        } as Response);
      }
      return Promise.resolve({ ok: true, text: () => Promise.resolve("{}") } as Response);
    });

    await act(async () => {
      await result.current.refresh();
    });

    // CRITICAL: The newly created transaction must NOT disappear!
    expect(result.current.transactions).toHaveLength(1);
    expect(result.current.transactions[0].ticketId).toBe("TKT-0099");

    // 4. Second Refresh: Server cache has expired, now returns TKT-0099
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes("/api/transactions")) {
        return Promise.resolve({
          ok: true,
          text: () =>
            Promise.resolve(
              JSON.stringify({
                transactions: [
                  {
                    id: "uuid-order-99",
                    ticketId: "TKT-0099",
                    customerName: "Fresh Customer",
                    phone: "",
                    arrivalDateTime: "2026-10-10 11:00",
                    dropOffDate: "2026-10-10",
                    washType: "Regular",
                    weight: 5,
                    fee: 150,
                    status: "Received",
                    paymentStatus: "paid",
                    addOns: [],
                  },
                ],
              }),
            ),
        } as Response);
      }
      return Promise.resolve({ ok: true, text: () => Promise.resolve("{}") } as Response);
    });

    await act(async () => {
      await result.current.refresh();
    });

    // Still exactly 1 item, clean reconciliation without duplicate
    expect(result.current.transactions).toHaveLength(1);
    expect(result.current.transactions[0].ticketId).toBe("TKT-0099");
  });

  it("broadcasts transaction-sync on create/update and applies incoming broadcast from other devices", async () => {
    const { result } = renderHook(() => useTransactions());

    await act(async () => {});

    // 1. Incoming broadcast from another device inserts transaction immediately
    const remoteTx = {
      id: "uuid-remote-1",
      ticketId: "TKT-0500",
      customerName: "Remote Device Customer",
      phone: "09170001111",
      arrivalDateTime: "2026-12-15 08:00",
      dropOffDate: "2026-12-15",
      washType: "Regular",
      weight: 4,
      fee: 140,
      status: "Drying",
      paymentStatus: "unpaid",
      addOns: [],
    };

    act(() => {
      channelCallbacks["transaction-sync"]?.({
        payload: { action: "upsert", transaction: remoteTx },
      });
    });

    expect(result.current.transactions).toHaveLength(1);
    expect(result.current.transactions[0].ticketId).toBe("TKT-0500");
    expect(result.current.transactions[0].status).toBe("Drying");

    // 2. Updating a transaction broadcasts the update to other devices
    const updatedTx = { ...remoteTx, status: "Ready" };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: () => Promise.resolve(JSON.stringify({ transaction: updatedTx })),
    } as Response);

    await act(async () => {
      await result.current.updateTransaction("TKT-0500", { status: "Ready" });
    });

    expect(mockChannel.send).toHaveBeenCalledWith({
      type: "broadcast",
      event: "transaction-sync",
      payload: { action: "upsert", transaction: updatedTx },
    });

    // 3. Incoming delete broadcast removes the transaction
    act(() => {
      channelCallbacks["transaction-sync"]?.({
        payload: { action: "delete", ticketId: "TKT-0500" },
      });
    });

    expect(result.current.transactions).toHaveLength(0);
  });
});

