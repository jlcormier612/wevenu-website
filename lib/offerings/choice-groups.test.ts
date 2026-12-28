import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  catalogGroupsAvailableToInclude,
  convertibleCategoryCandidates,
  eligibleChildrenNotInGroup,
  groupIdsContainingOffering,
  groupsForParent,
  groupsUnderParents,
  memberOfferingsForGroup,
  orderCatalogListWithChoiceGroups,
  planConvertItemToCategory,
  sanitizeChoiceGroupName,
  type OfferingChoiceGroup,
} from "@/lib/offerings/choice-groups";
import type { OfferingWithCategory } from "@/lib/offerings/types";

const migration = readFileSync(
  join(process.cwd(), "supabase/migrations/20261426000000_offering_choice_groups.sql"),
  "utf8",
);

function offering(
  partial: Partial<OfferingWithCategory> & Pick<OfferingWithCategory, "id" | "name">,
): OfferingWithCategory {
  return {
    venueId: "v1",
    categoryId: null,
    parentOfferingId: partial.parentOfferingId ?? null,
    parentOfferingIds: partial.parentOfferingIds ?? [],
    description: null,
    unit: null,
    defaultUnitPrice: null,
    inventoryItemId: null,
    imageUrl: null,
    isArchived: false,
    sortOrder: 0,
    createdAt: "",
    updatedAt: "",
    categoryName: null,
    ...partial,
  };
}

function group(
  partial: Partial<OfferingChoiceGroup> & Pick<OfferingChoiceGroup, "id" | "name" | "parentOfferingId">,
): OfferingChoiceGroup {
  return {
    venueId: "v1",
    sortOrder: 0,
    createdAt: "",
    updatedAt: "",
    memberOfferingIds: [],
    ...partial,
  };
}

describe("offering choice groups migration", () => {
  it("creates catalog group + membership tables and optional template FK", () => {
    assert.match(migration, /create table if not exists public\.offering_choice_groups/);
    assert.match(migration, /create table if not exists public\.offering_choice_group_members/);
    assert.match(migration, /offering_choice_group_id/);
    assert.match(migration, /validate_offering_choice_group/);
    assert.match(migration, /must belong under the group parent/);
    assert.match(migration, /current_user_venue_id\(\)/);
  });
});

