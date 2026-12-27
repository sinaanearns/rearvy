"use client";

import { useCallback, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from "react";
import Link from "next/link";
import {
  ChevronRight,
  LayoutGrid,
  PanelLeftClose,
  Pin,
  Plus,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { COWORKER_LABEL } from "@/lib/work/coworkers/coworker-labels";
import type { CoworkerStatus } from "@/lib/work/coworkers/coworker-status";
import type { Slave } from "./slave-api";
import { SlaveAvatar, StatusDot } from "./slave-avatar";
import { SlaveContextMenu, type SlaveMenuTarget } from "./slave-context-menu";
import type { TeamPerson } from "./use-team-roster";
import type { BusinessRoleClaim } from "@/lib/business-accounts/use-business-role";

export type WorkspaceView = "chat" | "roster" | "tasks";

type Props = {
  slaves: Slave[];
  selectedId: string | null;
  view: WorkspaceView;
  statusOf: (slave: Slave) => CoworkerStatus;
  pendingApprovals: number;
  onOpen: (slave: Slave) => void;
  onNavigate: (view: Exclude<WorkspaceView, "chat">) => void;
  onCreate: () => void;
  /** Right-clicking a worker offers Delete; the caller confirms and performs it. */
  onDelete?: (slave: Slave) => void;
  /**
   * Business accounts. An owner sees the fixed Boss agent above the people they
   * invite, and "+" mints an invite link instead of adding an agent. An
   * employee sees only their own agent, labelled Assistant.
   */
  businessRole?: BusinessRoleClaim;
  people?: TeamPerson[];
  inviting?: boolean;
  onInvite?: () => void;
  /** Wide screens: shows a button that folds the rail away. */
  onCollapse?: () => void;
  className?: string;
};

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-2 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
      {children}
    </p>
  );
}

function Row({
  slave,
  active,
  status,
  onOpen,
  onMenu,
}: {
  slave: Slave;
  active: boolean;
  status: CoworkerStatus;
  onOpen: () => void;
  /** Opens the context menu at a screen point. */
  onMenu?: (slave: Slave, point: { x: number; y: number }) => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        onContextMenu={
          onMenu
            ? (event: ReactMouseEvent<HTMLButtonElement>) => {
                event.preventDefault();
                onMenu(slave, { x: event.clientX, y: event.clientY });
              }
            : undefined
        }
        onKeyDown={
          onMenu
            ? (event: ReactKeyboardEvent<HTMLButtonElement>) => {
                // The Menu key and Shift+F10 open the same menu, so it is not mouse-only.
                if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                  event.preventDefault();
                  const box = event.currentTarget.getBoundingClientRect();
                  onMenu(slave, { x: box.left + 24, y: box.bottom - 4 });
                }
              }
            : undefined
        }
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active && "bg-foreground/5"
        )}
      >
        <SlaveAvatar name={slave.name} seed={slave.avatar_seed} size={30} working={status.state === "working"} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{slave.name}</span>
            {slave.pinned_at ? (
              <Pin aria-label="Pinned" className="size-3 shrink-0 text-muted-foreground" />
            ) : null}
          </span>
          <span className={cn("block truncate text-xs", status.state === "working" ? "font-medium text-sky-400" : "text-muted-foreground")}>
            {status.state === "idle" ? slave.title || "Ready" : status.label}
            {status.state !== "idle" && slave.title ? ` · ${slave.title}` : ""}
          </span>
        </span>
        <StatusDot state={status.state} label={status.label} />
      </button>
    </li>
  );
}

const LINKS: Array<{
  view: Exclude<WorkspaceView, "chat">;
  label: string;
  Icon: typeof LayoutGrid;
}> = [
  { view: "roster", label: `All ${COWORKER_LABEL.plural.toLowerCase()}`, Icon: LayoutGrid },
];

/**
 * The left rail: who is on the roster and what each is doing, plus the places
 * you manage them from. Pinned workers float to the top; hidden ones fold away.
 */
