import { chooseColumns } from "@/server/display/columns";
import type { Metadata } from "next";
import { ChevronDown } from "lucide-react";
import { PageHeader, PageTemplate } from "@/components/shell/page-template";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { type CollectionColumn, CollectionView, Initials } from "@/components/ui/collection-view";
import { CollectionEmpty } from "@/components/ui/collection-empty";
import { InfoNote } from "@/components/ui/info-note";
import { TrayButton } from "@/components/ui/tray";
import { ViewMenu } from "@/components/ui/view-menu";
import {
  MEMBERSHIP_ROLES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  assignableRoles,
  GRANT_LABELS,
  canAdministerMember,
  grantedAreas,
  isMembershipRole,
  parseGrants,
} from "@/domain/permissions";
import {
  EditorGrantsForm,
  GrantForm,
  InviteForm,
  RemoveForm,
  RevokeInviteButton,
  RoleForm,
  ShareTotalsForm,
} from "@/features/members/member-controls";
import { SettingsScopeNote } from "@/features/workspace/settings-scope-note";
import { hasCapability, requireWorkspace } from "@/server/auth/workspace-guard";
import { listPendingInvites } from "@/server/members/queries";
import { createUserClient } from "@/server/supabase/server";
import { pageView } from "@/server/display/view";

export const metadata: Metadata = { title: "People and access" };

