import type { ExperienceProfileDefinition } from "@/lib/event-experience";
import type { DisplayShape } from "@/lib/floor-plans/types";

// Portal context returned by get_portal_context()
export type PortalContext = {
  sessionId: string;
  accessLevel: "couple" | "planning" | "financial" | "view_only";
  label: string;         // "Emily & James", "Dad (Jim)" — human-readable session name
  /**
   * Presentation family for this session's Event Experience.
   * Resolved in TypeScript from event.eventType ?? client.eventType.
   * Not returned by get_portal_context itself.
   */
  experienceProfile: ExperienceProfileDefinition;
  client: {
    id: string;
    firstName: string;
    lastName: string | null;
    partnerFirstName: string | null;
    partnerLastName: string | null;
    eventType: string | null;
  };
  contact?: {
    id: string;
    firstName: string;
    lastName?: string | null;
    roleLabel?: string | null;
    portalRole?: string | null;
  } | null;
  event: {
    id: string;
    eventDate: string;
    /** Inclusive end; null/undefined = single-day. */
    eventEndDate?: string | null;
    /** Venue-designated primary celebration date when multi-day. */
    primaryEventDate?: string | null;
    eventType: string | null;
    name: string | null;
    guestCount: number | null;
  } | null;
  venue: {
    id: string;
    name: string;
    website: string | null;
    // Venue Brand Experience Phase 1 — the venue's own brand, already
    // set at venue setup time, now reaching the portal for the first time.
    primaryColor: string;
    secondaryColor: string;
    accentColor: string;
    neutralColor: string;
    logoUrl: string | null;
    // Program 4, Initiative D (2026-07-23) — the venue's own hero photo +
    // short story, shown in the Couple Workspace hero and Venue Guide.
    heroImageUrl: string | null;
    story: string | null;
    // Venue Guide expansion (2026-07-23) — "About the Venue" / "Contact
    // Information"; read-only exposure of existing venue columns.
    phone: string | null;
    email: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    stateRegion: string | null;
    postalCode: string | null;
    /** Optional planning / setup surfaces this venue offers (defaults all true). */
    planningCapabilities?: import("@/lib/playbooks/capabilities").VenuePlanningCapabilities;
  };
};

/** Venue-configured web link on a portal task (from event_task_context_links). */
export type PortalTaskLink = {
  id: string;
  url: string;
  label: string | null;
};

// A task as visible in the client portal
export type PortalTask = {
  id: string;
  title: string;
  description: string | null;
  category: string;
  ownerType: string;
  visibility: "client_visible" | "client_owned";
  dueDate: string;
  daysOffset: number;
  milestoneName: string;
  milestoneKind: "event_day" | "final_stretch" | null;
  status: "pending" | "blocked" | "complete" | "overdue";
  /**
   * Couple submit / venue-review intermediate state from event_tasks.progress_state.
   * in_progress = submitted, waiting on venue — does not mean status=complete.
   * Optional for older fixtures; treat missing as null.
   */
  progressState?: "not_started" | "in_progress" | "complete" | null;
  isRequired: boolean;
  completedAt: string | null;
  /** Domain auto-complete trigger from event_tasks; null = acknowledgment / manual. */
  autoCompleteTrigger: string | null;
  /** Coordinator-chosen destination (Task Builder "Opens") — null = no configured destination. */
  actionType: string | null;
  actionLabel: string | null;
  /** True only for client_owned tasks with no domain trigger (couple may Mark complete). */
  canComplete: boolean;
  /**
   * True only for completed client_owned manual/ack tasks (null trigger).
   * Couples may reopen these; domain-verified completions cannot be undone here.
   */
  canUndo: boolean;
  /** Web links attached via playbook attachments / event context links. */
  links: PortalTaskLink[];
  /** "Choose your package" read as done because an accepted package exists (never persisted). */
  packageApproved?: boolean;
};

