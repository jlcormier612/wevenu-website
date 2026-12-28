/**
 * What the import helpers do with a real AI answer. They only call the AI when
 * the signed-in venue has Luv on, so that check is stood in for here.
 */
import assert from "node:assert/strict";
import { afterEach, before, describe, it, mock } from "node:test";

import { OPENAI_CHAT_COMPLETIONS_URL, OPENAI_MODEL_DEFAULT } from "../../lib/ai/openai";

const originalKey = process.env.OPENAI_API_KEY;

let proposeStructuredRows: typeof import("../../lib/luv/import-assist").proposeStructuredRows;
let proposeFieldMapping: typeof import("../../lib/luv/import-assist").proposeFieldMapping;
let proposePlaybookDraft: typeof import("../../lib/luv/playbook-import").proposePlaybookDraft;
let proposeTimelineDraft: typeof import("../../lib/luv/timeline-import").proposeTimelineDraft;
let proposeMessageTemplate: typeof import("../../lib/luv/message-template-import").proposeMessageTemplate;

before(async () => {
  mock.module(new URL("../../lib/luv/settings.ts", import.meta.url).href, {
    namedExports: { isLuvMasterEnabledForCurrentVenue: async () => true },
  });
  ({ proposeStructuredRows, proposeFieldMapping } = await import("../../lib/luv/import-assist"));
  ({ proposePlaybookDraft } = await import("../../lib/luv/playbook-import"));
  ({ proposeTimelineDraft } = await import("../../lib/luv/timeline-import"));
  ({ proposeMessageTemplate } = await import("../../lib/luv/message-template-import"));
});

afterEach(() => {
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalKey;
});

function mockOpenAiContent(content: string) {
  process.env.OPENAI_API_KEY = "sk-test";
  mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.equal(String(input), OPENAI_CHAT_COMPLETIONS_URL);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, OPENAI_MODEL_DEFAULT);
    assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer sk-test");
    return new Response(JSON.stringify({
      choices: [{ message: { content } }],
    }), { status: 200 });
  });
}

describe("import helpers with an AI answer", () => {
  it("parses a structured rows array and rejects hallucinated headers on mapping", async () => {
    mockOpenAiContent(JSON.stringify([
      { businessName: "Acme Floral", email: "a@example.com" },
    ]));
    const rows = await proposeStructuredRows("Acme Floral a@example.com", "vendors");
    assert.equal(rows.ok, true);
    if (rows.ok) {
      assert.equal(rows.aiStructured, true);
      assert.equal(rows.rows[0]?.businessName, "Acme Floral");
    }

    mockOpenAiContent(JSON.stringify({
      businessName: "Company Name",
      email: "Not A Real Header",
    }));
    const mapping = await proposeFieldMapping(["Company Name", "Email"], "vendors");
    assert.equal(mapping.ok, true);
    if (mapping.ok) {
      assert.equal(mapping.mapping.businessName, "Company Name");
      assert.equal(mapping.mapping.email ?? null, null);
    }
  });

  it("parses playbook milestones JSON", async () => {
    mockOpenAiContent(JSON.stringify({
      milestones: [{ name: "6 months out", tasks: [{ title: "Book florist", instructions: "", daysOffset: -180, guessed: false }] }],
    }));
    const result = await proposePlaybookDraft("- Book florist", "client");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.aiStructured, true);
      assert.equal(result.milestones[0]?.tasks[0]?.title, "Book florist");
    }
  });

  it("parses timeline items JSON", async () => {
    mockOpenAiContent(JSON.stringify({
      items: [{ title: "Ceremony", description: "", timeOfDay: "16:00", minutesOffset: null, guessed: false }],
    }));
    const result = await proposeTimelineDraft("4pm Ceremony");
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.items[0]?.timeOfDay, "16:00");
  });

  it("parses message template JSON", async () => {
    mockOpenAiContent(JSON.stringify({
      name: "Tour Follow-up",
      emailSubject: "Great meeting you",
      emailBody: "Thanks for touring!",
      smsBody: "",
    }));
    const result = await proposeMessageTemplate("Thanks for touring!", "email", "inquiry_follow_up");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.name, "Tour Follow-up");
      assert.equal(result.emailSubject, "Great meeting you");
    }
  });
});
