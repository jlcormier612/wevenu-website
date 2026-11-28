import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { faqsSectionComplete, faqsSectionStatus } from "@/lib/guide/venue-guide-data";

describe("faqsSectionStatus", () => {
  it("treats untouched starter FAQ rows as review needed, not complete", () => {
    const data = {
      faqs: [{ question: "Q", answer: "A", source_master_key: "FAQ-01", published: false }],
      faqsReviewedAt: null,
    };
    assert.equal(faqsSectionStatus(data), "review_needed");
    assert.equal(faqsSectionComplete(data), false);
  });

  it("requires an explicit review stamp for Complete, even with unpublished FAQs", () => {
    const data = {
      faqs: [{ question: "Q", answer: "A", published: false }],
      faqsReviewedAt: "2026-11-28T00:00:00.000Z",
    };
    assert.equal(faqsSectionStatus(data), "complete");
    assert.equal(faqsSectionComplete(data), true);
  });

  it("is empty when there are no FAQ rows", () => {
    assert.equal(faqsSectionStatus({ faqs: [], faqsReviewedAt: null }), "empty");
    assert.equal(faqsSectionComplete({ faqs: [], faqsReviewedAt: "2026-11-28T00:00:00.000Z" }), false);
  });
});
