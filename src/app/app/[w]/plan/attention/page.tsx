import type { Metadata } from "next";
import { attentionSummary, pastDateSentence } from "@/domain/attention/attention";
import { AttentionList } from "@/features/attention/attention-list";
import { ReturnToRow } from "@/features/guests/return-to-row";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadAttention, loadAttentionHistory } from "@/server/attention/queries";
import { loadPastDateCount } from "@/server/plan/progress";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";

export const metadata: Metadata = { title: "Needs attention" };

export default async function AttentionPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const [{ visible, dismissed, actKinds }, pastDate] = await Promise.all([
    loadAttention(access, access.wedding.timezone),
    loadPastDateCount(access),
  ]);
  const history = await loadAttentionHistory(
    access,
    [...visible, ...dismissed],
    access.wedding.timezone,
  );

  return (
    <PageTemplate
      kind="reading"
      testId="attention-page"
      header={
        <>
          <ReturnToRow row="attention" />
          <PageHeader
            title="Needs attention"
            detail={
              <>
                {attentionSummary(visible.length, pastDate)}{" "}
                {visible.length > 0 && pastDate > 0 && `${pastDateSentence(pastDate)} `}Nothing here
                changes your wedding by itself.
              </>
            }
          />
        </>
      }
    >
      <section aria-labelledby="attention-open" className="space-y-3">
        <h2 id="attention-open" className="font-serif text-headline-sm">
          To look at
        </h2>
        <AttentionList
          items={visible}
          base={base}
          workspaceId={wid}
          actKinds={actKinds}
          history={history}
          returnHere
        />
        {/* Not reference: it explains why this person's list may be shorter, so it stays in view. */}
        {!hasCapability(access, "guests.manage") && (
          <p className="text-body-sm text-ink-muted">
            Items built from guest replies are shown to the owner and partners only.
          </p>
        )}
      </section>

      {actKinds.length > 0 && (
        <section aria-labelledby="attention-hidden" className="space-y-2">
          <h2 id="attention-hidden" className="font-serif text-headline-sm">
            Hidden
          </h2>
          <p className="text-body-md text-ink-muted">
            You dismissed these. An item comes back by itself if it changes, for example when the
            number of guests moves.
          </p>
          <AttentionList
            items={dismissed}
            base={base}
            workspaceId={wid}
            actKinds={actKinds}
            mode="dismissed"
            empty="Nothing is hidden."
            testId="attention-hidden-list"
            history={history}
            returnHere
          />
        </section>
      )}

      {/* The list of checks is reference, not something to read every visit (RF-08A). */}
      <details className="group space-y-2 border-t border-border-hairline pt-4">
        <summary
          id="attention-how"
          className="flex min-h-11 cursor-pointer items-center font-serif text-headline-sm"
        >
          What we watch
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-body-md text-ink-muted">
          <li>More guests than the room holds.</li>
          <li>More guests attending than the caterer was told.</li>
          <li>Attending guests without a meal after the reply date.</li>
          <li>Attending guests without a seat on a seating plan you finalized.</li>
          <li>Seats released after you finalized the seating plan.</li>
          <li>A booked venue no event uses, or a booked vendor who works at no event.</li>
          <li>An invoice past due or due within a week.</li>
          <li>
            Checklist tasks past their date. They are counted above and listed in the checklist.
            Suggested tasks that were already past when you started sit under &ldquo;Catch up&rdquo;
            and are not counted.
          </li>
        </ul>
      </details>
    </PageTemplate>
  );
}