/** Vendor-owned task projected into the portal (not an event_tasks row). */
export type PortalVendorTask = {
  id: string;
  title: string;
  notes: string | null;
  dueDate: string | null;
  status: "pending" | "complete";
  coupleVisibility: "visible" | "owned";
  completedAt: string | null;
  completedBy: "couple" | "vendor" | null;
  vendorId: string;
  vendorName: string;
  /**
   * Typed couple action (`share_timeline`); null = acknowledgment / manual.
   * Never inferred from title.
   */
  actionType: "share_timeline" | null;
  /** Durable completion gate when projected from DB. */
  completionAuthority?: "couple_acknowledge" | "vendor_confirm" | "action_verified";
  /** Phase 2 vendor_confirm: couple ack (status remains pending until vendor confirms). */
  coupleAcknowledgedAt?: string | null;
  /** Needs-changes v1: last vendor return note (cleared on re-ack). */
  vendorReturnNote?: string | null;
  returnedAt?: string | null;
  canComplete: boolean;
  /** Phase 2 — acknowledge owned vendor_confirm without completing. */
  canAcknowledge?: boolean;
  attachments: {
    id: string;
    name: string;
    storageUrl: string;
    mimeType: string | null;
  }[];
};

// Program 4, Initiative D, Phase 4 (2026-07-23) — "Your Venue Team" card.
export type PortalVenueTeamMember = {
  id: string;
  fullName: string;
  title: string | null;
  role: string;
  isOwner: boolean;
  email: string | null;
};

// Venue Guide expansion, "Property Overview" (2026-07-23) — reuses
// venue_spaces, already authored by the venue.
export type PortalVenueSpace = {
  id: string;
  name: string;
  description: string | null;
  capacity: number | null;
};


export type PortalSection = "overview" | "guests" | "todos" | "budget" | "seating" | "people" | "website" | "story" | "journey" | "tasks" | "timeline" | "vendors" | "payments" | "documents" | "messages" | "ask" | "guide" | "tips" | "account" | "requests" | "questionnaire" | "inventory" | "floor_plans" | "event-order" | "choices";

/** Phase 1 — couple Floor Plan list item (layout view). */
export type PortalFloorPlanSummary = {
  id: string;
  name: string;
  isOperational: boolean;
  isCoupleSelected?: boolean;
  isCoupleApproved?: boolean;
  isSeatingInUse?: boolean;
  /** Effective seating permission from floor_plans.client_access: view | hidden. */
  seatingAccess?: "view" | "hidden" | string;
  /** True when client_access = view (couple may assign guests). */
  seatingEnabled?: boolean;
  isReady?: boolean;
  clientLayoutStatus?: string;
  clientSubmittedAt?: string | null;
  clientReviewNote?: string | null;
  clientReviewedAt?: string | null;
  coupleMayAddTables?: boolean;
  spaceId: string | null;
  createdAt: string;
};

export type PortalFloorPlanObject = {
  id: string;
  objectType: string;
  label: string | null;
  capacity: number | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  sortOrder: number;
  color: string | null;
  notes: string | null;
  displayShape: string | null;
  inventoryItemId: string | null;
  /** Venue-locked elements cannot be moved or deleted by the couple. */
  locked?: boolean;
};

/** Catalog entry for couple-facing Add furniture (inventory or plan-type fallback). */
export type PortalFloorPlanCatalogItem = {
  inventoryItemId?: string;
  objectType: string;
  name: string;
  shape?: string | null;
  displayShape?: string | null;
  width?: number | null;
  length?: number | null;
  height?: number | null;
  placeWidth?: number | null;
  placeHeight?: number | null;
  color?: string | null;
  capacity?: number | null;
  quantityAvailable: number;
  quantityUsed: number;
  remaining: number;
  quantityConfigured: boolean;
  /** Quantity on the couple's Event Order; when > 0 it is the limit. */
  orderQuantity?: number;
  /** What sets the limit: the Event Order, or venue stock. */
  limitSource?: "event_order" | "stock" | "untracked" | null;
  addable: boolean;
  unavailableReason?: string | null;
  categoryName?: string | null;
};

