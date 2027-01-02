import type { Metadata } from "next";
import Link from "next/link";
import { AuthFrame } from "@/components/auth/auth-frame";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { can, isMembershipRole, parseGrants } from "@/domain/permissions";
import { ShareForm } from "@/features/intake/share-form";
import { requireSessionUser } from "@/server/auth/session";
import { parseHoldFiles, parseHoldSkipped } from "@/server/share/holds";
import { createUserClient } from "@/server/supabase/server";

export const metadata: Metadata = {
  title: "Add what you shared",
  robots: { index: false, follow: false },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * After sharing from another app on Android (ADR-082, INTAKE-9): what was kept, what wasn't and
 * why, and which wedding it goes to. Only the person who shared can open it.
 */
export default async function SharePage({ params }: { params: Promise<{ holdId: string }> }) {
  const { holdId } = await params;
  await requireSessionUser(`/share/${encodeURIComponent(holdId)}`);
  const supabase = await createUserClient();
  const hold = UUID.test(holdId)
    ? (
        await supabase
          .from("share_holds")
          .select(
            "id, title, body, files, skipped, expires_at, finished_at, files_removed_at, items, wedding_id",
          )
          .eq("id", holdId)
          .maybeSingle()
      ).data
    : null;

  if (!hold) {
    return (
      <AuthFrame title="Nothing to add" intro="This share isn't available. It may have expired.">
        <p className="text-body-md">Share it again from your phone to add it.</p>
        <ButtonLink href="/app" variant="outline">
          Go to your wedding
        </ButtonLink>
      </AuthFrame>
    );
  }
  if (hold.finished_at) {
    const wedding = hold.wedding_id
      ? (await supabase.from("weddings").select("id, name").eq("id", hold.wedding_id).maybeSingle())
          .data
      : null;
    const items = hold.items ?? 0;
    return (
      <AuthFrame
        title="Added to To check"
        intro={
          wedding
            ? `${items === 1 ? "1 item is" : `${items} items are`} in To check for ${wedding.name}.`
            : "What you shared is in To check."
        }
      >
        {wedding ? (
          <ButtonLink href={`/app/${wedding.id}/discover/to-check`} variant="primary">
            Open To check
          </ButtonLink>
        ) : (
          <ButtonLink href="/app" variant="outline">
            Go to your wedding
          </ButtonLink>
        )}
      </AuthFrame>
    );
  }
  if (hold.files_removed_at || new Date(hold.expires_at) <= new Date()) {
    return (
      <AuthFrame
        title="This share expired"
        intro="Shared files wait one hour for a wedding to be chosen."
      >
        <p className="text-body-md">Nothing was kept. Share it again from your phone to add it.</p>
        <ButtonLink href="/app" variant="outline">
          Go to your wedding
        </ButtonLink>
      </AuthFrame>
    );
  }

  const memberships = await supabase
    .from("memberships")
    .select("role, permissions, weddings!inner(id, name)")
    .eq("status", "active")
    .order("created_at");
  const weddings = (memberships.data ?? []).flatMap((m) => {
    const w = Array.isArray(m.weddings) ? m.weddings[0] : m.weddings;
    return w && isMembershipRole(m.role) && can(m.role, "budget.manage", parseGrants(m.permissions))
      ? [{ id: w.id, name: w.name }]
      : [];
  });
  const files = parseHoldFiles(hold.files).map(({ name, mime, bytes }) => ({ name, mime, bytes }));
  const skipped = parseHoldSkipped(hold.skipped);
  const text = hold.body
    ? {
        title: hold.title,
        preview: hold.body.length > 280 ? `${hold.body.slice(0, 279)}…` : hold.body,
      }
    : null;
  const nothing = files.length === 0 && !text;

  return (
    <AuthFrame
      title={nothing ? "Nothing could be kept" : "Add to To check"}
      intro={nothing ? undefined : "You'll say whose it is when you check it."}
    >
      {nothing ? (
        <>
          <SkippedList skipped={skipped} />
          <ButtonLink href="/app" variant="outline">
            Go to your wedding
          </ButtonLink>
        </>
      ) : weddings.length === 0 ? (
        <Card>
          <p className="text-body-md">
            None of your weddings let you add files. Ask the owner to give you access to documents,
            then share again.
          </p>
          <Link
            href="/app?all=1"
            className="mt-3 inline-block font-semibold text-action-emphasis underline underline-offset-4"
          >
            Your workspaces
          </Link>
        </Card>
      ) : (
        <ShareForm
          holdId={hold.id}
          weddings={weddings}
          files={files}
          text={text}
          skipped={skipped}
        />
      )}
    </AuthFrame>
  );
}

function SkippedList({ skipped }: { skipped: { name: string; reason: string }[] }) {
  if (skipped.length === 0) return null;
  return (
    <ul className="space-y-2 text-body-md" aria-label="Not kept">
      {skipped.map((s, i) => (
        <li key={`${s.name}-${i}`}>
          <span className="font-semibold wrap-anywhere">{s.name}</span>: {s.reason}
        </li>
      ))}
    </ul>
  );
}
