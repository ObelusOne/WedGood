import type { InclusionStatus } from "@/domain/inclusions/needs";
import type { CostMode } from "@/domain/proposals/normalize";

/**
 * The sample files of the "New look" prototype (a proposal for To check, ADR-082). Invented, like
 * the intake test samples they mirror, and shown as samples: no live account's data, and nothing
 * here is read from or written to the database. See docs/16-IMPLEMENTATION-STATUS.md (prototype).
 */

/** The sample wedding every sample is looked at for. */
export const SAMPLE_WEDDING = {
  dateLabel: "Saturday, September 11, 2027",
  guests: 120,
  currency: "USD",
} as const;

/** Exact words of the file, marked in it when someone asks "See where". */
export type Where = string;

export type SampleCost = {
  id: string;
  description: string;
  mode: CostMode;
  /** Minor units; null when the file doesn't give it (never zero). */
  amountMinor: number | null;
  quantity?: number;
  minQty?: number;
  /** Basis points, for a percentage. */
  rateBp?: number;
  /** Percentages are charged on it. */
  percentBase?: boolean;
  optional?: boolean;
  where?: Where;
};

export type Glance = {
  label: string;
  value: string;
  /** Good news about it for this wedding ("Fits your 120"). */
  good?: string;
  /** Something to keep in mind ("A starting price, not a quote"). */
  careful?: string;
  where?: Where;
};

export type SamplePackage = {
  id: string;
  name: string;
  note: string;
  costs: SampleCost[];
  where?: Where;
};

/**
 * One need from What's included (VEN-2), as the file settles it: the need's own name and status,
 * said in plain words. Who provides something belongs here, not in Good to know.
 */
export type IncludedNeed = {
  need: string;
  status: InclusionStatus;
  plain: string;
  where?: Where;
};

export type Sample = {
  slug: string;
  file: { name: string; kind: string; parts: { label: string; lines: string[] }[] };
  record: { name: string; kind: "venue" | "vendor"; category: string; saved: boolean };
  /** What the file is, in the inbox ("Venue quote"). */
  kindLabel: string;
  /** The inbox's line, when the file's answer isn't a cost ("Total $3,400 · balance due …"). */
  gist?: string;
  /** A contract or receipt: after its review, Record a booking or Record a payment opens. */
  handover?: "booking" | "payment";
  /** One line under the name ("A quote for Saturday, September 11, 2027"). */
  what: string;
  /** False: the app didn't read it, so it's filled in by hand. */
  read: boolean;
  costs?: SampleCost[];
  /** "for your 120 guests" or "for 12 tables". */
  estimateFor?: string;
  /** What the estimate leaves out, said once. */
  estimateNote?: string;
  packages?: SamplePackage[];
  glance: Glance[];
  /** The file differs from what is saved: keep one. */
  conflict?: { label: string; saved: string; file: string; where?: Where };
  spaces?: { name: string; seated: number; standing: number; where?: Where }[];
  included: IncludedNeed[];
  notInFile: string[];
  /**
   * Good to know: rules and limits that aren't about who provides a need (a curfew, a décor
   * limit, a requirement). Kept in What's included, under its own heading.
   */
  toKnow: { text: string; where?: Where }[];
  contact?: { text: string; where?: Where }[];
  stillToAsk: string[];
};

const DATE = SAMPLE_WEDDING.dateLabel;
const FREE = `Are you free on ${DATE}?`;
const DEPOSIT = "How much is the deposit, and when is it due?";
const CANCEL = "What happens if we cancel or change the date?";