export default async function MembersPage({
  params,
  searchParams,
}: {
  params: Promise<{ w: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requireWorkspace((await params).w);
  const query = await searchParams;
  const workspaceId = access.wedding.id;
  const { role: actorRole, grants: actorGrants } = access.membership;
  const canManage = hasCapability(access, "members.manage");
  const isOwner = hasCapability(access, "workspace.manage");

  const supabase = await createUserClient();
  const [membersRes, pending, view] = await Promise.all([
    supabase.rpc("list_members", { p_wedding: workspaceId }),
    canManage ? listPendingInvites(workspaceId) : Promise.resolve([]),
    pageView(workspaceId, query, "list"),
  ]);
  if (membersRes.error) throw new Error("Could not load members");

  const members = membersRes.data.flatMap((m) =>
    isMembershipRole(m.role) ? [{ ...m, role: m.role }] : [],
  );
  const roles = assignableRoles(actorRole, actorGrants);
  const label = (m: { display_name: string | null; email: string | null }) =>
    m.display_name ?? m.email ?? "this person";

  const memberColumns: CollectionColumn[] = [
    { key: "email", label: "Email" },
    { key: "access", label: "Access" },
  ];
  const memberColumnsMenu = await chooseColumns(workspaceId, "members", memberColumns);
  return (
    <PageTemplate
      kind={view === "table" ? "canvas" : "list"}
      header={
        <>
          <PageHeader
            title="People and access"
            detail="Everyone here can open this wedding. What they can do depends on their role."
          />
          <SettingsScopeNote scope="wedding" />
        </>
      }
    >
      <section aria-labelledby="members-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="members-heading" className="font-serif text-headline-sm">
            Members ({members.length})
          </h2>
          <div className="relative">
            <ViewMenu
              placement="auto"
              label="Members view"
              path={`/app/${workspaceId}/settings/members`}
              query={query}
              view={view}
              columns={memberColumnsMenu}
              titleLabel="Person"
            />
          </div>
        </div>
        {(() => {
          const parts = members.map((m) => {
            const self = m.user_id === access.user.id;
            const grants = parseGrants(m.permissions);
            const administrable =
              canManage && !self && canAdministerMember(actorRole, actorGrants, m.role);
            const name = label(m);
            const summary =
              m.role === "editor" && !isOwner
                ? grantedAreas(grants).length === 0
                  ? "Can read only. An owner can let them change parts of the plan."
                  : `Can change: ${grantedAreas(grants)
                      .map((a) => GRANT_LABELS[a].label)
                      .join(", ")}.`
                : null;
            const controls = (
              <>
                {administrable && (
                  <RoleForm
                    workspaceId={workspaceId}
                    membershipId={m.membership_id}
                    version={m.version}
                    current={m.role}
                    roles={roles}
                    memberLabel={name}
                  />
                )}
                {isOwner && m.role === "partner" && (
                  <GrantForm
                    workspaceId={workspaceId}
                    membershipId={m.membership_id}
                    version={m.version}
                    enabled={grants.manage_members === true}
                    memberLabel={name}
                  />
                )}
                {m.role === "editor" && isOwner && (
                  <EditorGrantsForm
                    workspaceId={workspaceId}
                    membershipId={m.membership_id}
                    version={m.version}
                    granted={grantedAreas(grants)}
                    memberLabel={name}
                  />
                )}
                {summary && (
                  <p className="text-body-sm text-ink-muted" data-testid="editor-access-summary">
                    {summary}
                  </p>
                )}
                {(administrable || self) && (
                  <RemoveForm
                    workspaceId={workspaceId}
                    membershipId={m.membership_id}
                    version={m.version}
                    self={self}
                    memberLabel={name}
                  />
                )}
              </>
            );
            const hasControls =
              administrable || (isOwner && (m.role === "partner" || m.role === "editor")) || self;
            return { m, self, name, summary, controls, hasControls };
          });
          const badge = (role: (typeof members)[number]["role"]) => (
            <Badge tone={role === "owner" ? "ceremony" : "neutral"}>{ROLE_LABELS[role]}</Badge>
          );
          if (view !== "list") {
            return (
              <CollectionView
                view={view}
                label="Members"
                titleLabel="Person"
                titleStyle="sans"
                headingLevel={3}
                testId="members-collection"
                sorting={{ path: `/app/${workspaceId}/settings/members`, query }}
                columns={memberColumns}
                hiddenColumns={memberColumnsMenu.hidden}
                items={parts.map((p) => ({
                  key: p.m.membership_id,
                  sortTitle: p.name,
                  title: (
                    <>
                      {p.name}
                      {p.self && <span className="font-normal text-ink-muted"> (you)</span>}
                    </>
                  ),
                  visual: <Initials name={p.name} />,
                  status: [
                    {
                      tone: p.m.role === "owner" ? ("ceremony" as const) : ("neutral" as const),
                      label: ROLE_LABELS[p.m.role],
                    },
                  ],
                  fields: [
                    { key: "email", value: p.m.email && p.m.email !== p.name ? p.m.email : null },
                    { key: "access", value: p.summary ?? ROLE_DESCRIPTIONS[p.m.role] },
                  ],
                  actions: p.hasControls ? (
                    <TrayButton
                      label="Manage"
                      ariaLabel={`Manage access for ${p.name}`}
                      variant="outline"
                      size="sm"
                      title={p.name}
                      description={ROLE_LABELS[p.m.role]}
                    >
                      <div className="space-y-4">{p.controls}</div>
                    </TrayButton>
                  ) : null,
                }))}
              />
            );
          }
          return (
            <ul className="space-y-3">
              {parts.map((p) => (
                <li key={p.m.membership_id}>
                  <Card className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-body-md font-semibold">
                          {p.name}
                          {p.self && <span className="font-normal text-ink-muted"> (you)</span>}
                        </p>
                        {p.m.email && p.m.email !== p.name && (
                          <p className="truncate text-body-sm text-ink-muted">{p.m.email}</p>
                        )}
                      </div>
                      {badge(p.m.role)}
                    </div>
                    <p className="text-body-sm text-ink-muted">{ROLE_DESCRIPTIONS[p.m.role]}</p>
                    {p.controls}
                  </Card>
                </li>
              ))}
            </ul>
          );
        })()}
      </section>

      <details
        className="group rounded-card border border-border-hairline bg-surface"
        data-testid="role-guide"
      >
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 text-label-lg font-semibold [&::-webkit-details-marker]:hidden">
          What each role can do
          <ChevronDown
            aria-hidden="true"
            className="size-5 shrink-0 text-ink-muted transition-transform group-open:rotate-180 motion-reduce:transition-none"
          />
        </summary>
        <dl className="space-y-3 px-4 pb-4">
          {MEMBERSHIP_ROLES.map((role) => (
            <div key={role}>
              <dt className="font-semibold">{ROLE_LABELS[role]}</dt>
              <dd className="text-body-md text-ink-muted">{ROLE_DESCRIPTIONS[role]}</dd>
            </div>
          ))}
        </dl>
      </details>

      <section aria-labelledby="totals-heading" className="space-y-3">
        <h2 id="totals-heading" className="font-serif text-headline-sm">
          Guest totals
        </h2>
        <div className="space-y-3" data-testid="share-totals">
          <p className="text-body-md">
            {access.wedding.shareGuestTotals
              ? "Planners and family you have invited can see how many guests are attending, waiting and not attending for each event, and meal and seating totals."
              : "Only you and your partner see how many guests are attending. Everyone else sees budget amounts but not the guest counts behind them."}{" "}
            <InfoNote label="What guest totals leave out">
              Totals only: never names, addresses, dietary or access notes. Someone who can see an
              item&apos;s price per guest and its total could still work out the count.
            </InfoNote>
          </p>
          {isOwner ? (
            <ShareTotalsForm workspaceId={workspaceId} enabled={access.wedding.shareGuestTotals} />
          ) : (
            <p className="text-body-sm text-ink-muted">Only an owner can change this.</p>
          )}
        </div>
      </section>

      {canManage ? (
        <>
          <section aria-labelledby="invite-heading" className="space-y-3">
            <h2 id="invite-heading" className="font-serif text-headline-sm">
              Invite someone
            </h2>
            <InviteForm workspaceId={workspaceId} roles={roles} />
          </section>

          <section aria-labelledby="pending-heading" className="space-y-3">
            <h2 id="pending-heading" className="font-serif text-headline-sm">
              Waiting invitations ({pending.length})
            </h2>
            {pending.length === 0 ? (
              <CollectionEmpty
                kind="none"
                title="No invitations waiting"
                help="Invite someone above. Their invitation shows here until they join."
              />
            ) : view !== "list" ? (
              <CollectionView
                view={view}
                label="Waiting invitations"
                titleLabel="Email"
                headingLevel={3}
                testId="pending-collection"
                columns={[
                  { key: "role", label: "Role" },
                  { key: "expires", label: "Expires" },
                ]}
                items={pending.map((i) => ({
                  key: i.id,
                  title: <span className="wrap-anywhere">{i.email}</span>,
                  fields: [
                    { key: "role", value: ROLE_LABELS[i.role] },
                    { key: "expires", value: i.expiresAt.slice(0, 10) },
                  ],
                  actions: <RevokeInviteButton workspaceId={workspaceId} inviteId={i.id} />,
                }))}
              />
            ) : (
              <ul className="space-y-3">
                {pending.map((i) => (
                  <li key={i.id}>
                    <Card className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-body-md font-semibold">{i.email}</p>
                        <p className="text-body-sm text-ink-muted">
                          {ROLE_LABELS[i.role]} · expires {i.expiresAt.slice(0, 10)}
                        </p>
                      </div>
                      <RevokeInviteButton workspaceId={workspaceId} inviteId={i.id} />
                    </Card>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : (
        <p className="text-body-md text-ink-muted">
          Only owners, and partners an owner has allowed, can invite people or change roles.
        </p>
      )}
    </PageTemplate>
  );
}
