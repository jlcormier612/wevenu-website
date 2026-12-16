import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatClientAttentionPrimary,
  summarizeClientAttention,
  type ClientAttentionReason,
} from "@/lib/clients/attention";

function reasons(...keys: ClientAttentionReason[]): Set<ClientAttentionReason> {
  return new Set(keys);
}

describe("client attention primary reason", () => {
  it("returns null when no reasons", () => {
    assert.equal(summarizeClientAttention(reasons()), null);
  });

  it("picks payment over reply and task", () => {
    assert.deepEqual(
      summarizeClientAttention(reasons("task_overdue", "needs_reply", "past_due_payment")),
      { primary: "past_due_payment", extraCount: 2 },
    );
  });

  it("picks reply over task when payment is absent", () => {
    assert.deepEqual(
      summarizeClientAttention(reasons("task_overdue", "needs_reply")),
      { primary: "needs_reply", extraCount: 1 },
    );
  });

  it("formats primary alone and with extras", () => {
    assert.equal(
      formatClientAttentionPrimary({ primary: "past_due_payment", extraCount: 0 }),
      "Past-due payment",
    );
    assert.equal(
      formatClientAttentionPrimary({ primary: "needs_reply", extraCount: 1 }),
      "Needs reply + 1 more",
    );
    assert.equal(
      formatClientAttentionPrimary({ primary: "task_overdue", extraCount: 2 }),
      "Task overdue + 2 more",
    );
  });
});
