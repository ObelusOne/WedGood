/**
 * Real Hudson Valley (New York) wedding venues and vendors for the local dev seed, so Discover,
 * comparison, maps and filters can be tried with realistic names and addresses.
 *
 * Only public listing facts are recorded: business name, town, county, street address, website
 * and the page each fact was checked against. Domain rules forbid inventing prices, availability,
 * reviews or quotes for real businesses, so none are set; prices show as unknown. Capacity is set
 * only where the listings agree. Facts can go stale: treat these as test fixtures, not
 * recommendations. Never add personal contact details (named staff, personal emails or phones).
 */
export const REAL_CHECKED_ON = "2026-12-05";

type RealCandidate = {
  key: string;
  kind: "venue" | "vendor";
  category: string;
  name: string;
  town: string;
  county: string;
  street?: string;
  postalCode?: string;
  website?: string;
  sourceUrl: string;
  seated?: number;
  ceremony?: number;
  notes: string;
};

const DISCLAIMER =
  "Real business, added by the local dev seed from public listings. No price, availability or quote is claimed; confirm with the business.";

export const REAL_CANDIDATES: readonly RealCandidate[] = [
  {
    key: "mohonk",
    kind: "venue",
    category: "venue",
    name: "Mohonk Mountain House",
    town: "New Paltz",
    county: "Ulster County",
    street: "1000 Mountain Rest Road",
    postalCode: "12561",
    website: "https://www.mohonk.com/weddings",
    sourceUrl: "https://www.herecomestheguide.com/wedding-venues/new-york/mohonk-mountain-house",
    notes: `Historic mountain resort hotel. ${DISCLAIMER}`,
  },
  {
    key: "roundhouse",
    kind: "venue",
    category: "venue",
    name: "The Roundhouse",
    town: "Beacon",
    county: "Dutchess County",
    street: "2 East Main Street",
    postalCode: "12508",
    website: "https://www.roundhousebeacon.com/weddings/",
    sourceUrl: "https://www.herecomestheguide.com/wedding-venues/new-york/the-roundhouse",
    seated: 200,
    ceremony: 200,
    notes: `Boutique hotel and event space by Fishkill Creek; listings give about 200 guests seated. ${DISCLAIMER}`,
  },
  {
    key: "hutton",
    kind: "venue",
    category: "venue",
    name: "Hutton Brickyards",
    town: "Kingston",
    county: "Ulster County",
    street: "200 North Street",
    postalCode: "12401",
    sourceUrl: "https://www.herecomestheguide.com/wedding-venues/new-york/hutton-brickyards",
    notes: `Riverfront former brickworks with several spaces; capacity depends on the space (listings disagree), so it is left unknown. ${DISCLAIMER}`,
  },
  {
    key: "glenmere",
    kind: "venue",
    category: "venue",
    name: "Glenmere Mansion",
    town: "Chester",
    county: "Orange County",
    street: "634 Pine Hill Road",
    postalCode: "10918",
    sourceUrl: "https://orangetourism.org/weddings-and-celebrations/glenmere-mansion-2/",
    notes: `Restored Italianate mansion hotel. ${DISCLAIMER}`,
  },
  {
    key: "buttermilk",
    kind: "venue",
    category: "venue",
    name: "Buttermilk Falls Inn & Spa",
    town: "Milton",
    county: "Ulster County",
    street: "220 North Road",
    postalCode: "12547",
    sourceUrl: "https://caratsandcake.com/venue/buttermilk-falls-inn-and-spa",
    notes: `Hudson River estate with an inn, barn and grounds. ${DISCLAIMER}`,
  },
  {
    key: "bridge-creek",
    kind: "vendor",
    category: "caterer",
    name: "Bridge Creek Catering",
    town: "New Paltz",
    county: "Ulster County",
    sourceUrl: "https://www.theknot.com/marketplace/bridge-creek-catering-new-paltz-ny-379996",
    notes: `Wedding caterer. ${DISCLAIMER}`,
  },
  {
    key: "main-course",
    kind: "vendor",
    category: "caterer",
    name: "Main Course Catering",
    town: "New Paltz",
    county: "Ulster County",
    website: "https://maincoursecatering.com",
    sourceUrl: "https://www.partyslate.com/event-pros/main-course-catering",
    notes: `Caterer. ${DISCLAIMER}`,
  },
  {
    key: "blue-mountain",
    kind: "vendor",
    category: "caterer",
    name: "Blue Mountain Bistro Catering",
    town: "Kingston",
    county: "Ulster County",
    sourceUrl: "https://www.theknot.com/marketplace/blue-mountain-bistro-kingston-ny-822315",
    notes: `Wedding caterer. ${DISCLAIMER}`,
  },
  {
    key: "lily",
    kind: "vendor",
    category: "florist",
    name: "Lily of the Hudson Valley Floral Design",
    town: "New Paltz",
    county: "Ulster County",
    sourceUrl:
      "https://www.zola.com/wedding-vendors/wedding-florists/lily-of-the-hudson-valley-floral-design",
    notes: `Wedding florist. ${DISCLAIMER}`,
  },
  {
    key: "columbia-tent",
    kind: "vendor",
    category: "rentals",
    name: "Columbia Tent Rentals",
    town: "Ghent",
    county: "Columbia County",
    sourceUrl: "https://issuu.com/visitvortex/docs/wedding_finalpress23",
    notes: `Tent and event rentals. ${DISCLAIMER}`,
  },
];