describe("choice group helpers", () => {
  it("lists groups for a parent in sort order", () => {
    const groups = [
      group({ id: "g2", name: "Desserts", parentOfferingId: "p1", sortOrder: 1 }),
      group({ id: "g1", name: "Entrées", parentOfferingId: "p1", sortOrder: 0 }),
      group({ id: "g3", name: "Other", parentOfferingId: "p2", sortOrder: 0 }),
    ];
    assert.deepEqual(
      groupsForParent(groups, "p1").map((g) => g.id),
      ["g1", "g2"],
    );
  });

  it("lists categories under selected majors for item placement", () => {
    const groups = [
      group({ id: "g-e-p", name: "Entrees", parentOfferingId: "plated", memberOfferingIds: ["chicken"] }),
      group({ id: "g-e-b", name: "Entrees", parentOfferingId: "buffet" }),
      group({ id: "g-d", name: "Desserts", parentOfferingId: "plated" }),
      group({ id: "g-x", name: "Other", parentOfferingId: "arch" }),
    ];
    assert.deepEqual(
      groupsUnderParents(groups, ["plated", "buffet"]).map((g) => g.id),
      ["g-d", "g-e-b", "g-e-p"],
    );
    assert.deepEqual(groupIdsContainingOffering(groups, "chicken"), ["g-e-p"]);
  });

  it("surfaces section-named sibling folder items as convertible categories", () => {
    const plated = offering({ id: "plated", name: "Plated Dinner" });
    const entrees = offering({ id: "entrees", name: "Entrees", parentOfferingIds: ["plated"] });
    const chicken = offering({ id: "chicken", name: "Chicken Marsala", parentOfferingIds: ["plated"] });
    const caesar = offering({ id: "caesar", name: "Caesar salad", parentOfferingIds: ["plated"] });
    const already = group({ id: "g1", name: "Entrees", parentOfferingId: "plated" });
    assert.deepEqual(
      convertibleCategoryCandidates(
        [plated, entrees, chicken, caesar],
        [],
        ["plated"],
        "chicken",
      ).map((o) => o.id),
      ["entrees"],
      "dishes are not offered as categories",
    );
    assert.deepEqual(
      convertibleCategoryCandidates([plated, entrees, chicken], [already], ["plated"], "chicken"),
      [],
    );
  });

  it("filters catalog groups already included under a parent option", () => {
    const catalog = [
      group({ id: "g-entree", name: "Entrées", parentOfferingId: "plated" }),
      group({ id: "g-dessert", name: "Desserts", parentOfferingId: "plated" }),
    ];
    const available = catalogGroupsAvailableToInclude(catalog, "plated", "opt-plated", [
      {
        id: "tg1",
        offeringChoiceGroupId: "g-entree",
        dependsOnOptionIds: ["opt-plated"],
      },
    ]);
    assert.deepEqual(
      available.map((g) => g.id),
      ["g-dessert"],
    );
  });

  it("resolves members and eligible children without inventing parents", () => {
    const catalog = [
      offering({
        id: "steak",
        name: "Steak",
        parentOfferingId: "plated",
        parentOfferingIds: ["plated"],
      }),
      offering({
        id: "fish",
        name: "Fish",
        parentOfferingId: "plated",
        parentOfferingIds: ["plated"],
      }),
      offering({
        id: "cake",
        name: "Cake",
        parentOfferingId: "buffet",
        parentOfferingIds: ["buffet"],
      }),
    ];
    const g = group({
      id: "g1",
      name: "Entrées",
      parentOfferingId: "plated",
      memberOfferingIds: ["steak"],
    });
    assert.deepEqual(
      memberOfferingsForGroup(g, catalog).map((o) => o.id),
      ["steak"],
    );
    assert.deepEqual(
      eligibleChildrenNotInGroup(catalog, "plated", g).map((o) => o.id),
      ["fish"],
    );
  });

  it("sanitizes group names", () => {
    assert.equal(sanitizeChoiceGroupName("  Entrées  "), "Entrées");
    assert.equal(sanitizeChoiceGroupName("   "), "");
  });

  it("orders catalog list as major → choice group → members → ungrouped children", () => {
    const catalog = [
      offering({ id: "plated", name: "Plated Dinner" }),
      offering({
        id: "chicken",
        name: "Chicken Marsala",
        parentOfferingId: "plated",
        parentOfferingIds: ["plated"],
      }),
      offering({
        id: "veg",
        name: "Vegetarian entrée",
        parentOfferingId: "plated",
        parentOfferingIds: ["plated"],
      }),
      offering({
        id: "cake",
        name: "Cheesecake",
        parentOfferingId: "plated",
        parentOfferingIds: ["plated"],
      }),
    ];
    const groups = [
      group({
        id: "g-entree",
        name: "Entrées",
        parentOfferingId: "plated",
        sortOrder: 0,
        memberOfferingIds: ["chicken", "veg"],
      }),
      group({
        id: "g-dessert",
        name: "Desserts",
        parentOfferingId: "plated",
        sortOrder: 1,
        memberOfferingIds: ["cake"],
      }),
    ];
    const rows = orderCatalogListWithChoiceGroups(catalog, groups);
    assert.deepEqual(
      rows.map((r) =>
        r.kind === "choice-group"
          ? `group:${r.group.name}`
          : `offering:${r.offering.name}:${r.nestUnderGroupId ?? "none"}`,
      ),
      [
        "offering:Plated Dinner:none",
        "group:Entrées",
        "offering:Chicken Marsala:g-entree",
        "offering:Vegetarian entrée:g-entree",
        "group:Desserts",
        "offering:Cheesecake:g-dessert",
      ],
    );
  });

  it("keeps ungrouped legacy children visible under the major", () => {
    const catalog = [
      offering({ id: "plated", name: "Plated Dinner" }),
      offering({
        id: "chicken",
        name: "Chicken Marsala",
        parentOfferingId: "plated",
        parentOfferingIds: ["plated"],
      }),
      offering({
        id: "legacy",
        name: "Legacy side",
        parentOfferingId: "plated",
        parentOfferingIds: ["plated"],
      }),
    ];
    const groups = [
      group({
        id: "g-entree",
        name: "Entrées",
        parentOfferingId: "plated",
        memberOfferingIds: ["chicken"],
      }),
    ];
    const rows = orderCatalogListWithChoiceGroups(catalog, groups);
    const legacy = rows.find(
      (r) => r.kind === "offering" && r.offering.id === "legacy",
    );
    assert.ok(legacy && legacy.kind === "offering");
    assert.equal(legacy.nestUnderParentId, "plated");
    assert.equal(legacy.nestUnderGroupId, null);
  });
});

