"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Menu, PanelLeftOpen } from "lucide-react";
import { toast } from "sonner";

import { AutonomousAgentPage } from "@/components/work/autonomous-agent-page";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { COWORKER_LABEL } from "@/lib/work/coworkers/coworker-labels";
import { ComputerPanelResizer, useComputerPanelWidth } from "./computer-panel-resizer";
import { authFetch, type Slave } from "./slave-api";
import { SlaveAvatar } from "./slave-avatar";
import { SlaveChannel } from "./slave-channel";
import { WindowsComputerPanel } from "./windows-computer-panel";
import { SlaveEditorDialog } from "./slave-editor-dialog";
import { SlaveRosterGrid } from "./slave-roster-grid";
import { SlaveRosterRail, type WorkspaceView } from "./slave-roster-rail";
import { useSlaveWorkspace } from "./use-slave-workspace";
import { useBusinessRole } from "@/lib/business-accounts/use-business-role";
import { EmployeeInviteDialog } from "./employee-invite-dialog";
import { useTeamRoster, type EmployeeInvite } from "./use-team-roster";

const RAIL_COLLAPSED_KEY = "rearvy.workers.railCollapsed";
const VIEWS = new Set<WorkspaceView>(["chat", "roster", "tasks"]);

/**
 * The workers workspace: a rail of who is on your roster, the conversation with
 * the one you have open, and a live computer beside it. Roster and tasks open
 * in the same space.
 *
 * Where you are lives in the address (`?slave=`, `?view=`, `?computer=1`), so a
 * link, a reload and the back button all land where you were.
 */
