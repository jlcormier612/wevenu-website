import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(resolve(path), "utf8");

describe("New Client records a booked client", () => {
  it("New Client copy says a booked client is recorded directly", () => {
    const page = read("app/(app)/clients/new/page.tsx");
    assert.match(page, /Record a booked client directly/);
    assert.doesNotMatch(page, /does not mark them Booked/);
  });

  it("live New Client books through bookClient and requires an event date", () => {
    const service = read("lib/clients/service.ts");
    const core = service.slice(
      service.indexOf("async function createClientCore"),
      service.indexOf("export async function createClient_"),
    );
    assert.match(core, /bookClient\(/);
    assert.match(core, /lifecycleOrigin: "direct"/);
    assert.match(core, /A booked client needs an event date/);
    const create = service.slice(service.indexOf("export async function createClient_"));
    assert.match(create, /Event date is required/);
    const form = read("components/clients/client-form.tsx");
    assert.match(form, /requireEventDate/);
    const edit = read("components/clients/client-edit-form.tsx");
    assert.doesNotMatch(edit, /requireEventDate/);
  });

  it("Clients list keeps unbooked people on Leads", () => {
    const page = read("app/(app)/clients/page.tsx");
    assert.match(page, /People who have not booked stay on Leads/);
    assert.doesNotMatch(page, /Preparing, not Booked yet/);
    assert.doesNotMatch(page, /preparingDirect/);
  });

  it("lead booking workspace still says the relationship is a Lead", () => {
    const page = read("app/(app)/clients/[id]/page.tsx");
    assert.match(page, /This booking workspace is still a Lead/);
  });
});