export type PortalFloorPlanFurnitureCatalog = {
  planId: string;
  coupleMayAddTables: boolean;
  isReady: boolean;
  clientLayoutStatus?: string;
  roomWidthFt: number | null;
  roomDepthFt: number | null;
  measurementUnit?: string | null;
  /** True when a shared (sent) Event Order exists for this event. */
  hasSharedEventOrder?: boolean;
  inventoryItems: PortalFloorPlanCatalogItem[];
  planTableTypes: PortalFloorPlanCatalogItem[];
  coordinateModel?: { unit: string; note: string };
};

export type PortalFloorPlanDetail = {
  plan: {
    id: string;
    name: string;
    spaceId: string | null;
    isOperational: boolean;
    isCoupleSelected?: boolean;
    isCoupleApproved?: boolean;
    isSeatingInUse?: boolean;
    seatingAccess?: "view" | "hidden" | string;
    seatingEnabled?: boolean;
    isReady?: boolean;
    /** When true, couple may add table objects on this working plan. */
    coupleMayAddTables?: boolean;
    clientLayoutStatus?: string;
    clientSubmittedAt?: string | null;
    clientReviewNote?: string | null;
    clientReviewedAt?: string | null;
    backgroundImageUrl: string | null;
    backgroundImageOpacity: number;
    roomWidthFt: number;
    roomDepthFt: number;
    measurementUnit: string;
    notes: string | null;
  };
  /** Event.guest_count — recorded guest estimate, not seated assignments. */
  eventGuestCount?: number | null;
  /** Assigned Space display name when known. */
  spaceName?: string | null;
  /** venue_spaces.capacity for the plan/event Space. */
  spaceCapacity?: number | null;
  objects: PortalFloorPlanObject[];
};

/** Phase 2 — offered layout in the couple chooser. */
export type PortalFloorPlanOfferSummary = {
  offerId: string;
  templateId: string;
  name: string;
  blurb: string | null;
  spaceId: string | null;
  sortOrder: number;
  objectCount: number;
  isCurrentSelection: boolean;
  roomWidthFt: number;
  roomDepthFt: number;
};

// A Timeline item as visible in the client portal — the couple's own
// always-live view: the venue's live structural framework plus the
// couple's own live draft, never gated by their own submission state
// (docs/client-workspace-product-architecture.md §12, refined 2026-07-17).
export type PortalTimelineLink = { id: string; url: string; label: string | null };
export type PortalTimelineAttachment = { id: string; name: string; url: string };
export type PortalTimelineSection = { id: string; name: string; sortOrder: number; clientCanAdd: boolean };

export type PortalTimelineEntry = {
  id: string;
  title: string;
  description: string | null;
  entryTime: string | null;
  /** Optional end time ("HH:MM"); null when unset. */
  endTime: string | null;
  /** 0-based calendar day from event_date (multi-day events). */
  dayOffset: number;
  sectionId: string | null;
  sortOrder: number;
  owner: "venue" | "client";
  lockState: "editable" | "locked";
  audiences: string[];
  canEdit: boolean;
  // Visibility follows Ownership (2026-07-17) — only true on the couple's
  // own owner='client' items.
  canManageVisibility: boolean;
  links: PortalTimelineLink[];
  attachments: PortalTimelineAttachment[];
};

export type PortalTimeline = {
  sections: PortalTimelineSection[];
  entries: PortalTimelineEntry[];
  lastSubmittedAt: string | null;
  hasUnpublishedChanges: boolean;
};

export type BudgetContributor = {
  id: string;
  name: string;
  amount: number;
};

export type BudgetCategory = {
  id: string;
  categoryKey: string;
  customName: string | null;
  budgetedAmount: number;
  actualAmount: number;
  notes: string | null;
  displayOrder: number;
  /** Soft-removed starter/custom rows — budgeted returned to unallocated. */
  isRemoved?: boolean;
};

export type CoupleBudget = {
  id: string;
  totalBudget: number;
  notes: string | null;
  contributors: BudgetContributor[];
  categories: BudgetCategory[];
};