export function SlaveRosterRail({
  slaves,
  selectedId,
  view,
  statusOf,
  pendingApprovals,
  onOpen,
  onNavigate,
  onCreate,
  onDelete,
  businessRole = null,
  people = [],
  inviting = false,
  onInvite,
  onCollapse,
  className,
}: Props) {
  const [showHidden, setShowHidden] = useState(false);
  const [menu, setMenu] = useState<{ target: SlaveMenuTarget; point: { x: number; y: number } } | null>(null);
  const openMenu = useCallback(
    (slave: Slave, point: { x: number; y: number }) => setMenu({ target: { id: slave.id, name: slave.name, isDefault: Boolean(slave.is_default) }, point }),
    [],
  );
  const closeMenu = useCallback(() => setMenu(null), []);
  const menuHandler = onDelete ? openMenu : undefined;
  const isOwner = businessRole === "owner";
  const isEmployee = businessRole === "employee";
  const { boss, pinned, others, hidden } = useMemo(() => {
    // A retired worker folds away with the hidden ones; it is history, not roster.
    const visible = slaves.filter((slave) => !slave.hidden_at && !slave.retired_at);
    // The owner's default agent is the Boss: fixed above everyone, never in the lists below.
    const boss = isOwner ? (visible.find((slave) => slave.is_default) ?? null) : null;
    const rest = boss ? visible.filter((slave) => slave.id !== boss.id) : visible;
    return {
      boss,
      pinned: rest.filter((slave) => slave.pinned_at),
      others: rest.filter((slave) => !slave.pinned_at),
      hidden: slaves.filter((slave) => slave.hidden_at || slave.retired_at),
    };
  }, [slaves, isOwner]);
  const heading = isEmployee ? "Assistant" : COWORKER_LABEL.plural;

  return (
    <nav
      aria-label={heading}
      className={cn("flex h-full min-h-0 flex-col bg-sidebar/40", className)}
    >
      {onCollapse ? (
        <div className="flex justify-end px-2 pt-2">
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Close sidebar"
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PanelLeftClose className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
      {isOwner ? (
        <div className="px-2 pt-3">
          <h2 className="px-1 pb-1 text-sm font-semibold tracking-tight">Boss</h2>
          {boss ? (
            <ul>
              <Row
                slave={boss}
                status={statusOf(boss)}
                active={view === "chat" && boss.id === selectedId}
                onOpen={() => onOpen(boss)}
              />
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 px-3 pb-2 pt-3">
        <h2 className="text-sm font-semibold tracking-tight">{heading}</h2>
        {isEmployee ? null : (
          <button
            type="button"
            onClick={isOwner ? onInvite : onCreate}
            disabled={isOwner && inviting}
            aria-label={isOwner ? "Invite an employee" : `Add a ${COWORKER_LABEL.singular.toLowerCase()}`}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          >
            <Plus className="size-4" aria-hidden />
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {isOwner ? (
          <>
            {people.length > 0 ? (
              <ul className="space-y-0.5">
                {people.map((person) => (
                  <li key={person.id}>
                    <Link
                      href="/team"
                      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <SlaveAvatar name={person.employeeName} seed={person.id} size={30} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{person.employeeName}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {person.status === "disabled" ? "Disabled" : "Employee"}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-2 py-2 text-xs text-muted-foreground">
                No employees yet. Use + to create an invite link.
              </p>
            )}
            {pinned.length + others.length > 0 ? <SectionLabel>Agents</SectionLabel> : null}
          </>
        ) : null}
        {pinned.length > 0 ? (
          <>
            <p className="px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Pinned
            </p>
            <ul className="space-y-0.5">
              {pinned.map((slave) => (
                <Row
                  key={slave.id}
                  slave={slave}
                  status={statusOf(slave)}
                  active={view === "chat" && slave.id === selectedId}
                  onOpen={() => onOpen(slave)}
                  onMenu={menuHandler}
                />
              ))}
            </ul>
            {others.length > 0 ? (
              <p className="px-2 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                All
              </p>
            ) : null}
          </>
        ) : null}
        <ul className="space-y-0.5">
          {others.map((slave) => (
            <Row
              key={slave.id}
              slave={slave}
              status={statusOf(slave)}
              active={view === "chat" && slave.id === selectedId}
              onOpen={() => onOpen(slave)}
                  onMenu={menuHandler}
            />
          ))}
        </ul>

        {hidden.length > 0 ? (
          <div className="pt-3">
            <button
              type="button"
              onClick={() => setShowHidden((value) => !value)}
              aria-expanded={showHidden}
              className="flex w-full items-center gap-1 px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground hover:text-foreground"
            >
              <ChevronRight
                aria-hidden
                className={cn("size-3 transition-transform", showHidden && "rotate-90")}
              />
              Hidden &amp; retired ({hidden.length})
            </button>
            {showHidden ? (
              <ul className="space-y-0.5">
                {hidden.map((slave) => (
                  <Row
                    key={slave.id}
                    slave={slave}
                    status={statusOf(slave)}
                    active={view === "chat" && slave.id === selectedId}
                    onOpen={() => onOpen(slave)}
                  onMenu={menuHandler}
                  />
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="border-t border-border/70 p-2">
        <ul className="space-y-0.5">
          {LINKS.map(({ view: target, label, Icon }) => (
            <li key={target}>
              <button
                type="button"
                onClick={() => onNavigate(target)}
                aria-current={view === target ? "page" : undefined}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  view === target && "bg-foreground/5 text-foreground"
                )}
              >
                <Icon className="size-4" aria-hidden />
                <span className="flex-1">{label}</span>
                {target === "tasks" && pendingApprovals > 0 ? (
                  <span
                    className="rounded-full bg-amber-500/15 px-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400"
                    aria-label={`${pendingApprovals} waiting for your approval`}
                  >
                    {pendingApprovals}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      </div>
      {menu && onDelete ? (
        <SlaveContextMenu
          target={menu.target}
          point={menu.point}
          onClose={closeMenu}
          onDelete={(target) => {
            const slave = slaves.find((entry) => entry.id === target.id);
            if (slave) onDelete(slave);
          }}
        />
      ) : null}
    </nav>
  );
}
