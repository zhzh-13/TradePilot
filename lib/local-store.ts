"use client";

import { useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import {
  DemoOrderSchema, KnowledgeCardSchema, SupplierEntrySchema,
  type DemoOrder, type KnowledgeCard, type RouteProduct, type SupplierEntry,
} from "../shared/schema";
import { clearTimelineEvidence } from "./timeline-evidence";

const storageKey = "tradepilot.demo.assets.v1";
const changeEvent = "tradepilot:assets";
const assetSchema = z.object({
  externalRoutes: z.array(SupplierEntrySchema),
  knowledgeCards: z.array(KnowledgeCardSchema.refine((card) => card.source_type === "user_review")),
  orders: z.array(DemoOrderSchema),
});
type LocalAssets = z.infer<typeof assetSchema>;
const empty: LocalAssets = { externalRoutes: [], knowledgeCards: [], orders: [] };
const chinaDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" });

function snapshot() {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function decode(raw: string | null): LocalAssets {
  if (!raw) return empty;
  try {
    const result = assetSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : empty;
  } catch {
    return empty;
  }
}

function write(assets: LocalAssets) {
  window.localStorage.setItem(storageKey, JSON.stringify(assets));
  window.dispatchEvent(new Event(changeEvent));
}

function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) notify();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(changeEvent, notify);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(changeEvent, notify);
  };
}

export function useLocalAssets() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => null);
  return useMemo(() => decode(raw), [raw]);
}

export function listExternalRoutes() {
  return decode(snapshot()).externalRoutes;
}

export function getActiveExternalRoutes(routes: RouteProduct[] = listExternalRoutes(), now = new Date()) {
  const today = chinaDate.format(now);
  return routes.filter((route) => route.resource_tier === "external_partner" && route.valid_until >= today);
}

export function addExternalRoute(route: SupplierEntry | RouteProduct) {
  const product = SupplierEntrySchema.parse(route);
  const assets = decode(snapshot());
  write({ ...assets, externalRoutes: [...assets.externalRoutes.filter((item) => item.id !== product.id), product] });
  return product;
}

export function removeExternalRoute(id: string) {
  const assets = decode(snapshot());
  write({ ...assets, externalRoutes: assets.externalRoutes.filter((route) => route.id !== id) });
}

export function listKnowledgeCards() {
  return decode(snapshot()).knowledgeCards;
}

export function addKnowledgeCard(card: KnowledgeCard) {
  const saved = KnowledgeCardSchema.parse({ ...card, source_type: "user_review" });
  const assets = decode(snapshot());
  write({ ...assets, knowledgeCards: [...assets.knowledgeCards.filter((item) => item.id !== saved.id), saved] });
  return saved;
}

export function listOrders() {
  return decode(snapshot()).orders;
}

export function addOrder(order: DemoOrder) {
  const saved = DemoOrderSchema.parse(order);
  const assets = decode(snapshot());
  write({ ...assets, orders: [...assets.orders.filter((item) => item.id !== saved.id), saved] });
  return saved;
}

export function resetAirDemo(order: DemoOrder) {
  if (order.id !== "AIR-01" || !order.air?.demo) throw new RangeError("仅可重置空运演示单。");
  const saved = DemoOrderSchema.parse(order);
  const assets = decode(snapshot());
  write({ ...assets, orders: [...assets.orders.filter(({ id }) => id !== saved.id), saved],
    knowledgeCards: assets.knowledgeCards.filter(({ id }) => id !== "review-AIR-01") });
}

export async function resetDemoState() {
  const storage = window.localStorage;
  await clearTimelineEvidence();
  storage.removeItem(storageKey);
  window.dispatchEvent(new Event(changeEvent));
}
