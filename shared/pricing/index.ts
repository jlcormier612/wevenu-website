/**
 * Shared SaaS pricing — catalog, Launch V1 readiness, Founding soft milestone,
 * Checkout offer store, best-offer selection, event-volume foundation.
 */

export type * from "./types";

export {
  PRICING_VERSION_V1,
  FOUNDING_PERCENT_OFF,
  WHITE_GLOVE_AMOUNT_CENTS,
  WEVEN_WHITE_GLOVE_AMOUNT_CENTS,
  WEVEN_PERCENT_OFF,
  GROUP_PERCENT_OFF,
  SAAS_PRICE_CATALOG_V1,
  isSaasPlanKey,
  getCatalogEntry,
  listAmountCents,
  amountAfterPercentOff,
  foundingAmountCents,
  wevenAmountCents,
  groupAmountCents,
  planWevenDisplayAmounts,
  formatUsdFromCents,
  planDisplayAmounts,
} from "./catalog";

export {
  isPricingLaunchV1FlagEnabled,
  isPricingLaunchV1Ready,
  isPricingLaunchV1Misconfigured,
  getPricingLaunchMode,
  getPricingLaunchV1Readiness,
  getPricingLaunchOperationalSignal,
  requirePricingLaunchV1Ready,
  resolveLaunchGatherPriceId,
  resolveLaunchCelebratePriceId,
  resolveLaunchFlourishPriceId,
  resolveLaunchFoundingPercentCouponId,
  resolveLaunchWhiteGlovePriceId,
  isPricingWevenV1FlagEnabled,
  isPricingWevenV1Ready,
  isPricingWevenV1Misconfigured,
  getPricingWevenV1Readiness,
  getPricingWevenOperationalSignal,
  resolveWevenPercentCouponId,
  resolveWevenWhiteGlovePriceId,
  isPricingGroupV1FlagEnabled,
  isPricingGroupV1Ready,
  getPricingGroupV1Readiness,
  resolveGroupPercentCouponId,
  isPricingFounderV1FlagEnabled,
  isPricingFounderV1Ready,
  getPricingFounderV1Readiness,
  resolveSaasProductId,
  isReferralProgramV1FlagEnabled,
  isReferralRewardIssueEnabled,
  getReferralProgramReadiness,
  isReferralProgramReady,
  type PricingLaunchReadiness,
  type PricingLaunchMode,
  type PricingWevenReadiness,
  type PricingWevenMode,
  type PricingGroupReadiness,
  type PricingGroupMode,
  type PricingFounderReadiness,
  type PricingFounderMode,
  type ReferralProgramReadiness,
  type ReferralProgramMode,
} from "./readiness";

export {
  decideFoundingIssuance,
  foundingSpotsRemainingForDisplay,
  shouldHonorIssuedFoundingOffer,
  expectedFoundingInvoiceCents,
  type FoundingIssuanceDecision,
} from "./founding";

export {
  shouldEndFoundingEligibilityOnSubscriptionEvent,
  foundingDiscountStillValidOnSubscription,
} from "./founding-lifecycle";

export {
  resolveOrgAnchorVenueId,
  venueReceivesAdditionalVenueDiscount,
  type GroupAnchorMember,
} from "./group-anchor";

export {
  selectBestOffer,
  type EligibleGrant,
  type BestOfferSelection,
} from "./best-offer";

export {
  resolveLaunchCheckoutPricing,
  type LaunchCheckoutPricing,
} from "./resolve-checkout";

export {
  couponRestrictedProductIds,
  subscriptionCouponAllowsOneTimeProduct,
  EXPECTED_GATHER_CHECKOUT_TOTALS_CENTS,
  type CouponAppliesTo,
  type SubscriptionCouponOneTimeCheck,
} from "./subscription-coupon-scope";

export type * from "./group-types";

export {
  GROUP_QUALIFYING_SUBSCRIPTION_STATUSES,
} from "./group-types";

