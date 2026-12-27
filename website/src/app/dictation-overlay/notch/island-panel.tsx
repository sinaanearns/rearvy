"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type Dispatch,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { AlertTriangle, ExternalLink, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { isActionableCard } from "@/lib/voice/notch/notch-cards";
import type { NotchState } from "@/lib/voice/notch/notch-state";
import { formatReminderTime } from "@/lib/voice/notch/notch-format";
import {
  elapsedMs,
  formatClock,
  formatProgress,
  isStale,
  type IslandAction,
  type IslandActionId,
  type IslandActivity,
  type IslandActivityKind,
  type IslandSelection,
} from "@/lib/voice/notch/island/island-activity";
import { compactParts, compactText } from "@/lib/voice/notch/island/island-registry";
import type { IslandUiAction, IslandUiState } from "@/lib/voice/notch/island/island-state";
import { MariaOrbButton } from "./notch-icons";
import { NotchShell } from "./notch-shell";
import { AutoHeight, CardView, KeyCap, type NotchHandlers } from "./notch-overlay";
import styles from "./notch.module.css";

/** The existing blue and quiet pills from the notetaker prompt, so actions look like the rest of Maria. */
const PRIMARY_PILL =
  "inline-flex h-[30px] items-center justify-center gap-1.5 rounded-full bg-[#2f6bed] px-4 text-[13px] font-semibold text-white transition hover:bg-[#4379f0] focus-visible:outline-2 focus-visible:outline-white/60 disabled:opacity-60";
const QUIET_PILL =
  "inline-flex h-[30px] items-center justify-center gap-1.5 rounded-full bg-white/10 px-3.5 text-[12.5px] font-medium text-white/85 transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-white/60 disabled:opacity-60";
const SECTION_LABEL = "text-[10.5px] font-semibold uppercase tracking-wide text-white/45";

export type IslandHandlers = {
  /** Runs one of an activity's own supported actions. */
  onAction: (activity: IslandActivity, action: IslandActionId) => void;
  /** Opens a piece of evidence after the server rechecks access. */
  onOpenEvidence: (activity: IslandActivity, evidenceId: string) => void;
};

type ExpandedProps = {
  activity: IslandActivity;
  now: number;
  notch: NotchState;
  handlers: NotchHandlers;
  island: IslandHandlers;
  shortcutLabel: string;
};

