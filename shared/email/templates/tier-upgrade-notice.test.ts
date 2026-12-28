import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EMAIL_TEMPLATE_IDS } from "../types";
import { getEmailTemplate, renderEmailTemplate } from "./registry";

/** The same fields buildTierUpgradeNoticeDraft sends. */
const vars = {
  venue_name: "Cedar Hall",
  current_plan_name: "Gather",
  new_plan_name: "Celebrate",
  effective_date: "March 1, 2027",
  current_amount: "$149",
  new_amount: "$249",
  discount_label: "Your Founding Member 10% lifetime discount continues.",
  peak_count: "30",
  peak_year: "2026",
  contact_email: "jennifer@hellotocheers.com",
};

describe("plan upgrade notice email", () => {
  it("renders the plan, amounts, date and no-immediate-charge promise", () => {
    const { subject, text, html } = renderEmailTemplate("tier_upgrade_notice", vars);
    assert.equal(subject, "Your Hello to Cheers plan is growing with you");
    assert.match(text, /booking volume for our Celebrate plan \(30 qualifying celebrations in 2026\)/);
    assert.match(text, /move from Gather to Celebrate at your next eligible renewal on March 1, 2027/);
    assert.match(text, /Current recurring subscription: \$149\/month\. New recurring subscription: \$249\/month\./);
    assert.match(text, /Founding Member 10% lifetime discount continues/);
    assert.match(text, /There is no immediate charge/);
    assert.match(html, /Celebrate/);
  });

  it("greets a person when known and never the venue", () => {
    assert.match(renderEmailTemplate("tier_upgrade_notice", vars).text, /^Hello,/);
    assert.match(
      renderEmailTemplate("tier_upgrade_notice", { ...vars, billing_full_name: "Sam Rivera" }).text,
      /^Hi Sam,/,
    );
  });

  it("every email the app can ask for exists", () => {
    for (const id of EMAIL_TEMPLATE_IDS) assert.equal(getEmailTemplate(id).id, id);
  });
});