export {
  isGroupQualifyingSubscriptionStatus,
  venueCountsTowardGroupEligibility,
  evaluateGroupEligibility,
  shouldRequireMembershipReview,
  membershipIsBillableOrgLink,
  type GroupEligibilityEvaluation,
} from "./group-eligibility";

export {
  decideGroupBillingAdjustment,
  grantsWithGroupEligibility,
  previewGroupRecurringAmountCents,
  amountAfterGroupOnly,
  couponIdForOfferType,
  type GroupReconcileVenueInput,
  type GroupReconcileDecision,
} from "./group-billing-reconcile";

export {
  createMemoryGroupOrgStore,
  preferPostgresGroupOrgStore,
  setGroupOrgStoreForTests,
  resetGroupOrgStoreForTests,
  type GroupOrgStore,
} from "./group-org-store";

// Server routes: import getGroupOrgStore / requireDurableGroupOrgStore from
// `@shared/pricing/group-org-store-access` (server-only + Postgres).
// Do not re-export Postgres or the server accessor from this barrel —
// marketing Client Components import readiness helpers from here.

export {
  resolveReservationGroupEligibility,
  fulfillOrganizationVenueActivation,
  type VenueBillingSnapshot,
} from "./group-fulfillment";

export {
  executeGroupCouponChange,
  type GroupStripeExecutor,
} from "./group-stripe-execute";

export {
  createMemoryPricingOfferStore,
  getPricingOfferStore,
  requireDurablePricingOfferStore,
  preferPostgresPricingOfferStore,
  setPricingOfferStoreForTests,
  resetPricingOfferStoreForTests,
  abandonIssuedOfferOnStripeFailure,
  type PricingOfferStore,
  type IssueCheckoutOfferInput,
  type UpsertWevenClaimInput,
} from "./offer-store";

export { createPostgresPricingOfferStore } from "./offer-store-postgres";

export {
  evaluateEventVolume,
  isQualifyingVolumeEvent,
  calendarYearFromEventDate,
  planForPeakCount,
  recommendedUpgrade,
  type EventVolumeInputEvent,
  type EventVolumeEvaluation,
  type EventVolumeStatus,
} from "./event-volume";

export {
  mapEventRowsToVolumeInputs,
  evaluateVenueEventVolume,
  type EventVolumeRow,
} from "./event-volume-repository";

export {
  DEFAULT_TIER_UPGRADE_NOTICE_DAYS,
  chooseEligibleRenewal,
  billingIntervalSecondsFromPeriod,
  noticeWindowSatisfied,
  calendarDaysBetween,
  civilUtcDateFromUnix,
  type EligibleRenewalDecision,
  type EligibleRenewalResult,
} from "./tier-upgrade-timing";

export {
  previewUpgradeAmounts,
  knownLaunchV1PriceIds,
  planKeyFromLaunchPriceId,
  resolveRequiredLaunchPriceId,
  isLegacyOrUnmappedSubscriptionPrice,
  expectedCouponIdForOffer,
  expectedAmountForPlanAndPercent,
  type TierUpgradeAmountPreview,
} from "./tier-upgrade-pricing";

export {
  decideTierUpgrade,
  shouldSupersedePending,
  buildEvaluationIdempotencyKey,
  buildNoticeIdempotencyKey,
  type TierUpgradeEvaluationDecision,
} from "./tier-upgrade-evaluate";

export {
  evaluateTierUpgradeApplyGate,
  isNoticeDeliverySufficientForBilling,
  resolveNoticeDeliveryStatus,
  type TierUpgradeNoticeDeliveryStatus,
  type TierUpgradeApplyGateResult,
} from "./tier-upgrade-apply-gate";

export {
  buildStripeScheduleUpgradeIntent,
  buildStripeScheduleReleaseIntent,
  assessExistingSubscriptionSchedule,
  confirmUpgradeAppliedFromStripe,
  classifyUpgradeWebhookEvidence,
  type ExistingScheduleAssessment,
} from "./tier-upgrade-stripe-plan";

