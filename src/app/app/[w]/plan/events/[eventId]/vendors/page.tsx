import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ButtonLink } from "@/components/ui/button";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { TrayButton } from "@/components/ui/tray";
import { vendorLabel } from "@/domain/events/vendors";
import { stageLabel, stageTone } from "@/domain/proposals/stages";
import { Badge } from "@/components/ui/badge";
import { EventVendorsForm } from "@/features/events/vendor-links-form";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { loadEventVendorData } from "@/server/events/vendors";
import { loadEventLabels } from "@/server/timeline/queries";

export const metadata: Metadata = { title: "Event vendors" };

const link = "font-semibold text-action-emphasis underline underline-offset-4";

/** The event's Vendors tab: who works at it, and assigning saved vendors. */
export default async function EventVendorsPage({
  params,
}: {
  params: Promise<{ w: string; eventId: string }>;
}) {
  const { w, eventId } = await params;
  const access = await requireWorkspace(w);
  const wid = access.wedding.id;
  const base = `/app/${wid}`;
  const canManageVendors = hasCapability(access, "vendors.manage");
  const [labels, vendorData] = await Promise.all([loadEventLabels(wid), loadEventVendorData(wid)]);
  const label = labels.find((e) => e.id === eventId);
  if (!label) notFound();

  const vendorIds = vendorData.byEvent.get(eventId) ?? [];
  const atEvent = vendorData.vendors.filter((v) => vendorIds.includes(v.id));

  const hasSaved = vendorData.vendors.length > 0;
  const booked = atEvent.filter((v) => !v.archived && v.stage === "booked").length;
  const chosen = atEvent.filter((v) => !v.archived && v.stage === "chosen").length;
  const assignTray = (
    <TrayButton
      label={atEvent.length === 0 ? "Assign vendors" : "Change vendors"}
      variant={atEvent.length === 0 ? "primary" : "outline"}
      size="sm"
      title={`Who works at ${label.name}?`}
      description="Tick the vendors that serve this event. Nothing is sent to them and no booking changes."
    >
      <EventVendorsForm
        workspaceId={wid}
        subjectId={eventId}
        legend="Vendors"
        help="Vendors you've passed on aren't offered, but stay listed here until you remove them."
        options={vendorData.vendors.map((v) => ({
          id: v.id,
          label: vendorLabel(v),
          hint: `${v.categoryLabel}${v.archived ? "" : ` · ${stageLabel(v.stage)}`}`,
        }))}
        initial={vendorIds}
        empty="Save a vendor under Vendors first."
      />
    </TrayButton>
  );

  // The tray keeps one slot in the heading whether or not the list is empty, so the save that fills
  // the list does not tear the tray down. An empty list then offers at most one more way forward
  // (RF-05C): finding a vendor when none is saved. A member who cannot assign reads what will appear.
  return (
    <section aria-labelledby="vendors-heading" className="max-w-3xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="vendors-heading" className="text-title">
          Vendors at this event
        </h2>
        {canManageVendors && hasSaved && assignTray}
      </div>
      {atEvent.length === 0 ? (
        <CollectionEmpty
          kind="none"
          variant="plain"
          title="No vendors assigned yet."
          testId="vendors-empty"
          help={
            !canManageVendors
              ? "The vendors who work at this event appear here once they are assigned."
              : vendorData.vendors.some((v) => v.state === "current")
                ? "Tick the saved vendors who serve this event."
                : "Save a vendor under Vendors, then assign it here."
          }
          action={
            canManageVendors &&
            !hasSaved && (
              <ButtonLink href={`${base}/discover/vendors`} variant="outline" size="sm">
                Find vendors
              </ButtonLink>
            )
          }
        />
      ) : (
        <>
          {/* Where the team for this event stands, in one line. */}
          <p className="text-body-sm text-ink-muted" data-testid="event-vendors-summary">
            {[
              `${atEvent.length} ${atEvent.length === 1 ? "vendor" : "vendors"}`,
              booked > 0 ? `${booked} booked` : null,
              chosen > 0 ? `${chosen} chosen, not booked yet` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <ul
            className="divide-y divide-border-hairline rounded-card border border-border-hairline bg-surface shadow-ambient-sm"
            data-testid="event-vendors"
          >
            {atEvent.map((v) => (
              <li
                key={v.id}
                className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-2 text-body-md"
              >
                <span className="min-w-0 break-words">
                  {v.archived ? (
                    <span className="font-semibold">{vendorLabel(v)}</span>
                  ) : (
                    <Link href={`${base}/discover/${v.id}`} className={link}>
                      {vendorLabel(v)}
                    </Link>
                  )}
                  <span className="block text-body-sm text-ink-muted">{v.categoryLabel}</span>
                </span>
                {!v.archived && (
                  <Badge tone={v.stage === "saved" ? "neutral" : stageTone(v.stage)}>
                    {stageLabel(v.stage)}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
