import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import ExcelJS from "exceljs";

import { roleHasPermission } from "../../workspace/lib/program4/permissions.ts";
import { parseProspectTable } from "../../workspace/lib/relationships/parse-prospect-file.ts";
import {
  commitProspectImport,
  emailsCompatible,
  parseProspectCsv,
  previewProspectRows,
  suggestProspectMapping,
  type ExistingProspect,
} from "./prospect-import.ts";
import { findOrCreateRelationship } from "./service.ts";
import { loadLiveStore, withLiveStore } from "./store.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const prevStore = process.env.HTC_CRM_STORE;
const prevPath = process.env.RELATIONSHIPS_DATA_PATH;
const dataDir = mkdtempSync(path.join(tmpdir(), "htc-prospect-import-"));

before(() => {
  process.env.HTC_CRM_STORE = "file";
  process.env.RELATIONSHIPS_DATA_PATH = dataDir;
});

after(() => {
  if (prevStore === undefined) delete process.env.HTC_CRM_STORE;
  else process.env.HTC_CRM_STORE = prevStore;
  if (prevPath === undefined) delete process.env.RELATIONSHIPS_DATA_PATH;
  else process.env.RELATIONSHIPS_DATA_PATH = prevPath;
  rmSync(dataDir, { recursive: true, force: true });
});

function existing(partial: Partial<ExistingProspect> & Pick<ExistingProspect, "id" | "venueName">): ExistingProspect {
  return {
    email: "",
    firstName: "",
    lastName: "",
    phone: "",
    city: "",
    state: "",
    status: "inquiry",
    salesStage: "inquiry",
    ...partial,
  };
}

describe("prospect CSV parsing", () => {
  it("keeps quoted commas, escaped quotes, and multiline cells", () => {
    const parsed = parseProspectCsv(
      'Venue Name,Contact,Notes\n"Oak, Barn","Jane ""JJ"" Doe","line1\nline2"\n',
    );
    assert.deepEqual(parsed.headers, ["Venue Name", "Contact", "Notes"]);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0]?.["Venue Name"], "Oak, Barn");
    assert.equal(parsed.rows[0]?.Contact, 'Jane "JJ" Doe');
    assert.equal(parsed.rows[0]?.Notes, "line1\nline2");
  });
});

describe("prospect XLSX parsing", () => {
  it("reads the first worksheet headings and rows", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Prospects");
    sheet.addRow(["Venue Name", "Email"]);
    sheet.addRow(["Maple Test Barn", "maple@example.test"]);
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    const table = await parseProspectTable("prospects.xlsx", bytes);
    assert.deepEqual(table.headers, ["Venue Name", "Email"]);
    assert.equal(table.rows[0]?.["Venue Name"], "Maple Test Barn");
    assert.equal(table.rows[0]?.Email, "maple@example.test");
  });
});

describe("column recognition", () => {
  it("recognizes common headings and accepts a manual mapping", () => {
    const headers = [
      "Venue Name",
      "Email Address",
      "First Name",
      "Last Name",
      "Phone",
      "Website",
      "City",
      "State",
      "Referral Source",
      "Notes",
    ];
    const suggested = suggestProspectMapping(headers);
    assert.equal(suggested.venueName, "Venue Name");
    assert.equal(suggested.email, "Email Address");
    assert.equal(suggested.firstName, "First Name");
    assert.equal(suggested.source, "Referral Source");

    const preview = previewProspectRows({
      headers: ["Business", "Person", "Mail"],
      rows: [{ Business: "Lantern Test Hall", Person: "Rio Lantern", Mail: "rio@lantern.test" }],
      mapping: { venueName: "Business", contactName: "Person", email: "Mail" },
    });
    assert.equal(preview.rows[0]?.values.venueName, "Lantern Test Hall");
    assert.equal(preview.rows[0]?.values.firstName, "Rio");
    assert.equal(preview.rows[0]?.values.lastName, "Lantern");
    assert.equal(preview.rows[0]?.values.email, "rio@lantern.test");
    assert.equal(preview.rows[0]?.kind, "new");
  });
});