export type ClientMedia = {
  id: string;
  fileUrl: string;
  mediaType: string;
  category: string | null;
  visibility: "private" | "venue" | "website";
  caption: string | null;
  createdAt: string;
};

export type CoupleProfile = {
  weddingHashtag: string | null;
  ourStory: string | null;
  heroPhotoId: string | null;
  heroPhotoUrl: string | null;
  couplePhotoId: string | null;
  couplePhotoUrl: string | null;
  engagementPhotos: ClientMedia[];
  inspirationPhotos: ClientMedia[];
  memoryPhotos: ClientMedia[];
  latestJournalEntry: JournalEntry | null;
};

export type PortalParticipantRole =
  | "partner" | "parent" | "wedding_planner" | "maid_of_honor"
  | "best_man" | "family_member" | "friend" | "custom";

export type PortalPermissionLevel = "full" | "planning" | "financial" | "website" | "view_only";

export type PortalParticipant = {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string;
  role: PortalParticipantRole;
  customRoleLabel: string | null;
  permissionLevel: PortalPermissionLevel;
  notifyPlanning: boolean;
  notifyPayments: boolean;
  notifyWebsite: boolean;
  notifyRsvps: boolean;
  inviteStatus: "pending" | "accepted" | "declined" | "revoked";
  invitedAt: string;
  acceptedAt: string | null;
};

export type PortalActivity = {
  id: string;
  activityType: string;
  actorName: string | null;
  detailText: string;
  createdAt: string;
};

export const DIETARY_TAGS = [
  "vegetarian", "vegan", "gluten_free", "dairy_free",
  "nut_allergy", "shellfish_allergy", "kosher", "halal",
] as const;
export type DietaryTag = (typeof DIETARY_TAGS)[number];

export const ACCESSIBILITY_TAGS = [
  "wheelchair", "limited_mobility", "hearing_assistance",
  "vision_assistance", "service_animal", "special_seating",
] as const;
export type AccessibilityTag = (typeof ACCESSIBILITY_TAGS)[number];

/** Shared display labels/emoji for the tag vocabularies above — used by the couple's Seating tab and the venue's Wedding Day Seating lookup alike, so the two surfaces never invent a second vocabulary. */
export const ACCESSIBILITY_LABELS: Record<string, string> = {
  wheelchair: "Wheelchair access", limited_mobility: "Limited mobility",
  hearing_assistance: "Hearing assistance", vision_assistance: "Vision assistance",
  service_animal: "Service animal", special_seating: "Special seating request",
};
export const DIETARY_EMOJI: Record<string, string> = {
  vegetarian: "🥦", vegan: "🌱", gluten_free: "🌾", dairy_free: "🥛",
  nut_allergy: "🥜", shellfish_allergy: "🦐", kosher: "✡️", halal: "☪️",
};
export const MEAL_EMOJI: Record<string, string> = {
  chicken: "🍗", beef: "🥩", fish: "🐟", vegetarian: "🥦", vegan: "🌱", kids: "🍕",
};

export type CoupleGuest = {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  plusOne: boolean;
  plusOneName: string | null;
  rsvpStatus: "pending" | "attending" | "declined" | "maybe";
  rsvpNote: string | null;
  dietary: string | null;
  notes: string | null;
  mealChoice: string | null;
  plusOneMeal: string | null;
  isChild: boolean;
  /** A guest's organizational group (Guest & Household Foundation) — replaces the old free-text groupLabel. */
  householdId: string | null;
  householdName: string | null;
  rsvpToken: string | null;
  rsvpSentAt: string | null;
  /**
   * Invitation lifecycle (Guest Experience — Phase 2). Separate from
   * rsvpStatus: this tracks whether/how the invitation itself was sent,
   * not what the guest said. 'declined' here means the couple withdrew
   * the invitation — it is not a duplicate of rsvpStatus's 'declined'.
   */
  invitationStatus: "draft" | "ready" | "sent" | "delivered" | "opened" | "responded" | "declined";
  // Guest Experience — Phase 3
  dietaryTags: DietaryTag[];
  accessibilityTags: AccessibilityTag[];
  accessibilityNotes: string | null;
  /** Set once this guest is a real, converted plus-one record — points at who they're the plus-one of. */
  plusOneOfGuestId: string | null;
  age: number | null;
  highChairRequired: boolean;
  childNotes: string | null;
  /** A vendor's meal, modeled as an ordinary guest record — not a second meal-tracking system. */
  isVendorMeal: boolean;
  /** Seating Experience — Phase 1: a "Wedding Party" seating filter grouping, distinct from Households. */
  isWeddingParty: boolean;
};