export {
  billingSnapshotFromStripeSubscription,
  type StripeSubscriptionLike,
} from "./tier-upgrade-stripe-snapshot";

export { resolveSaasStripeSecretKey } from "./tier-upgrade-stripe-client";

export {
  htcOwnsSchedule,
  scheduleContainsFuturePriceIncrease,
  confirmScheduleReleasedClean,
  executeStripeScheduleUpgrade,
  executeStripeScheduleRelease,
  cancellationPersistenceDecision,
} from "./tier-upgrade-stripe-execute";

export { assertVenueSubscriptionIsolation } from "./tier-upgrade-venue-guard";

export {
  assertPhase3RehearsalFixture,
  isPhase3RehearsalMetadata,
  isPhase3RehearsalExecutionEnabled,
  maySendTierUpgradeNotice,
  mayApplyTierUpgradeStripe,
} from "./tier-upgrade-rehearsal-guard";

export {
  approvedInternalNoticeInboxes,
  assertRehearsalNoticeRecipient,
  rehearsalNoticeAllowlist,
  resolveTierUpgradeNoticeRecipient,
} from "./tier-upgrade-notice-recipients";

export {
  evaluateVenueTierUpgrade,
  sendNoticeForUpgrade,
  applyScheduleForUpgrade,
  type VenueTierUpgradeSource,
  type EvaluateVenueOutcome,
  type NoticeVenueOutcome,
  type ApplyVenueOutcome,
} from "./tier-upgrade-cycle";

export {
  buildTierUpgradeNoticeDraft,
  renderTierUpgradeNoticeBody,
} from "./tier-upgrade-notice";

export {
  sendTierUpgradeNotice,
  type SendTierUpgradeNoticeResult,
} from "./tier-upgrade-notice-send";

export {
  applyTierUpgradeSchedule,
  type ApplyTierUpgradeResult,
} from "./tier-upgrade-apply";

export {
  reconcileTierUpgradeFromInvoice,
  type TierUpgradeReconcileResult,
} from "./tier-upgrade-reconcile";

export { releaseScheduledTierUpgrade } from "./tier-upgrade-release";

export {
  createMemoryTierUpgradeStore,
  getTierUpgradeStore,
  preferPostgresTierUpgradeStore,
  setTierUpgradeStoreForTests,
  resetTierUpgradeStoreForTests,
  type TierUpgradeStore,
  type UpsertTierUpgradeInput,
} from "./tier-upgrade-store";

export { createPostgresTierUpgradeStore } from "./tier-upgrade-store-postgres";

export {
  evaluateAndPersistTierUpgrade,
  type TierUpgradeOrchestrationResult,
} from "./tier-upgrade-orchestrator";

export type {
  TierUpgradeStatus,
  TierUpgradeRecord,
  TierUpgradeHoldRecord,
  TierUpgradeAuditEntry,
  TierUpgradeErrorEntry,
  TierUpgradeNoticeDraft,
  StripeSubscriptionBillingSnapshot,
  StripeScheduleUpgradeIntent,
  StripeScheduleReleaseIntent,
} from "./tier-upgrade-types";

export {
  ACTIVE_TIER_UPGRADE_STATUSES,
  TERMINAL_TIER_UPGRADE_STATUSES,
} from "./tier-upgrade-types";

export type * from "./founder-types";

export {
  clampNonNegativeCents,
  arrangementAppliesToPlan,
  resolveBaseListAmountCents,
  amountForFounderArrangement,
  isFinancialKind,
  requiresLargeDiscountConfirmation,
  selectWinningCommercialPrice,
  previewFounderArrangement,
  founderLabel,
  normalizePlanScope,
  type FounderPreviewResult,
} from "./founder-arrange";

export {
  decideFounderBillingAdjustment,
  customerFacingOfferLabel,
  projectedAmountForPlanWithArrangements,
  type FounderReconcileVenueInput,
  type FounderReconcileDecision,
} from "./founder-billing-reconcile";

