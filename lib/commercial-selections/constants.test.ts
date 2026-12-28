import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  remainingAmount,
  roundMoney,
  suggestDepositAmount,
  formatPackageSection,
} from "@/lib/commercial-selections/constants";

describe("Selected Package money helpers", () => {
  it("suggests 25% deposit rounded to cents for $3200 → $800", () => {
    assert.equal(suggestDepositAmount(3200), 800);
    assert.equal(suggestDepositAmount(3200, 800, { initialPaymentRequired: false }), 0);
    assert.equal(remainingAmount(3200, 800), 2400);
  });

  it("uses venue default deposit when provided", () => {
    assert.equal(suggestDepositAmount(3200, 1000), 1000);
    assert.equal(suggestDepositAmount(3200, 5000), 3200);
  });

  it("rounds money to cents", () => {
    assert.equal(roundMoney(10.005), 10.01);
    assert.equal(suggestDepositAmount(3333), 833.25);
  });

  it("formats package section with name, items, and total", () => {
    const text = formatPackageSection("Garden Package", 3200, [
      { description: "Ceremony space", quantity: 1, unit: null },
      { description: "Tables", quantity: 10, unit: "ea" },
    ]);
    assert.match(text, /Garden Package/);
    assert.match(text, /Ceremony space/);
    assert.match(text, /Tables × 10 ea/);
    assert.match(text, /\$3,200\.00/);
    const withDeposit = formatPackageSection("Garden Package", 3200, [], { depositAmount: 800 });
    assert.match(withDeposit, /Deposit \(payment allocation\): \$800\.00/);
    assert.match(withDeposit, /Remaining after deposit: \$2,400\.00/);
    const noDeposit = formatPackageSection("Garden Package", 3200, [], { depositAmount: 0 });
    assert.doesNotMatch(noDeposit, /Deposit \(payment allocation\):/);
  });

  it("formats booking retainer without inventing remaining-after-deposit (Oehme)", () => {
    const text = formatPackageSection("Friday Wedding Rental — 2027 Peak", 5450, [], {
      packageAmount: 5450,
      finalTotal: 5450,
      depositAmount: 1000,
      initialPaymentAppliesToBalance: false,
      initialPaymentCopy:
        "BOOKING RETAINER: $1,000 does NOT apply toward the venue rental invoice.",
    });
    assert.match(text, /Agreed total: \$5,450\.00/);
    assert.match(
      text,
      /Booking retainer: \$1,000\.00 \(does not apply toward venue rental\)/,
    );
    assert.match(text, /BOOKING RETAINER: \$1,000 does NOT apply/);
    assert.doesNotMatch(text, /Deposit \(payment allocation\)/);
    assert.doesNotMatch(text, /Remaining after deposit/);
    assert.doesNotMatch(text, /\$4,?450/);
  });
});

describe("Selected Package freeze (source locks)", () => {
  it("createSelectedPackageFromLibrary copies name, price, and items — not a live library link", () => {
    const src = readFileSync(resolve("lib/commercial-selections/service.ts"), "utf8");
    assert.match(src, /includedItems = pkg\.items\.map/);
    assert.match(src, /packagePrice = roundMoney\(pkg\.basePrice\)[\s\S]*suggestDepositAmount\(totalAmount[\s\S]*packageAmount: packagePrice/);
    assert.match(src, /name: pkg\.name/);
    assert.match(src, /sourcePackageId: pkg\.id/);
    assert.match(src, /insertSelection|bumpVersion/);
    assert.doesNotMatch(src, /bookClient|booked_at/);
    const repo = readFileSync(resolve("lib/commercial-selections/repository.ts"), "utf8");
    assert.match(repo, /status: "draft"/);
  });

  it("package save recognizes a stale server action instead of a database failure", () => {
    const src = readFileSync(resolve("components/booking-journey/select-package-sheet.tsx"), "utf8");
    assert.match(src, /was not found on the server/);
    assert.match(src, /Server action not found/);
    assert.match(src, /The app was updated — reload this page and select the package again/);
    assert.match(src, /Could not save selected package\. Reload and try again/);
  });

  it("setup payments refuses a second invoice for the same selection", () => {
    const src = readFileSync(resolve("lib/booking-journey/setup-payments.ts"), "utf8");
    assert.match(src, /selection\.invoiceId/);
    assert.match(src, /Payments are already set up/);
    assert.match(src, /findRecoverable/);
    assert.match(src, /compensate/);
    assert.match(src, /linkSelection/);
  });
});

describe("contract prices use thousands separators", () => {
  it("in the contract text and on the contract builder", () => {
    const text = formatPackageSection("Signature Wedding", 34500, [], { depositAmount: 8000 });
    assert.match(text, /Agreed total: \$34,500\.00/);
    assert.match(text, /Remaining after deposit: \$26,500\.00/);
    assert.doesNotMatch(text, /\$\d{4,}/);
    const builder = readFileSync(resolve("components/contracts/contract-builder.tsx"), "utf8");
    assert.match(builder, /Agreed total \{contractMoney\(selectionSummary\.totalAmount\)\}/);
    assert.match(builder, /Package \{contractMoney\(selectionSummary\.packageAmount \?\? selectionSummary\.totalAmount\)\}/);
    assert.doesNotMatch(builder, /toFixed\(2\)/);
  });
});