/** A couple-owned organizational unit guests belong to (Guest & Household Foundation). */
export type CoupleHousehold = {
  id: string;
  name: string;
  notes: string | null;
  memberCount: number;
};

/** The couple's own meal-selection catalog (Guest Experience — Phase 3) — the one authoritative source of meal options. */
export type CoupleMealOption = {
  id: string;
  name: string;
  isActive: boolean;
};

/** Invitation & RSVP progress dashboard data (Guest Experience — Phase 2). */
export type InvitationProgress = {
  invitationStats: {
    draft: number; ready: number; sent: number;
    delivered: number; opened: number; responded: number; declined: number;
  };
  pendingCount: number;
  outstandingHouseholds: {
    id: string; name: string; totalMembers: number; respondedMembers: number;
  }[];
  recentlyResponded: {
    id: string; name: string; rsvpStatus: string; respondedAt: string; householdName: string | null;
  }[];
};

/** A seated guest, as embedded in a SeatingTable or the unassigned/needsReassignment buckets (Seating Experience — Phase 1). */
export type SeatingGuest = {
  guestId: string;
  name: string;
  mealChoice: string | null;
  dietaryTags: DietaryTag[];
  accessibilityTags: AccessibilityTag[];
  isChild: boolean;
  isVendorMeal: boolean;
  isWeddingParty: boolean;
  householdId: string | null;
  householdName: string | null;
  plusOneOfGuestId: string | null;
  /** Set only while this guest's plus-one is still a typed name with no guest record of their own — cleared once converted (assign_plus_one). A non-null value means this plus-one currently occupies zero seats and never will unless converted. */
  plusOneName: string | null;
};

/**
 * A table for seating purposes — this IS a floor_plan_objects row, read
 * live off the shared Floor Plan. Nothing here is a second table model:
 * geometry/label/capacity are the Floor Plan's own fields, and "guests" is
 * just guest_seat_assignments filtered by this table's id.
 */
export type SeatingTable = {
  id: string;
  label: string | null;
  capacity: number | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  /** Copied from floor_plan_objects.display_shape — null on tables placed before the shape library existed; renderer falls back to "round". */
  displayShape: DisplayShape | null;
  guests: SeatingGuest[];
};

export type SeatingFloorPlan = {
  id: string;
  name: string;
  roomWidthFt: number;
  roomDepthFt: number;
  backgroundImageUrl: string | null;
  backgroundImageOpacity: number;
};

export type SeatingStats = {
  totalAttending: number;
  totalAssigned: number;
  tableCount: number;
  totalCapacity: number;
  /** Attending guests with a typed plus-one name that's never been converted into its own guest record — each one occupies zero seats with no seat of its own. */
  unconvertedPlusOnes: number;
};