describe("builder catalog include path", () => {
  it("package panel selects catalog groups instead of inventing names", () => {
    const panel = readFileSync(
      join(process.cwd(), "components/event-order-templates/package-choices-panel.tsx"),
      "utf8",
    );
    assert.match(panel, /includeCatalogChoiceGroupAction/);
    assert.match(panel, /Add an option group from Offerings/);
    assert.doesNotMatch(panel, /New selection group name/);
    assert.doesNotMatch(panel, /eo-new-child-group-name-/);
  });

  it("offerings library exposes choice group editor and list hierarchy for parents", () => {
    const lib = readFileSync(
      join(process.cwd(), "components/offerings/offerings-library-section.tsx"),
      "utf8",
    );
    assert.match(lib, /OfferingChoiceGroupsEditor/);
    assert.match(lib, /orderCatalogListWithChoiceGroups/);
    assert.match(lib, /offering-manage-groups-/);
    assert.match(lib, /offering-choice-group-row-/);
  });
});

describe("Offerings three-level catalog (Major → Category → items)", () => {
  const plated = offering({ id: "plated", name: "Plated Dinner" });
  const buffet = offering({ id: "buffet", name: "Buffet Style Dinner" });
  const entreesItem = offering({ id: "entrees", name: "Entrees", parentOfferingIds: ["plated", "buffet"] });
  const chicken = offering({ id: "chicken", name: "Chicken", parentOfferingIds: ["plated"] });
  const beef = offering({ id: "beef", name: "Beef", parentOfferingIds: ["plated", "buffet"] });
  const ziti = offering({ id: "ziti", name: "Baked Ziti", parentOfferingIds: ["buffet"] });
  const archived = offering({ id: "old", name: "Old fish", parentOfferingIds: ["plated"], isArchived: true });
  const catalog = [plated, buffet, entreesItem, chicken, beef, ziti, archived];

  it("plans a legacy 'Entrees' item into a category under each of its majors with sibling candidates", () => {
    const plan = planConvertItemToCategory(entreesItem, catalog, []);
    assert.deepEqual(plan.map((t) => t.parentOfferingId), ["plated", "buffet"]);
    assert.deepEqual(plan[0]!.candidateMemberIds, ["chicken", "beef"]);
    assert.deepEqual(plan[1]!.candidateMemberIds, ["beef", "ziti"]);
    assert.ok(plan.every((t) => t.existingGroupId === null));
    assert.ok(!plan.flatMap((t) => t.candidateMemberIds).includes("entrees"), "never puts itself in");
    assert.ok(!plan.flatMap((t) => t.candidateMemberIds).includes("old"), "skips archived");
  });

  it("reuses an existing same-named category instead of duplicating it", () => {
    const existing = group({ id: "g1", name: "entrees", parentOfferingId: "plated", memberOfferingIds: ["chicken"] });
    const plan = planConvertItemToCategory(entreesItem, catalog, [existing]);
    assert.equal(plan[0]!.existingGroupId, "g1");
    assert.deepEqual(plan[0]!.alreadyMemberIds, ["chicken"]);
    assert.equal(plan[1]!.existingGroupId, null);
  });

  it("catalog list renders Major → Category → item rows", () => {
    const g = group({ id: "g1", name: "Entrées", parentOfferingId: "plated", memberOfferingIds: ["chicken", "beef"] });
    const rows = orderCatalogListWithChoiceGroups([plated, chicken, beef], [g]);
    assert.deepEqual(
      rows.map((r) => (r.kind === "choice-group" ? `cat:${r.group.name}` : `${r.offering.name}@${r.nestUnderGroupId ?? "-"}`)),
      ["Plated Dinner@-", "cat:Entrées", "Chicken@g1", "Beef@g1"],
    );
  });

  it("Offerings list exposes Option group rows with + Add option group / + Add option / Make this an option group", () => {
    const lib = readFileSync(join(process.cwd(), "components/offerings/offerings-library-section.tsx"), "utf8");
    assert.match(lib, /<Badge className="htc-badge-active">Option group<\/Badge>/);
    assert.doesNotMatch(lib, /<Badge className="htc-badge-active">Category<\/Badge>/);
    assert.doesNotMatch(lib, /<Badge variant="outline">Choice group<\/Badge>/);
    assert.match(lib, /\+ Add option group/);
    assert.doesNotMatch(lib, /\+ Add category/);
    assert.match(lib, /offering-category-add-item-/);
    assert.match(lib, /\+ Add option/);
    assert.match(lib, /Make this an option group/);
    assert.match(lib, /addOfferingChoiceGroupMemberAction/);
    assert.match(lib, /offering-convert-category-/);
    assert.match(lib, /looksLikeCategoryLabel\(o\.name\)/);
    assert.match(lib, /planConvertItemToCategory/);
    assert.match(lib, /setOfferingArchivedAction\(item\.id, true\)/);
  });

  it("Edit/create item form can place Chicken under Entrees (category under major)", () => {
    const lib = readFileSync(join(process.cwd(), "components/offerings/offerings-library-section.tsx"), "utf8");
    assert.match(lib, /Option group within the parent \(optional\)/);
    assert.doesNotMatch(lib, /List under category/);
    assert.match(lib, /offering-list-under-categories/);
    assert.match(lib, /groupsUnderParents/);
    assert.match(lib, /convertibleCategoryCandidates/);
    assert.match(lib, /removeOfferingChoiceGroupMemberAction/);
    assert.match(lib, /showAllMajors/);
  });
});