export const SAMPLES: readonly Sample[] = [
  {
    slug: "cedar-lodge",
    file: {
      name: "quote-plusplus.pdf",
      kind: "PDF",
      parts: [
        {
          label: "Page 1",
          lines: [
            "Cedar Lodge Example - Quote for Saturday, September 11, 2027",
            "Dinner: $145++ per guest, minimum 120 guests.",
            "Venue fee: $4,000.",
            "Service charge: 22% on food and beverage.",
            "Sales tax: 8% on food, beverage and service charge.",
            "Quote valid until March 1, 2027.",
          ],
        },
      ],
    },
    record: { name: "Cedar Lodge Example", kind: "venue", category: "venue", saved: false },
    kindLabel: "Venue quote",
    what: `A quote for ${DATE}`,
    read: true,
    costs: [
      {
        id: "dinner",
        description: "Dinner",
        mode: "per_guest",
        amountMinor: 14_500,
        minQty: 120,
        percentBase: true,
        where: "Dinner: $145++ per guest, minimum 120 guests.",
      },
      {
        id: "fee",
        description: "Venue fee",
        mode: "fixed",
        amountMinor: 400_000,
        where: "Venue fee: $4,000.",
      },
      {
        id: "service",
        description: "Service charge",
        mode: "percent",
        amountMinor: null,
        rateBp: 2_200,
        where: "Service charge: 22% on food and beverage.",
      },
      {
        id: "tax",
        description: "Sales tax",
        mode: "percent",
        amountMinor: null,
        rateBp: 800,
        where: "Sales tax: 8% on food, beverage and service charge.",
      },
    ],
    estimateFor: `for your ${SAMPLE_WEDDING.guests} guests`,
    estimateNote:
      "The quote also charges tax on the service charge; that part isn't in the estimate yet.",
    glance: [
      { label: "Date", value: DATE, good: "Your date", where: "Quote for Saturday, September 11" },
      {
        label: "Guests",
        value: "Dinner for at least 120",
        good: "Your 120 meets the minimum",
        where: "minimum 120 guests",
      },
      { label: "Quote good until", value: "March 1, 2027", where: "Quote valid until March 1" },
    ],
    included: [
      {
        need: "Food",
        status: "extra",
        plain: "Dinner, $145 a guest, in the quote",
        where: "Dinner: $145++ per guest",
      },
    ],
    notInFile: ["Bar and drinks", "How many the rooms hold", "Deposit and payment dates"],
    toKnow: [],
    stillToAsk: [
      FREE,
      "How many guests can it hold, seated and standing?",
      "What do drinks cost?",
      DEPOSIT,
      CANCEL,
    ],
  },
  {
    slug: "harbour-hall",
    file: {
      name: "brochure-starting-at.pdf",
      kind: "PDF",
      parts: [
        {
          label: "Page 1",
          lines: [
            "Harbour Hall Example",
            "Waterfront wedding venue",
            "Saturday packages starting at $12,000.",
            "Seated dinners for up to 180 guests, or 250 standing.",
            "Music must end by 11:00 pm.",
          ],
        },
        {
          label: "Page 2",
          lines: [
            "Spaces",
            "Ballroom: 180 seated, 250 standing",
            "Terrace: 60 seated, 90 standing",
            "Catering is in-house only.",
            "Tables and chairs are included.",
            "events@harbour-hall.example | harbour-hall.example",
          ],
        },
      ],
    },
    record: { name: "Harbour Hall Example", kind: "venue", category: "venue", saved: true },
    kindLabel: "Venue brochure",
    what: "A brochure: waterfront wedding venue",
    read: true,
    glance: [
      {
        label: "Price",
        value: "Saturday packages from $12,000",
        careful: "A starting price, not a quote",
        where: "Saturday packages starting at $12,000.",
      },
      {
        label: "Fits",
        value: "180 seated, or 250 standing",
        good: "Fits your 120",
        where: "Seated dinners for up to 180 guests, or 250 standing.",
      },
    ],
    conflict: {
      label: "Seated guests",
      saved: "150",
      file: "180",
      where: "Seated dinners for up to 180 guests",
    },
    spaces: [
      { name: "Ballroom", seated: 180, standing: 250, where: "Ballroom: 180 seated, 250 standing" },
      { name: "Terrace", seated: 60, standing: 90, where: "Terrace: 60 seated, 90 standing" },
    ],
    included: [
      {
        need: "Food",
        status: "must_use",
        plain: "You'll use their catering; you can't bring your own caterer.",
        where: "Catering is in-house only.",
      },
      {
        need: "Rentals",
        status: "included",
        plain: "Tables and chairs",
        where: "Tables and chairs are included.",
      },
    ],
    notInFile: ["What dinner and drinks cost", "What the $12,000 covers"],
    toKnow: [{ text: "Music has to end by 11:00 pm.", where: "Music must end by 11:00 pm." }],
    contact: [
      {
        text: "events@harbour-hall.example",
        where: "events@harbour-hall.example | harbour-hall.example",
      },
      {
        text: "harbour-hall.example",
        where: "events@harbour-hall.example | harbour-hall.example",
      },
    ],
    stillToAsk: [
      FREE,
      "What does the $12,000 package include?",
      "What does dinner cost per guest?",
      "Can the music run past 11:00 pm, and what does that cost?",
      DEPOSIT,
      CANCEL,
    ],
  },
  {
    slug: "tideline-catering",
    file: {
      name: "package-menu-3.pdf",
      kind: "PDF",
      parts: [
        {
          label: "Page 1",
          lines: [
            "Tideline Catering Example - 2027 wedding packages",
            "Silver: $95 per guest. Buffet dinner, soft drinks.",
            "Gold: $125 per guest. Plated dinner, house wine.",
            "Platinum: $160 per guest. Plated dinner, open bar.",
            "All packages: minimum 80 guests.",
            "Prices valid until December 31, 2027.",
          ],
        },
      ],
    },
    record: {
      name: "Tideline Catering Example",
      kind: "vendor",
      category: "caterer",
      saved: false,
    },
    kindLabel: "Catering packages",
    what: "2027 wedding packages",
    read: true,
    packages: [
      {
        id: "silver",
        name: "Silver",
        note: "Buffet dinner, soft drinks",
        where: "Silver: $95 per guest. Buffet dinner, soft drinks.",
        costs: [
          {
            id: "silver",
            description: "Silver",
            mode: "per_guest",
            amountMinor: 9_500,
            minQty: 80,
          },
        ],
      },
      {
        id: "gold",
        name: "Gold",
        note: "Plated dinner, house wine",
        where: "Gold: $125 per guest. Plated dinner, house wine.",
        costs: [
          { id: "gold", description: "Gold", mode: "per_guest", amountMinor: 12_500, minQty: 80 },
        ],
      },
      {
        id: "platinum",
        name: "Platinum",
        note: "Plated dinner, open bar",
        where: "Platinum: $160 per guest. Plated dinner, open bar.",
        costs: [
          {
            id: "platinum",
            description: "Platinum",
            mode: "per_guest",
            amountMinor: 16_000,
            minQty: 80,
          },
        ],
      },
    ],
    estimateFor: `for your ${SAMPLE_WEDDING.guests} guests`,
    estimateNote: "Service charge and tax aren't in the file, so these are before them.",
    glance: [
      {
        label: "Guests",
        value: "At least 80, for any package",
        good: "Your 120 is above it",
        where: "All packages: minimum 80 guests.",
      },
      { label: "Prices good until", value: "December 31, 2027", where: "Prices valid until" },
    ],
    included: [
      {
        need: "Food",
        status: "included",
        plain: "A buffet or plated dinner, by package",
        where: "Silver: $95 per guest. Buffet dinner",
      },
      {
        need: "Bar and drinks",
        status: "included",
        plain: "Soft drinks, house wine or an open bar, by package",
        where: "Platinum: $160 per guest. Plated dinner, open bar.",
      },
    ],
    notInFile: ["Service charge", "Tax", "Staff, delivery and rentals"],
    toKnow: [],
    stillToAsk: [
      FREE,
      "Is there a service charge, and what is it charged on?",
      "What tax applies?",
      "Are staff, delivery and rentals included?",
      DEPOSIT,
    ],
  },
  {
    slug: "bloom-florals",
    file: {
      name: "Flowers quote (email)",
      kind: "Email",
      parts: [
        {
          label: "Message",
          lines: [
            "From: Jo at Bloom Example Florals",
            "Subject: Flowers quote",
            "Hi Sam and Alex,",
            "Thanks for your note. For 12 tables we'd suggest centerpieces at $85 each, a bridal bouquet at $250, and eight boutonnieres at $18 each. Delivery and setup is $120.",
            "Let me know!",
            "Jo",
          ],
        },
      ],
    },
    record: { name: "Bloom Example Florals", kind: "vendor", category: "florist", saved: true },
    kindLabel: "Flowers quote",
    what: "A quote by email, from Jo",
    read: true,
    costs: [
      {
        id: "centerpieces",
        description: "Centerpieces",
        mode: "quantity",
        amountMinor: 8_500,
        quantity: 12,
        where: "centerpieces at $85 each",
      },
      {
        id: "bouquet",
        description: "Bridal bouquet",
        mode: "fixed",
        amountMinor: 25_000,
        where: "a bridal bouquet at $250",
      },
      {
        id: "boutonnieres",
        description: "Boutonnieres",
        mode: "quantity",
        amountMinor: 1_800,
        quantity: 8,
        where: "eight boutonnieres at $18 each",
      },
      {
        id: "delivery",
        description: "Delivery and setup",
        mode: "fixed",
        amountMinor: 12_000,
        where: "Delivery and setup is $120.",
      },
    ],
    estimateFor: "for 12 tables",
    estimateNote: "Tax isn't in the email, so this is before it.",
    glance: [{ label: "For", value: "12 tables", where: "For 12 tables" }],
    included: [
      {
        need: "Setup and cleanup",
        status: "extra",
        plain: "Delivery and setup, $120 in the quote",
        where: "Delivery and setup is $120.",
      },
    ],
    notInFile: ["Tax", "How long the quote is good for"],
    toKnow: [],
    stillToAsk: ["Is tax added?", "How long is this quote good for?", DEPOSIT],
  },
  {
    slug: "bloom-contract",
    file: {
      name: "florist-contract.pdf",
      kind: "PDF",
      parts: [
        {
          label: "Page 1",
          lines: [
            "Floral Services Agreement",
            "Between Bloom Example Florals and Sam Example and Alex Example",
            "Event date: September 11, 2027",
            "Total: $3,400",
            "Deposit: $1,000 due on signing",
            "Balance of $2,400 due August 28, 2027",
          ],
        },
        {
          label: "Page 2",
          lines: [
            "Cancellation: the deposit is non-refundable. Cancelling within 30 days of the event forfeits the full total.",
            "Client signature: ____________________",
            "Date: ____________",
          ],
        },
      ],
    },
    record: { name: "Bloom Example Florals", kind: "vendor", category: "florist", saved: true },
    kindLabel: "Florist contract",
    gist: "Total $3,400 · balance of $2,400 due August 28, 2027",
    what: `A floral services agreement for ${DATE}`,
    read: true,
    handover: "booking",
    glance: [
      { label: "Total", value: "$3,400", where: "Total: $3,400" },
      {
        label: "Deposit",
        value: "$1,000, due on signing",
        where: "Deposit: $1,000 due on signing",
      },
      {
        label: "Balance",
        value: "$2,400, due August 28, 2027",
        good: "Adds up to the total",
        where: "Balance of $2,400 due August 28, 2027",
      },
      {
        label: "Signature",
        value: "The signature line looks empty",
        careful: "This describes the file; nothing is marked signed",
        where: "Client signature: ____________________",
      },
      {
        label: "Cancellation",
        value:
          "The deposit is non-refundable; cancelling within 30 days of the event forfeits the full total.",
        where: "Cancellation: the deposit is non-refundable.",
      },
    ],
    included: [],
    notInFile: [],
    toKnow: [],
    stillToAsk: [],
  },
  {
    slug: "lens-receipt",
    file: {
      name: "Payment received (email)",
      kind: "Email",
      parts: [
        {
          label: "Message",
          lines: [
            "From: Lens & Light Example",
            "Subject: Payment received",
            "Thank you for your payment.",
            "Amount paid: $1,200.00",
            "Payment date: March 15, 2027",
            "Paid with Mastercard 5555 5555 5555 4444",
            "For: Wedding photography, second installment",
          ],
        },
      ],
    },
    record: {
      name: "Lens & Light Example",
      kind: "vendor",
      category: "photographer",
      saved: true,
    },
    kindLabel: "Photographer receipt",
    gist: "$1,200 paid on March 15, 2027",
    what: "A receipt for the second installment",
    read: true,
    handover: "payment",
    glance: [
      { label: "Amount paid", value: "$1,200", where: "Amount paid: $1,200.00" },
      {
        label: "Paid on",
        value: "March 15, 2027",
        careful: "That date hasn't happened yet: check it",
        where: "Payment date: March 15, 2027",
      },
      {
        label: "How it was paid",
        value: "Mastercard ending 4444",
        good: "Only the last four digits are kept",
        where: "Paid with Mastercard",
      },
      { label: "For", value: "Wedding photography, second installment", where: "For: Wedding" },
    ],
    included: [],
    notInFile: [],
    toKnow: [],
    stillToAsk: [],
  },
  {
    slug: "willow-barn",
    file: {
      name: "Notes from the Willow Barn visit",
      kind: "Your notes",
      parts: [
        {
          label: "Message",
          lines: [
            "Willow Barn - visited Saturday",
            "Lovely barn with string lights and a big lawn for the ceremony.",
            "They said around $9,000 for the day, holds about 150.",
            "Need our own caterer. Chairs included, tables extra.",
            "Have to be out by 10:30.",
          ],
        },
      ],
    },
    record: { name: "", kind: "venue", category: "venue", saved: false },
    kindLabel: "Your notes",
    what: "Notes you pasted in",
    read: false,
    glance: [],
    included: [],
    notInFile: [],
    toKnow: [],
    stillToAsk: [FREE, DEPOSIT, CANCEL],
  },
];

export function sampleBySlug(slug: string): Sample | undefined {
  return SAMPLES.find((s) => s.slug === slug);
}

/** The sample after this one, wrapping to the first. */
export function nextSample(slug: string): Sample {
  const at = SAMPLES.findIndex((s) => s.slug === slug);
  return SAMPLES[(at + 1) % SAMPLES.length]!;
}
