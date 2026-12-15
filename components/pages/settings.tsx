"use client";

import { useState, useRef, useEffect } from "react";
import {
  Plus, Trash2, Edit, Save, Upload, Clock, Download, Loader2, CheckCircle2,
  Scale, ShoppingBasket, Package, X, Eye, EyeOff, Tag, Undo2, Redo2, AlertTriangle,
  Coins, Building2, Gift, Database, CreditCard,
  Sliders, Droplets, Check, Shirt, Tags
} from "lucide-react";
import DataImportPage from "@/components/pages/data-import";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { type Page } from "@/components/sidebar";
import { cn } from "@/lib/utils";
import {
  type ServiceType,
  type AddOn,
  type PricingType,
  type PricingMode,
  type PriceDisplayMode,
  type LoadTier,
  type BusinessProfile,
  DEFAULT_SERVICE_TYPES,
  DEFAULT_ADDONS,
  DEFAULT_LOAD_TIERS,
  loadServiceTypes,
  persistServiceTypes,
  loadAddOns,
  persistAddOns,
  loadPricingConfig,
  persistPricingConfig,
  loadBusinessProfile,
  persistBusinessProfile,
  loadLoyaltySettings,
  persistLoyaltySettings,
} from "@/lib/settings-store";
import { getBrowserAccessToken } from "@/lib/supabase/browser-session";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { enqueueSettingsMutation } from "@/lib/offline-settings-sync";
import { isOnline } from "@/lib/network-status";
import { broadcastRealtimeEvent } from "@/lib/realtime-sync";
import { toast } from "@/hooks/use-toast";

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (getSupabaseBrowserClient()) {
    const accessToken = await getBrowserAccessToken();
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  }
  return headers;
}

// ─── Pricing ────────────────────────────────────────────────────────────────

const PRICING_TYPE_LABELS: Record<PricingType, string> = {
  "per-kg":    "Per kg",
  "per-load":  "Per load",
  "per-piece": "Per piece",
};

