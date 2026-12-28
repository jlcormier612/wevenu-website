import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { withLocalDbSchemaLockSync } from "@/lib/test/local-db-schema-lock";

const LOCAL_DB = process.env.HTC_LOCAL_DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const MIGRATIONS = [
  "supabase/migrations/20270503010000_booking_move_and_overnight_turnaround.sql",
  "supabase/migrations/20270503030000_overnight_turnaround_needs_both_times.sql",
].map((file) => readFileSync(file, "utf8")).join("\n");

function psql(sql: string) {
  return spawnSync("psql", [LOCAL_DB, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"], {
    input: sql, encoding: "utf8", timeout: 30_000,
  });
}

describe("overnight turnaround in the database", () => {
  it("needs both facing times before it closes the next day", (t) => {
    if (psql("select 1").status !== 0) {
      t.skip("local Postgres is not running");
      return;
    }
    withLocalDbSchemaLockSync(() => {
      const out = psql(`
        begin;
        ${MIGRATIONS}
        do $$
        declare
          v_owner uuid := gen_random_uuid();
          v_venue uuid := gen_random_uuid();
          v_result jsonb;
        begin
          insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
            raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change,
            email_change_token_new, recovery_token)
          values ('00000000-0000-0000-0000-000000000000', v_owner, 'authenticated', 'authenticated',
            'overnight-' || v_owner || '@example.test', 'x', now(), '{}', '{}', now(), now(), '', '', '', '');
          insert into public.venues (id, owner_user_id, name) values (v_venue, v_owner, 'Overnight Venue');
          insert into public.venue_capacity_rules (venue_id, max_simultaneous_events, min_turnaround_hours) values (v_venue, 1, 12);
          insert into public.venue_spaces (venue_id, name, is_active, sort_order) values (v_venue, 'Hall', true, 0);
          insert into public.events (venue_id, name, event_date, start_time, end_time, status)
            values (v_venue, 'Late', '2027-08-20', '18:00', '22:00', 'confirmed');

          if not public._is_event_date_available(v_venue, '2027-08-21') then
            raise exception 'an inquiry for the next day has no times and must stay available';
          end if;
          if public._is_event_date_available(v_venue, '2027-08-20') then
            raise exception 'the booked day must stay closed';
          end if;
          v_result := public.evaluate_event_availability(v_venue, '2027-08-21');
          if v_result->>'ok' <> 'true' then raise exception 'date-only next day: %', v_result; end if;
          v_result := public.evaluate_event_availability(v_venue, '2027-08-19');
          if v_result->>'ok' <> 'true' then raise exception 'date-only day before: %', v_result; end if;
          v_result := public.evaluate_event_availability(v_venue, '2027-08-21', null, null, '09:00', '11:00');
          if v_result->>'code' is distinct from 'event_turnaround' then raise exception 'both times next day: %', v_result; end if;
          v_result := public.evaluate_event_availability(v_venue, '2027-08-19', null, null, '18:00', '23:00');
          if v_result->>'ok' <> 'true' then raise exception '19 hours before: %', v_result; end if;
          update public.venue_capacity_rules set min_turnaround_hours = 20 where venue_id = v_venue;
          v_result := public.evaluate_event_availability(v_venue, '2027-08-19', null, null, '18:00', '23:00');
          if v_result->>'code' is distinct from 'event_turnaround' then raise exception 'both times day before: %', v_result; end if;

          update public.events set start_time = null, end_time = null where venue_id = v_venue;
          v_result := public.evaluate_event_availability(v_venue, '2027-08-21', null, null, '09:00', '11:00');
          if v_result->>'ok' <> 'true' then raise exception 'untimed booked event: %', v_result; end if;
        end $$;
        rollback;
      `);
      assert.equal(out.status, 0, out.stderr);
    });
  });
});
