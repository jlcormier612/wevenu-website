/**
 * Scan 3 leftovers: booking must stamp the event onto commercial records,
 * move the lead onto the Booked pipeline column, and the portal preview
 * must not repeat the couple name.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolve } from "node:path";

const read = (path: string) => readFileSync(resolve(path), "utf8");

describe("Scan 3 booking linkage and preview heading", () => {
  it("portal preview heading uses the shared name helper", () => {
    const preview = read("components/events/client-portal-preview.tsx");
    assert.match(preview, /portalPreviewHeading\(data\.coupleName, data\.eventName\)/);
    assert.doesNotMatch(preview, /\{data\.coupleName\} · \{data\.eventName\}/);
  });

  it("bookClient attaches commercial records and places the lead on Booked", () => {
    const book = read("lib/booking-journey/book-client.ts");
    assert.match(book, /attachBookedCommercialRecords/);
    assert.match(book, /placeBookedLeadOnBookedColumn/);
    assert.match(book, /resolveBookedPipelineStageId/);
    const attach = read("lib/booking-journey/attach-booked-records.ts");
    assert.match(attach, /from\("invoices"\)/);
    assert.match(attach, /from\("contracts"\)/);
    assert.match(attach, /from\("payment_schedules"\)/);
    assert.match(attach, /from\("documents"\)/);
    assert.match(attach, /event_id: eventId/);
    assert.match(attach, /canonical_stage", "booked"/);
  });

  it("book_relationship stamps commercial records and the Booked pipeline column", () => {
    const sql = read("supabase/migrations/20270505020000_book_relationship_attach_commercial_records.sql");
    const start = sql.indexOf("create or replace function public.book_relationship");
    const end = sql.indexOf("$$;", start);
    const fn = sql.slice(start, end);
    assert.match(fn, /update public\.invoices/);
    assert.match(fn, /update public\.contracts/);
    assert.match(fn, /update public\.payment_schedules/);
    assert.match(fn, /update public\.documents/);
    assert.match(fn, /canonical_stage = 'booked'/);
    assert.match(fn, /pipeline_stage_id = coalesce\(v_booked_stage, pipeline_stage_id\)/);
    assert.match(sql, /l\.sales_stage = 'booked'/);
    assert.doesNotMatch(
      sql,
      /left join public\.pipeline_stages current_stage\s+on current_stage\.id = l\.pipeline_stage_id/s,
    );
    assert.match(sql, /not exists \(\s*select 1\s*from public\.pipeline_stages current_stage/s);
  });
});