export function SlaveWorkspace({ embedded = false }: { embedded?: boolean } = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const pageSearch = useSearchParams();
  const [panelSearch, setPanelSearch] = useState(() => new URLSearchParams());
  const search = embedded ? panelSearch : pageSearch;
  const workspace = useSlaveWorkspace();
  const { confirm, confirmDialog } = useConfirm();
  const businessRole = useBusinessRole();
  const team = useTeamRoster(businessRole === "owner");
  const [invite, setInvite] = useState<EmployeeInvite | null>(null);

  // The Boss is fixed. If an owner's default agent is missing (deleted before it was fixed),
  // asking for the default conversation recreates it, once, and the roster reloads.
  const bossRestored = useRef(false);
  const { loading: rosterLoading, slaves: rosterSlaves, reload: reloadRoster } = workspace;
  useEffect(() => {
    if (businessRole !== "owner" || rosterLoading || bossRestored.current) return;
    if (rosterSlaves.some((slave) => slave.is_default)) return;
    bossRestored.current = true;
    void authFetch("/api/work/agent/conversation")
      .then(() => reloadRoster())
      .catch(() => {
        bossRestored.current = false;
      });
  }, [businessRole, rosterLoading, rosterSlaves, reloadRoster]);
  const [railOpen, setRailOpen] = useState(false);
  // Wide screens can fold the rail away; the choice is remembered on this device.
  const [railCollapsed, setRailCollapsedState] = useState(false);
  useEffect(() => {
    try {
      setRailCollapsedState(window.localStorage.getItem(RAIL_COLLAPSED_KEY) === "1");
    } catch {
      // Storage can be blocked; the rail then simply starts open.
    }
  }, []);
  const setRailCollapsed = useCallback((collapsed: boolean) => {
    setRailCollapsedState(collapsed);
    try {
      window.localStorage.setItem(RAIL_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch {
      // Not remembered; it still works for this visit.
    }
  }, []);
  const [editor, setEditor] = useState<{ slave: Slave | null } | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const computerRef = useRef<HTMLElement>(null);
  const [computerWidth, setComputerWidth] = useComputerPanelWidth();
  const [resizingComputer, setResizingComputer] = useState(false);

  const requestedView = search.get("view");
  const view: WorkspaceView = VIEWS.has(requestedView as WorkspaceView)
    ? (requestedView as WorkspaceView)
    : "chat";
  const slaveParam = search.get("slave");
  const computerParam = search.get("computer");

  const selected = useMemo(
    () =>
      workspace.slaves.find((slave) => slave.id === slaveParam) ??
      workspace.slaves.find((slave) => slave.is_default) ??
      workspace.slaves[0] ??
      null,
    [workspace.slaves, slaveParam]
  );

  // The computer opens by itself while the worker is working, so you can watch
  // it; closing it is remembered for the visit.
  const computerOpen =
    computerParam === "1" ||
    (!embedded && computerParam === null && selected !== null && workspace.statusOf(selected).state === "working");

  const navigate = useCallback(
    (changes: Record<string, string | null>) => {
      const params = new URLSearchParams(search.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) params.delete(key);
        else params.set(key, value);
      }
      if (embedded) {
        setPanelSearch(params);
        return;
      }
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [embedded, pathname, router, search]
  );

  const openSlave = useCallback(
    (slave: Slave) => {
      navigate({ slave: slave.id, view: null });
      setRailOpen(false);
    },
    [navigate]
  );
  const openView = useCallback(
    (next: Exclude<WorkspaceView, "chat">) => {
      navigate({ view: next });
      setRailOpen(false);
    },
    [navigate]
  );

  const pendingApprovals = workspace.actionRequests.length;
  const atLimit = workspace.slaves.length >= workspace.rosterLimit;

  /**
   * "+" adds a worker straight away with a free default name and opens its
   * chat. Its name, title and role are filled in from what the owner tells it;
   * the edit view stays available from settings.
   */
  const createBlankSlave = useCallback(async () => {
    if (creating) return;
    if (workspace.slaves.length >= workspace.rosterLimit) {
      setCreateError(`Your roster is full. Delete one to add another.`);
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const base = `New ${COWORKER_LABEL.singular.toLowerCase()}`;
      const taken = new Set(workspace.slaves.map((slave) => slave.name.toLowerCase()));
      let name = base;
      for (let number = 2; taken.has(name.toLowerCase()); number += 1) name = `${base} ${number}`;
      const payload = await authFetch("/api/work/coworkers", {
        method: "POST",
        body: JSON.stringify({ name, title: "", role: "", abilityIds: null, computer: "auto" }),
      });
      const created = payload.coworker as Slave | undefined;
      await workspace.reload();
      // No form: the worker is set up by chatting with it (or through Maria).
      if (created) openSlave(created);
    } catch (failure) {
      setCreateError(failure instanceof Error ? failure.message : "Could not add a new one. Try again.");
    } finally {
      setCreating(false);
    }
  }, [creating, openSlave, workspace]);

  /** Right-click, Delete: asks first (it cannot be undone), then removes the worker and leaves its chat if it was open. */
  const deleteSlave = useCallback(
    async (slave: Slave) => {
      const confirmed = await confirm({
        title: `Delete ${slave.name} for good?`,
        description: slave.is_default
          ? `${slave.name} is your main assistant. Deleting it stops its tasks and resets it to a blank one. This can't be undone.`
          : `${slave.name} stops working (any unfinished tasks are canceled) and leaves your roster, and its saved files and conversation are removed. This can't be undone.`,
        confirmLabel: "Delete",
        destructive: true,
      });
      if (!confirmed) return;
      try {
        await authFetch(`/api/work/coworkers/${encodeURIComponent(slave.id)}`, { method: "DELETE" });
        await workspace.reload();
        if (search.get("slave") === slave.id) navigate({ slave: null, view: "roster" });
        toast.success(`${slave.name} was deleted.`);
      } catch (failure) {
        toast.error(failure instanceof Error ? failure.message : `Could not delete ${slave.name}. Try again.`);
      }
    },
    [confirm, navigate, search, workspace],
  );

  const renderRail = (onCollapse?: () => void) => (
    <SlaveRosterRail
      onCollapse={onCollapse}
      slaves={workspace.slaves}
      selectedId={selected?.id ?? null}
      view={view}
      statusOf={workspace.statusOf}
      pendingApprovals={pendingApprovals}
      onOpen={openSlave}
      onNavigate={openView}
      onCreate={() => void createBlankSlave()}
      onDelete={(slave) => void deleteSlave(slave)}
      businessRole={businessRole}
      people={team.people}
      inviting={team.inviting}
      onInvite={() =>
        void team.createInvite().then((created) => {
          if ("invite" in created) setInvite(created.invite);
          else toast.error(created.error);
        })
      }
    />
  );

  let center: React.ReactNode;
  if (workspace.loading && workspace.slaves.length === 0) {
    center = (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground" role="status">
        Loading your {COWORKER_LABEL.plural.toLowerCase()}…
      </div>
    );
  } else if (workspace.error && workspace.slaves.length === 0) {
    center = (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <p role="alert" className="text-sm text-destructive">
          {workspace.error}
        </p>
        <button
          type="button"
          onClick={() => void workspace.reload()}
          className="rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-foreground/5"
        >
          Try again
        </button>
      </div>
    );
  } else if (view === "roster") {
    center = (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SlaveRosterGrid
          slaves={workspace.slaves}
          statusOf={workspace.statusOf}
          limit={workspace.rosterLimit}
          onOpen={openSlave}
          onEdit={(slave) => setEditor({ slave })}
          onCreate={() => void createBlankSlave()}
        />
      </div>
    );
  } else if (view === "tasks") {
    center = (
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <AutonomousAgentPage
          coworker={
            selected
              ? { id: selected.id, name: selected.name, isDefault: selected.is_default }
              : null
          }
        />
      </div>
    );
  } else if (selected) {
    center = (
      <SlaveChannel
        key={selected.id}
        slave={selected}
        workspace={workspace}
        computerOpen={computerOpen}
        onToggleComputer={() => navigate({ computer: computerOpen ? "0" : "1" })}
        onOpenSettings={() => setEditor({ slave: selected })}
      />
    );
  } else {
    center = null;
  }

  const showComputer = view === "chat" && computerOpen && selected !== null;

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 overflow-hidden bg-background">
      {embedded || railCollapsed ? null : (
        <div className="hidden w-64 shrink-0 border-r border-border/70 lg:block xl:w-72">
          {renderRail(() => setRailCollapsed(true))}
        </div>
      )}

      <Sheet open={railOpen} onOpenChange={setRailOpen}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>{COWORKER_LABEL.plural}</SheetTitle>
            <SheetDescription>Choose a {COWORKER_LABEL.singular.toLowerCase()} or a section.</SheetDescription>
          </SheetHeader>
          {renderRail()}
        </SheetContent>
      </Sheet>

      <main className={cn("min-h-0 min-w-0 flex-1 flex-col", embedded && showComputer ? "hidden" : "flex")}>
        <div className={cn("flex items-center gap-2 border-b border-border/70 px-3 py-2", !embedded && !railCollapsed && "lg:hidden")}>
          <button
            type="button"
            onClick={() => setRailOpen(true)}
            aria-label={`Open ${COWORKER_LABEL.plural.toLowerCase()}`}
            className={cn("inline-flex size-8 items-center justify-center rounded-md hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", !embedded && "lg:hidden")}
          >
            <Menu className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setRailCollapsed(false)}
            aria-label="Open sidebar"
            className={cn("hidden size-8 items-center justify-center rounded-md hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", !embedded && "lg:inline-flex")}
          >
            <PanelLeftOpen className="size-4" aria-hidden />
          </button>
          {selected ? (
            <>
              <SlaveAvatar name={selected.name} seed={selected.avatar_seed} size={22} />
              <span className="truncate text-sm font-medium">{selected.name}</span>
            </>
          ) : null}
        </div>
        {createError ? (
          <p role="alert" className="px-4 py-2 text-xs text-destructive">
            {createError}
          </p>
        ) : null}
        {center}
      </main>

      {showComputer && embedded ? (
        <WindowsComputerPanel className="w-full" onClose={() => navigate({ computer: "0" })} />
      ) : showComputer && selected ? (
        <>
          <ComputerPanelResizer
            panelRef={computerRef}
            width={computerWidth}
            onWidthChange={setComputerWidth}
            onDraggingChange={setResizingComputer}
          />
          <WindowsComputerPanel
            ref={computerRef}
            onClose={() => navigate({ computer: "0" })}
            resizing={resizingComputer}
            style={
              computerWidth === null
                ? undefined
                : ({ "--slave-computer-width": `${computerWidth}px` } as React.CSSProperties)
            }
            className={cn(
              "fixed inset-0 z-40 w-full lg:static lg:inset-auto lg:z-auto lg:shrink-0",
              computerWidth === null ? "lg:w-[26rem] xl:w-[30rem]" : "lg:w-[var(--slave-computer-width)]"
            )}
          />
        </>
      ) : null}

      {confirmDialog}
      <EmployeeInviteDialog invite={invite} onClose={() => setInvite(null)} />

      <SlaveEditorDialog
        slave={editor?.slave ?? null}
        open={editor !== null}
        abilities={workspace.abilities}
        atLimit={atLimit}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
        onSaved={(slave, kind) => {
          void workspace.reload();
          if (kind === "created" && slave) openSlave(slave);
          if (kind === "deleted") navigate({ slave: null, view: "roster" });
        }}
      />
    </div>
  );
}
