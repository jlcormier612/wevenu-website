import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  customQuestionsVisibleForMode,
  isScheduleTourRedundantCustomQuestion,
} from "@/lib/inquiry-form/question-visibility";
import type { InquiryFormQuestion } from "@/lib/inquiry-form/types";

function q(id: string, questionText: string): InquiryFormQuestion {
  return {
    id,
    questionText,
    questionType: "long_answer",
    required: false,
    options: [],
    sortOrder: 0,
  };
}

describe("schedule-tour custom question visibility", () => {
  it("marks tour availability / best-times free text as redundant on schedule tour", () => {
    assert.equal(
      isScheduleTourRedundantCustomQuestion(
        "What are some of the best times that work for you? (Tour availability)",
      ),
      true,
    );
    assert.equal(isScheduleTourRedundantCustomQuestion("How did you hear about us?"), false);
  });

  it("hides redundant questions only in schedule_tour mode", () => {
    const questions = [
      q("1", "Venue Journey"),
      q("2", "What are some of the best times that work for you? (Tour availability)"),
      q("3", "Anything else you want us to know?"),
    ];
    assert.deepEqual(
      customQuestionsVisibleForMode(questions, "request_information").map((x) => x.id),
      ["1", "2", "3"],
    );
    assert.deepEqual(
      customQuestionsVisibleForMode(questions, "schedule_tour").map((x) => x.id),
      ["1", "3"],
    );
    assert.deepEqual(
      customQuestionsVisibleForMode(questions, null).map((x) => x.id),
      ["1", "2", "3"],
    );
  });
});