describe("prospect identity preview", () => {
  it("rejects a missing venue name and allows a missing email", () => {
    const preview = previewProspectRows({
      headers: ["Venue", "Email"],
      rows: [
        { Venue: "", Email: "nobody@example.test" },
        { Venue: "Email Optional Hall", Email: "" },
      ],
    });
    assert.equal(preview.rows[0]?.kind, "invalid");
    assert.match(preview.rows[0]?.issues.join(" ") ?? "", /Venue name is required/);
    assert.equal(preview.rows[1]?.kind, "new");
    assert.equal(preview.rows[1]?.values.email, "");
    assert.equal(preview.rows[1]?.defaultDecision, "import");
  });

  it("flags exact email-and-venue matches and does not treat another venue as the same record", () => {
    const preview = previewProspectRows({
      headers: ["Venue Name", "Email"],
      rows: [
        { "Venue Name": "North Pier Hall", Email: "Ada@NorthPier.test" },
        { "Venue Name": "South Pier Hall", Email: "ada@northpier.test" },
      ],
      existing: [
        existing({
          id: "rel_north",
          venueName: "North Pier Hall!",
          email: "ada@northpier.test",
          firstName: "Ada",
          lastName: "North",
          phone: "555-0100",
          city: "Lancaster",
          state: "PA",
          status: "subscribed",
          salesStage: "closed_won",
        }),
      ],
    });
    assert.equal(preview.rows[0]?.kind, "exact");
    assert.equal(preview.rows[0]?.defaultDecision, "skip");
    assert.equal(preview.rows[0]?.decisionLocked, true);
    assert.equal(preview.rows[0]?.matches[0]?.email, "ada@northpier.test");
    assert.equal(preview.rows[0]?.matches[0]?.contactName, "Ada North");
    assert.equal(preview.rows[1]?.kind, "potential");
    assert.equal(preview.rows[1]?.matches[0]?.reason, "same_email_different_venue");
    assert.equal(emailsCompatible("ada@northpier.test", "other@northpier.test"), false);
    assert.equal(emailsCompatible("", "ada@northpier.test"), true);
  });

  it("flags the same venue with a different or missing email for review", () => {
    const preview = previewProspectRows({
      headers: ["Venue", "Email"],
      rows: [
        { Venue: "Harbor Test House", Email: "new@harbor.test" },
        { Venue: "Harbor Test House", Email: "" },
      ],
      existing: [
        existing({
          id: "rel_harbor",
          venueName: "Harbor Test House",
          email: "old@harbor.test",
          firstName: "Olive",
          city: "York",
          state: "PA",
        }),
      ],
    });
    assert.equal(preview.rows[0]?.kind, "potential");
    assert.equal(preview.rows[0]?.matches[0]?.reason, "same_venue");
    assert.equal(preview.rows[0]?.matches[0]?.emailsCompatible, false);
    assert.equal(preview.rows[1]?.kind, "potential");
    assert.equal(preview.rows[1]?.matches.some((match) => match.reason === "same_venue"), true);
    assert.equal(preview.rows[1]?.defaultDecision, "skip");
    assert.equal(preview.rows[1]?.allowedDecisions.includes("import_separate"), true);
  });

  it("detects duplicate rows inside the upload", () => {
    const preview = previewProspectRows({
      headers: ["Venue", "Email", "Contact"],
      rows: [
        { Venue: "Repeat Hall", Email: "repeat@hall.test", Contact: "Ren Repeat" },
        { Venue: "Repeat Hall", Email: "repeat@hall.test", Contact: "Ren Repeat" },
        { Venue: "Repeat Hall", Email: "", Contact: "" },
        { Venue: "Repeat Hall", Email: "", Contact: "" },
      ],
    });
    assert.equal(preview.rows[0]?.kind, "new");
    assert.equal(preview.rows[1]?.kind, "exact");
    assert.equal(preview.rows[1]?.matches[0]?.reason, "duplicate_in_file");
    assert.equal(preview.rows[1]?.matches[0]?.fileIndex, 0);
    assert.equal(preview.rows[2]?.kind, "potential");
    assert.equal(preview.rows[3]?.kind, "exact");
    assert.equal(preview.rows[3]?.matches.some((match) => match.reason === "duplicate_in_file"), true);
  });
});

