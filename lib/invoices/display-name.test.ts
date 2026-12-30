import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BOOKING_INVOICE_LABEL,
  SELECTIONS_INVOICE_DISPLAY_NAME,
  coupleDocumentInvoiceName,
  defaultInvoiceDisplayName,
  invoiceHumanLabel,
  invoiceSystemNumber,
} from "@/lib/invoices/display-name";

describe("invoice display name", () => {
  it("defaults deposit requests to Wedding Deposit", () => {
    assert.equal(defaultInvoiceDisplayName({ obligationKind: "deposit" }), "Wedding Deposit");
  });

  it("prefers schedule line label when present", () => {
    assert.equal(
      defaultInvoiceDisplayName({ obligationKind: "deposit", scheduleLabel: "Initial Payment" }),
      "Initial Payment",
    );
  });

  it("human label never falls back to ledger invoice_number", () => {
    assert.equal(
      invoiceHumanLabel({ displayName: null, invoiceNumber: "INV-DEPMAL-MUED28ME" }),
      "Booking Invoice",
    );
    assert.equal(
      invoiceHumanLabel({ displayName: "Wedding Deposit", invoiceNumber: "INV-DEPMAL-MUED28ME" }),
      "Wedding Deposit",
    );
  });

  it("renamed display_name stays the authoritative human-facing identity", () => {
    assert.equal(
      invoiceHumanLabel({
        displayName: "Lucy & Charlie Wedding Deposit",
        invoiceNumber: "INV-2026-B0E9C5",
      }),
      "Lucy & Charlie Wedding Deposit",
    );
    assert.equal(invoiceSystemNumber({ invoiceNumber: "INV-2026-B0E9C5" }), "INV-2026-B0E9C5");
  });

  it("names the selections invoice separately from a booking invoice", () => {
    assert.equal(SELECTIONS_INVOICE_DISPLAY_NAME, "Event & Inventory Selections");
    assert.equal(BOOKING_INVOICE_LABEL, "Booking Invoice");
    assert.equal(coupleDocumentInvoiceName(SELECTIONS_INVOICE_DISPLAY_NAME), "Event & Inventory Selections");
    assert.notEqual(coupleDocumentInvoiceName("Garden Package"), coupleDocumentInvoiceName(SELECTIONS_INVOICE_DISPLAY_NAME));
    assert.equal(coupleDocumentInvoiceName("  "), "Booking Invoice");
    assert.equal(coupleDocumentInvoiceName("Invoice"), "Booking Invoice");
    assert.equal(
      invoiceHumanLabel({ displayName: "Invoice", invoiceNumber: "INV-2026-9B7AC1" }),
      "Booking Invoice",
    );
  });

  it("keeps system number separate", () => {
    assert.equal(invoiceSystemNumber({ invoiceNumber: "INV-DEPMAL-MUED28ME" }), "INV-DEPMAL-MUED28ME");
  });
});