/** Seating Experience — Phase 1. Null floorPlan means the venue hasn't shared one yet (client_access still 'hidden' on every plan). */
export type SeatingData = {
  floorPlan: SeatingFloorPlan | null;
  tables: SeatingTable[];
  unassignedGuests: SeatingGuest[];
  /** A table this guest was seated at got deleted in the Floor Plan editor — the assignment survives, pointing nowhere. */
  needsReassignment: SeatingGuest[];
  /** True if this couple has ever seated a guest, even if no floor plan is currently shared — lets the empty state say "your venue paused sharing" instead of implying prior work was lost. */
  hadPriorWork: boolean;
  stats: SeatingStats;
  // Commitment Lifecycle Architecture §7 — Delegation. When isDelegated is
  // true, the venue is assisting with this plan; the couple's own canvas
  // should read-only + show the assistance banner.
  isDelegated?: boolean;
  delegationId?: string | null;
  delegatedNote?: string | null;
  /** Last committed snapshot for this plan, if any. */
  lastSubmission?: { count: number; submittedAt: string; submittedBy: "couple" | "venue" } | null;
  /** Live seating differs from lastSubmission — couple should resubmit. */
  hasUnpublishedChanges?: boolean;
  error?: string;
};

/** One of the couple's floor plans, for the Seating plan picker — each an independent Commitment Lifecycle (docs/commitment-lifecycle-architecture.md §9). */
export type SeatingFloorPlanSummary = {
  id: string;
  name: string;
  isDelegated: boolean;
  hasAssignments?: boolean;
  lastSubmission: { count: number; submittedAt: string; submittedBy: "couple" | "venue" } | null;
  /** Setup this layout belongs to, when complementary setups exist. */
  setupId?: string | null;
  setupName?: string | null;
  /**
   * True when this is the setup's working layout. False = unselected alternative
   * (still seatable for planning). Null when the plan is not in a setup.
   */
  isWorkingLayout?: boolean | null;
};

/** Household-aware auto-assign suggestions (Seating Experience — Phase 1), reusing the same packing idea as Guest Households. */
export type SeatingSuggestionHousehold = {
  householdKey: string;
  guestIds: string[];
  names: string[];
  size: number;
};

export type SeatingSuggestions = {
  households: SeatingSuggestionHousehold[];
};

export type GuestStats = {
  total: number;
  attending: number;
  declined: number;
  pending: number;
  children: number;
  withPlusOnes: number;
  /** Vendor meals (Guest Experience — Phase 3) are excluded from every other stat above — a caterer isn't a social guest. */
  vendorMeals: number;
};

export type RsvpQuestion = {
  id: string;
  questionKey: string;
  questionText: string;
  inputType: "text" | "textarea" | "select" | "boolean";
  options: string[] | null;
  appliesToPlusOne: boolean;
  isRequired: boolean;
  displayOrder: number;
  isActive?: boolean;
};

export type RsvpInsights = {
  total: number;
  attending: number;
  declined: number;
  pending: number;
  maybe: number;
  responded: number;
  withPlusOnes: number;
  childCount: number;
  sentCount: number;
  mealCounts: Record<string, number>;
  recentRsvps: { name: string; status: string; respondedAt: string }[];
  milestones: string[];
};

export type TodoCategory = "venue" | "attire" | "florals" | "music" | "catering" | "photography" | "travel" | "invitations" | "beauty" | "other";

export type CoupleTodo = {
  id: string;
  title: string;
  notes: string | null;
  dueDate: string | null;
  category: TodoCategory | null;
  completed: boolean;
  completedAt: string | null;
};

export type JournalEntry = {
  id: string;
  entryDate: string;
  title: string | null;
  body: string;
  milestone: string | null;
  source: "manual" | "auto";
  mediaId: string | null;
  mediaUrl: string | null;
  createdAt: string;
};

export type ActivityItem = {
  type: string;
  emoji: string;
  label: string;
  occurredAt: string;
  /** Present on journal events from `get_recent_activity` (`manual` | `auto`). */
  source?: string;
};

export type RecentActivity = {
  activity: ActivityItem[];
  totalThisWeek: number;
};

export type PortalSession = {
  id: string;
  venueId: string;
  clientId: string;
  /** The booking this session resolves to — stable, set at creation, never re-derived (Seating Release Completion). Null only for legacy rows this venue hasn't loaded since the backfill. */
  eventId: string | null;
  accessToken: string;
  accessLevel: PortalContext["accessLevel"];
  label: string | null;
  lastAccessedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
};
