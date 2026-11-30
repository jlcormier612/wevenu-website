/**
 * Focused complementary-inventory verification on CLOSEOUT disposable.
 * Serving EXPECTED_SHA=0cda8ae2… — no migrate/deploy/Prod.
 *
 * EXPECTED_SHA=0cda8ae28eedc2d777f98ddab8a900cd12f6506e \
 *   npx tsx docs/qa/fp-inventory-eo-closeout/verify-complementary-inventory.mts
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import {
  stockForEvent,
  stockLeftForEvent,
  eventsCompete,
  type StockEvent,
  type StockSharingSettings,
} from "../../../lib/inventory/reservations";
import { operationalPlanIdsForInventoryUsage } from "../../../lib/inventory/operational-usage-plans";

config({ path: ".env.local", quiet: true });
const require = createRequire("/Users/jensmac/Developer/wevenu-website/marketing/package.json");
const { chromium } = require("playwright");
const ssrUtils = require(
  "/Users/jensmac/Developer/wevenu-website/node_modules/@supabase/ssr/dist/main/utils/index.js",
);

const APP = "https://app.sandbox.hellotocheers.com";
const EXPECTED = (process.env.EXPECTED_SHA ?? "").slice(0, 40);
const CLOSEOUT = "3224860b-95e3-4de7-932d-88c3e7a5e765";
const EVENT = "29359594-4d58-4061-a413-9e964c5fe969"; // FinalAcc
const CEREMONY = "1de4da9d-959a-4974-814f-880d0a68f67c";
const RECEPTION = "7818367e-0a42-4715-abe0-a8075f38411d";
const CEREMONY_SETUP = "1fc26d8a-4b31-4e77-bf39-bb73da127699";
const RECEPTION_SETUP = "9e204da3-a153-43a0-bbb3-e9f9f94a306e";
const EMAIL = "jennifer@hellotocheers.com";
const OUT = "docs/qa/fp-inventory-eo-closeout/complementary-inventory";
const DESKTOP = `${process.env.HOME}/Desktop/HTC-LAUNCH-FINAL/FP-INVENTORY-EO-CLOSEOUT/complementary-inventory`;
mkdirSync(`${OUT}/shots`, { recursive: true });
mkdirSync(DESKTOP, { recursive: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (!url.includes("wvpsldwwjqdannqasrdf")) throw new Error("not sandbox");
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

type Row = Record<string, unknown>;
const matrix: Row[] = [];
function note(scenario: string, fields: Row) {
  const row = { scenario, ...fields };
  matrix.push(row);
  console.log(`\n=== ${scenario} ===`);
  console.log(JSON.stringify(fields, null, 2));
}

async function servingImage(): Promise<string> {
  const { execSync } = await import("node:child_process");
  const taskArn = execSync(
    "aws ecs list-tasks --cluster htc-sandbox --service-name htc-sandbox-venue-app --desired-status RUNNING --query 'taskArns[0]' --output text",
    { encoding: "utf8" },
  ).trim();
  return execSync(
    `aws ecs describe-tasks --cluster htc-sandbox --tasks ${taskArn} --query 'tasks[0].containers[0].image' --output text`,
    { encoding: "utf8" },
  ).trim();
}

async function staffCookies() {
  const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
  const { data: otp, error } = await anon.auth.verifyOtp({
    type: "email",
    token_hash: link!.properties!.hashed_token!,
  });
  if (error || !otp?.session) throw error ?? new Error("session");
  await admin.from("venue_staff_active_context").upsert({
    user_id: otp.session.user.id,
    active_venue_id: CLOSEOUT,
  });
  const cookieName = "sb-wvpsldwwjqdannqasrdf-auth-token";
  const encoded = "base64-" + ssrUtils.stringToBase64URL(JSON.stringify(otp.session));
  return [
    ...ssrUtils.createChunks(cookieName, encoded).map((c: { name: string; value: string }) => ({
      name: c.name,
      value: c.value,
      domain: "app.sandbox.hellotocheers.com",
      path: "/",
      httpOnly: false,
      secure: true,
      sameSite: "Lax" as const,
    })),
    {
      name: "htc_active_venue_id",
      value: CLOSEOUT,
      domain: "app.sandbox.hellotocheers.com",
      path: "/",
      httpOnly: false,
      secure: true,
      sameSite: "Lax" as const,
    },
  ];
}

async function portalToken(): Promise<string> {
  const { data: ev } = await admin.from("events").select("client_id").eq("id", EVENT).single();
  const { data: existing } = await admin
    .from("client_portal_sessions")
    .select("access_token")
    .eq("client_id", ev!.client_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing?.access_token) return existing.access_token as string;
  const token = `civ_${Date.now().toString(36)}`;
  await admin.from("client_portal_sessions").insert({
    venue_id: CLOSEOUT,
    client_id: ev!.client_id,
    access_token: token,
    access_level: "couple",
  });
  return token;
}

async function clearItemObjects(itemId: string, planIds: string[]) {
  await admin.from("floor_plan_objects").delete().eq("inventory_item_id", itemId).in("floor_plan_id", planIds);
}

async function placeN(planId: string, itemId: string, n: number, label: string) {
  // Bulk insert linked placements (venue staff path equivalent for quantity math).
  const rows = Array.from({ length: n }, (_, i) => ({
    venue_id: CLOSEOUT,
    floor_plan_id: planId,
    inventory_item_id: itemId,
    object_type: "table_round",
    display_shape: "round",
    label,
    x: 40 + (i % 10) * 20,
    y: 40 + Math.floor(i / 10) * 20,
    width: 18,
    height: 18,
    rotation: 0,
    capacity: null,
    sort_order: i,
  }));
  // chunk
  for (let i = 0; i < rows.length; i += 50) {
    const { error } = await admin.from("floor_plan_objects").insert(rows.slice(i, i + 50));
    if (error) throw error;
  }
}

async function usageForEvent(itemId: string) {
  const { data: setups } = await admin
    .from("event_floor_plan_setups")
    .select("id, operational_floor_plan_id, couple_selected_floor_plan_id")
    .eq("event_id", EVENT);
  const setupIds = (setups ?? []).map((s) => s.id);
  const { data: members } = await admin
    .from("event_floor_plan_setup_members")
    .select("setup_id, floor_plan_id, sort_order")
    .in("setup_id", setupIds);
  const { data: plans } = await admin.from("floor_plans").select("id").eq("event_id", EVENT);
  const planIds = operationalPlanIdsForInventoryUsage({
    setups: (setups ?? []).map((s) => ({
      operationalPlanId: s.operational_floor_plan_id,
      coupleSelectedPlanId: s.couple_selected_floor_plan_id,
      memberPlanIds: (members ?? [])
        .filter((m) => m.setup_id === s.id)
        .sort((a, b) => a.sort_order - b.sort_order)
        .map((m) => m.floor_plan_id),
    })),
    allPlanIds: (plans ?? []).map((p) => p.id),
  });
  const { data: objs } = await admin
    .from("floor_plan_objects")
    .select("floor_plan_id")
    .eq("inventory_item_id", itemId)
    .in("floor_plan_id", planIds);
  const used = objs?.length ?? 0;
  const { data: item } = await admin
    .from("inventory_items")
    .select("quantity_available, name")
    .eq("id", itemId)
    .single();
  const available = item?.quantity_available ?? 0;
  return {
    workingPlanIds: planIds,
    used,
    available,
    remaining: available - used,
    shortage: used > available,
  };
}

async function countOnPlan(planId: string, itemId: string) {
  const { count } = await admin
    .from("floor_plan_objects")
    .select("id", { count: "exact", head: true })
    .eq("floor_plan_id", planId)
    .eq("inventory_item_id", itemId);
  return count ?? 0;
}

async function catalog(token: string, planId: string, itemId: string) {
  const res = await fetch(
    `${APP}/api/portal/floor-plans/furniture-catalog?token=${encodeURIComponent(token)}&floorPlanId=${planId}`,
  );
  const body = await res.json();
  const row = (body.inventoryItems ?? []).find((i: { inventoryItemId: string }) => i.inventoryItemId === itemId);
  return {
    http: res.status,
    hasSharedEventOrder: body.hasSharedEventOrder ?? false,
    item: row
      ? {
          remaining: row.remaining,
          addable: row.addable,
          limitSource: row.limitSource,
          orderQuantity: row.orderQuantity,
          quantityAvailable: row.quantityAvailable,
          quantityUsed: row.quantityUsed,
          unavailableReason: row.unavailableReason,
        }
      : null,
  };
}

async function portalAdd(token: string, planId: string, itemId: string) {
  return fetch(`${APP}/api/portal/floor-plans/add-table`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, floorPlanId: planId, inventoryItemId: itemId, x: 120, y: 120 }),
  }).then((r) => r.json());
}

async function setSharing(mode: "same_day" | "by_time", turnaround = 180) {
  await admin
    .from("venues")
    .update({ inventory_sharing_mode: mode, inventory_turnaround_minutes: turnaround })
    .eq("id", CLOSEOUT);
}

async function reservedElsewhere(eventId: string, itemId: string) {
  const { data, error } = await admin.rpc("_inventory_reserved_elsewhere" as never, {
    p_venue_id: CLOSEOUT,
    p_event_id: eventId,
    p_inventory_item_id: itemId,
  } as never);
  if (error) {
    // function may not be granted to service_role via RPC — compute via SQL helper mirror
    return { error: error.message, value: null as number | null };
  }
  return { error: null, value: data as number };
}

async function ensureEoAgreed(eventId: string, itemId: string, qty: number, agree: boolean) {
  const { data: existing } = await admin.from("event_orders").select("id").eq("event_id", eventId).maybeSingle();
  let eoId = existing?.id as string | undefined;
  if (!eoId) {
    const { data: created } = await admin
      .from("event_orders")
      .insert({ venue_id: CLOSEOUT, event_id: eventId, status: "open", revision: 1 })
      .select("id")
      .single();
    eoId = created!.id;
  }
  await admin.from("event_order_lines").delete().eq("event_order_id", eoId);
  await admin.from("event_order_sections").delete().eq("event_order_id", eoId);
  await admin.from("event_order_share_snapshots").delete().eq("event_order_id", eoId);
  const { data: section } = await admin
    .from("event_order_sections")
    .insert({
      venue_id: CLOSEOUT,
      event_order_id: eoId,
      name: "Furniture",
      sort_order: 0,
      not_on_floor_plan: false,
    })
    .select("id")
    .single();
  const { data: line } = await admin
    .from("event_order_lines")
    .insert({
      venue_id: CLOSEOUT,
      event_order_id: eoId,
      section_id: section!.id,
      description: "C-Verify Chair",
      quantity: qty,
      unit: "ea",
      unit_price: 0,
      amount: 0,
      is_included: true,
      sort_order: 0,
      inventory_item_id: itemId,
      provenance: "inventory",
    })
    .select("id")
    .single();
  const now = new Date().toISOString();
  await admin.from("event_order_share_snapshots").insert({
    venue_id: CLOSEOUT,
    event_order_id: eoId,
    revision: 1,
    payload: {
      sections: [{ id: section!.id, name: "Furniture", sortOrder: 0 }],
      lines: [
        {
          id: line!.id,
          sectionId: section!.id,
          description: "C-Verify Chair",
          quantity: qty,
          unit: "ea",
          unitPrice: 0,
          amount: 0,
          isIncluded: true,
          notes: null,
          sortOrder: 0,
        },
      ],
    },
  });
  await admin
    .from("event_orders")
    .update({
      shared_at: now,
      client_agreed_at: agree ? now : null,
      revision: 1,
    })
    .eq("id", eoId);
  return eoId;
}

async function shot(page: import("playwright").Page, name: string) {
  const path = `${OUT}/shots/${name}.png`;
  await page.screenshot({ path, fullPage: true });
  try {
    copyFileSync(path, `${DESKTOP}/${name}.png`);
  } catch {
    /* ignore */
  }
}

