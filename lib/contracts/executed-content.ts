/**
 * Customer-facing Fully Executed contract body — render-time fill only.
 * Stored content + content hashes remain unchanged.
 */
import {
  fillCompletedInitialsAnchors,
  type ContractInitialsEvidence,
} from "@/lib/contracts/initials-anchors";
import {
  fillCompletedSignatureBlocks,
  type SignatureEvidence,
} from "@/lib/contracts/signature-blocks";

export function renderExecutedContractContent(
  content: string,
  signers: SignatureEvidence[],
  opts?: {
    status?: string;
    initialsEvidence?: ContractInitialsEvidence[];
  },
): string {
  if (opts?.status && opts.status !== "signed") return content;
  if (!signers.some((s) => s.signedAt)) return content;
  let next = fillCompletedSignatureBlocks(content, signers);
  if (opts?.initialsEvidence?.length) {
    next = fillCompletedInitialsAnchors(next, opts.initialsEvidence);
  } else {
    // Still present blank initials lines if tokens remain and no evidence loaded.
    next = fillCompletedInitialsAnchors(next, []);
  }
  return next;
}
