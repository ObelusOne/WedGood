import { describe, expect, it } from "vitest";
import { formatMinor } from "@/domain/money/money";
import { moneyStanding } from "./standing";

const money = (n: number) => formatMinor(n, "USD");
const base = {
  targetMinor: 5_000_000,
  forecastMinor: 3_850_000,
  headroomMinor: 1_150_000,
  incomplete: false,
  unknownItemCount: 0,
  reserveBp: 1000,
  reserveMinor: 350_000,
  committedMinor: 1_000_000,
  netPaidMinor: 250_000,
  outstandingMinor: 750_000,
  overpaidMinor: 0,
  invoicedUnpaidMinor: 0,
  unconfirmedCancellationMinor: 0,
  unconfirmedCancellationCount: 0,
};
const byKey = (s: ReturnType<typeof moneyStanding>) =>
  Object.fromEntries(s.figures.map((f) => [f.key, `${f.value} | ${f.note}`]));

describe("moneyStanding", () => {
  it("keeps forecast, reserve, paid and confirmed outstanding apart", () => {
    const s = moneyStanding(base, money);
    expect(s.figures.map((f) => f.label)).toEqual([
      "Forecast",
      "Reserve",
      "Paid so far",
      "Confirmed outstanding",
    ]);
    expect(byKey(s)).toEqual({
      forecast: "$38,500.00 | $11,500.00 below your $50,000.00 target.",
      reserve: "$3,500.00 | 10% of planned costs, inside the forecast. Not money owed.",
      paid: "$2,500.00 | Payments minus refunds, as recorded.",
      outstanding: "$7,500.00 | Still to pay on confirmed amounts.",
    });
    expect(s.unknowns).toEqual([]);
  });

  it("qualifies an incomplete forecast and lists unknown costs", () => {
    const s = moneyStanding({ ...base, incomplete: true, unknownItemCount: 2 }, money);
    expect(byKey(s).forecast).toBe(
      "At least $38,500.00 | At most $11,500.00 below your $50,000.00 target.",
    );
    expect(s.unknowns).toEqual([
      { key: "costs", text: "2 costs have no amount yet, so the forecast is a lower bound." },
    ]);
  });

  it("an over-target, untargeted and empty budget", () => {
    expect(byKey(moneyStanding({ ...base, headroomMinor: -100_000 }, money)).forecast).toBe(
      "$38,500.00 | Over your $50,000.00 target by $1,000.00.",
    );
    expect(
      byKey(moneyStanding({ ...base, targetMinor: null, headroomMinor: null }, money)).forecast,
    ).toBe("$38,500.00 | No budget target set.");
    const empty = moneyStanding(
      {
        ...base,
        reserveBp: null,
        reserveMinor: 0,
        committedMinor: 0,
        netPaidMinor: 0,
        outstandingMinor: 0,
      },
      money,
    );
    expect(byKey(empty).reserve).toBe("$0.00 | None planned.");
    expect(byKey(empty).outstanding).toBe("$0.00 | Nothing booked or paid yet.");
  });

  it("an unconfirmed cancellation is held in the forecast, never outstanding (RD-01A)", () => {
    const s = moneyStanding(
      {
        ...base,
        committedMinor: 1_000_000,
        netPaidMinor: 0,
        outstandingMinor: 0,
        unconfirmedCancellationMinor: 1_000_000,
        unconfirmedCancellationCount: 1,
      },
      money,
    );
    expect(byKey(s).outstanding).toBe("$0.00 | Still to pay on confirmed amounts.");
    expect(s.unknowns).toEqual([
      {
        key: "cancellations",
        text: "Cancellation amount not confirmed: $10,000.00 is held in the forecast, not owed.",
      },
    ]);
  });

  it("notes invoiced and overpaid amounts beside confirmed outstanding", () => {
    const s = moneyStanding(
      { ...base, invoicedUnpaidMinor: 300_000, overpaidMinor: 20_000 },
      money,
    );
    expect(byKey(s).outstanding).toBe(
      "$7,500.00 | $3,000.00 of it invoiced. Overpaid by $200.00 on a booking.",
    );
  });
});