function PricingSettings() {
  // Base pricing — initialised from shared store
  const [pricingMode, setPricingMode]   = useState<PricingMode>(() => loadPricingConfig().pricingMode);
  const [pricePerKg, setPricePerKg]     = useState(() => loadPricingConfig().pricePerKg);
  const [minWeight, setMinWeight]       = useState(() => loadPricingConfig().minWeight);

  // Load tiers — initialised from shared store
  const [loadTiers, setLoadTiers] = useState<LoadTier[]>(() => loadPricingConfig().loadTiers);
  // Undo/redo history for tier changes
  const [tierHistory, setTierHistory] = useState<LoadTier[][]>([]);
  const [tierFuture,  setTierFuture]  = useState<LoadTier[][]>([]);
  // Delete confirmation modal
  const [deleteTierId, setDeleteTierId] = useState<string | null>(null);

  const [showAddTier, setShowAddTier] = useState(false);
  const [newTierName, setNewTierName]   = useState("");
  const [newTierFrom, setNewTierFrom]   = useState("");
  const [newTierTo, setNewTierTo]       = useState("");
  const [newTierOpen, setNewTierOpen]   = useState(false);
  const [newTierPrice, setNewTierPrice] = useState("");

  // Mobile tier edit state
  const [mobileEditTier, setMobileEditTier]         = useState<LoadTier | null>(null);
  const [mobileEditTierName, setMobileEditTierName] = useState("");
  const [mobileEditTierFrom, setMobileEditTierFrom] = useState("");
  const [mobileEditTierTo, setMobileEditTierTo]     = useState("");
  const [mobileEditTierOpen, setMobileEditTierOpen] = useState(false);
  const [mobileEditTierPrice, setMobileEditTierPrice] = useState("");

  const openMobileEditTier = (tier: LoadTier) => {
    setMobileEditTier(tier);
    setMobileEditTierName(tier.name);
    const parsed = parseRange(tier.range);
    setMobileEditTierFrom(parsed.from);
    setMobileEditTierTo(parsed.to);
    setMobileEditTierOpen(parsed.open);
    setMobileEditTierPrice(tier.price);
  };

  const saveMobileEditTier = () => {
    if (!mobileEditTier) return;
    const range = buildRange(mobileEditTierFrom, mobileEditTierTo, mobileEditTierOpen);
    updateTier(mobileEditTier.id, {
      name: mobileEditTierName,
      range,
      price: mobileEditTierPrice,
    });
    setMobileEditTier(null);
  };

  // Helper: build range string from from/to/open
  const buildRange = (from: string, to: string, open: boolean) =>
    from ? (open ? `${from} kg+` : to ? `${from} kg – ${to} kg` : `${from} kg`) : "";

  useEffect(() => {
    let ignore = false;
    void buildAuthHeaders()
      .then(headers => fetch("/api/settings/pricing", { cache: "no-store", headers }))
      .then(async (response) => {
        if (!response.ok || ignore) return;
        const data = await response.json().catch(() => ({}));
        if (ignore) return;
        
        if (data.pricingConfig) {
          setPricingMode(data.pricingConfig.pricingMode);
          setPricePerKg(data.pricingConfig.pricePerKg);
          setMinWeight(data.pricingConfig.minWeight);
          setLoadTiers(data.pricingConfig.loadTiers);
          setPriceDisplayMode(data.pricingConfig.priceDisplayMode ?? "show");
          setEnablePaymentOption(data.pricingConfig.enablePaymentOption ?? true);
          setTierHistory([]);
          setTierFuture([]);
          persistPricingConfig(data.pricingConfig);
        }
        if (data.serviceTypes) {
          setServices(data.serviceTypes);
          persistServiceTypes(data.serviceTypes);
        }
        if (data.addOns) {
          setAddOns(data.addOns);
          persistAddOns(data.addOns);
        }
      })
      .catch(() => undefined);

    return () => { ignore = true; };
  }, []);

  // Tier mutation with history tracking
  const commitTiers = (next: LoadTier[]) => {
    setTierHistory((h) => [...h, loadTiers]);
    setTierFuture([]);
    setLoadTiers(next);
  };
  const undoTiers = () => {
    if (!tierHistory.length) return;
    setTierFuture((f) => [loadTiers, ...f]);
    setLoadTiers(tierHistory[tierHistory.length - 1]);
    setTierHistory((h) => h.slice(0, -1));
  };
  const redoTiers = () => {
    if (!tierFuture.length) return;
    setTierHistory((h) => [...h, loadTiers]);
    setLoadTiers(tierFuture[0]);
    setTierFuture((f) => f.slice(1));
  };

  // Service Types — initialised from shared store
  const [services, setServices] = useState<ServiceType[]>(loadServiceTypes);
  const updateServices = (next: ServiceType[]) => { setServices(next); persistServiceTypes(next); };
  const [svcNewName, setSvcNewName]               = useState("");
  const [svcNewDesc, setSvcNewDesc]               = useState("");
  const [svcNewPrice, setSvcNewPrice]             = useState("");
  const [svcNewPricingType, setSvcNewPricingType] = useState<PricingType>("per-kg");
  const [svcNewShowInTxn, setSvcNewShowInTxn]     = useState(true);
  const [svcNewShowPrice, setSvcNewShowPrice]     = useState(true);
  const [showAddSvc, setShowAddSvc]               = useState(false);
  const [svcEnabled, setSvcEnabled]               = useState(() => {
    if (typeof window === "undefined") return true;
    const v = localStorage.getItem("laundrytrack_svc_enabled");
    return v === null ? true : v === "true";
  });
  const [svcEditTarget, setSvcEditTarget]         = useState<ServiceType | null>(null);
  const [svcEditName, setSvcEditName]             = useState("");
  const [svcEditDesc, setSvcEditDesc]             = useState("");
  const [svcEditPrice, setSvcEditPrice]           = useState("");
  const [svcEditPricingType, setSvcEditPricingType] = useState<PricingType>("per-kg");
  const [svcEditActive, setSvcEditActive]         = useState(true);
  const [svcEditShowPrice, setSvcEditShowPrice]   = useState(true);

  const openSvcEdit = (s: ServiceType) => {
    setSvcEditTarget(s); setSvcEditName(s.name); setSvcEditDesc(s.description);
    setSvcEditPrice(s.price); setSvcEditPricingType(s.pricingType);
    setSvcEditActive(s.active); setSvcEditShowPrice(s.showPrice ?? true);
  };
  const saveSvcEdit = () => {
    if (!svcEditTarget) return;
    updateServices(services.map((s) => s.id === svcEditTarget.id
      ? { ...s, name: svcEditName, description: svcEditDesc, price: svcEditPrice, pricingType: svcEditPricingType, active: svcEditActive, showPrice: svcEditShowPrice }
      : s));
    setSvcEditTarget(null);
  };
  const handleSvcAdd = () => {
    if (!svcNewName.trim() || !svcNewPrice.trim()) return;
    updateServices([...services, { id: Date.now().toString(), name: svcNewName.trim(), description: svcNewDesc.trim(), price: svcNewPrice.trim(), pricingType: svcNewPricingType, active: svcNewShowInTxn, showPrice: svcNewShowPrice }]);
    setSvcNewName(""); setSvcNewDesc(""); setSvcNewPrice(""); setSvcNewPricingType("per-kg"); setSvcNewShowInTxn(true); setSvcNewShowPrice(true);
    setShowAddSvc(false);
  };

  // Add-ons — initialised from shared store
  const [addOns, setAddOns] = useState<AddOn[]>(() => loadAddOns());
  const [newName, setNewName] = useState("");
  const [newRate, setNewRate] = useState("");

  // Price display mode — initialised from shared store
  const [priceDisplayMode, setPriceDisplayMode] = useState<PriceDisplayMode>(
    () => loadPricingConfig().priceDisplayMode ?? "show"
  );

  // Payment option toggle — if false, orders default directly to Paid and option is hidden
  const [enablePaymentOption, setEnablePaymentOption] = useState<boolean>(
    () => loadPricingConfig().enablePaymentOption ?? true
  );

  // Save state
  const [saved, setSaved] = useState(false);

  const handleTogglePaymentOption = async (checked: boolean) => {
    setEnablePaymentOption(checked);
    const updatedPricingConfig = {
      pricePerKg,
      minWeight,
      pricingMode,
      loadTiers,
      priceDisplayMode,
      enablePaymentOption: checked,
    };
    persistPricingConfig(updatedPricingConfig);
    toast({
      title: checked ? "Flexible Settlement Mode" : "Direct Paid Mode",
      description: checked
        ? "Payment option enabled. Staff can select Paid or Unpaid for transactions."
        : "Direct Paid mode enabled. New orders will automatically be recorded as Paid.",
    });

    try {
      if (!isOnline()) {
        await enqueueSettingsMutation({
          endpoint: "/api/settings/pricing",
          method: "PUT",
          body: {
            pricingConfig: updatedPricingConfig,
            serviceTypes: services,
            addOns,
          },
        });
      } else {
        const response = await fetch("/api/settings/pricing", {
          method: "PUT",
          headers: await buildAuthHeaders(),
          body: JSON.stringify({
            pricingConfig: updatedPricingConfig,
            serviceTypes: services,
            addOns,
          }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || "Failed to sync pricing settings to cloud.");
        }
        broadcastRealtimeEvent("laundrytrack-settings-realtime", "settings-sync");
      }
    } catch (error) {
      console.warn("Failed to sync payment option toggle to server, enqueuing:", error);
      await enqueueSettingsMutation({
        endpoint: "/api/settings/pricing",
        method: "PUT",
        body: {
          pricingConfig: updatedPricingConfig,
          serviceTypes: services,
          addOns,
        },
      });
    }
  };

  const handleSetPriceDisplayMode = async (mode: PriceDisplayMode) => {
    setPriceDisplayMode(mode);
    const updatedPricingConfig = {
      pricePerKg,
      minWeight,
      pricingMode,
      loadTiers,
      priceDisplayMode: mode,
      enablePaymentOption,
    };
    persistPricingConfig(updatedPricingConfig);

    try {
      if (!isOnline()) {
        await enqueueSettingsMutation({
          endpoint: "/api/settings/pricing",
          method: "PUT",
          body: {
            pricingConfig: updatedPricingConfig,
            serviceTypes: services,
            addOns,
          },
        });
      } else {
        const response = await fetch("/api/settings/pricing", {
          method: "PUT",
          headers: await buildAuthHeaders(),
          body: JSON.stringify({
            pricingConfig: updatedPricingConfig,
            serviceTypes: services,
            addOns,
          }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || "Failed to sync price display mode to cloud.");
        }
        broadcastRealtimeEvent("laundrytrack-settings-realtime", "settings-sync");
      }
    } catch (error) {
      console.warn("Failed to sync price display mode to server, enqueuing:", error);
      await enqueueSettingsMutation({
        endpoint: "/api/settings/pricing",
        method: "PUT",
        body: {
          pricingConfig: updatedPricingConfig,
          serviceTypes: services,
          addOns,
        },
      });
    }
  };

  const handleToggleSvcEnabled = (checked: boolean) => {
    setSvcEnabled(checked);
    if (typeof window !== "undefined") {
      localStorage.setItem("laundrytrack_svc_enabled", String(checked));
    }
  };

  const addAddon = () => {
    if (!newName || !newRate) return;
    const next: AddOn[] = [...addOns, { id: Date.now().toString(), name: newName, rate: newRate }];
    setAddOns(next);
    persistAddOns(next);
    setNewName(""); setNewRate("");
  };

  const addTier = () => {
    if (!newTierName || !newTierPrice) return;
    const range = buildRange(newTierFrom, newTierTo, newTierOpen);
    commitTiers([...loadTiers, { id: Date.now().toString(), name: newTierName, range, price: newTierPrice }]);
    setNewTierName(""); setNewTierFrom(""); setNewTierTo(""); setNewTierOpen(false); setNewTierPrice("");
    setShowAddTier(false);
  };

  const confirmDeleteTier = () => {
    if (!deleteTierId) return;
    commitTiers(loadTiers.filter((t) => t.id !== deleteTierId));
    setDeleteTierId(null);
  };

  const updateTier = (id: string, patch: Partial<LoadTier & { from: string; to: string; open: boolean }>) =>
    setLoadTiers((prev) => prev.map((t) => {
      if (t.id !== id) return t;
      const merged = { ...t, ...patch };
      // Re-derive range from from/to/open if any of those changed
      if ("from" in patch || "to" in patch || "open" in patch) {
        const from  = (patch.from  ?? (t as LoadTier & { from?: string }).from)  ?? "";
        const to    = (patch.to    ?? (t as LoadTier & { to?: string }).to)      ?? "";
        const open  = (patch.open  ?? (t as LoadTier & { open?: boolean }).open) ?? false;
        merged.range = buildRange(from, to, open);
      }
      return merged;
    }));

  // Parse existing range string into from/to/open for display
  const parseRange = (range: string): { from: string; to: string; open: boolean } => {
    if (!range) return { from: "", to: "", open: false };
    const openMatch = range.match(/^(\d+(?:\.\d+)?)\s*kg\+/);
    if (openMatch) return { from: openMatch[1], to: "", open: true };
    const rangeMatch = range.match(/^(\d+(?:\.\d+)?)\s*kg\s*[–-]\s*(\d+(?:\.\d+)?)\s*kg/);
    if (rangeMatch) return { from: rangeMatch[1], to: rangeMatch[2], open: false };
    const singleMatch = range.match(/^(\d+(?:\.\d+)?)\s*kg/);
    if (singleMatch) return { from: singleMatch[1], to: "", open: false };
    return { from: "", to: "", open: false };
  };

  const showKg   = pricingMode === "per-kg"   || pricingMode === "both";
  const showLoad = pricingMode === "per-load" || pricingMode === "both";

  const MODES: { value: PricingMode; icon: React.ReactNode; label: string; sub: string }[] = [
    { value: "per-kg",   icon: <Scale className="w-4 h-4" />,          label: "Per Kilogram", sub: "Charge by weight"     },
    { value: "per-load", icon: <ShoppingBasket className="w-4 h-4" />, label: "Per Load",     sub: "Flat rate per load"   },
    { value: "both",     icon: <Package className="w-4 h-4" />,        label: "Both",         sub: "Staff selects at time of transaction" },
  ];

  const handleSave = async () => {
    const updatedPricingConfig = {
      pricePerKg,
      minWeight,
      pricingMode,
      loadTiers,
      priceDisplayMode,
      enablePaymentOption,
    };
    persistPricingConfig(updatedPricingConfig);
    persistAddOns(addOns);
    persistServiceTypes(services);
    if (typeof window !== "undefined") localStorage.setItem("laundrytrack_svc_enabled", String(svcEnabled));
    
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
    toast({
      title: "Pricing Saved",
      description: "Pricing and services updated successfully.",
    });

    // Background sync to database
    try {
      if (!isOnline()) {
        await enqueueSettingsMutation({
          endpoint: "/api/settings/pricing",
          method: "PUT",
          body: {
            pricingConfig: updatedPricingConfig,
            serviceTypes: services,
            addOns,
          },
        });
      } else {
        const response = await fetch("/api/settings/pricing", {
          method: "PUT",
          headers: await buildAuthHeaders(),
          body: JSON.stringify({
            pricingConfig: updatedPricingConfig,
            serviceTypes: services,
            addOns,
          }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || "Failed to sync pricing settings to cloud.");
        }
        broadcastRealtimeEvent("laundrytrack-settings-realtime", "settings-sync");
      }
    } catch (error) {
      console.error("Failed to sync settings to database:", error);
      toast({
        title: "Cloud Sync Failed",
        description: error instanceof Error ? error.message : "Changes saved locally.",
        variant: "destructive",
      });
    }
  };

  return (
    <>
      {/* ── Mobile Layout (md:hidden) ────────────────────────────────────── */}
      <div className="md:hidden flex flex-col gap-4 pb-24">
        {/* 1. Base Pricing Card */}
        <div className="bg-card rounded-2xl p-4 border border-border/70 shadow-xs flex flex-col gap-4">
          <div className="flex items-start justify-between">
            <div>
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-primary" />
                <h2 className="text-base font-bold text-foreground">Base Pricing</h2>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Configure how laundry is charged to walk-in &amp; pick-up customers
              </p>
            </div>
            <Coins className="text-primary w-5 h-5 shrink-0" />
          </div>

          {/* Pricing Mode Selector */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] text-muted-foreground uppercase tracking-wider font-bold">
              Pricing Mode
            </label>
            <div className="grid grid-cols-3 gap-2">
              {MODES.map(({ value, icon, label, sub }) => {
                const isActive = pricingMode === value;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setPricingMode(value)}
                    className={cn(
                      "flex flex-col items-center justify-center p-2.5 rounded-xl border text-center transition-all cursor-pointer",
                      isActive
                        ? "bg-primary/10 border-primary text-primary font-bold shadow-xs"
                        : "bg-muted/40 border-border/70 text-muted-foreground hover:bg-muted/60"
                    )}
                  >
                    <div className={cn("mb-1", isActive ? "text-primary" : "text-muted-foreground")}>
                      {icon}
                    </div>
                    <span className={cn("text-xs leading-tight font-semibold", isActive ? "text-primary" : "text-foreground")}>
                      {value === "per-kg" ? "Per Kg" : value === "per-load" ? "Per Load" : "Both"}
                    </span>
                    <span className="text-[9px] text-muted-foreground leading-tight mt-0.5 truncate max-w-full">
                      {value === "per-kg" ? "By weight" : value === "per-load" ? "Flat rate" : "Staff choice"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Kilogram Pricing Details */}
          {showKg && (
            <div className="bg-muted/40 rounded-xl p-3 flex flex-col gap-2.5 border border-border/50">
              <div className="flex items-center justify-between">
                <span className="text-xs text-foreground font-bold flex items-center gap-1.5">
                  <Scale className="w-3.5 h-3.5 text-primary" />
                  Kilogram Pricing Details
                </span>
                <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-semibold">
                  Active Rule
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] text-muted-foreground font-medium">Price per kg (₱)</label>
                  <div className="flex items-center bg-background border border-border/70 rounded-lg px-2.5 py-1.5 shadow-xs">
                    <span className="text-primary mr-1 font-bold text-sm">₱</span>
                    <input
                      className="w-full bg-transparent text-sm text-foreground font-bold focus:outline-none"
                      type="number"
                      min="0"
                      value={pricePerKg}
                      onChange={(e) => {
                        const val = e.target.value.replace(/[^0-9.]/g, "");
                        setPricePerKg(val);
                      }}
                      placeholder="0"
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <label className="text-[11px] text-muted-foreground font-medium">Min Weight (kg)</label>
                  <div className="flex items-center bg-background border border-border/70 rounded-lg px-2.5 py-1.5 shadow-xs">
                    <input
                      className="w-full bg-transparent text-sm text-foreground font-bold focus:outline-none"
                      type="number"
                      min="0"
                      value={minWeight}
                      onChange={(e) => {
                        const val = e.target.value.replace(/[^0-9.]/g, "");
                        setMinWeight(val);
                      }}
                      placeholder="0"
                    />
                    <span className="text-[11px] text-muted-foreground font-medium shrink-0">kg</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Per Load Tiers */}
          {showLoad && (
            <div className="flex flex-col gap-2 pt-1 border-t border-border/50">
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-muted-foreground uppercase tracking-wider font-bold">
                  Per Load Tiers
                </label>
                <div className="flex items-center gap-2">
                  {(tierHistory.length > 0 || tierFuture.length > 0) && (
                    <div className="flex items-center gap-1 mr-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        disabled={!tierHistory.length}
                        onClick={undoTiers}
                      >
                        <Undo2 className="w-3 h-3" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        disabled={!tierFuture.length}
                        onClick={redoTiers}
                      >
                        <Redo2 className="w-3 h-3" />
                      </Button>
                    </div>
                  )}
                  <span className="text-[10px] text-muted-foreground font-semibold px-2 py-0.5 rounded-full bg-muted/60">
                    {loadTiers.length} Tiers Defined
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                {loadTiers.map((tier, idx) => {
                  return (
                    <div
                      key={tier.id}
                      className="flex items-center justify-between p-2.5 bg-muted/30 border border-border/60 rounded-xl"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary shrink-0">
                          {idx === 0 ? (
                            <ShoppingBasket className="w-4 h-4" />
                          ) : idx === 1 ? (
                            <Package className="w-4 h-4" />
                          ) : (
                            <Scale className="w-4 h-4" />
                          )}
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-xs font-bold text-foreground truncate">
                            {tier.name}
                          </span>
                          <span className="text-[11px] text-muted-foreground">
                            {tier.range || "Custom range"}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-extrabold text-primary">
                          ₱{tier.price}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 rounded-full bg-background border border-border/50 text-muted-foreground hover:text-foreground"
                          onClick={() => openMobileEditTier(tier)}
                        >
                          <Edit className="w-3 h-3" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 rounded-full bg-background border border-border/50 text-destructive hover:text-destructive"
                          onClick={() => setDeleteTierId(tier.id)}
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add Custom Tier Trigger or Inline Form */}
              {!showAddTier ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAddTier(true)}
                  className="w-full py-2.5 mt-1 rounded-xl text-primary font-semibold text-xs flex items-center justify-center gap-1.5 bg-background border-dashed border-primary/30 hover:bg-primary/5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Custom Tier
                </Button>
              ) : (
                <div className="bg-muted/40 rounded-xl border border-border/70 p-3 space-y-2.5 mt-1">
                  <p className="text-xs font-bold text-foreground">New Custom Tier</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="col-span-2">
                      <Label className="text-[10px] text-muted-foreground mb-1 block">Tier Name *</Label>
                      <Input
                        placeholder="e.g. Extra Large"
                        value={newTierName}
                        onChange={(e) => setNewTierName(e.target.value)}
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] text-muted-foreground mb-1 block">From (kg)</Label>
                      <Input
                        type="number"
                        min="0"
                        placeholder="0"
                        value={newTierFrom}
                        onChange={(e) => {
                          const val = e.target.value.replace(/[^0-9.]/g, "");
                          setNewTierFrom(val);
                        }}
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <Label className="text-[10px] text-muted-foreground">To (kg)</Label>
                        <button
                          type="button"
                          onClick={() => setNewTierOpen(!newTierOpen)}
                          className={cn(
                            "text-[10px] px-1 py-0.5 rounded border leading-none",
                            newTierOpen ? "border-primary text-primary font-semibold" : "border-border text-muted-foreground"
                          )}
                        >
                          {newTierOpen ? "Open +" : "Capped"}
                        </button>
                      </div>
                      {!newTierOpen ? (
                        <Input
                          type="number"
                          min="0"
                          placeholder="0"
                          value={newTierTo}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[^0-9.]/g, "");
                            setNewTierTo(val);
                          }}
                          className="h-8 text-xs bg-background"
                        />
                      ) : (
                        <div className="h-8 flex items-center px-2 text-xs text-muted-foreground bg-muted/50 rounded-md border border-border/50">
                          {newTierFrom ? `${newTierFrom} kg+` : "Above"}
                        </div>
                      )}
                    </div>
                    <div className="col-span-2">
                      <Label className="text-[10px] text-muted-foreground mb-1 block">Price (₱) *</Label>
                      <Input
                        type="number"
                        min="0"
                        placeholder="e.g. 150"
                        value={newTierPrice}
                        onChange={(e) => {
                          const val = e.target.value.replace(/[^0-9.]/g, "");
                          setNewTierPrice(val);
                        }}
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button
                      size="sm"
                      className="flex-1 h-8 text-xs gap-1.5"
                      onClick={addTier}
                      disabled={!newTierName.trim() || !newTierPrice.trim()}
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Tier
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 text-xs"
                      onClick={() => {
                        setShowAddTier(false);
                        setNewTierName("");
                        setNewTierFrom("");
                        setNewTierTo("");
                        setNewTierOpen(false);
                        setNewTierPrice("");
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 2. Service Types Card */}
        <div className="bg-card rounded-2xl p-4 border border-border/70 shadow-xs flex flex-col gap-3.5">
          <div className="flex items-start justify-between">
            <div>
              <div className="flex items-center gap-2">
                <Shirt className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                <h2 className="text-base font-bold text-foreground">Service Types</h2>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Manage available wash service categories
              </p>
            </div>
            <Switch
              checked={svcEnabled}
              onCheckedChange={handleToggleSvcEnabled}
              aria-label="Toggle all service types"
            />
          </div>

          {svcEnabled && (
            <div className="flex flex-col gap-2.5">
              {services.map((s) => (
                <div
                  key={s.id}
                  className={cn(
                    "p-3 bg-muted/30 border border-border/60 rounded-xl flex items-center justify-between gap-2 transition-opacity",
                    !s.active && "opacity-60"
                  )}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center text-primary shrink-0">
                      <Shirt className="w-4 h-4" />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-bold text-foreground truncate">
                          {s.name}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-bold">
                          ₱{s.price} / {s.pricingType === "per-kg" ? "kg" : s.pricingType === "per-load" ? "load" : "pc"}
                        </span>
                      </div>
                      {s.description && (
                        <span className="text-[11px] text-muted-foreground truncate">
                          {s.description}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-full bg-background border border-border/50 text-muted-foreground hover:text-foreground"
                      onClick={() => openSvcEdit(s)}
                      title="Edit service"
                    >
                      <Edit className="w-3 h-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-full bg-background border border-border/50 text-destructive hover:text-destructive hover:bg-destructive/10"
                      onClick={() => updateServices(services.filter((x) => x.id !== s.id))}
                      title="Delete service"
                    >
                      <Trash2 className="w-3 h-3" />
                    </Button>
                    <Switch
                      checked={s.active}
                      onCheckedChange={(v) =>
                        updateServices(
                          services.map((x) =>
                            x.id === s.id
                              ? { ...x, active: v, showPrice: v ? (x.showPrice ?? true) : false }
                              : x
                          )
                        )
                      }
                      className="scale-90"
                    />
                  </div>
                </div>
              ))}

              {!showAddSvc ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAddSvc(true)}
                  className="w-full py-2.5 rounded-xl text-primary font-semibold text-xs flex items-center justify-center gap-1.5 bg-background border-dashed border-primary/30 hover:bg-primary/5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Service Type
                </Button>
              ) : (
                <div className="bg-muted/40 rounded-xl border border-border/70 p-3 space-y-2.5 mt-1">
                  <p className="text-xs font-bold text-foreground">Add New Service Type</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="col-span-2">
                      <Label className="text-[10px] text-muted-foreground mb-1 block">Service Name *</Label>
                      <Input
                        placeholder="e.g. Heavy Duty Wash"
                        value={svcNewName}
                        onChange={(e) => setSvcNewName(e.target.value)}
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                    <div className="col-span-2">
                      <Label className="text-[10px] text-muted-foreground mb-1 block">Description</Label>
                      <Input
                        placeholder="e.g. For heavily soiled items"
                        value={svcNewDesc}
                        onChange={(e) => setSvcNewDesc(e.target.value)}
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] text-muted-foreground mb-1 block">Price (₱) *</Label>
                      <Input
                        type="number"
                        min="0"
                        placeholder="e.g. 60"
                        value={svcNewPrice}
                        onChange={(e) => {
                          const val = e.target.value.replace(/[^0-9.]/g, "");
                          setSvcNewPrice(val);
                        }}
                        className="h-8 text-xs bg-background"
                      />
                    </div>
                    <div>
                      <Label className="text-[10px] text-muted-foreground mb-1 block">Pricing Type</Label>
                      <Select
                        value={svcNewPricingType}
                        onValueChange={(v) => setSvcNewPricingType(v as PricingType)}
                      >
                        <SelectTrigger className="h-8 text-xs bg-background">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="per-kg">Per kg</SelectItem>
                          <SelectItem value="per-load">Per load</SelectItem>
                          <SelectItem value="per-piece">Per piece</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="flex items-center gap-4 pt-1">
                    <div className="flex items-center gap-2">
                      <Switch checked={svcNewShowInTxn} onCheckedChange={setSvcNewShowInTxn} className="scale-90" />
                      <Label className="text-[11px] text-muted-foreground">Show in Txn</Label>
                    </div>
                    <div className="flex items-center gap-2">
                      <Switch checked={svcNewShowPrice} onCheckedChange={setSvcNewShowPrice} className="scale-90" />
                      <Label className="text-[11px] text-muted-foreground">Show Price</Label>
                    </div>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button
                      size="sm"
                      className="flex-1 h-8 text-xs gap-1.5"
                      onClick={handleSvcAdd}
                      disabled={!svcNewName.trim() || !svcNewPrice.trim()}
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Service Type
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 text-xs"
                      onClick={() => {
                        setShowAddSvc(false);
                        setSvcNewName("");
                        setSvcNewDesc("");
                        setSvcNewPrice("");
                        setSvcNewPricingType("per-kg");
                        setSvcNewShowInTxn(true);
                        setSvcNewShowPrice(true);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3. Add-on Rates Card */}
        <div className="bg-card rounded-2xl p-4 border border-border/70 shadow-xs flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Tags className="w-4 h-4 text-amber-500 shrink-0" />
              <h2 className="text-base font-bold text-foreground">Add-on Rates</h2>
            </div>
            <span className="text-[11px] text-muted-foreground font-medium">Extras &amp; Detergents</span>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            {addOns.map((a) => (
              <div
                key={a.id}
                className="p-2.5 bg-muted/30 border border-border/60 rounded-xl flex items-center justify-between gap-1"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-semibold text-foreground truncate">{a.name}</span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <span className="text-xs font-bold text-primary">₱{a.rate}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 text-muted-foreground hover:text-destructive"
                    onClick={() => {
                      const next = addOns.filter((x) => x.id !== a.id);
                      setAddOns(next);
                      persistAddOns(next);
                    }}
                  >
                    <Trash2 className="w-3 h-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {/* Add New Custom Add-on Field Inline */}
          <div className="flex items-center gap-1.5 mt-1 pt-2 border-t border-border/50">
            <Input
              placeholder="Add-on item name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="flex-1 h-8 text-xs bg-background"
            />
            <div className="w-20 flex items-center bg-background border border-border/70 rounded-lg px-2 shadow-xs h-8">
              <span className="text-[11px] text-muted-foreground mr-1">₱</span>
              <input
                className="w-full bg-transparent text-xs font-bold text-foreground focus:outline-none"
                placeholder="0"
                type="number"
                min="0"
                value={newRate}
                onChange={(e) => {
                  const val = e.target.value.replace(/[^0-9.]/g, "");
                  setNewRate(val);
                }}
              />
            </div>
            <Button
              size="sm"
              onClick={addAddon}
              disabled={!newName.trim() || !newRate.trim()}
              className="h-8 px-2.5 rounded-lg shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {/* 4. Payment Status Option Card */}
        <div className="bg-card rounded-2xl p-4 border border-border/70 shadow-xs flex flex-col gap-3">
          <div className="flex items-start justify-between">
            <div className="flex flex-col pr-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-primary" />
                <h2 className="text-base font-bold text-foreground">Payment Status Option</h2>
              </div>
              <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                Allow staff to choose between <strong className="text-foreground">Paid</strong> and <strong className="text-foreground">Unpaid</strong> when creating new orders. Turn off if shop always records orders as Paid directly.
              </p>
            </div>
            <Switch
              checked={enablePaymentOption}
              onCheckedChange={handleTogglePaymentOption}
              aria-label="Toggle payment options"
              className="mt-1"
            />
          </div>

          <div className="p-2.5 bg-muted/40 border border-border/50 rounded-xl flex items-center gap-2 mt-1">
            <CheckCircle2 className="w-4 h-4 text-primary shrink-0" />
            <span className="text-xs text-muted-foreground">
              Status: <strong className="text-foreground">{enablePaymentOption ? "Flexible Settlement Mode Active" : "Direct Paid Mode Active"}</strong>
            </span>
          </div>
        </div>

        {/* 5. Price Display Setting Micro-Card */}
        <div className="bg-card rounded-2xl p-4 border border-border/70 shadow-xs flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-foreground">Price Display Setting</h3>
            <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-bold">
              {priceDisplayMode === "show" ? "Live Breakdown" : priceDisplayMode === "free" ? "Promo / Free" : "Hidden"}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            Control how prices appear to staff during customer drop-off intake.
          </p>
          <div className="grid grid-cols-3 gap-2 pt-1">
            {[
              { value: "show" as const, label: "Show Price", desc: "Live preview" },
              { value: "free" as const, label: "Free Mode", desc: "₱0 charges" },
              { value: "hide" as const, label: "Hide Price", desc: "Hidden till end" },
            ].map((m) => {
              const active = priceDisplayMode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  onClick={() => void handleSetPriceDisplayMode(m.value)}
                  className={cn(
                    "p-2.5 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center",
                    active
                      ? "bg-primary/10 border-primary text-primary font-bold shadow-xs"
                      : "bg-muted/40 border-border/70 text-muted-foreground hover:bg-muted/60"
                  )}
                >
                  <span className={cn("text-xs leading-tight font-semibold", active ? "text-primary" : "text-foreground")}>
                    {m.label}
                  </span>
                  <span className="text-[9px] text-muted-foreground mt-0.5">{m.desc}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Mobile Edit Tier modal */}
      <Dialog open={!!mobileEditTier} onOpenChange={(o) => { if (!o) setMobileEditTier(null); }}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle className="text-base">Edit Load Tier</DialogTitle>
            <DialogDescription className="sr-only">Edit load tier details.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-1">
            <div>
              <Label className="text-xs font-medium mb-1 block">Tier Name *</Label>
              <Input
                value={mobileEditTierName}
                onChange={(e) => setMobileEditTierName(e.target.value)}
                className="h-8 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs font-medium mb-1 block">From (kg)</Label>
                <Input
                  type="number"
                  min="0"
                  value={mobileEditTierFrom}
                  onChange={(e) => {
                    const val = e.target.value.replace(/[^0-9.]/g, "");
                    setMobileEditTierFrom(val);
                  }}
                  className="h-8 text-sm"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <Label className="text-xs font-medium">To (kg)</Label>
                  <button
                    type="button"
                    onClick={() => setMobileEditTierOpen(!mobileEditTierOpen)}
                    className={cn(
                      "text-[10px] px-1 py-0.5 rounded border leading-none",
                      mobileEditTierOpen ? "border-primary text-primary font-semibold" : "border-border text-muted-foreground"
                    )}
                  >
                    {mobileEditTierOpen ? "Open +" : "Capped"}
                  </button>
                </div>
                {!mobileEditTierOpen ? (
                  <Input
                    type="number"
                    min="0"
                    value={mobileEditTierTo}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9.]/g, "");
                      setMobileEditTierTo(val);
                    }}
                    className="h-8 text-sm"
                  />
                ) : (
                  <div className="h-8 flex items-center px-2 text-xs text-muted-foreground bg-muted/50 rounded-md border border-border/50">
                    {mobileEditTierFrom ? `${mobileEditTierFrom} kg+` : "Above"}
                  </div>
                )}
              </div>
            </div>
            <div>
              <Label className="text-xs font-medium mb-1 block">Price (₱) *</Label>
              <Input
                type="number"
                min="0"
                value={mobileEditTierPrice}
                onChange={(e) => {
                  const val = e.target.value.replace(/[^0-9.]/g, "");
                  setMobileEditTierPrice(val);
                }}
                className="h-8 text-sm"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <Button
                className="flex-1 h-8 text-xs gap-1.5"
                onClick={saveMobileEditTier}
                disabled={!mobileEditTierName.trim() || !mobileEditTierPrice.trim()}
              >
                <Save className="w-3.5 h-3.5" /> Save Changes
              </Button>
              <Button
                variant="outline"
                className="flex-1 h-8 text-xs"
                onClick={() => setMobileEditTier(null)}
              >
                Cancel
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Desktop Layout (hidden md:block) ──────────────────────────────── */}
      <div className="hidden md:block space-y-5 w-full max-w-2xl">

      {/* ── Base Pricing ─────────────────────────────────────────────────── */}
      <Card className="border border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Base Pricing</CardTitle>
          <CardDescription className="text-xs">Configure how laundry is charged to customers.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">

          {/* Pricing Mode toggle */}
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Pricing Mode</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {MODES.map(({ value, icon, label, sub }) => (
                <button
                  key={value}
                  onClick={() => setPricingMode(value)}
                  className={[
                    "flex flex-col items-center gap-1.5 rounded-xl border-2 px-3 py-3 text-center transition-all cursor-pointer",
                    pricingMode === value
                      ? "border-primary bg-primary/5 shadow-sm"
                      : "border-border bg-background hover:border-primary/40 hover:bg-muted/20",
                  ].join(" ")}
                >
                  <div className={[
                    "w-8 h-8 rounded-full flex items-center justify-center",
                    pricingMode === value ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                  ].join(" ")}>
                    {icon}
                  </div>
                  <p className={["text-xs font-semibold leading-tight", pricingMode === value ? "text-primary" : "text-foreground"].join(" ")}>
                    {label}
                  </p>
                  <p className="text-xs text-muted-foreground leading-tight">{sub}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Per Kilogram fields */}
          {showKg && (
            <div className="space-y-3 pt-1">
              {pricingMode === "both" && (
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Per Kilogram</p>
              )}
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                <Label className="text-sm w-36 shrink-0">Price per kg (₱)</Label>
                <Input
                  type="number"
                  min="0"
                  value={pricePerKg}
                  onChange={(e) => {
                    const value = e.target.value.replace(/[^0-9.]/g, '');
                    setPricePerKg(value);
                  }}
                  onKeyDown={(e) => {
                    if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                      e.preventDefault();
                    }
                  }}
                  className="h-9 w-full text-sm sm:w-28"
                />
              </div>
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
                <Label className="text-sm w-36 shrink-0">Minimum weight (kg)</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder="e.g. 3 kg minimum"
                  value={minWeight}
                  onChange={(e) => {
                    const value = e.target.value.replace(/[^0-9.]/g, '');
                    setMinWeight(value);
                  }}
                  onKeyDown={(e) => {
                    if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                      e.preventDefault();
                    }
                  }}
                  className="h-9 w-full text-sm sm:w-28"
                />
              </div>
            </div>
          )}

          {/* Per Load tier table */}
          {showLoad && (
            <div className="space-y-3 pt-1">
              {pricingMode === "both" && (
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Per Load Tiers</p>
              )}
              {pricingMode === "per-load" && (
                <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider block">Load Pricing Tiers</Label>
              )}
              {/* Undo / Redo */}
              <div className="flex gap-1.5">
                <Button variant="outline" size="sm" className="h-7 px-2.5 gap-1 text-xs" disabled={!tierHistory.length} onClick={undoTiers}>
                  <Undo2 className="w-3 h-3" /> Undo
                </Button>
                <Button variant="outline" size="sm" className="h-7 px-2.5 gap-1 text-xs" disabled={!tierFuture.length} onClick={redoTiers}>
                  <Redo2 className="w-3 h-3" /> Redo
                </Button>
              </div>
              <div className="rounded-lg border border-border overflow-hidden">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border">
                      <th className="text-left px-3 py-2.5 text-xs uppercase tracking-wider font-semibold text-muted-foreground w-[30%]">Load Size</th>
                      <th className="text-left px-3 py-2.5 text-xs uppercase tracking-wider font-semibold text-muted-foreground w-[45%]">Weight Range</th>
                      <th className="text-left px-3 py-2.5 text-xs uppercase tracking-wider font-semibold text-muted-foreground w-[20%]">Price</th>
                      <th className="w-10" />
                    </tr>
                  </thead>
                  <tbody>
                    {loadTiers.map((tier) => {
                      const parsed = parseRange(tier.range);
                      return (
                        <tr key={tier.id} className="border-b border-border last:border-0 hover:bg-muted/10 transition-colors">
                          {/* Load Size — editable */}
                          <td className="px-3 py-2.5 align-middle">
                            <Input
                              value={tier.name}
                              onChange={(e) => updateTier(tier.id, { name: e.target.value })}
                              className="h-8 text-xs w-full px-2"
                              placeholder="Name"
                            />
                          </td>
                          {/* Weight Range — two number inputs */}
                          <td className="px-3 py-2.5 align-middle">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Input
                                type="number"
                                min="0"
                                value={parsed.from}
                                onChange={(e) => {
                                  const value = e.target.value.replace(/[^0-9.]/g, '');
                                  updateTier(tier.id, { from: value, to: parsed.to, open: parsed.open });
                                }}
                                onKeyDown={(e) => {
                                  if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                                    e.preventDefault();
                                  }
                                }}
                                className="w-14 h-8 text-xs px-1.5 text-center"
                                placeholder="0"
                              />
                              <span className="text-xs text-muted-foreground font-medium">kg —</span>
                              {parsed.open ? (
                                <span className="text-xs font-medium text-foreground px-1">above</span>
                              ) : (
                                <>
                                  <Input
                                    type="number"
                                    min="0"
                                    value={parsed.to}
                                    onChange={(e) => {
                                      const value = e.target.value.replace(/[^0-9.]/g, '');
                                      updateTier(tier.id, { from: parsed.from, to: value, open: false });
                                    }}
                                    onKeyDown={(e) => {
                                      if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                                        e.preventDefault();
                                      }
                                    }}
                                    className="w-14 h-8 text-xs px-1.5 text-center"
                                    placeholder="0"
                                  />
                                  <span className="text-xs text-muted-foreground font-medium">kg</span>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => updateTier(tier.id, { from: parsed.from, to: parsed.to, open: !parsed.open })}
                                className={cn(
                                  "text-xs px-1.5 py-0.5 h-6 rounded border transition-colors cursor-pointer shrink-0",
                                  parsed.open
                                    ? "bg-primary/10 border-primary/30 text-primary"
                                    : "bg-muted border-border text-muted-foreground hover:border-primary/40"
                                )}
                                title="Toggle open-ended (e.g. 10 kg+)"
                              >
                                {parsed.open ? "Open" : "+"}
                              </button>
                            </div>
                          </td>
                          {/* Price */}
                          <td className="px-3 py-2.5 align-middle">
                            <div className="flex items-center gap-1">
                              <span className="text-xs text-muted-foreground font-medium">₱</span>
                              <Input
                                type="number"
                                min="0"
                                value={tier.price}
                                onChange={(e) => {
                                  const value = e.target.value.replace(/[^0-9.]/g, '');
                                  updateTier(tier.id, { price: value });
                                }}
                                onKeyDown={(e) => {
                                  if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                                    e.preventDefault();
                                  }
                                }}
                                className="w-full h-8 text-xs px-2"
                              />
                            </div>
                          </td>
                          <td className="px-2 py-2.5 align-middle text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive shrink-0"
                              onClick={() => setDeleteTierId(tier.id)}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Add custom tier */}
              {showAddTier ? (
                <div className="bg-muted/30 rounded-lg border border-border p-3 space-y-2">
                  <p className="text-xs font-medium text-foreground">New Custom Tier</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="col-span-2">
                      <Label className="text-xs text-muted-foreground mb-1 block">Tier Name</Label>
                      <Input placeholder="e.g. Extra Large" value={newTierName} onChange={(e) => setNewTierName(e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1 block">From (kg)</Label>
                      <div className="flex items-center gap-1">
                        <Input type="number" min="0" placeholder="0" value={newTierFrom} onChange={(e) => {
                        const value = e.target.value.replace(/[^0-9.]/g, '');
                        setNewTierFrom(value);
                      }} onKeyDown={(e) => {
                        if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                          e.preventDefault();
                        }
                      }} className="h-8 text-xs w-full" />
                        <span className="text-xs text-muted-foreground shrink-0">kg</span>
                      </div>
                    </div>
                    <div>
                      <Label className="text-xs text-muted-foreground mb-1 block">To (kg)</Label>
                      <div className="flex items-center gap-1">
                        {newTierOpen ? (
                          <span className="text-xs font-medium text-foreground px-2 h-8 flex items-center">above</span>
                        ) : (
                          <Input type="number" min="0" placeholder="0" value={newTierTo} onChange={(e) => {
                            const value = e.target.value.replace(/[^0-9.]/g, '');
                            setNewTierTo(value);
                          }} onKeyDown={(e) => {
                            if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                              e.preventDefault();
                            }
                          }} className="h-8 text-xs w-full" />
                        )}
                        <span className="text-xs text-muted-foreground shrink-0">kg</span>
                        <button
                          type="button"
                          onClick={() => setNewTierOpen((v) => !v)}
                          className={cn(
                            "text-xs px-1.5 py-0.5 rounded border transition-colors cursor-pointer shrink-0",
                            newTierOpen
                              ? "bg-primary/10 border-primary/30 text-primary"
                              : "bg-muted border-border text-muted-foreground hover:border-primary/40"
                          )}
                          title="Toggle open-ended"
                        >+</button>
                      </div>
                    </div>
                    <div className="col-span-2">
                      <Label className="text-xs text-muted-foreground mb-1 block">Price (₱)</Label>
                      <Input type="number" placeholder="e.g. 300" value={newTierPrice} onChange={(e) => {
                        const value = e.target.value.replace(/[^0-9.]/g, '');
                        setNewTierPrice(value);
                      }} onKeyDown={(e) => {
                        if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                          e.preventDefault();
                        }
                      }} className="h-8 text-xs" />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" className="h-7 text-xs" onClick={addTier} disabled={!newTierName || !newTierPrice}>
                      Save Tier
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" onClick={() => { setShowAddTier(false); setNewTierName(""); setNewTierFrom(""); setNewTierTo(""); setNewTierOpen(false); setNewTierPrice(""); }}>
                      <X className="w-3 h-3" /> Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <Button size="sm" variant="outline" className="h-8 text-xs gap-1.5" onClick={() => setShowAddTier(true)}>
                  <Plus className="w-3.5 h-3.5" /> Add Custom Tier
                </Button>
              )}
            </div>
          )}

          {/* Both mode note */}
          {pricingMode === "both" && (
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
              Staff will select the pricing type when creating a new transaction.
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Service Types ─────────────────────────────────────────────────── */}
      <Card className="border border-border shadow-none">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle className="text-sm">Service Types</CardTitle>
              <CardDescription className="text-xs">Manage available wash service categories.</CardDescription>
            </div>
            <Switch checked={svcEnabled} onCheckedChange={setSvcEnabled} aria-label="Toggle service types" />
          </div>
        </CardHeader>
        <CardContent className={cn("space-y-3", !svcEnabled && "opacity-40 pointer-events-none")}>
          {/* Helper text */}
          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground leading-relaxed">
            Service types define wash categories (Regular, Delicate, Express). If using Per Kilogram only, you can leave these disabled.
          </div>
          <div className="space-y-2">
          {services.map((s) => (
            <div key={s.id} className={cn("rounded-md px-3 py-2.5 space-y-2 transition-opacity duration-150", s.active ? "bg-muted/30" : "bg-muted/10 opacity-60")}>
              <div className="flex items-start gap-2 flex-wrap">
                <p className="text-sm font-semibold text-foreground">{s.name}</p>
                {s.active && (s.showPrice ?? true) && (
                  <span className="text-xs font-semibold text-primary bg-primary/10 rounded-full px-2 py-0.5">₱{s.price}</span>
                )}
                <span className="text-xs font-medium text-muted-foreground bg-muted rounded-full px-2 py-0.5 border border-border">
                  {PRICING_TYPE_LABELS[s.pricingType] ?? s.pricingType}
                </span>
              </div>
              {s.description && <p className="text-xs text-muted-foreground">{s.description}</p>}
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <Switch checked={s.active} onCheckedChange={(v) => updateServices(services.map((x) => x.id === s.id ? { ...x, active: v, showPrice: v ? (x.showPrice ?? true) : false } : x))} className="scale-90" />
                  <span className="text-xs text-muted-foreground font-medium">Show</span>
                </div>
                <div className={cn("flex items-center gap-1.5 transition-opacity duration-150", !s.active && "opacity-40 pointer-events-none cursor-not-allowed")} title={!s.active ? "Enable Show first" : undefined}>
                  <Switch checked={(s.showPrice ?? true) && s.active} onCheckedChange={(v) => updateServices(services.map((x) => x.id === s.id ? { ...x, showPrice: v } : x))} disabled={!s.active} className="scale-90" />
                  <span className="text-xs text-muted-foreground font-medium">Price</span>
                </div>
                <div className="flex-1" />
                <Button variant="ghost" size="icon" className="h-10 w-10 min-h-[44px] min-w-[44px]" onClick={() => openSvcEdit(s)}><Edit className="w-3.5 h-3.5" /></Button>
                <Button variant="ghost" size="icon" className="h-10 w-10 min-h-[44px] min-w-[44px] text-destructive hover:text-destructive" onClick={() => updateServices(services.filter((x) => x.id !== s.id))}><Trash2 className="w-3.5 h-3.5" /></Button>
              </div>
            </div>
          ))}
          <div className="mt-3 pt-3 border-t border-border space-y-2">
            {!showAddSvc ? (
              <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => setShowAddSvc(true)}>
                <Plus className="w-3.5 h-3.5" /> Add Service Type
              </Button>
            ) : (
              <>
            <p className="text-xs font-semibold text-muted-foreground">Add New Service Type</p>
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2">
                <Label className="text-xs text-muted-foreground mb-1 block">Service Name <span className="text-destructive">*</span></Label>
                <Input placeholder="e.g. Heavy Duty Wash" value={svcNewName} onChange={(e) => setSvcNewName(e.target.value)} className="h-8 text-sm" />
              </div>
              <div className="col-span-2">
                <Label className="text-xs text-muted-foreground mb-1 block">Description</Label>
                <Input placeholder="e.g. For heavily soiled items" value={svcNewDesc} onChange={(e) => setSvcNewDesc(e.target.value)} className="h-8 text-sm" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">Price (₱) <span className="text-destructive">*</span></Label>
                <Input type="number" min="0" placeholder="e.g. 60" value={svcNewPrice} onChange={(e) => {
                  const value = e.target.value.replace(/[^0-9.]/g, '');
                  setSvcNewPrice(value);
                }} onKeyDown={(e) => {
                  if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                    e.preventDefault();
                  }
                }} className="h-8 text-sm" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground mb-1 block">Pricing Type</Label>
                <Select value={svcNewPricingType} onValueChange={(v) => setSvcNewPricingType(v as PricingType)}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="per-kg">Per kg</SelectItem>
                    <SelectItem value="per-load">Per load</SelectItem>
                    <SelectItem value="per-piece">Per piece</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex items-center gap-4 pt-1">
              <div className="flex items-center gap-2"><Switch checked={svcNewShowInTxn} onCheckedChange={setSvcNewShowInTxn} /><Label className="text-xs text-muted-foreground">Show in Transaction</Label></div>
              <div className="flex items-center gap-2"><Switch checked={svcNewShowPrice} onCheckedChange={setSvcNewShowPrice} /><Label className="text-xs text-muted-foreground">Show Price</Label></div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" className="h-8 gap-1.5 mt-1" onClick={handleSvcAdd} disabled={!svcNewName.trim() || !svcNewPrice.trim()}>
                <Plus className="w-3.5 h-3.5" /> Add Service Type
              </Button>
              <Button size="sm" variant="ghost" className="h-8 gap-1 mt-1" onClick={() => { setShowAddSvc(false); setSvcNewName(""); setSvcNewDesc(""); setSvcNewPrice(""); setSvcNewPricingType("per-kg"); setSvcNewShowInTxn(true); setSvcNewShowPrice(true); }}>
                <X className="w-3 h-3" /> Cancel
              </Button>
            </div>
              </>
            )}
          </div>
          </div>
        </CardContent>
      </Card>

      {/* Edit Service Type modal */}
      <Dialog open={!!svcEditTarget} onOpenChange={(o) => { if (!o) setSvcEditTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-base">Edit Service Type</DialogTitle>
            <DialogDescription className="sr-only">Edit service type details.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 pt-1">
            <div>
              <Label className="text-xs font-medium mb-1.5 block">Service Name <span className="text-destructive">*</span></Label>
              <Input value={svcEditName} onChange={(e) => setSvcEditName(e.target.value)} className="h-9 text-sm" />
            </div>
            <div>
              <Label className="text-xs font-medium mb-1.5 block">Description</Label>
              <Textarea value={svcEditDesc} onChange={(e) => setSvcEditDesc(e.target.value)} className="text-sm resize-none" rows={2} placeholder="Optional description" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-medium mb-1.5 block">Price (₱) <span className="text-destructive">*</span></Label>
                <Input type="number" min="0" value={svcEditPrice} onChange={(e) => {
                  const value = e.target.value.replace(/[^0-9.]/g, '');
                  setSvcEditPrice(value);
                }} onKeyDown={(e) => {
                  if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                    e.preventDefault();
                  }
                }} className="h-9 text-sm" />
              </div>
              <div>
                <Label className="text-xs font-medium mb-1.5 block">Pricing Type</Label>
                <Select value={svcEditPricingType} onValueChange={(v) => setSvcEditPricingType(v as PricingType)}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="per-kg">Per kg</SelectItem>
                    <SelectItem value="per-load">Per load</SelectItem>
                    <SelectItem value="per-piece">Per piece</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center justify-between bg-muted/30 rounded-md px-3 py-2.5">
                <Label className="text-sm">Show</Label>
                <Switch checked={svcEditActive} onCheckedChange={setSvcEditActive} />
              </div>
              <div className="flex items-center justify-between bg-muted/30 rounded-md px-3 py-2.5">
                <Label className="text-sm">Price</Label>
                <Switch checked={svcEditShowPrice} onCheckedChange={setSvcEditShowPrice} />
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <Button className="flex-1 gap-1.5" onClick={saveSvcEdit} disabled={!svcEditName.trim() || !svcEditPrice.trim()}>
                <Save className="w-3.5 h-3.5" /> Save Changes
              </Button>
              <Button variant="outline" className="flex-1" onClick={() => setSvcEditTarget(null)}>Cancel</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Tier confirmation modal */}
      <Dialog open={!!deleteTierId} onOpenChange={(o) => { if (!o) setDeleteTierId(null); }}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle className="text-base">Delete this tier?</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">This cannot be undone.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2 pt-2">
            <Button variant="destructive" className="flex-1" onClick={confirmDeleteTier}>Delete</Button>
            <Button variant="outline" className="flex-1" onClick={() => setDeleteTierId(null)}>Cancel</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Add-on Rates ─────────────────────────────────────────────────── */}
      <Card className="border border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Add-on Rates</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            {addOns.map((a) => (
              <div key={a.id} className="flex items-center gap-2 bg-muted/30 rounded-md px-3 py-2">
                <span className="flex-1 text-sm text-foreground">{a.name}</span>
                <span className="text-sm text-muted-foreground">&#x20B1;{a.rate}</span>
                <Button variant="ghost" size="icon" className="h-10 w-10 min-h-[44px] min-w-[44px] text-destructive hover:text-destructive" onClick={() => {
                  const next = addOns.filter((x) => x.id !== a.id);
                  setAddOns(next);
                  persistAddOns(next);
                }}>
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex gap-2 mt-2">
            <Input placeholder="Add-on name" value={newName} onChange={(e) => setNewName(e.target.value)} className="flex-1 h-8 text-sm" />
            <Input placeholder="Rate ₱" value={newRate} onChange={(e) => {
              const value = e.target.value.replace(/[^0-9.]/g, '');
              setNewRate(value);
            }} onKeyDown={(e) => {
              if (!/[0-9.]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                e.preventDefault();
              }
            }} className="w-20 h-8 text-sm" />
            <Button size="sm" variant="outline" onClick={addAddon} className="h-8">
              <Plus className="w-3.5 h-3.5" />
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* ── Price Display Settings ───────────────────────────────────────── */}
      <Card className="border border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Price Display Settings</CardTitle>
          <CardDescription className="text-xs">Control how prices appear to staff during transaction entry.</CardDescription>
        </CardHeader>
        <CardContent>
          {(() => {
            const DISPLAY_MODES: {
              value: PriceDisplayMode;
              icon: React.ReactNode;
              label: string;
              description: string;
            }[] = [
              {
                value: "show",
                icon: <Eye className="w-5 h-5" />,
                label: "Show Price",
                description: "Staff sees the price on each Wash Type and Load Size button, and the fee updates live as they fill out the form.",
              },
              {
                value: "free",
                icon: <Tag className="w-5 h-5" />,
                label: "No Price / Free",
                description: "All fees are set to ₱0. Useful for promo days or owner use. No prices are shown on buttons.",
              },
              {
                value: "hide",
                icon: <EyeOff className="w-5 h-5" />,
                label: "Hide Price",
                description: "Prices are kept but hidden from buttons and the live preview. Staff only sees the total on the final confirmation step.",
              },
            ];

            return (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {DISPLAY_MODES.map(({ value, icon, label, description }) => {
                  const active = priceDisplayMode === value;
                  return (
                    <button
                      key={value}
                      onClick={() => void handleSetPriceDisplayMode(value)}
                      className={[
                        "flex flex-col items-start gap-2 rounded-xl border-2 p-4 text-left transition-all cursor-pointer",
                        active
                          ? "border-primary bg-primary/5 shadow-sm"
                          : "border-border bg-background hover:border-primary/40 hover:bg-muted/20",
                      ].join(" ")}
                    >
                      <div className={[
                        "w-9 h-9 rounded-full flex items-center justify-center shrink-0",
                        active ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                      ].join(" ")}>
                        {icon}
                      </div>
                      <div className="space-y-0.5">
                        <p className={["text-sm font-semibold leading-tight", active ? "text-primary" : "text-foreground"].join(" ")}>
                          {label}
                        </p>
                        <p className="text-xs text-muted-foreground leading-snug">{description}</p>
                      </div>
                      {active && (
                        <span className="mt-auto text-xs font-semibold uppercase tracking-wider text-primary">Active</span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </CardContent>
      </Card>

      {/* ── Payment Options Settings ─────────────────────────────────────── */}
      <Card className="border border-border shadow-none">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-primary" />
                <CardTitle className="text-sm">Payment Status Option</CardTitle>
              </div>
              <CardDescription className="text-xs">
                Allow staff to choose between Paid and Unpaid when creating orders. Turn off if your shop only records orders as Paid directly.
              </CardDescription>
            </div>
            <Switch
              checked={enablePaymentOption}
              onCheckedChange={handleTogglePaymentOption}
              aria-label="Toggle payment options"
            />
          </div>
        </CardHeader>
        <CardContent>
          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground flex items-center justify-between">
            <span>
              {enablePaymentOption
                ? "Payment option enabled — staff can select Paid or Unpaid for each transaction."
                : "Payment option disabled — all new orders will be automatically recorded as Paid directly."}
            </span>
            <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full shrink-0 ml-2", enablePaymentOption ? "bg-primary/10 text-primary" : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400")}>
              {enablePaymentOption ? "Choice Enabled" : "Direct Paid"}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* bottom spacer so content isn't hidden behind floating button */}
      <div className="h-24" />
    </div>

    {/* ── Floating Save Button ─────────────────────────────────────────────── */}
    <div className="fixed bottom-[76px] right-4 z-50 flex flex-col items-end gap-2 lg:bottom-6 lg:right-6">
      {saved && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-1.5 text-sm text-green-700 shadow-md animate-in fade-in slide-in-from-bottom-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Changes saved!</span>
        </div>
      )}
      <Button
        size="sm"
        onClick={handleSave}
        className="flex items-center gap-1.5 shadow-lg shadow-primary/30 h-9 px-4"
      >
        <Save className="w-3.5 h-3.5" /> Save Changes
      </Button>
    </div>
    </>
  );
}


// ─── Business Profile ────────────────────────────────────────────────────────
const DEFAULT_PROFILE = {
  shopName: "LaundryTrack",
  tagline: "Powered by LaundryTrack",
  address: "",
  contactNumber: "",
  email: "",
  logoDataUrl: "",
  receiptFooter: "",
  pickupInstructions: "Present this receipt or QR code upon claiming.",
};

function BusinessProfileSettings({ onSave }: { onSave?: (profile: BusinessProfile) => void }) {
  const [profile, setProfile] = useState<BusinessProfile>(() => loadBusinessProfile());
  const [committedProfile, setCommittedProfile] = useState<BusinessProfile>(() => loadBusinessProfile());
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof BusinessProfile, string>>>({});
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const isDirty = JSON.stringify(profile) !== JSON.stringify(committedProfile);

  const update = (patch: Partial<BusinessProfile>) => {
    setProfile((p) => ({ ...p, ...patch }));
    const key = Object.keys(patch)[0] as keyof BusinessProfile;
    if (errors[key]) setErrors((e) => ({ ...e, [key]: undefined }));
  };

  useEffect(() => {
    let ignore = false;
    void buildAuthHeaders()
      .then((headers) => fetch("/api/settings/business-profile", { cache: "no-store", headers }))
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.profile || ignore) return;
        setProfile(data.profile as BusinessProfile);
        setCommittedProfile(data.profile as BusinessProfile);
        persistBusinessProfile(data.profile as BusinessProfile);
      })
      .catch(() => undefined);
    return () => { ignore = true; };
  }, []);

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty) { e.preventDefault(); e.returnValue = ""; }
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const validate = () => {
    const errs: Partial<Record<keyof BusinessProfile, string>> = {};
    if (!profile.shopName.trim()) errs.shopName = "Shop name is required.";
    if (profile.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))
      errs.email = "Please enter a valid email address.";
    return errs;
  };

  const handleLogoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { alert("Logo must be under 2MB."); return; }
    const reader = new FileReader();
    reader.onload = () => update({ logoDataUrl: reader.result as string });
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    const errs = validate();
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }
    setSaving(true);
    setSaveError(null);
    try {
      const result = profile as BusinessProfile;
      persistBusinessProfile(result);
      onSave?.(result);
      setProfile(result);
      setCommittedProfile(result);
      setErrors({});
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      toast({
        title: "Settings Saved",
        description: "Business profile updated successfully.",
      });

      // Background network sync
      if (!isOnline()) {
        await enqueueSettingsMutation({
          endpoint: "/api/settings/business-profile",
          method: "PUT",
          body: profile,
        });
      } else {
        const response = await fetch("/api/settings/business-profile", {
          method: "PUT",
          headers: await buildAuthHeaders(),
          body: JSON.stringify(profile),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          const message =
            typeof data.error === "string" && data.error.trim().length > 0
              ? data.error
              : "Failed to sync business profile to cloud.";
          toast({
            title: "Cloud Sync Failed",
            description: `${message} Changes remain saved locally.`,
            variant: "destructive",
          });
        } else {
          broadcastRealtimeEvent("laundrytrack-settings-realtime", "settings-sync");
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to save business profile.";
      setSaveError(message);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    persistBusinessProfile(DEFAULT_PROFILE as BusinessProfile);
    setProfile(DEFAULT_PROFILE as BusinessProfile);
    setCommittedProfile(DEFAULT_PROFILE as BusinessProfile);
    setErrors({});
    setShowResetConfirm(false);
    onSave?.(DEFAULT_PROFILE as BusinessProfile);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  return (
    <div className="space-y-4 w-full max-w-2xl">
      <Card className="border border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Business Profile</CardTitle>
          <CardDescription className="text-xs">This information appears on receipts and the customer tracking page.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <Label className="text-xs font-medium mb-1.5 block">Shop Name <span className="text-destructive">*</span></Label>
            <Input value={profile.shopName} onChange={(e) => update({ shopName: e.target.value })}
              className={cn("h-9 text-sm", errors.shopName && "border-destructive")} placeholder="e.g. Sunshine Laundry Shop" />
            {errors.shopName && <p className="text-xs text-destructive mt-1">{errors.shopName}</p>}
          </div>
          <div>
            <Label className="text-xs font-medium mb-1.5 block">Tagline / Subtitle</Label>
            <Input value={profile.tagline} onChange={(e) => update({ tagline: e.target.value })}
              className="h-9 text-sm" placeholder="e.g. Powered by LaundryTrack" />
          </div>
          <div>
            <Label className="text-xs font-medium mb-1.5 block">Address</Label>
            <Input value={profile.address} onChange={(e) => update({ address: e.target.value })}
              className="h-9 text-sm" placeholder="e.g. 123 Magsaysay Ave, Manila" />
          </div>
          <div>
            <Label className="text-xs font-medium mb-1.5 block">Contact Number</Label>
            <Input value={profile.contactNumber} onChange={(e) => update({ contactNumber: e.target.value })}
              className="h-9 text-sm" placeholder="e.g. (02) 8123-4567" />
          </div>
          <div>
            <Label className="text-xs font-medium mb-1.5 block">Email</Label>
            <Input type="email" value={profile.email} onChange={(e) => update({ email: e.target.value })}
              className={cn("h-9 text-sm", errors.email && "border-destructive")} placeholder="e.g. contact@laundrytrack.ph" />
            {errors.email && <p className="text-xs text-destructive mt-1">{errors.email}</p>}
          </div>
          <div>
            <Label className="text-xs font-medium mb-1.5 block">Shop Logo</Label>
            <input ref={logoInputRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={handleLogoChange} />
            {profile.logoDataUrl ? (
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={profile.logoDataUrl} alt="Shop logo preview" className="w-16 h-16 rounded-lg object-contain border border-border bg-muted/30" />
                <div className="flex flex-col gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => logoInputRef.current?.click()}>
                    <Upload className="w-3 h-3" /> Change Logo
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 text-xs text-destructive hover:text-destructive" onClick={() => update({ logoDataUrl: "" })}>Remove</Button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => logoInputRef.current?.click()}
                className="w-full border-2 border-dashed border-border rounded-lg p-6 flex flex-col items-center gap-2 hover:border-primary/40 hover:bg-muted/20 transition-colors cursor-pointer">
                <Upload className="w-6 h-6 text-muted-foreground" />
                <p className="text-xs text-muted-foreground">Click to upload or drag & drop</p>
                <p className="text-xs text-muted-foreground/60">PNG, JPG up to 2MB</p>
              </button>
            )}
          </div>
          <div>
            <Label className="text-xs font-medium mb-1.5 block">Receipt Footer Message</Label>
            <Textarea value={profile.receiptFooter} onChange={(e) => update({ receiptFooter: e.target.value })}
              placeholder="e.g. Thank you for choosing Sunshine Laundry Shop!" className="text-sm resize-none" rows={2} />
          </div>
          <div>
            <Label className="text-xs font-medium mb-1.5 block">Pickup Instructions</Label>
            <Textarea value={profile.pickupInstructions} onChange={(e) => update({ pickupInstructions: e.target.value })}
              placeholder="e.g. Present this receipt or QR code upon claiming." className="text-sm resize-none" rows={2} />
          </div>
        </CardContent>
      </Card>

      {isDirty && (
        <p className="text-xs text-amber-600 flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
          You have unsaved changes.
        </p>
      )}
      {saveError && (
        <p className="text-xs text-destructive">{saveError}</p>
      )}

      <div className="flex items-center gap-3">
        <Button size="sm" onClick={handleSave} disabled={saving} className="flex items-center gap-1.5">
          {saving
            ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving...</>
            : saved
              ? <><CheckCircle2 className="w-3.5 h-3.5" /> Saved!</>
              : <><Save className="w-3.5 h-3.5" /> Save Profile</>}
        </Button>
        <button type="button" onClick={() => setShowResetConfirm(true)}
          className="text-xs text-muted-foreground hover:text-destructive underline underline-offset-2 transition-colors">
          Reset to Default
        </button>
      </div>

      {saved && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 bg-green-600 text-white rounded-lg px-5 py-3 text-sm font-medium shadow-lg animate-in fade-in slide-in-from-bottom-4">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          Business profile saved successfully!
        </div>
      )}
      {saveError && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 bg-destructive text-destructive-foreground rounded-lg px-5 py-3 text-sm font-medium shadow-lg animate-in fade-in slide-in-from-bottom-4">
          <X className="w-4 h-4 shrink-0" />
          {saveError}
        </div>
      )}

      <Dialog open={showResetConfirm} onOpenChange={setShowResetConfirm}>
        <DialogContent className="max-w-xs">
          <DialogHeader>
            <DialogTitle className="text-base">Reset to Default?</DialogTitle>
            <DialogDescription className="text-sm">Reset all business profile settings to default? This cannot be undone.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2 pt-2">
            <Button variant="destructive" className="flex-1" onClick={handleReset}>Reset</Button>
            <Button variant="outline" className="flex-1" onClick={() => setShowResetConfirm(false)}>Cancel</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Backup & Restore ────────────────────────────────────────────────────────
function BackupSettings() {
  const [autoBackup, setAutoBackup]   = useState(true);
  const [schedule, setSchedule]       = useState<"daily" | "weekly">("daily");
  const [exporting, setExporting]     = useState(false);
  const [lastBackup, setLastBackup]   = useState<Date | null>(null);
  const [justExported, setJustExported] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // Restore state
  const restoreInputRef = useRef<HTMLInputElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [restorePreview, setRestorePreview] = useState<any | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreResult, setRestoreResult] = useState<{ settingsRestored: number; membersRestored: number; transactionsRestored: number; serviceTypesRestored: number; addOnsRestored: number } | null>(null);

  const formatBackupDate = (d: Date) =>
    d.toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" }) +
    ", " +
    d.toLocaleTimeString("en-PH", { hour: "2-digit", minute: "2-digit", hour12: true });

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setExportError(null);

    try {
      const headers = await buildAuthHeaders();
      const response = await fetch("/api/backup/export", { cache: "no-store", headers });

      if (!response.ok) {
        const body = await response.json().catch(() => ({ error: "Export failed." }));
        throw new Error(body.error ?? `Export failed with status ${response.status}`);
      }

      const backup = await response.json();

      // Serialise and trigger download
      const now      = new Date();
      const json     = JSON.stringify(backup, null, 2);
      const blob     = new Blob([json], { type: "application/json" });
      const url      = URL.createObjectURL(blob);
      const pad      = (n: number) => String(n).padStart(2, "0");
      const datePart = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
      const timePart = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const fileName = `LaundryTrack_Backup_${datePart}_${timePart}.json`;
      const a        = document.createElement("a");
      a.href         = url;
      a.download     = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setLastBackup(now);
      setJustExported(true);
      setTimeout(() => setJustExported(false), 3000);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  };

  const handleRestoreFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setRestoreError(null);
    setRestoreResult(null);

    if (!f.name.endsWith(".json")) {
      setRestoreError("Please select a .json backup file.");
      return;
    }
    if (f.size > 10 * 1024 * 1024) {
      setRestoreError("Backup file exceeds the 10MB limit.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(ev.target?.result as string);
        if (!parsed?.meta?.appName || parsed.meta.appName !== "LaundryTrack" || !parsed?.data) {
          setRestoreError("This file does not appear to be a valid LaundryTrack backup.");
          return;
        }
        setRestorePreview(parsed);
        setShowRestoreConfirm(true);
      } catch {
        setRestoreError("Failed to parse the backup file. Ensure it is valid JSON.");
      }
    };
    reader.readAsText(f);
    // Reset the input so the same file can be selected again
    e.target.value = "";
  };

  const handleRestore = async () => {
    if (!restorePreview || restoring) return;
    setRestoring(true);
    setRestoreError(null);

    try {
      const headers = await buildAuthHeaders();
      const response = await fetch("/api/backup/restore", {
        method: "POST",
        headers,
        body: JSON.stringify(restorePreview),
      });

      if (!response.ok) {
        const body = await response.json().catch(() => ({ error: "Restore failed." }));
        throw new Error(body.error ?? `Restore failed with status ${response.status}`);
      }

      const { result } = await response.json();
      setRestoreResult(result);
      setShowRestoreConfirm(false);
      setRestorePreview(null);
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : "Restore failed.");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-4 w-full max-w-lg">
      {/* Export success toast */}
      {justExported && (
        <div className="flex items-center gap-2.5 bg-green-50 border border-green-200 text-green-800 rounded-lg px-4 py-3 text-sm animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-green-600" />
          Backup exported successfully!
        </div>
      )}

      {/* Export error */}
      {exportError && (
        <div className="flex items-center gap-2.5 bg-red-50 border border-red-200 text-red-800 rounded-lg px-4 py-3 text-sm animate-in fade-in slide-in-from-top-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
          {exportError}
        </div>
      )}

      {/* Restore success toast */}
      {restoreResult && (
        <div className="flex items-center gap-2.5 bg-green-50 border border-green-200 text-green-800 rounded-lg px-4 py-3 text-sm animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-green-600" />
          Database restored! Settings: {restoreResult.settingsRestored}, Service Types: {restoreResult.serviceTypesRestored}, Add-ons: {restoreResult.addOnsRestored}, Members: {restoreResult.membersRestored}, Transactions: {restoreResult.transactionsRestored}
        </div>
      )}

      <Card className="border border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Manual Backup</CardTitle>
          <CardDescription className="text-xs">Download a snapshot of all system data from the database.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-3 bg-muted/30 rounded-md p-3">
            <Clock className="w-4 h-4 text-muted-foreground shrink-0" />
            <span className="text-xs text-muted-foreground">
              Last backup:{" "}
              <strong className="text-foreground">
                {lastBackup ? formatBackupDate(lastBackup) : "Never"}
              </strong>
            </span>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="flex items-center gap-1.5"
            onClick={handleExport}
            disabled={exporting}
          >
            {exporting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Exporting...
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                Export Database Backup
              </>
            )}
          </Button>
        </CardContent>
      </Card>

      <Card className="border border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Automatic Backup</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <Label className="text-sm">Enable automatic backup</Label>
            <Switch checked={autoBackup} onCheckedChange={setAutoBackup} />
          </div>
          {autoBackup && (
            <div className="flex items-center gap-3">
              <Label className="text-sm w-20 shrink-0">Schedule</Label>
              <div className="flex gap-2">
                {(["daily", "weekly"] as const).map((s) => (
                  <Button
                    key={s}
                    size="sm"
                    variant={schedule === s ? "default" : "outline"}
                    className="h-7 text-xs capitalize"
                    onClick={() => setSchedule(s)}
                  >
                    {s}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Restore from Backup</CardTitle>
          <CardDescription className="text-xs">Upload a previously exported backup file to restore data.</CardDescription>
        </CardHeader>
        <CardContent>
          {restoreError && (
            <div className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-800 rounded-md px-3 py-2 text-xs mb-3">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-red-600" />
              {restoreError}
            </div>
          )}
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json"
            className="hidden"
            onChange={handleRestoreFileSelect}
          />
          <div
            className="border-2 border-dashed border-border rounded-lg p-6 flex flex-col items-center gap-2 cursor-pointer hover:border-primary/50 transition-colors"
            onClick={() => restoreInputRef.current?.click()}
          >
            <Upload className="w-6 h-6 text-muted-foreground" />
            <p className="text-xs text-muted-foreground">Click to upload backup file</p>
            <p className="text-xs text-muted-foreground/60">.json files accepted (max 10MB)</p>
          </div>
        </CardContent>
      </Card>

      {/* Restore confirmation dialog */}
      <Dialog open={showRestoreConfirm} onOpenChange={setShowRestoreConfirm}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Confirm Database Restore</DialogTitle>
            <DialogDescription className="text-xs">
              You are about to restore data from a backup file. Existing records with matching IDs will be updated.
            </DialogDescription>
          </DialogHeader>
          {restorePreview?.meta && (
            <div className="space-y-2 text-sm">
              <div className="bg-muted/40 rounded-md p-3 space-y-1">
                <p className="text-xs"><strong>Backup Date:</strong> {new Date(restorePreview.meta.exportedAt).toLocaleString("en-PH")}</p>
                <p className="text-xs"><strong>Exported By:</strong> {restorePreview.meta.exportedBy}</p>
                <p className="text-xs"><strong>Version:</strong> {restorePreview.meta.version}</p>
              </div>
              {restorePreview.meta.tableRecordCounts && (
                <div className="bg-muted/40 rounded-md p-3 space-y-1">
                  <p className="text-xs font-medium mb-1">Records to restore:</p>
                  {Object.entries(restorePreview.meta.tableRecordCounts as Record<string, number>).map(([key, count]) => (
                    <p key={key} className="text-xs text-muted-foreground">{key}: <strong className="text-foreground">{String(count)}</strong></p>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-md px-3 py-2 text-xs">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                This will merge backup data into the live database. Existing records with matching IDs will be overwritten.
              </div>
            </div>
          )}
          <div className="flex gap-2 mt-2">
            <Button variant="destructive" className="flex-1" onClick={handleRestore} disabled={restoring}>
              {restoring ? <><Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> Restoring...</> : "Confirm Restore"}
            </Button>
            <Button variant="outline" className="flex-1" onClick={() => setShowRestoreConfirm(false)} disabled={restoring}>Cancel</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Loyalty Program Settings ─────────────────────────────────────────────────

interface LoyaltyProgramSettingsProps {
  loyaltyEnabled: boolean;
  onLoyaltyEnabledChange: (val: boolean) => void;
}

function LoyaltyProgramSettings({ loyaltyEnabled, onLoyaltyEnabledChange }: LoyaltyProgramSettingsProps) {
  const [enabled, setEnabled] = useState(loyaltyEnabled);
  const [washesPerReward, setWashesPerReward] = useState(
    () => loadLoyaltySettings().washesPerReward
  );
  const [rewardDescription, setRewardDescription] = useState(
    () => loadLoyaltySettings().rewardDescription
  );
  const [saved, setSaved] = useState(false);

  // Load settings from database on mount
  useEffect(() => {
    let ignore = false;

    void buildAuthHeaders()
      .then((headers) => fetch("/api/settings/pricing", { cache: "no-store", headers }))
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok || ignore) return;
        
        if (data.loyaltySettings) {
          const settings = data.loyaltySettings;
          setEnabled(settings.enabled);
          setWashesPerReward(settings.washesPerReward);
          setRewardDescription(settings.rewardDescription);
          persistLoyaltySettings(settings);
        }
      })
      .catch(() => undefined);

    return () => {
      ignore = true;
    };
  }, []);

  const handleToggleLoyalty = async (checked: boolean) => {
    setEnabled(checked);
    const updated = { enabled: checked, washesPerReward, rewardDescription };
    persistLoyaltySettings(updated);
    onLoyaltyEnabledChange(checked);
    toast({
      title: checked ? "Loyalty Program Enabled" : "Loyalty Program Disabled",
      description: checked
        ? "Loyalty member recognition and stamps are now active."
        : "Loyalty program is disabled across transactions.",
    });

    try {
      if (!isOnline()) {
        await enqueueSettingsMutation({
          endpoint: "/api/settings/pricing",
          method: "PUT",
          body: {
            loyaltySettings: updated,
          },
        });
      } else {
        const response = await fetch("/api/settings/pricing", {
          method: "PUT",
          headers: await buildAuthHeaders(),
          body: JSON.stringify({
            loyaltySettings: updated,
          }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || "Failed to sync loyalty settings.");
        }
        broadcastRealtimeEvent("laundrytrack-settings-realtime", "settings-sync");
      }
    } catch (error) {
      console.error("Failed to save loyalty settings toggle to database:", error);
    }
  };

  const handleSave = async () => {
    persistLoyaltySettings({ enabled, washesPerReward, rewardDescription });
    onLoyaltyEnabledChange(enabled);
    
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
    toast({
      title: "Loyalty Settings Saved",
      description: "Loyalty configuration updated successfully.",
    });

    // Save to database
    try {
      if (!isOnline()) {
        await enqueueSettingsMutation({
          endpoint: "/api/settings/pricing",
          method: "PUT",
          body: {
            loyaltySettings: { enabled, washesPerReward, rewardDescription },
          },
        });
      } else {
        const response = await fetch("/api/settings/pricing", {
          method: "PUT",
          headers: await buildAuthHeaders(),
          body: JSON.stringify({
            loyaltySettings: { enabled, washesPerReward, rewardDescription },
          }),
        });
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || "Failed to sync loyalty settings.");
        }
        broadcastRealtimeEvent("laundrytrack-settings-realtime", "settings-sync");
      }
    } catch (error) {
      console.error("Failed to save loyalty settings to database:", error);
      toast({
        title: "Cloud Sync Failed",
        description: error instanceof Error ? error.message : "Changes saved locally.",
        variant: "destructive",
      });
    }
  };

  return (
    <>
    <div className="space-y-4 w-full max-w-2xl">
      {/* Master toggle */}
      <Card className="border border-border shadow-none">
        <CardContent className="p-4">
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-0.5">
              <Label className="text-sm font-semibold">Enable Loyalty Program</Label>
              <p className="text-xs text-muted-foreground leading-relaxed">
                When turned off, the Loyalty Member option will be hidden in New Transaction and the Loyalty Members menu will be disabled.
              </p>
            </div>
            <Switch
              checked={enabled}
              onCheckedChange={handleToggleLoyalty}
              aria-label="Enable loyalty program"
            />
          </div>
        </CardContent>
      </Card>

      {/* Reward config — only shown when enabled */}
      <Card className={cn("border border-border shadow-none transition-opacity", !enabled && "opacity-50 pointer-events-none")}>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Reward Configuration</CardTitle>
          <CardDescription className="text-xs">Configure how customers earn rewards based on their washes.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            <Label className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Loyalty Reward</Label>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm text-muted-foreground shrink-0">Every</span>
              <Input
                type="number"
                min="1"
                value={washesPerReward}
                onChange={(e) => {
                  const value = e.target.value.replace(/[^0-9]/g, '');
                  setWashesPerReward(value);
                }}
                onKeyDown={(e) => {
                  if (!/[0-9]/.test(e.key) && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.key)) {
                    e.preventDefault();
                  }
                }}
                className="w-16 h-9 text-sm text-center"
              />
              <span className="text-sm text-muted-foreground shrink-0">washes =</span>
              <Input
                placeholder="e.g. Free wash, 50% discount, Free fabcon"
                value={rewardDescription}
                onChange={(e) => setRewardDescription(e.target.value)}
                className="flex-1 min-w-40 h-9 text-sm"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Example: Every 10 washes = Free wash
            </p>
          </div>
        </CardContent>
      </Card>

      {/* bottom spacer so content isn't hidden behind floating button */}
      <div className="h-24" />
    </div>

    {/* ── Floating Save Bar ─────────────────────────────────────────────── */}
    <div className="fixed bottom-[76px] right-4 z-50 flex items-center gap-2 lg:bottom-6 lg:right-6">
      <div className="hidden sm:flex items-center gap-2 rounded-xl border border-border/80 bg-card/95 backdrop-blur-sm px-3 py-1.5 text-xs text-muted-foreground shadow-md">
        <span className={cn("w-2 h-2 rounded-full", isOnline() ? "bg-green-500" : "bg-amber-500")} />
        <span>{isOnline() ? "Online — syncs live" : "Offline — saved locally"}</span>
      </div>
      {saved && (
        <div className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-1.5 text-xs text-green-700 font-semibold shadow-md animate-in fade-in slide-in-from-bottom-2">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>Saved!</span>
        </div>
      )}
      <Button
        size="sm"
        onClick={handleSave}
        className="flex items-center gap-1.5 shadow-lg shadow-primary/30 h-9 px-4 rounded-xl cursor-pointer"
      >
        <Save className="w-3.5 h-3.5" /> Save Changes
      </Button>
    </div>
    </>
  );
}

// ─── Export ──────────────────────────────────────────────────────────────────

interface SettingsPageProps {
  page: Page;
  loyaltyEnabled?: boolean;
  onLoyaltyEnabledChange?: (val: boolean) => void;
  onBusinessProfileChange?: (profile: BusinessProfile) => void;
  role?: "admin" | "staff";
  onNavigate?: (page: Page) => void;
}

const SETTINGS_TABS: Array<{ id: Page; label: string; icon: typeof Coins; adminOnly?: boolean }> = [
  { id: "settings-pricing", label: "Pricing", icon: Coins },
  { id: "settings-business-profile", label: "Business Profile", icon: Building2 },
  { id: "settings-loyalty", label: "Loyalty Program", icon: Gift },
  { id: "settings-backup", label: "Backup & Restore", icon: Database, adminOnly: true },
  { id: "settings-data-import", label: "Data Import", icon: Upload, adminOnly: true },
];

export default function SettingsPage({
  page: initialPage,
  loyaltyEnabled = true,
  onLoyaltyEnabledChange,
  onBusinessProfileChange,
  onNavigate,
  role = "admin",
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<Page>(initialPage);

  useEffect(() => {
    setActiveTab(initialPage);
  }, [initialPage]);

  const handleTabClick = (pageId: Page) => {
    setActiveTab(pageId);
    onNavigate?.(pageId);
  };

  const renderContent = () => {
    switch (activeTab) {
      case "settings-pricing": return <PricingSettings />;
      case "settings-business-profile": return <BusinessProfileSettings onSave={onBusinessProfileChange} />;
      case "settings-loyalty": return (
        <LoyaltyProgramSettings
          loyaltyEnabled={loyaltyEnabled}
          onLoyaltyEnabledChange={onLoyaltyEnabledChange ?? (() => {})}
        />
      );
      case "settings-backup": return <BackupSettings />;
      case "settings-data-import": return <DataImportPage onViewTransactions={() => onNavigate?.("transactions")} onViewReports={() => onNavigate?.("reports")} />;
      default: return <PricingSettings />;
    }
  };

  const visibleTabs = SETTINGS_TABS.filter((tab) => !tab.adminOnly || role !== "staff");

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* ── Mobile Header & Horizontal Pill Carousel (md:hidden) ── */}
      <div className="md:hidden space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Settings</h1>
            <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
              Configure shop preferences, pricing structures, and loyalty.
            </p>
          </div>
          <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary shrink-0 shadow-xs">
            <Sliders className="w-5 h-5" />
          </div>
        </div>

        {/* Horizontal Pill Tab Carousel */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1 -mx-4 px-4 sm:mx-0 sm:px-0">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabClick(tab.id)}
                className={cn(
                  "flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition-all active:scale-95 cursor-pointer shrink-0",
                  isActive
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "bg-muted/70 hover:bg-muted text-muted-foreground hover:text-foreground border border-border/50"
                )}
              >
                <Icon className={cn("w-3.5 h-3.5 shrink-0", isActive ? "text-primary-foreground" : "text-muted-foreground")} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Desktop Header & Modern Tabs (hidden md:block) ── */}
      <div className="hidden md:block space-y-4">
        <div className="space-y-1">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">Settings</h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Configure shop preferences, pricing structures, customer loyalty, and data backups
          </p>
        </div>

        {/* Modern Tabs with Icons */}
        <div className="flex items-center gap-1 sm:gap-2 border-b border-border overflow-x-auto scrollbar-none pb-0">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabClick(tab.id)}
                className={cn(
                  "flex items-center gap-2 px-3 sm:px-4 py-2.5 text-sm font-medium border-b-2 transition-all cursor-pointer whitespace-nowrap -mb-[1px]",
                  isActive
                    ? "border-primary text-primary font-semibold"
                    : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
                )}
              >
                <Icon className={cn("w-4 h-4 shrink-0", isActive ? "text-primary" : "text-muted-foreground")} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        {renderContent()}
      </div>
    </div>
  );
}