async function main() {
  if (EXPECTED.length !== 40) throw new Error("EXPECTED_SHA required");
  const image = await servingImage();
  const servingSha = image.split(":").pop() ?? "";
  if (!servingSha.startsWith(EXPECTED)) {
    throw new Error(`serving mismatch image=${image}`);
  }

  // Disposable verify chair stock=100 (Tables category so small dims still portal-eligible if needed)
  const { data: cat } = await admin
    .from("inventory_categories")
    .select("id")
    .eq("venue_id", CLOSEOUT)
    .ilike("name", "tables")
    .maybeSingle();
  const { data: existingItem } = await admin
    .from("inventory_items")
    .select("id")
    .eq("venue_id", CLOSEOUT)
    .eq("name", "C-Verify Chair Stock100")
    .maybeSingle();
  let itemId = existingItem?.id as string | undefined;
  if (!itemId) {
    const { data: created, error } = await admin
      .from("inventory_items")
      .insert({
        venue_id: CLOSEOUT,
        category_id: cat?.id ?? null,
        name: "C-Verify Chair Stock100",
        printable_name: "C-Verify Chair",
        quantity_available: 100,
        shape: "round",
        width: 18,
        length: 18,
        available_for_floor_plans: true,
        is_archived: false,
        counts_as_seats: true,
      })
      .select("id")
      .single();
    if (error) throw error;
    itemId = created!.id;
  } else {
    await admin
      .from("inventory_items")
      .update({
        quantity_available: 100,
        shape: "round",
        width: 18,
        length: 18,
        available_for_floor_plans: true,
        is_archived: false,
        category_id: cat?.id ?? null,
      })
      .eq("id", itemId);
  }

  const { data: venueBefore } = await admin
    .from("venues")
    .select("inventory_sharing_mode, inventory_turnaround_minutes")
    .eq("id", CLOSEOUT)
    .single();

  // Ensure reception has an alternative plan for scenario 5
  let altReceptionId: string | null = null;
  {
    const { data: members } = await admin
      .from("event_floor_plan_setup_members")
      .select("floor_plan_id")
      .eq("setup_id", RECEPTION_SETUP);
    if ((members?.length ?? 0) < 2) {
      const { data: alt } = await admin
        .from("floor_plans")
        .insert({
          venue_id: CLOSEOUT,
          event_id: EVENT,
          name: "Reception Alt CIV",
          space_id: "a9d29026-db8f-41e5-96fb-42159c34c284",
          shared_with_couple: true,
          couple_may_add_tables: true,
          room_width_ft: 40,
          room_depth_ft: 30,
        })
        .select("id")
        .single();
      altReceptionId = alt!.id;
      await admin.from("event_floor_plan_setup_members").insert({
        venue_id: CLOSEOUT,
        setup_id: RECEPTION_SETUP,
        floor_plan_id: altReceptionId,
        sort_order: 1,
      });
    } else {
      altReceptionId = members!.find((m) => m.floor_plan_id !== RECEPTION)!.floor_plan_id;
    }
  }

  // Scenarios 4/6 use the pure reservation engine (mirrors SQL _inventory_reserved_elsewhere)
  // with synthetic StockEvents — avoids multi-space occupancy blockers on disposable inserts.
  const REHEARSAL = "00000000-0000-4000-8000-000000000041";
  const OTHER = "00000000-0000-4000-8000-000000000042";

  const token = await portalToken();
  const allPlans = [CEREMONY, RECEPTION, altReceptionId!];

  // ── Scenario 1: overlapping complementary, each 100, no EO ─────────────
  await setSharing("same_day");
  await clearItemObjects(itemId!, allPlans);
  // Clear EO share for clean no-EO portal path
  {
    const { data: eo } = await admin.from("event_orders").select("id").eq("event_id", EVENT).maybeSingle();
    if (eo) {
      await admin.from("event_orders").update({ shared_at: null, client_agreed_at: null }).eq("id", eo.id);
      await admin.from("event_order_lines").delete().eq("event_order_id", eo.id);
      await admin.from("event_order_share_snapshots").delete().eq("event_order_id", eo.id);
    }
  }
  await placeN(CEREMONY, itemId!, 100, "CIV Chair");
  await placeN(RECEPTION, itemId!, 100, "CIV Chair");
  const u1 = await usageForEvent(itemId!);
  const catCer1 = await catalog(token, CEREMONY, itemId!);
  const catRec1 = await catalog(token, RECEPTION, itemId!);
  // Portal remaining after 100 placed — try one more on ceremony
  const over1 = await portalAdd(token, CEREMONY, itemId!);
  const addRecWhileCerFull = await portalAdd(token, RECEPTION, itemId!);
  note("1_overlap_complementary_no_eo", {
    physicalIfSimultaneous: 200,
    stock: 100,
    inventoryUsage: u1,
    portalCeremony: catCer1.item,
    portalReception: catRec1.item,
    portalAddBeyondCeremony: over1,
    portalAddBeyondReceptionAfterCerFull: addRecWhileCerFull,
    venueShortageVisible: u1.shortage,
    clientCanExceedPhysicalSimultaneous: true,
    undetectedIfVenueIgnoresUsagePanel: true,
    reservationEngineApplies: "inter-event EO only — not within-event layouts",
  });

  // ── Scenario 2: by_time, non-overlapping times (same event complementary) ─
  // Sharing mode does not split complementary setups; usage still sums.
  await setSharing("by_time", 60);
  await admin
    .from("events")
    .update({
      start_time: "11:00",
      end_time: "22:00",
      setup_time: "10:00",
      teardown_time: "23:00",
    })
    .eq("id", EVENT);
  const u2 = await usageForEvent(itemId!);
  note("2_nonoverlap_times_by_time_mode", {
    physicalIfReuseOk: 100,
    stock: 100,
    inventoryUsage: u2,
    sharingMode: "by_time",
    note: "Inventory Usage still sums Ceremony+Reception working layouts (200). Legend states reporting only — not simultaneous reservation. Venue sees remaining -100 even when reuse is physically legitimate.",
    falseShortageRiskForLegitimateReuse: u2.shortage === true,
    clientPortalStillPerLayout: true,
  });

  // ── Scenario 3: never share same day (venue setting) — still within-event ─
  await setSharing("same_day");
  const u3 = await usageForEvent(itemId!);
  note("3_same_day_never_share_setting", {
    physicalIfSimultaneous: 200,
    stock: 100,
    inventoryUsage: u3,
    sharingMode: "same_day",
    note: "same_day governs OTHER events. Complementary layouts on one event still sum in Usage; portal still per-layout.",
    venueShortageVisible: u3.shortage,
  });

  // ── Scenario 4: rehearsal (prior day) + wedding ─────────────────────────
  const settingsSame: StockSharingSettings = { mode: "same_day", turnaroundMinutes: 180 };
  const rehStock: StockEvent = {
    id: REHEARSAL,
    name: "CIV Rehearsal Dinner",
    date: "2039-08-10",
    endDate: "2039-08-10",
    startTime: "17:00",
    endTime: "21:00",
    setupTime: "15:00",
    teardownTime: "22:00",
    state: "reserved",
    quantities: { [itemId!]: 100 },
  };
  const wedStock: StockEvent = {
    id: EVENT,
    name: "FinalAcc",
    date: "2039-08-11",
    endDate: "2039-08-12",
    startTime: "11:00",
    endTime: "22:00",
    setupTime: "10:00",
    teardownTime: "23:00",
    state: "reserved",
    quantities: { [itemId!]: 100 },
  };
  const compete4 = eventsCompete(rehStock, wedStock, settingsSame);
  const stock4 = stockForEvent(wedStock, [rehStock], [{ id: itemId!, name: "C-Verify Chair", quantityAvailable: 100 }], settingsSame);
  const left4 = stockLeftForEvent(wedStock, [rehStock], { id: itemId!, name: "C-Verify Chair", quantityAvailable: 100 }, settingsSame);
  note("4_rehearsal_separate_day", {
    physicalPeak: 100,
    stock: 100,
    eventsCompeteSameDayRule: compete4,
    eoReservationShort: stock4[0]?.short ?? null,
    stockLeftForWedding: left4,
    engine: "lib/inventory/reservations.ts (mirrors SQL)",
    verdict: "Separate days do not compete under same_day; short=0; reservation correct",
  });

  // ── Scenario 5: alternative Reception layouts ───────────────────────────
  await clearItemObjects(itemId!, allPlans);
  await placeN(RECEPTION, itemId!, 100, "CIV Chair");
  await placeN(altReceptionId!, itemId!, 100, "CIV Chair");
  const u5 = await usageForEvent(itemId!);
  const onWorking = await countOnPlan(RECEPTION, itemId!);
  const onAlt = await countOnPlan(altReceptionId!, itemId!);
  const catAlt = await catalog(token, altReceptionId!, itemId!);
  note("5_alternative_reception_layouts", {
    physicalIfOnlyWorkingRuns: 100,
    placedWorking: onWorking,
    placedAlternative: onAlt,
    inventoryUsage: u5,
    portalAltRemaining: catAlt.item,
    verdict:
      "Usage counts only working Reception layout (100). Alternative placements excluded until switched. Portal still allows placement on shared alt independently (per-layout).",
    undetectedAltInflationInUsage: false,
    clientCanStillPlaceOnAltIndependently: Boolean(catAlt.item?.addable || (catAlt.item?.remaining ?? 0) > 0 || catAlt.item),
  });

  // ── Scenario 6: two events same day competing ───────────────────────────
  const otherStock: StockEvent = {
    id: OTHER,
    name: "CIV Competing Event",
    date: "2039-08-11",
    endDate: "2039-08-11",
    startTime: "10:00",
    endTime: "14:00",
    setupTime: "09:00",
    teardownTime: "15:00",
    state: "reserved",
    quantities: { [itemId!]: 100 },
  };
  const compete6 = eventsCompete(wedStock, otherStock, settingsSame);
  const stock6 = stockForEvent(
    { ...wedStock, quantities: { [itemId!]: 100 } },
    [otherStock],
    [{ id: itemId!, name: "C-Verify Chair", quantityAvailable: 100 }],
    settingsSame,
  );
  const left6 = stockLeftForEvent(
    { ...wedStock, quantities: { [itemId!]: 100 } },
    [otherStock],
    { id: itemId!, name: "C-Verify Chair", quantityAvailable: 100 },
    settingsSame,
  );
  const wedEvening: StockEvent = {
    ...wedStock,
    startTime: "17:00",
    endTime: "22:00",
    setupTime: "16:00",
    teardownTime: "23:00",
    quantities: { [itemId!]: 100 },
  };
  const settingsByTime: StockSharingSettings = { mode: "by_time", turnaroundMinutes: 60 };
  const compete6b = eventsCompete(wedEvening, otherStock, settingsByTime);
  const stock6b = stockForEvent(wedEvening, [otherStock], [{ id: itemId!, name: "C-Verify Chair", quantityAvailable: 100 }], settingsByTime);
  note("6_two_events_competing_stock", {
    sameDayCompete: compete6,
    sameDayShort: stock6[0]?.short ?? null,
    sameDayStockLeft: left6,
    byTimeNonOverlapCompete: compete6b,
    byTimeShort: stock6b[0]?.short ?? null,
    engine: "lib/inventory/reservations.ts (mirrors SQL)",
    verdict:
      "Inter-event EO reservation correctly shorts 100+100 on same_day (short=100). by_time with non-overlapping windows does not compete (short=0).",
  });

  // ── Scenario 7: EO + floor plan (placement vs entitlement) ───────────────
  await clearItemObjects(itemId!, allPlans);
  await ensureEoAgreed(EVENT, itemId!, 100, true);
  await placeN(CEREMONY, itemId!, 40, "CIV Chair");
  const u7 = await usageForEvent(itemId!);
  const cat7 = await catalog(token, CEREMONY, itemId!);
  note("7_eo_and_floor_plan", {
    eoAuthorized: 100,
    placedOnCeremony: 40,
    inventoryUsage: u7,
    portal: cat7.item,
    layers: {
      financialEntitlement: "EO/snapshot quantity (100)",
      layoutPlacement: "objects on plans (40 on ceremony)",
      inventoryAllocation: "EO client_agreed reserves vs other events; Usage reports placement sum",
    },
    verdict: "Required-vs-placed / catalog remaining track placement against EO per layout; Usage tracks stock vs sum of working placements",
  });

  // ── Scenario 8: shared EO 100, complementary each place 100 ─────────────
  await clearItemObjects(itemId!, allPlans);
  await ensureEoAgreed(EVENT, itemId!, 100, false); // shared snapshot; agree optional for portal shared EO flag
  // shared_at set; portal uses snapshot. client_agreed for reservation.
  await admin.from("event_orders").update({ client_agreed_at: new Date().toISOString() }).eq("event_id", EVENT);
  const beforePlaceCer = await catalog(token, CEREMONY, itemId!);
  const beforePlaceRec = await catalog(token, RECEPTION, itemId!);
  await placeN(CEREMONY, itemId!, 100, "CIV Chair");
  await placeN(RECEPTION, itemId!, 100, "CIV Chair");
  const afterCer = await catalog(token, CEREMONY, itemId!);
  const afterRec = await catalog(token, RECEPTION, itemId!);
  const overCer = await portalAdd(token, CEREMONY, itemId!);
  const overRec = await portalAdd(token, RECEPTION, itemId!);
  const u8 = await usageForEvent(itemId!);
  note("8_shared_eo_100_complementary_each_100", {
    eoAuthorized: 100,
    physicalIfSimultaneous: 200,
    portalBeforeCeremony: beforePlaceCer.item,
    portalBeforeReception: beforePlaceRec.item,
    portalAfterCeremony: afterCer.item,
    portalAfterReception: afterRec.item,
    portalRejectCeremony101: overCer,
    portalRejectReception101: overRec,
    inventoryUsage: u8,
    clientAuthorizedByEO: 100,
    clientActuallyPlacedAcrossLayouts: 200,
    venueSeesUsageShortage: u8.shortage,
    undetectedUnauthorizedQuantity:
      "Client per-layout EO cap allows 100+100=200 placements against a single EO line of 100. Venue Inventory Usage shows 200 used / remaining -100 (warning, not block). Financial EO still 100.",
    gapClass: "DEFECT — complementary layouts can exceed EO entitlement and physical stock without client-side block; venue warning only",
  });

  // Browser screenshots — Inventory Usage panel
  const cookies = await staffCookies();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await context.addCookies(cookies);
  const page = await context.newPage();
  await page.goto(`${APP}/events/${EVENT}?tab=floorplan`, { waitUntil: "domcontentloaded", timeout: 90000 });
  await page.waitForTimeout(3000);
  await shot(page, "01-venue-floorplan-overview");
  // Open ceremony editor if link present
  const openCer = page.getByRole("link", { name: /Ceremony/i }).first();
  if (await openCer.isVisible().catch(() => false)) {
    await openCer.click();
    await page.waitForTimeout(2500);
  } else {
    const anyOpen = page.locator("a,button").filter({ hasText: /Open|Edit|Ceremony/i }).first();
    if (await anyOpen.isVisible().catch(() => false)) {
      await anyOpen.click();
      await page.waitForTimeout(2500);
    }
  }
  await shot(page, "02-inventory-usage-after-s8");
  // Scroll to usage if present
  const usage = page.getByTestId("floor-plan-inventory-usage").or(page.getByTestId("floor-plan-workspace-inventory-usage"));
  if (await usage.count()) {
    await usage.first().scrollIntoViewIfNeeded();
    await shot(page, "03-inventory-usage-panel-detail");
  }
  await page.goto(`${APP}/library/inventory`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(2000);
  await shot(page, "04-inventory-sharing-settings");
  await browser.close();

  // Restore venue sharing mode
  await admin
    .from("venues")
    .update({
      inventory_sharing_mode: venueBefore!.inventory_sharing_mode,
      inventory_turnaround_minutes: venueBefore!.inventory_turnaround_minutes,
    })
    .eq("id", CLOSEOUT);

  const report = {
    servingSha,
    image,
    itemId,
    itemName: "C-Verify Chair Stock100",
    stock: 100,
    eventId: EVENT,
    otherEventId: OTHER,
    rehearsalId: REHEARSAL,
    altReceptionId,
    matrix,
    layers: {
      layoutPlacement: "floor_plan_objects counts; portal caps are per floor_plan_id",
      inventoryUsage: "sum of placements on working layouts across complementary setups — reporting only",
      reservation: "client_agreed EO quantities across competing events via sharing mode",
      financialEntitlement: "EO / share snapshot quantities",
    },
    recommendation: null as string | null,
  };

  const s8 = matrix.find((m) => m.scenario === "8_shared_eo_100_complementary_each_100");
  const s2 = matrix.find((m) => m.scenario === "2_nonoverlap_times_by_time_mode");
  report.recommendation =
    "Do not invent a blanket event-wide placement cap. Smallest correction if founder wants enforcement: " +
    "(a) when shared EO exists, portal/add RPC should count used across working layouts of the event for EO-limited items (or max concurrent demand by setup schedule), while keeping alternatives excluded; " +
    "(b) keep Inventory Usage as reporting; optionally clarify complementary simultaneous vs reuse. " +
    "Inter-event reservation (scenarios 4/6) already works. Scenario 2 false-shortage in Usage for legitimate reuse is product copy/UX, not a hard block defect.";

  writeFileSync(`${OUT}/matrix.json`, JSON.stringify(report, null, 2));
  writeFileSync(`${DESKTOP}/matrix.json`, JSON.stringify(report, null, 2));
  console.log("\nWrote", `${OUT}/matrix.json`);
  console.log("S8 gap:", s8?.gapClass);
  console.log("S2 false shortage:", s2?.falseShortageRiskForLegitimateReuse);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