export {
  createMemoryFounderArrangementStore,
  preferPostgresFounderArrangementStore,
  setFounderArrangementStoreForTests,
  resetFounderArrangementStoreForTests,
  type FounderArrangementStore,
} from "./founder-store";

export {
  ensureFounderCoupon,
  ensureFounderFixedPrice,
  executeFounderBillingChange,
  founderCouponIdFor,
  founderPriceLookupKey,
  type StripeFounderExecutor,
} from "./founder-stripe-execute";

export {
  previewArrangementForVenue,
  createFounderArrangement,
  endFounderArrangement,
  extendFounderArrangement,
  reconcileVenueFounderPricing,
  processFounderArrangementLifecycle,
  type FounderServiceContext,
  type CreateFounderArrangementInput,
} from "./founder-service";

export type * from "./referral-types";

export {
  REFERRAL_POLICY_VERSION,
  getReferralProgramPolicy,
  addDaysIso,
} from "./referral-policy";

export {
  normalizeWebsite,
  extractWebsiteDomain,
  normalizeEmail,
  validateReferralSubmission,
  mapCustomerReferralStatus,
  customerStatusLabel,
  toCustomerReferralView,
  domainsMatch,
} from "./referral-validate";

export { valueReferrerReward } from "./referral-value";

export {
  createMemoryReferralStore,
  preferPostgresReferralStore,
  setReferralStoreForTests,
  resetReferralStoreForTests,
  type ReferralStore,
} from "./referral-store";

export {
  issueReferralSubscriptionCredit,
  findAppliedReferralCreditInvoice,
  referralCreditIdempotencyKey,
  type StripeReferralExecutor,
} from "./referral-stripe-execute";

export {
  submitVenueReferral,
  listCustomerReferrals,
  founderUpdateReferral,
  confirmReferralAttribution,
  markAttributionPaid,
  evaluateReferralQualification,
  approveReferralReward,
  rejectReferralReward,
  issueReferralRewardCredit,
  reconcileIssuedReferralRewards,
  processReferralLifecycle,
  type ReferralServiceContext,
  type ReferralVenueBillingSnapshot,
} from "./referral-service";

// Batch 3.3 Stage 1 — pre-purchase sales offers (pure compute; store via sales-offer-store-access)
export type * from "./sales-offer-types";

export {
  validateSalesOfferTerms,
  computeSalesOfferPreview,
  projectEligibleDiscount,
  defaultEligibilityFromCrmHints,
  normalizeStandardDiscountEvidence,
  monthlyRecurringFromNormalized,
  hashNormalizedTerms,
  tryParseSaasPlanKey,
  crmPlanIdToSaasPlanKey,
  saasPlanKeyToCrmPlanId,
  snapshotFromRecord,
} from "./sales-offer-compute";

export {
  buildCustomerOfferPresentation,
  illustrateMonthlyPricingByPlan,
  type CustomerOfferPresentation,
  type MonthlyPlanIllustrationRow,
} from "./sales-offer-customer-copy";

export {
  newSalesOfferPublicToken,
  normalizeOfferEmail,
  isOfferExpired,
  canCustomerOpenOffer,
  canAcceptOffer,
  buildAcceptedSnapshot,
  publicOfferViewModel,
  checkoutIdempotencyKey,
  parseAcceptedSnapshot,
} from "./sales-offer-stage2";

export {
  salesOfferCouponSpec,
  salesOfferOnboardingType,
  salesOfferWhiteGloveChargeCents,
  ensureSalesOfferCoupon,
  ensureSalesOfferWhiteGlovePrice,
  type SalesOfferCouponSpec,
} from "./sales-offer-checkout";

export {
  createMemorySalesOfferStore,
  SalesOfferConflictError,
  SalesOfferValidationError,
  SalesOfferNotFoundError,
  SalesOfferForbiddenError,
  type SalesOfferStore,
} from "./sales-offer-store";