function Actions({ activity, island, skip = [] }: { activity: IslandActivity; island: IslandHandlers; skip?: IslandActionId[] }) {
  const actions = activity.actions.filter((action) => !skip.includes(action.id));
  if (actions.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {actions.map((action: IslandAction) => (
        <button
          key={action.id}
          type="button"
          onClick={() => island.onAction(activity, action.id)}
          className={action.primary ? PRIMARY_PILL : QUIET_PILL}
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="mt-3 first:mt-0">
      <h3 className={SECTION_LABEL}>{label}</h3>
      {children}
    </section>
  );
}

function Lines({ items, tone = "fact" }: { items: readonly string[]; tone?: "fact" | "guess" }) {
  return (
    <ul className="mt-1 space-y-1">
      {items.map((item) => (
        <li key={item} className={`break-words text-[12.5px] leading-5 ${tone === "guess" ? "italic text-white/70" : "text-white/90"}`}>
          {item}
        </li>
      ))}
    </ul>
  );
}

function StatusNote({ activity, now }: { activity: IslandActivity; now: number }) {
  const stale = isStale(activity, now);
  if (!stale && activity.status !== "failed") return null;
  return (
    <p role="status" className="mb-2 flex items-start gap-1.5 text-[12px] leading-5 text-amber-200">
      <AlertTriangle className="mt-1 h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{stale ? "This information may be out of date. Maria could not refresh it." : "This did not finish."}</span>
    </p>
  );
}

function Detail({ activity }: { activity: IslandActivity }) {
  return activity.detail ? <p className="break-words text-[12.5px] leading-5 text-white/85">{activity.detail}</p> : null;
}

function Elapsed({ activity, now }: { activity: IslandActivity; now: number }) {
  const ms = elapsedMs(activity, now);
  return ms === null ? null : (
    <p className="mt-1 text-[12px] tabular-nums text-white/60">
      {activity.clock?.running ? "Running for" : "Elapsed"} {formatClock(ms)}
    </p>
  );
}

function ProgressBar({ activity }: { activity: IslandActivity }) {
  const progress = activity.progress;
  if (!progress) return null;
  const value = progress.kind === "percent" ? progress.percent : (progress.current / progress.total) * 100;
  return (
    <div
      role="progressbar"
      aria-label={activity.title}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      aria-valuetext={formatProgress(progress) ?? undefined}
      className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15"
    >
      <div className="h-full rounded-full bg-[#2f6bed]" style={{ width: `${value}%` }} />
    </div>
  );
}

function VoiceExpanded({ activity, notch, handlers, island, shortcutLabel }: ExpandedProps) {
  const resultCards = notch.cards.filter((card) => !isActionableCard(card));
  const live = activity.actions.some((action) => action.id === "stop");
  return (
    <div>
      {activity.transcript && <p className="break-words text-[13px] leading-5 text-white/80">{activity.transcript}</p>}
      {activity.reply && <p className="mt-1 break-words text-[12.5px] leading-5 text-white/90">{activity.reply}</p>}
      {!activity.transcript && !activity.reply && live && (
        <p className="text-[12.5px] leading-5 text-white/70">Say what you need. Maria is listening.</p>
      )}
      {resultCards.length > 0 && (
        <div className="mt-2 flex flex-col gap-2.5" role="group" aria-label="Maria's results">
          {resultCards.map((card) => (
            <CardView key={card.id} card={card} state={notch} handlers={handlers} />
          ))}
        </div>
      )}
      <Actions activity={activity} island={island} />
      <p className="mt-2 flex items-center gap-1.5 text-[10.5px] text-white/35">
        Say “Bye Maria” to close · hold <KeyCap>{shortcutLabel}</KeyCap> to dictate
      </p>
    </div>
  );
}

function ApprovalExpanded({ activity, notch, handlers, island, now }: ExpandedProps) {
  // Approvals Maria collected from chat tools keep their existing review cards and controls.
  const cards = activity.id === "approval:cards" ? notch.cards.filter(isActionableCard) : [];
  if (cards.length > 0) {
    return (
      <div className="flex flex-col gap-2.5" role="group" aria-label="Waiting for your approval">
        {cards.map((card) => (
          <CardView key={card.id} card={card} state={notch} handlers={handlers} />
        ))}
      </div>
    );
  }
  return (
    <div>
      <StatusNote activity={activity} now={now} />
      <Detail activity={activity} />
      <Actions activity={activity} island={island} />
    </div>
  );
}

function StepList({ activity }: { activity: IslandActivity }) {
  if (!activity.steps || activity.steps.length === 0) return null;
  const current = activity.steps.find((step) => step.state === "current");
  const done = activity.steps.filter((step) => step.state === "done");
  return (
    <>
      {current && (
        <Section label="Now">
          <p className="mt-1 break-words text-[12.5px] leading-5 text-white/90">{current.label}</p>
        </Section>
      )}
      {done.length > 0 && (
        <Section label="Done so far">
          <Lines items={done.map((step) => step.label)} />
        </Section>
      )}
    </>
  );
}

function WorkExpanded({ activity, now, island }: ExpandedProps) {
  return (
    <div>
      <StatusNote activity={activity} now={now} />
      {activity.steps ? <StepList activity={activity} /> : <Detail activity={activity} />}
      <ProgressBar activity={activity} />
      <Elapsed activity={activity} now={now} />
      <Actions activity={activity} island={island} />
    </div>
  );
}

function DictationExpanded({ activity, now, island }: ExpandedProps) {
  const recording = activity.actions.some((action) => action.id === "stop");
  return (
    <div>
      <p className="flex items-center gap-2 text-[12.5px] leading-5 text-white/90" role="status">
        {recording && <span className="h-2 w-2 animate-pulse rounded-full bg-red-400 motion-reduce:animate-none" aria-hidden="true" />}
        {recording ? "Recording from your microphone" : activity.detail ?? activity.title}
      </p>
      <Elapsed activity={activity} now={now} />
      <Actions activity={activity} island={island} />
    </div>
  );
}

function MeetingExpanded({ activity, now, island }: ExpandedProps) {
  return (
    <div>
      <StatusNote activity={activity} now={now} />
      <Detail activity={activity} />
      <Elapsed activity={activity} now={now} />
      <Actions activity={activity} island={island} />
    </div>
  );
}

function ReminderExpanded({ activity, now, island }: ExpandedProps) {
  const link = activity.evidence.find((item) => item.href);
  return (
    <div>
      <StatusNote activity={activity} now={now} />
      <p className="break-words text-[13px] font-medium leading-5 text-white">{activity.title}</p>
      {activity.dueAt !== undefined && (
        <p className="mt-0.5 text-[12px] text-white/60">{formatReminderTime(new Date(activity.dueAt).toISOString(), new Date(now))}</p>
      )}
      <Detail activity={activity} />
      {link && (
        <button type="button" onClick={() => island.onOpenEvidence(activity, link.id)} className={`${QUIET_PILL} mt-2`}>
          <ExternalLink className="h-3 w-3" aria-hidden="true" /> {link.label}
        </button>
      )}
      <Actions activity={activity} island={island} />
    </div>
  );
}

function SuggestionExpanded({ activity, now, island }: ExpandedProps) {
  const suggestion = activity.suggestion;
  if (!suggestion) return <Detail activity={activity} />;
  const review = activity.actions.find((action) => action.id === "review");
  return (
    <div>
      <StatusNote activity={activity} now={now} />
      <Section label="What Maria noticed">
        <p className="mt-1 break-words text-[12.5px] leading-5 text-white/90">{suggestion.why}</p>
      </Section>
      {suggestion.observed.length > 0 && (
        <Section label="Observed">
          <Lines items={suggestion.observed} />
        </Section>
      )}
      {suggestion.hypotheses.length > 0 && (
        <Section label="Possible explanations, not confirmed">
          <Lines items={suggestion.hypotheses} tone="guess" />
        </Section>
      )}
      {suggestion.checked.length > 0 && (
        <Section label="Records checked">
          <Lines items={suggestion.checked} />
        </Section>
      )}
      {activity.evidence.length > 0 && (
        <Section label="Sources">
          <ul className="mt-1 space-y-1">
            {activity.evidence.map((item) => (
              <li key={item.id}>
                {item.href ? (
                  <button
                    type="button"
                    onClick={() => island.onOpenEvidence(activity, item.id)}
                    className="inline-flex max-w-full items-center gap-1.5 text-left text-[12.5px] leading-5 text-[#8ab4ff] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-white/60"
                  >
                    <span className="truncate">{item.label}</span>
                    <span className="shrink-0 text-white/40">· {item.source}</span>
                  </button>
                ) : (
                  <span className="text-[12.5px] text-white/70">{item.label} · {item.source}</span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section label="Suggested next step">
        <p className="mt-1 break-words text-[12.5px] leading-5 text-white/90">{suggestion.nextStep}</p>
      </Section>
      <Actions
        activity={activity}
        island={island}
        // Review opens the first source; with none, the button would do nothing.
        skip={review && activity.evidence.some((item) => item.href) ? [] : ["review"]}
      />
    </div>
  );
}

function MediaExpanded({ activity, island }: ExpandedProps) {
  const [optimisticStatus, setOptimisticStatus] = useState<"paused" | "active" | null>(null);

  useEffect(() => {
    setOptimisticStatus(null);
  }, [activity.status, activity.title]);

  const effectiveStatus = optimisticStatus ?? (activity.status === "paused" ? "paused" : "active");
  const paused = effectiveStatus === "paused";

  const handleAction = (id: IslandActionId) => {
    if (id === "play-pause") {
      setOptimisticStatus(paused ? "active" : "paused");
    }
    island.onAction(activity, id);
  };

  const control = (id: IslandActionId, label: string, icon: ReactNode) =>
    activity.actions.some((action) => action.id === id) ? (
      <button
        key={id}
        type="button"
        aria-label={label}
        title={label}
        onClick={() => handleAction(id)}
        className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-[#181b20] text-white transition-all hover:bg-[#262a31] active:scale-95 focus-visible:outline-2 focus-visible:outline-white/60"
      >
        {icon}
      </button>
    ) : null;

  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <p className="break-words text-[13px] font-medium leading-5 text-white">{activity.title}</p>
        <Detail activity={activity} />
        <div className="mt-3 flex items-center gap-2">
          {control("previous", "Previous track", <SkipBack className="h-4 w-4" aria-hidden="true" />)}
          {control(
            "play-pause",
            paused ? "Play" : "Pause",
            paused ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />
          )}
          {control("next", "Next track", <SkipForward className="h-4 w-4" aria-hidden="true" />)}
        </div>
      </div>
      {/* Keyed by the image so a failure for one track never hides the next track's art. */}
      {activity.artwork && <MediaArtwork key={activity.artwork} src={activity.artwork} />}
    </div>
  );
}

/** Cover art for the playing track. Decorative: the title and artist already say what is playing. */
function MediaArtwork({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small in-memory data URL from Windows media controls
    <img
      src={src}
      alt=""
      draggable={false}
      onError={() => setFailed(true)}
      className="h-[72px] w-[72px] shrink-0 rounded-xl border border-white/10 bg-[#181b20] object-cover"
    />
  );
}

function DownloadExpanded({ activity, now, island }: ExpandedProps) {
  return (
    <div>
      <StatusNote activity={activity} now={now} />
      <Detail activity={activity} />
      <ProgressBar activity={activity} />
      <Elapsed activity={activity} now={now} />
      <Actions activity={activity} island={island} />
    </div>
  );
}

/** "Need a hand?": Maria noticed a pause in an app the user chose; Help is the only thing that looks at the screen. */
function AssistExpanded({ activity, island }: ExpandedProps) {
  return (
    <div>
      <Detail activity={activity} />
      <Actions activity={activity} island={island} />
    </div>
  );
}

/** Another AI tool finished, is working, or is waiting for the user; Dismiss is the only action. */
function AgentExpanded({ activity, island }: ExpandedProps) {
  return (
    <div>
      <Detail activity={activity} />
      <Actions activity={activity} island={island} />
    </div>
  );
}

function DeviceExpanded({ activity, now }: ExpandedProps) {
  return (
    <div>
      <StatusNote activity={activity} now={now} />
      <Detail activity={activity} />
    </div>
  );
}

/** Kinds whose expanded body already prints the full title, so the panel must not print it again above. */
const PRINTS_OWN_TITLE: ReadonlySet<IslandActivityKind> = new Set(["media", "reminder"]);

/** One expanded renderer per kind; a new connected use case adds an entry here and one in the compact registry. */
export const EXPANDED_RENDERERS: Record<IslandActivityKind, ComponentType<ExpandedProps>> = {
  voice: VoiceExpanded,
  dictation: DictationExpanded,
  "ai-work": WorkExpanded,
  approval: ApprovalExpanded,
  "meeting-notes": MeetingExpanded,
  reminder: ReminderExpanded,
  suggestion: SuggestionExpanded,
  media: MediaExpanded,
  download: DownloadExpanded,
  device: DeviceExpanded,
  assist: AssistExpanded,
  agent: AgentExpanded,
};

function StatusDot({ activity }: { activity: IslandActivity }) {
  const recording = activity.kind === "dictation" || (activity.kind === "meeting-notes" && activity.clock?.running === true);
  if (recording) return <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-red-400 motion-reduce:animate-none" aria-hidden="true" />;
  if (activity.status === "failed") return <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />;
  if (activity.status === "waiting") return <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#4379f0]" aria-hidden="true" />;
  return null;
}

function ActivityList({
  selection,
  pinnedId,
  now,
  dispatch,
}: {
  selection: IslandSelection;
  pinnedId: string | null;
  now: number;
  dispatch: Dispatch<IslandUiAction>;
}) {
  const items = selection.main ? [selection.main, ...selection.others] : [];
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    listRef.current?.querySelector<HTMLButtonElement>("[aria-current='true']")?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    const index = buttons.findIndex((button) => button === document.activeElement);
    const move = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (move === 0 || buttons.length === 0) return;
    event.preventDefault();
    buttons[(Math.max(index, 0) + move + buttons.length) % buttons.length]?.focus();
  };

  return (
    <div>
      <h3 className={SECTION_LABEL}>Active now</h3>
      <ul ref={listRef} onKeyDown={onKeyDown} aria-label="Active now" className="mt-1.5 space-y-1">
        {items.map((activity) => (
          <li key={activity.id}>
            <button
              type="button"
              aria-current={activity.id === selection.main?.id ? "true" : undefined}
              onClick={() => dispatch({ type: "pin", id: activity.id })}
              className="flex w-full items-center gap-2 rounded-[12px] bg-white/[0.06] px-3 py-2 text-left text-[12.5px] leading-5 text-white/90 transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white/60 aria-[current=true]:bg-white/15"
            >
              <StatusDot activity={activity} />
              <span className="min-w-0 flex-1 break-words">{compactText(activity, now)}</span>
              {activity.id === pinnedId && <span className="shrink-0 text-[10.5px] text-white/45">Pinned</span>}
            </button>
          </li>
        ))}
      </ul>
      {pinnedId && (
        <button type="button" onClick={() => dispatch({ type: "unpin" })} className="mt-2 text-[12px] text-white/55 transition hover:text-white/90 focus-visible:outline-2 focus-visible:outline-white/60">
          Show what matters most
        </button>
      )}
    </div>
  );
}

/**
 * The live activity island. The compact view (390 × 56) shows the globe, one
 * line about the most important activity, and the existing controls; the
 * expanded view grows downward in the existing 464-wide card.
 */
export function IslandPanel({
  selection,
  ui,
  dispatchUi,
  now,
  notch,
  handlers,
  island,
  controls,
  shortcutLabel,
  mariaActive,
  mariaDisabled,
  onUrgentMariaClick,
  restingLabel,
}: {
  selection: IslandSelection;
  ui: IslandUiState;
  dispatchUi: Dispatch<IslandUiAction>;
  now: number;
  notch: NotchState;
  handlers: NotchHandlers;
  island: IslandHandlers;
  controls: ReactNode;
  shortcutLabel: string;
  mariaActive: boolean;
  mariaDisabled: boolean;
  onUrgentMariaClick?: () => void;
  restingLabel: string;
}) {
  const { main, badge } = selection;
  const rootRef = useRef<HTMLElement>(null);
  const detailId = useId();
  const open = ui.expanded && main !== null;
  const waitingOnUser = notch.cards.some(isActionableCard);
  const Expanded = main ? EXPANDED_RENDERERS[main.kind] : null;
  const parts = main ? compactParts(main, now) : null;
  const text = main ? compactText(main, now) : restingLabel;

  // Escape and a click elsewhere fold the panel. Neither stops or discards anything.
  useEffect(() => {
    if (!ui.expanded) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") dispatchUi({ type: "escape" });
    };
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && event.target instanceof Node && !rootRef.current.contains(event.target)) {
        dispatchUi({ type: "collapse" });
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [ui.expanded, dispatchUi]);

  return (
    <NotchShell
      className="group/notch"
      width={open ? 464 : 390}
      style={{ filter: waitingOnUser ? "drop-shadow(0 4px 8px rgba(37,99,235,.28))" : undefined }}
    >
      <AutoHeight className={styles.panel}>
        <section ref={rootRef} aria-label="Rearvy activity" className={styles.panelContent}>
          <div className="flex h-14 items-center gap-2 px-5">
            <MariaOrbButton active={mariaActive} disabled={mariaDisabled} state={notch.status} onClick={handlers.onToggleMaria} onUrgentClick={onUrgentMariaClick} />
            {main ? (
              <button
                type="button"
                aria-expanded={open}
                aria-controls={detailId}
                aria-label={text}
                title={text}
                onClick={() => dispatchUi({ type: "toggle" })}
                className="mx-1 flex h-9 min-w-0 flex-1 items-center gap-2 rounded-full px-2 text-left text-[13px] font-medium text-white/90 transition hover:bg-white/[0.07] focus-visible:outline-2 focus-visible:outline-white/60"
              >
                <StatusDot activity={main} />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate leading-[17px]">{parts?.title}</span>
                  {parts?.secondary && <span className="truncate text-[11.5px] font-normal leading-[15px] text-white/55">{parts.secondary}</span>}
                </span>
              </button>
            ) : (
              <span className="mx-1 min-w-0 flex-1 truncate px-2 text-[13px] text-white/60" role="status">{text}</span>
            )}
            {badge > 0 && (
              <button
                type="button"
                aria-label={`${badge} more ${badge === 1 ? "activity" : "activities"}`}
                aria-expanded={ui.listOpen}
                aria-controls={detailId}
                onClick={() => dispatchUi({ type: "toggle-list" })}
                className="inline-flex h-6 shrink-0 items-center rounded-full bg-white/12 px-2 text-[11.5px] font-semibold tabular-nums text-white/85 transition hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-white/60"
              >
                +{badge}
              </button>
            )}
            {controls}
          </div>
          <div id={detailId} hidden={!open}>
            {open && Expanded && main && (
              <div className="px-4 pb-4 pt-0.5" role="region" aria-label={ui.listOpen ? "Active now" : main.title}>
                {ui.listOpen ? (
                  <ActivityList selection={selection} pinnedId={ui.pinnedId} now={now} dispatch={dispatchUi} />
                ) : (
                  <>
                    {main.title.length > 30 && !PRINTS_OWN_TITLE.has(main.kind) && (
                      <p className="mb-2 break-words text-[13px] font-medium leading-5 text-white">{main.title}</p>
                    )}
                    <Expanded activity={main} now={now} notch={notch} handlers={handlers} island={island} shortcutLabel={shortcutLabel} />
                  </>
                )}
              </div>
            )}
          </div>
          <span className="sr-only" role="status" aria-live="polite">
            {main && main.status !== "active" ? text : ""}
          </span>
        </section>
      </AutoHeight>
    </NotchShell>
  );
}