describe("option group terminology", () => {
  const editor = readFileSync(
    join(process.cwd(), "components/offerings/offering-choice-groups-editor.tsx"),
    "utf8",
  );
  const library = readFileSync(
    join(process.cwd(), "components/offerings/offerings-library-section.tsx"),
    "utf8",
  );
  const panel = readFileSync(
    join(process.cwd(), "components/event-order-templates/package-choices-panel.tsx"),
    "utf8",
  );
  const service = readFileSync(
    join(process.cwd(), "lib/offerings/choice-groups-service.ts"),
    "utf8",
  );
  const editorLevel = readFileSync(
    join(process.cwd(), "lib/event-order-templates/editor-presentation.ts"),
    "utf8",
  );

  it("uses Option groups in the offering editor, manager, and Event Order builder", () => {
    assert.match(editor, /Option groups organize the choices under/);
    assert.match(editor, /No option groups yet/);
    assert.match(editor, /placeholder="Option group name"/);
    assert.match(editor, /Enter an option group name/);
    assert.match(library, /Option groups\{managingGroupsFor/);
    assert.match(library, /`Option group under \$\{parentName\} · /);
    assert.match(library, /No option groups under the selected parents yet/);
    assert.match(panel, /Enter an option group name/);
    assert.match(panel, /The couple picks between these top choices/);
    assert.match(panel, /Add an option group, then set how many choices the couple picks/);
    assert.match(panel, /placeholder="Option group name"/);
    assert.match(panel, /Add an option group from Offerings/);
    assert.match(panel, /Or create a new option group/);
    assert.match(service, /An option group with that name already exists under this offering/);
    assert.match(editor, /No items in this option group yet/);
    assert.doesNotMatch(editor, /in this category/);
    assert.match(
      editorLevel,
      /Configure the option groups available when \$\{input\.offeringName\} is selected/,
    );
    assert.doesNotMatch(editorLevel, /Configure the categories available/);
  });

  it("keeps the catalog Category field and drops catering examples from shared guidance", () => {
    assert.match(library, /<Label className="text-xs">Category<\/Label>/);
    assert.match(library, /\+ Create a category/);
    for (const source of [editor, library, panel]) {
      assert.doesNotMatch(source, /Entrées|Entrees|Chicken, Beef, Fish|this dish/);
      assert.doesNotMatch(source, /Plated Dinner or Buffet/);
      assert.doesNotMatch(source, /e\.g\. Grilled chicken|e\.g\. Champagne toast|e\.g\. Plated dinner/);
    }
  });
});