describe("prospect import commit", () => {
  it("creates inquiry records, skips exact matches, and leaves existing data alone", async () => {
    const seeded = await findOrCreateRelationship({
      email: "ada@northpier.test",
      venueName: "North Pier Hall",
      firstName: "Ada",
      lastName: "North",
      phone: "555-0100",
      city: "Lancaster",
      state: "PA",
    });
    await withLiveStore((store) => {
      const row = store.relationships.find((candidate) => candidate.id === seeded.relationship.id);
      if (!row) throw new Error("missing seed");
      row.status = "subscribed";
      row.salesStage = "closed_won";
      row.foundingMember = true;
      row.planId = "celebrate";
      row.planName = "Celebrate";
      row.notes = "Keep this note";
      row.referralSource = "Founder intro";
      row.currentStageLabel = "Subscribed";
    });
    const before = (await loadLiveStore()).relationships.find(
      (row) => row.id === seeded.relationship.id,
    );
    const beforeJson = JSON.stringify(before);

    const first = await commitProspectImport({
      actorId: "tm_sales",
      rows: [
        {
          venueName: "North Pier Hall",
          email: "ADA@northpier.test",
          phone: "555-9999",
          notes: "do not overwrite",
          decision: "import",
        },
        {
          venueName: "Email Optional Hall",
          contactName: "Pat Optional",
          source: "Trade show",
          notes: "Called the office.",
          decision: "import",
        },
        {
          venueName: "",
          email: "skip@example.test",
          decision: "import",
        },
        {
          venueName: "South Pier Hall",
          email: "ada@northpier.test",
          contactName: "Ada South",
          decision: "skip",
        },
      ],
    });

    assert.equal(first.imported, 1);
    assert.equal(first.skippedExact, 1);
    assert.equal(first.invalid, 1);
    assert.equal(first.created[0]?.venueName, "Email Optional Hall");

    const store = await loadLiveStore();
    const preserved = store.relationships.find((row) => row.id === seeded.relationship.id);
    assert.equal(JSON.stringify(preserved), beforeJson);
    assert.equal(preserved?.notes, "Keep this note");
    assert.equal(preserved?.foundingMember, true);
    assert.equal(preserved?.planId, "celebrate");
    assert.equal(preserved?.status, "subscribed");
    assert.equal(preserved?.owner.phone, "555-0100");

    const created = store.relationships.find((row) => row.venue.name === "Email Optional Hall");
    assert.equal(created?.status, "inquiry");
    assert.equal(created?.salesStage, "inquiry");
    assert.equal(created?.owner.email, "");
    assert.equal(created?.owner.firstName, "Pat");
    assert.equal(created?.owner.lastName, "Optional");
    assert.equal(created?.referralSource, "Trade show");
    assert.equal(created?.notes, "Called the office.");
    assert.equal(created?.foundingMember, false);
    assert.equal(
      store.timelineEvents.some(
        (event) => event.relationshipId === created?.id && event.type === "inquiry_received",
      ),
      true,
    );
    assert.equal(store.communications.length, 0);
    assert.equal(store.notifications.length, 0);
    assert.equal(store.tasks.length, 0);
    assert.equal(
      store.relationships.some((row) => row.venue.name === "South Pier Hall"),
      false,
    );

    const again = await commitProspectImport({
      rows: [
        {
          venueName: "Email Optional Hall",
          contactName: "Pat Optional",
          source: "Trade show",
          notes: "Called the office.",
          decision: "import",
        },
      ],
    });
    assert.equal(again.imported, 0);
    assert.equal(again.skippedExact, 1);
    const afterRepeat = await loadLiveStore();
    assert.equal(
      afterRepeat.relationships.filter((row) => row.venue.name === "Email Optional Hall").length,
      1,
    );
  });

  it("imports a possible match only when asked, and a second click does not duplicate it", async () => {
    const separate = await commitProspectImport({
      rows: [
        {
          venueName: "North Pier Hall",
          email: "other@northpier.test",
          contactName: "Bea Other",
          decision: "import_separate",
        },
      ],
    });
    assert.equal(separate.imported, 1);
    const repeat = await commitProspectImport({
      rows: [
        {
          venueName: "North Pier Hall",
          email: "other@northpier.test",
          contactName: "Bea Other",
          decision: "import_separate",
        },
      ],
    });
    assert.equal(repeat.imported, 0);
    assert.equal(repeat.skippedExact, 1);
    const quiet = await commitProspectImport({
      rows: [
        {
          venueName: "North Pier Hall",
          email: "third@northpier.test",
          decision: "import",
        },
      ],
    });
    assert.equal(quiet.imported, 0);
    const store = await loadLiveStore();
    assert.equal(store.communications.length, 0);
    assert.equal(store.notifications.length, 0);
    assert.equal(store.tasks.length, 0);
    const original = store.relationships.find((row) => row.owner.email === "ada@northpier.test");
    assert.equal(original?.notes, "Keep this note");
    assert.equal(original?.status, "subscribed");
  });
});

describe("prospect import permission and outreach boundary", () => {
  it("allows owner, admin, and sales, and refuses everyone else", () => {
    assert.equal(roleHasPermission("owner", "edit_relationships"), true);
    assert.equal(roleHasPermission("administrator", "edit_relationships"), true);
    assert.equal(roleHasPermission("sales", "edit_relationships"), true);
    assert.equal(roleHasPermission("customer_success", "edit_relationships"), true);
    assert.equal(roleHasPermission("viewer", "edit_relationships"), false);
    assert.equal(roleHasPermission("finance", "edit_relationships"), false);
    assert.equal(roleHasPermission("marketing", "edit_relationships"), false);
    const access = readFileSync(
      path.join(root, "workspace/lib/relationships/prospect-import-access.ts"),
      "utf8",
    );
    assert.match(access, /edit_relationships/);
    const route = readFileSync(
      path.join(root, "workspace/app/api/relationships/import/route.ts"),
      "utf8",
    );
    assert.match(route, /requireWorkspaceStaff/);
    assert.match(route, /getSessionMember/);
    assert.match(route, /edit_relationships/);
    assert.doesNotMatch(route, /enrollSequence|sendRelationshipEmail|ingestManualRelationship/);
    const importer = readFileSync(
      path.join(root, "shared/relationships/prospect-import.ts"),
      "utf8",
    );
    assert.doesNotMatch(importer, /enrollSequence|sendRelationshipEmail|notifications\.push|communications\.push/);
  });
});
