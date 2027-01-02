import type { Metadata } from "next";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { ReadingSwitch, TestConnection } from "@/features/intake/reading-settings-forms";
import { SettingsScopeNote } from "@/features/workspace/settings-scope-note";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { readingServerState } from "@/server/intake/reading";
import { loadReadingEnabled } from "@/server/intake/queries";

export const metadata: Metadata = { title: "Reading files" };

/**
 * Settings › Reading files (INTAKE-6, ADR-082): the owner turns on reading vendor files for the
 * wedding, after seeing what is sent, and can test the connection. Off by default. Every member
 * sees whether it is on; only an owner changes it.
 */
export default async function ReadingSettingsPage({ params }: { params: Promise<{ w: string }> }) {
  const access = await requireWorkspace((await params).w);
  const wid = access.wedding.id;
  const isOwner = hasCapability(access, "workspace.manage");
  const [enabled, server] = [await loadReadingEnabled(wid), readingServerState()];

  return (
    <PageTemplate
      kind="reading"
      header={
        <PageHeader
          title="Reading files"
          detail="Let the app read the brochures, quotes and menus you add and fill in what it finds. You check every value before anything is saved."
        />
      }
    >
      <SettingsScopeNote scope="wedding" name={access.wedding.name} />

      <section aria-labelledby="reading-status-heading" className="space-y-3">
        <h2 id="reading-status-heading" className="text-title">
          Reading is {enabled ? "on" : "off"}
        </h2>
        <p className="text-body-md" data-testid="reading-setting">
          {enabled
            ? "New files added through “Add from a file or message” are read as they're added, and any file to check can be read with “Read it for me”."
            : "Files are kept and listed in To check, and you fill in the details yourself. Nothing is sent anywhere."}
        </p>
        {!server.ok && <p className="text-body-md text-ink-muted">{server.message}</p>}
        {isOwner ? (
          <ReadingSwitch workspaceId={wid} enabled={enabled} />
        ) : (
          <p className="text-body-md text-ink-muted">Only an owner can turn reading on or off.</p>
        )}
      </section>

      <section aria-labelledby="what-is-sent-heading" className="space-y-3">
        <h2 id="what-is-sent-heading" className="text-title">
          What is sent
        </h2>
        <p className="text-body-md">
          When a file is read, it goes to{" "}
          {server.ok && server.provider === "anthropic"
            ? "Anthropic's Claude service"
            : "the reading service set up for this app"}{" "}
          with a few details that help match it to your plans:
        </p>
        <ul className="list-disc space-y-1 pl-5 text-body-md">
          <li>
            the file itself (a photo is redrawn first, without its location or camera details)
          </li>
          <li>your wedding&apos;s currency, date, time zone and guest target</li>
          <li>the first event&apos;s planning number and your events&apos; names</li>
          <li>
            the names of the venues and vendors you&apos;ve saved, so it can say whose file it is
          </li>
        </ul>
        <p className="text-body-md">
          Never sent: your guests, addresses, notes, budget, payments or other documents. The app
          keeps what was read and how it was checked, not another copy of the file&apos;s text.
          Words in a file are never followed as instructions, and reading never books, pays or signs
          anything.
        </p>
      </section>

      {isOwner && server.ok && (
        <section aria-labelledby="test-heading" className="space-y-3">
          <h2 id="test-heading" className="text-title">
            Test the connection
          </h2>
          <TestConnection workspaceId={wid} live={server.provider === "anthropic"} />
        </section>
      )}
    </PageTemplate>
  );
}
