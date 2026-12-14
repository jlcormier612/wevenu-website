"use server";

import { revalidatePath } from "next/cache";

import {
  disconnectGoogleCalendar,
  listGoogleCalendarsForPicker,
  repairGoogleCalendarSync,
  selectGoogleCalendar,
} from "@/lib/google-calendar/service";
import type { GoogleCalendarActionResult, GoogleCalendarListEntry } from "@/lib/google-calendar/types";

export async function listGoogleCalendarsAction(): Promise<
  { ok: true; calendars: GoogleCalendarListEntry[] } | { ok: false; message: string }
> {
  return listGoogleCalendarsForPicker();
}

export async function selectGoogleCalendarAction(
  calendarId: string,
): Promise<GoogleCalendarActionResult> {
  const result = await selectGoogleCalendar({ calendarId });
  if (result.ok) revalidatePath("/settings/integrations");
  return result;
}

export async function disconnectGoogleCalendarAction(
  removeGoogleEvents = true,
): Promise<GoogleCalendarActionResult> {
  const result = await disconnectGoogleCalendar({ removeGoogleEvents });
  if (result.ok) revalidatePath("/settings/integrations");
  return result;
}

export async function repairGoogleCalendarSyncAction(): Promise<GoogleCalendarActionResult> {
  const result = await repairGoogleCalendarSync();
  if (result.ok) revalidatePath("/settings/integrations");
  return result;
}
