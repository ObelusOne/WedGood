import { Card } from "@/components/ui/card";
import { listLabels, type PackageReview } from "@/domain/packages/review";

/**
 * What a package carries and what it leaves out, in the words the recipient's files will back up.
 * Shown before a copy is made and again on the saved copy. It only restates the section ids and
 * options, which are what build the document.
 */
export function PackageReviewCard({
  review,
  headingId,
  title,
  level = "h3",
}: {
  review: PackageReview;
  headingId: string;
  title: string;
  /** The page's heading level above this card; sub-headings sit one below. */
  level?: "h2" | "h3";
}) {
  const Title = level;
  const Sub = level === "h2" ? "h3" : "h4";
  const notChosen = review.leftOut.filter((l) => l.reason === "not-chosen");
  const byRole = review.leftOut.filter((l) => l.reason === "role");
  return (
    <Card
      as="section"
      aria-labelledby={headingId}
      className="space-y-4"
      data-testid="package-review"
    >
      <Title id={headingId} className="font-serif text-headline-sm">
        {title}
      </Title>
      <p className="text-body-md">
        <span className="font-semibold">Money figures: </span>
        <span data-testid="review-money">
          {review.money
            ? "included. Budget and payment records are in these files."
            : "not included. These files state no budget, price or payment amounts."}
        </span>
      </p>
      <div className="space-y-1">
        <Sub className="text-label-lg font-semibold text-ink-muted">
          Included ({review.included.length})
        </Sub>
        <ul className="list-disc space-y-1 pl-5 text-body-md" data-testid="review-included">
          {review.included.map((s) => (
            <li key={s.id}>
              <span className="font-semibold">{s.label}:</span> {s.shares}
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-1">
        <Sub className="text-label-lg font-semibold text-ink-muted">Left out</Sub>
        <ul className="list-disc space-y-1 pl-5 text-body-md" data-testid="review-left-out">
          {notChosen.length > 0 && (
            <li>
              <span className="font-semibold">Not chosen:</span>{" "}
              {listLabels(notChosen.map((l) => l.label))}.
            </li>
          )}
          {byRole.length > 0 && (
            <li>
              <span className="font-semibold">Your role can&apos;t include:</span>{" "}
              {listLabels(byRole.map((l) => l.label))}.
            </li>
          )}
          {review.details
            .filter((d) => !d.included)
            .map((d) => (
              <li key={d.label}>{d.label}.</li>
            ))}
          <li>{review.neverIncluded.join("; ")}.</li>
        </ul>
        {review.details.some((d) => d.included) && (
          <p className="pt-1 text-body-md">
            <span className="font-semibold">Also included, because you chose it: </span>
            {listLabels(review.details.filter((d) => d.included).map((d) => d.label.toLowerCase()))}
            .
          </p>
        )}
      </div>
    </Card>
  );
}
