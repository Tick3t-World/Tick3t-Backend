import { onSale, saleSummary } from './sale-window';
/**
 * Response formatters — shape Prisma objects into the canonical API responses
 * that all three clients (Tick3t mobile, digital-event-key-74, Vouch-mobile) expect.
 *
 * Rule: never mutate the raw Prisma object. Always build a fresh object so the
 * original stays available for code that needs the raw form.
 */

// ─── Date / time helpers ──────────────────────────────────────────────────────

function formatDate(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTime(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function eventStatus(startsAt: Date, endsAt?: Date | null): 'upcoming' | 'active' | 'completed' {
  const now = new Date();
  if (startsAt > now) return 'upcoming';
  if (endsAt && endsAt < now) return 'completed';
  return 'active';
}

// ─── Event formatters ─────────────────────────────────────────────────────────

/**
 * Format a Prisma Event row (with included organizer + ticketTiers) into the
 * canonical API shape shared by the Tick3t mobile app and web frontend.
 *
 * Added fields that don't exist on the Prisma model are computed here;
 * original Prisma fields are kept alongside for consumers that need them.
 */
export function formatEvent(e: any) {
  const now = new Date();
  const sale = saleSummary(e.ticketTiers ?? [], new Date(e.startsAt), now);
  const tiers = (new Date(e.startsAt) <= now ? [] : e.ticketTiers ?? []).filter((tier: any) => onSale(tier, now)).map((t: any) => ({
    ...t,
    perks: Array.isArray(t.perksJson) ? t.perksJson : [],
    benefits: Array.isArray(t.perksJson) ? t.perksJson : [],
  }));

  // Keep sold-out tiers visible, but prefer an option that can still be purchased.
  tiers.sort((a: any, b: any) => Number(a.remainingSupply === 0) - Number(b.remainingSupply === 0)
    || Number(a.price) - Number(b.price));
  const lowestTier = tiers[0] ?? null;
  const totalRemaining = tiers.reduce((s: number, t: any) => s + (Number(t.remainingSupply) || 0), 0);
  const totalCapacity = Number(e.totalCapacity) || 0;

  return {
    // Canonical fields (raw Prisma names kept for server-to-server consumers)
    id: e.id,
    title: e.title,
    description: e.description ?? null,
    startsAt: e.startsAt,
    endsAt: e.endsAt ?? null,
    status: e.status,
    category: e.category ?? null,
    coverImageUrl: e.coverImageUrl ?? null,
    venueName: e.venueName ?? null,
    venueAddress: e.venueAddress ?? null,
    locationCity: e.locationCity ?? null,
    locationCountry: e.locationCountry ?? null,
    ...sale,
    totalCapacity,
    featured: e.featured ?? false,
    eventCode: e.eventCode ?? null,
    organizerId: e.organizerId,

    // Computed convenience fields — what clients expect
    image: e.coverImageUrl ?? null,              // Tick3t mobile: Event.image
    date: formatDate(e.startsAt),                // Tick3t mobile: Event.date
    time: formatTime(e.startsAt),                // Tick3t mobile: Event.time
    location: e.locationCity ?? e.venueName ?? null, // Tick3t mobile: Event.location
    fullAddress: e.venueAddress ?? null,          // Tick3t mobile: Event.fullAddress
    price: lowestTier ? Number(lowestTier.price) : 0, // Tick3t mobile: Event.price
    available: totalRemaining,                    // Tick3t mobile: Event.available
    total: totalCapacity,                         // Tick3t mobile: Event.total
    waitlistCount: e._count?.waitlist ?? 0,
    attendees: (e._count?.tickets ?? e.totalSold ?? 0), // Tick3t mobile: Event.attendees

    // Organizer info flattened
    organizer: e.organizer?.businessName ?? null,       // Tick3t mobile: Event.organizer (string)
    organizerName: e.organizer?.businessName ?? null,
    organizerLogoUrl: e.organizer?.businessLogoUrl ?? null,
    organizerContactEmail: e.organizer?.contactEmail ?? null,
    isVerifiedOrganizer: e.organizer?.verificationStatus === "verified", // Tick3t mobile: Event.isVerifiedOrganizer

    purchaseLimitPerAccount: e.settings?.purchaseLimitPerAccount,

    // Metadata arrays
    tags: Array.isArray(e.tagsJson) ? e.tagsJson : [],
    amenities: Array.isArray(e.amenitiesJson) ? e.amenitiesJson : [],

    // Tiers with perks alias
    tiers,
    ticketTiers: tiers, // keep original name too

    // Computed helpers
    minPrice: lowestTier ? Number(lowestTier.price) : null,
    ticketsRemaining: totalRemaining,

    // Vouch mobile: Event.name, Event.venue, Event.status
    name: e.title,                               // Vouch mobile: Event.name
    venue: e.venueName ?? e.locationCity ?? null, // Vouch mobile: Event.venue
    ticketsSold: Number(e.totalSold ?? e._count?.tickets ?? 0),
    ticketsValidated: 0, // will be overridden by vouch stats endpoint

    // Extra included relations (pass-through)
    reviews: e.reviews ?? undefined,
    avgRating: e.avgRating ?? undefined,
    _count: e._count ?? undefined,
  };
}

/**
 * Format for Vouch mobile organizer dashboard — minimal shape with validation stats.
 */
export function formatVouchEvent(e: any, stats?: { ticketsSold: number; ticketsValidated: number }) {
  const d = typeof e.startsAt === 'string' ? new Date(e.startsAt) : e.startsAt;
  return {
    id: e.id,
    name: e.title,
    date: d.toISOString().split('T')[0],
    venue: e.venueName ?? e.locationCity ?? '',
    ticketsSold: stats?.ticketsSold ?? Number(e.totalSold ?? e._count?.tickets ?? 0),
    ticketsValidated: stats?.ticketsValidated ?? 0,
    status: eventStatus(d, e.endsAt ? new Date(e.endsAt) : undefined),
  };
}

/**
 * Format a Prisma Ticket row (with included event and ticketTier) into the
 * PurchasedTicket shape expected by the Tick3t mobile vault.
 */
export function formatPurchasedTicket(t: any) {
  const event = t.event ?? {};
  const tier = t.ticketTier ?? {};
  const startsAt: Date | null = event.startsAt ? new Date(event.startsAt) : null;
  const now = new Date();

  let status: 'upcoming' | 'past' | 'cancelled' = 'upcoming';
  if (event.status === 'cancelled' || t.status === 'cancelled' || t.status === 'refunded') status = 'cancelled';
  else if (t.status !== 'valid' || (startsAt && startsAt < now)) status = 'past';

  return {
    // Raw fields
    id: t.id,
    ticketCode: t.ticketCode,
    category: t.category,
    currency: tier.currency ?? null,
    eventStartsAt: startsAt,
    purchasePrice: t.purchasePrice == null ? null : Number(t.purchasePrice),
    tonNftAddress: t.tonNftAddress ?? null,
    seatInfo: t.seatInfo ?? null,
    status: t.status,
    isNFT: !!t.tonNftAddress,

    // Denormalized event info — Tick3t mobile: PurchasedTicket
    eventId: t.eventId,
    eventTitle: event.title ?? null,
    eventDate: startsAt ? formatDate(startsAt) : null,
    eventTime: startsAt ? formatTime(startsAt) : null,
    eventLocation: event.venueName ?? event.locationCity ?? null,
    organizerName: event.organizer?.businessName ?? null,
    ticketArtworkPath: event.ticketDesign && event.status === 'published'
      ? '/events/' + encodeURIComponent(t.eventId) + '/ticket-artwork.png' : null,
    eventImage: event.coverImageUrl ?? null,

    // Tier info
    tierName: tier.name ?? null,
    tierPrice: tier.price ? Number(tier.price) : null,

    // Purchase info
    purchasedAt: t.createdAt,
    holderName: t.owner?.profile?.displayName ?? t.owner?.email ?? null,
    keyCode: t.ticketCode,           // Tick3t mobile: PurchasedTicket.keyCode

    // Computed status for Tick3t mobile
    vaultStatus: status,

    // Listing info (if on marketplace)
    listing: t.listing && t.listing.sellerId === t.ownerId &&
      (t.listing.status === 'reserved' || (t.listing.status === 'active' && status === 'upcoming' &&
        event.status === 'published' && (!t.listing.expiresAt || t.listing.expiresAt > now)))
      ? { id: t.listing.id, status: t.listing.status, askingPrice: Number(t.listing.askingPrice),
          expiresAt: t.listing.expiresAt ?? null } : null,
  };
}

/**
 * Format a Prisma MarketplaceListing row into the shape expected by Tick3t mobile.
 */
export function formatMarketplaceListing(l: any) {
  const ticket = l.ticket ?? {};
  const event = ticket.event ?? {};
  const tier = ticket.ticketTier ?? {};
  const seller = l.seller ?? {};

  return {
    // Raw fields
    id: l.id,
    ticketId: l.ticketId,
    description: l.description ?? null,
    askingPrice: Number(l.askingPrice),
    status: l.status,
    createdAt: l.listedAt,
    expiresAt: l.expiresAt ?? null,
    eventStartsAt: event.startsAt ?? null,

    // Denormalized event info — Tick3t mobile: MarketplaceListing
    eventId: ticket.eventId ?? event.id ?? null,
    eventTitle: event.title ?? null,
    eventDate: event.startsAt ? formatDate(new Date(event.startsAt)) : null,
    eventTime: event.startsAt ? formatTime(new Date(event.startsAt)) : null,
    eventCity: event.locationCity ?? null,
    currency: l.currency ?? "USD",
    eventLocation: event.venueName ?? event.locationCity ?? null,
    eventImage: event.coverImageUrl ?? null,
    eventCategory: event.category ?? null,

    // Tier info
    tierName: tier.name ?? null,
    originalPrice: tier.price ? Number(tier.price) : null,
    sandboxResaleEligible: l.currency === "USD" && !ticket.tonNftAddress,
    resalePrice: Number(l.askingPrice),   // Tick3t mobile: MarketplaceListing.resalePrice

    // Seller info
    seller: seller.profile?.displayName ?? null,
    sellerVerified: seller.organizerProfile?.verificationStatus === "verified",      // Tick3t: sellerVerified
    sellerId: l.sellerId,

    // Metadata
    quantity: 1,                          // always 1 per listing
    listed: l.listedAt,                  // Tick3t: MarketplaceListing.listed
    pendingOffers: l._count?.offers ?? 0,
  };
}
