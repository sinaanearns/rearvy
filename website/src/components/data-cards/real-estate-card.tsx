"use client";

import {
  Building2,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  House,
  Mail,
  MapPin,
  Users,
} from "lucide-react";

import {
  DataCardFrame,
  DataCardMessage,
  DataMetricTile,
} from "./data-card-frame";

type RealEstateCardProps = {
  data: Record<string, unknown>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function records(value: unknown) {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function strings(value: unknown) {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function text(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function number(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function formatMoney(value: unknown, currency: unknown) {
  const amount = number(value);
  const code = text(currency, "USD").toUpperCase();
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${code} ${amount.toLocaleString()}`;
  }
}

function formatDate(value: unknown) {
  if (typeof value !== "string") return "Date not set";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

function StatusPill({ children }: { children: string }) {
  return (
    <span className="rounded-[8px] border border-border/70 bg-muted/40 px-2 py-1 text-[11px] font-medium capitalize text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
      {children.replaceAll("_", " ")}
    </span>
  );
}

function PropertyRow({ property }: { property: Record<string, unknown> }) {
  const amenities = strings(property.amenities);
  return (
    <div className="rounded-[8px] border border-border/70 bg-background/78 p-3 shadow-sm shadow-slate-950/[0.02] dark:border-white/10 dark:bg-white/[0.04]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-foreground">
            {text(property.title, "Untitled property")}
          </p>
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {[text(property.city), text(property.country)]
                .filter(Boolean)
                .join(", ") || text(property.address, "Location not set")}
            </span>
          </p>
        </div>
        <p className="shrink-0 text-sm font-semibold text-emerald-600 dark:text-emerald-300">
          {formatMoney(property.price, property.currency)}
        </p>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <StatusPill>{text(property.listingType, "listing")}</StatusPill>
        <StatusPill>{text(property.status, "unknown")}</StatusPill>
        {typeof property.bedrooms === "number" ? (
          <StatusPill>{`${property.bedrooms} bed`}</StatusPill>
        ) : null}
        {typeof property.bathrooms === "number" ? (
          <StatusPill>{`${property.bathrooms} bath`}</StatusPill>
        ) : null}
      </div>
      {amenities.length > 0 ? (
        <p className="mt-3 line-clamp-2 text-xs leading-5 text-muted-foreground">
          {amenities.slice(0, 6).join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

function DailyBriefingCard({ data }: RealEstateCardProps) {
  const metrics = isRecord(data.metrics) ? data.metrics : {};
  const priorities = records(data.priorities);
  const workspace = isRecord(data.workspace) ? data.workspace : {};

  return (
    <DataCardFrame
      icon={Building2}
      title="Real estate briefing"
      subtitle={text(workspace.name, "Current workspace")}
      tone="violet"
    >
      {number(metrics.inquiriesToReview) > 0 ? (
        <div className="flex items-center gap-2 rounded-[8px] border border-violet-300/50 bg-violet-500/10 p-3 text-sm text-violet-900 dark:text-violet-100">
          <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
          {number(metrics.inquiriesToReview)} Gmail inquir{number(metrics.inquiriesToReview) === 1 ? "y" : "ies"} waiting for review
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <DataMetricTile label="New leads" value={number(metrics.newLeads)} tone="violet" />
        <DataMetricTile label="Follow-ups" value={number(metrics.followUpsDue)} tone="amber" />
        <DataMetricTile label="Active listings" value={number(metrics.activeListings)} tone="emerald" />
        <DataMetricTile label="Viewings" value={number(metrics.upcomingViewings)} tone="cyan" />
      </div>
      {priorities.length > 0 ? (
        <div className="space-y-2 border-t border-border/70 pt-4 dark:border-white/10">
          <p className="text-xs font-medium text-muted-foreground">Priorities</p>
          {priorities.map((priority, index) => (
            <div
              key={text(priority.id, `priority-${index}`)}
              className="flex items-center justify-between gap-3 rounded-[8px] border border-border/70 bg-background/78 px-3 py-2.5 text-sm dark:border-white/10 dark:bg-white/[0.04]"
            >
              <span className="min-w-0 truncate font-medium text-foreground">
                {text(priority.title, "Real estate task")}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatDate(priority.dueAt)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="rounded-[8px] border border-border/70 bg-muted/30 p-3 text-sm text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
          {text(data.message, "No urgent real estate items were found.")}
        </p>
      )}
    </DataCardFrame>
  );
}

function PropertiesCard({ data }: RealEstateCardProps) {
  const properties = records(data.properties);
  const workspace = isRecord(data.workspace) ? data.workspace : {};
  return (
    <DataCardFrame
      icon={House}
      title="Property results"
      subtitle={`${properties.length} result${properties.length === 1 ? "" : "s"} · ${text(workspace.name, "workspace")}`}
      tone="emerald"
    >
      {properties.length > 0 ? (
        <div className="space-y-3">
          {properties.slice(0, 10).map((property, index) => (
            <PropertyRow key={text(property.id, `property-${index}`)} property={property} />
          ))}
        </div>
      ) : (
        <p className="rounded-[8px] border border-border/70 bg-muted/30 p-3 text-sm text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
          {text(data.message, "No matching properties were found.")}
        </p>
      )}
    </DataCardFrame>
  );
}

function PropertyMatchesCard({ data }: RealEstateCardProps) {
  const matches = records(data.matches);
  const contact = isRecord(data.contact) ? data.contact : {};
  const missingCriteria = strings(data.missingCriteria);
  return (
    <DataCardFrame
      icon={House}
      title="Property matches"
      subtitle={`Ranked for ${text(contact.fullName, "contact")}`}
      tone="cyan"
    >
      {missingCriteria.length > 0 ? (
        <div className="flex gap-2 rounded-[8px] border border-amber-300/50 bg-amber-500/10 p-3 text-xs leading-5 text-amber-800 dark:text-amber-200">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          Missing: {missingCriteria.join(", ")}. Scores are provisional.
        </div>
      ) : null}
      <div className="space-y-3">
        {matches.map((match, index) => {
          const property = isRecord(match.property) ? match.property : {};
          const reasons = strings(match.reasons);
          const gaps = strings(match.gaps);
          return (
            <div key={text(property.id, `match-${index}`)} className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <p className="min-w-0 truncate text-xs font-medium text-muted-foreground">
                  Match {index + 1}
                </p>
                <span className="rounded-[8px] bg-cyan-500/10 px-2 py-1 text-xs font-semibold text-cyan-700 dark:text-cyan-200">
                  {number(match.score)}%
                </span>
              </div>
              <PropertyRow property={property} />
              {reasons.length > 0 ? (
                <p className="text-xs leading-5 text-emerald-700 dark:text-emerald-300">
                  Matches: {reasons.slice(0, 3).join(" · ")}
                </p>
              ) : null}
              {gaps.length > 0 ? (
                <p className="text-xs leading-5 text-muted-foreground">
                  Gaps: {gaps.slice(0, 2).join(" · ")}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      {matches.length === 0 ? (
        <p className="rounded-[8px] border border-border/70 bg-muted/30 p-3 text-sm text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
          {text(data.message, "No active property matches were found.")}
        </p>
      ) : null}
    </DataCardFrame>
  );
}

function ContactBriefCard({ data }: RealEstateCardProps) {
  const contact = isRecord(data.contact) ? data.contact : {};
  const requirements = isRecord(contact.requirements) ? contact.requirements : {};
  const viewings = records(data.viewings);
  const threads = strings(data.gmailThreadIds);
  return (
    <DataCardFrame
      icon={Users}
      title={text(contact.fullName, "Contact brief")}
      subtitle={`${strings(contact.roles).join(", ") || "real estate contact"} · ${text(contact.leadStage, "unknown stage").replaceAll("_", " ")}`}
      tone="violet"
    >
      <div className="grid grid-cols-2 gap-3">
        <DataMetricTile label="Gmail threads" value={threads.length} tone="violet" />
        <DataMetricTile label="Viewings" value={viewings.length} tone="cyan" />
      </div>
      <div className="space-y-2 rounded-[8px] border border-border/70 bg-background/78 p-3 text-sm dark:border-white/10 dark:bg-white/[0.04]">
        <p className="font-medium text-foreground">Requirements</p>
        <p className="text-xs leading-5 text-muted-foreground">
          {[
            text(requirements.transaction_type),
            strings(requirements.locations).join(", "),
            typeof requirements.max_price === "number"
              ? `Up to ${formatMoney(requirements.max_price, requirements.currency)}`
              : "",
            typeof requirements.min_bedrooms === "number"
              ? `${requirements.min_bedrooms}+ bedrooms`
              : "",
          ]
            .filter(Boolean)
            .join(" · ") || "Requirements have not been completed."}
        </p>
      </div>
      {text(contact.notes) ? (
        <p className="rounded-[8px] border border-border/70 bg-muted/30 p-3 text-xs leading-5 text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
          {text(contact.notes)}
        </p>
      ) : null}
    </DataCardFrame>
  );
}

function SavedRecordCard({ data }: RealEstateCardProps) {
  const record = isRecord(data.record) ? data.record : {};
  return (
    <DataCardFrame
      icon={CheckCircle2}
      title={text(data.message, "Real estate record saved")}
      subtitle={text(record.title, "Workspace updated")}
      tone="emerald"
    >
      <div className="rounded-[8px] border border-border/70 bg-emerald-500/10 p-3 text-sm dark:border-white/10">
        <p className="font-semibold text-foreground">{text(record.title, "Saved")}</p>
        <p className="mt-1 text-xs capitalize text-muted-foreground">
          {text(record.subtitle, text(data.recordType)).replaceAll("_", " ")}
        </p>
      </div>
    </DataCardFrame>
  );
}

function ViewingCard({ data }: RealEstateCardProps) {
  const viewing = isRecord(data.viewing) ? data.viewing : {};
  const contact = isRecord(viewing.contact) ? viewing.contact : {};
  const property = isRecord(viewing.property) ? viewing.property : {};
  return (
    <DataCardFrame
      icon={CalendarDays}
      title="Viewing proposal"
      subtitle={`${text(contact.fullName, "Contact")} · ${text(property.title, "Property")}`}
      tone="cyan"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <DataMetricTile label="Starts" value={formatDate(viewing.startAt)} tone="cyan" />
        <DataMetricTile label="Status" value={text(viewing.status, "proposed")} tone="amber" />
      </div>
      <div className="flex items-start gap-2 rounded-[8px] border border-border/70 bg-background/78 p-3 text-sm dark:border-white/10 dark:bg-white/[0.04]">
        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600" aria-hidden="true" />
        <div>
          <p className="font-medium text-foreground">{text(viewing.location, "Location not set")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Timezone: {text(viewing.timezone, "not set")}
          </p>
        </div>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{text(data.message)}</p>
    </DataCardFrame>
  );
}

function InquirySuggestionsCard({ data }: RealEstateCardProps) {
  const suggestions = records(data.suggestions);
  const workspace = isRecord(data.workspace) ? data.workspace : {};
  return (
    <DataCardFrame
      icon={Mail}
      title="Gmail inquiry review"
      subtitle={`${number(data.pendingCount)} pending · ${text(workspace.name, "workspace")}`}
      tone="violet"
    >
      {suggestions.length > 0 ? (
        <div className="space-y-3">
          {suggestions.map((suggestion, index) => {
            const contact = isRecord(suggestion.contact) ? suggestion.contact : {};
            const property = isRecord(suggestion.property) ? suggestion.property : {};
            const evidence = strings(suggestion.evidence);
            return (
              <div
                key={text(suggestion.id, `suggestion-${index}`)}
                className="rounded-[8px] border border-border/70 bg-background/78 p-3 shadow-sm shadow-slate-950/[0.02] dark:border-white/10 dark:bg-white/[0.04]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {text(suggestion.senderName, text(suggestion.senderEmail, "Gmail sender"))}
                    </p>
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                      {text(suggestion.subject, "No subject")}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-[8px] bg-violet-500/10 px-2 py-1 text-xs font-semibold text-violet-700 dark:text-violet-200">
                    {number(suggestion.confidencePercent)}%
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <StatusPill>{text(suggestion.inquiryType, "property inquiry")}</StatusPill>
                  <StatusPill>{contact.willCreate === true ? "new contact" : "existing contact"}</StatusPill>
                  {text(property.title) ? <StatusPill>property matched</StatusPill> : null}
                </div>
                <div className="mt-3 space-y-1 text-xs leading-5 text-muted-foreground">
                  <p>
                    Contact: {text(contact.fullName, text(contact.email, "Not resolved"))}
                  </p>
                  {text(property.title) ? <p>Property: {text(property.title)}</p> : null}
                  <p>Received: {formatDate(suggestion.receivedAt)}</p>
                </div>
                {evidence.length > 0 ? (
                  <p className="mt-3 text-xs leading-5 text-foreground/80">
                    {evidence.slice(0, 3).join(" · ")}
                  </p>
                ) : null}
                <p className="mt-3 font-mono text-[10px] text-muted-foreground">
                  Suggestion ID: {text(suggestion.id)}
                </p>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="rounded-[8px] border border-border/70 bg-muted/30 p-3 text-sm text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
          {text(data.message, "No pending Gmail inquiry suggestions were found.")}
        </p>
      )}
      {suggestions.length > 0 ? (
        <p className="text-xs leading-5 text-muted-foreground">{text(data.message)}</p>
      ) : null}
    </DataCardFrame>
  );
}

function InquiryReviewCard({ data }: RealEstateCardProps) {
  const accepted = data.outcome === "accepted";
  return (
    <DataCardMessage
      icon={accepted ? CheckCircle2 : CircleAlert}
      title={accepted ? "Gmail inquiry linked" : "Gmail suggestion dismissed"}
      message={text(data.message, "The Gmail inquiry review was updated.")}
      tone={accepted ? "emerald" : "amber"}
    />
  );
}

function ViewingConfirmationCard({ data }: RealEstateCardProps) {
  const viewing = isRecord(data.viewing) ? data.viewing : {};
  const contact = isRecord(viewing.contact) ? viewing.contact : {};
  const property = isRecord(viewing.property) ? viewing.property : {};
  const notification = isRecord(data.notification) ? data.notification : {};
  const conflicts = records(data.conflicts);
  const confirmed = data.confirmed === true || data.alreadyScheduled === true;
  const ready = data.ready === true;
  return (
    <DataCardFrame
      icon={confirmed ? CheckCircle2 : CalendarDays}
      title={confirmed ? "Viewing confirmed" : "Viewing confirmation review"}
      subtitle={`${text(contact.fullName, "Contact")} · ${text(property.title, "Property")}`}
      tone={confirmed ? "emerald" : conflicts.length > 0 ? "amber" : "cyan"}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <DataMetricTile label="Starts" value={formatDate(viewing.startAt)} tone="cyan" />
        <DataMetricTile
          label="Status"
          value={confirmed ? "scheduled" : ready ? "ready" : text(viewing.status, "review")}
          tone={confirmed ? "emerald" : ready ? "cyan" : "amber"}
        />
      </div>
      {conflicts.length > 0 ? (
        <div className="space-y-2 rounded-[8px] border border-amber-300/50 bg-amber-500/10 p-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-900 dark:text-amber-100">
            <CircleAlert className="h-4 w-4" aria-hidden="true" />
            {conflicts.length} calendar conflict{conflicts.length === 1 ? "" : "s"}
          </p>
          {conflicts.slice(0, 5).map((conflict, index) => (
            <p
              key={text(conflict.id, `conflict-${index}`)}
              className="text-xs leading-5 text-amber-800 dark:text-amber-200"
            >
              {text(conflict.summary, "Busy")} · {formatDate(conflict.start)}
            </p>
          ))}
        </div>
      ) : null}
      <div className="space-y-1 rounded-[8px] border border-border/70 bg-background/78 p-3 text-xs leading-5 text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
        <p>Location: {text(viewing.location, "Not set")}</p>
        <p>
          Client invitation: {text(viewing.notificationStatus) ||
            (notification.requested === true
              ? notification.ready === true
                ? `ready for ${text(notification.recipient, "client")}`
                : "email address required"
              : "not requested")}
        </p>
        {text(viewing.calendarHtmlLink).startsWith("https://") ? (
          <a
            href={text(viewing.calendarHtmlLink)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex font-medium text-cyan-700 underline-offset-2 hover:underline dark:text-cyan-300"
          >
            Open in Google Calendar
          </a>
        ) : null}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">{text(data.message)}</p>
    </DataCardFrame>
  );
}

function WorkspacesCard({ data }: RealEstateCardProps) {
  const workspaces = records(data.workspaces);
  return (
    <DataCardFrame
      icon={Building2}
      title="Real estate workspaces"
      subtitle={text(data.message, "Choose a workspace in chat")}
      tone="violet"
    >
      <div className="space-y-2">
        {workspaces.map((workspace, index) => (
          <div
            key={text(workspace.workspaceId, `workspace-${index}`)}
            className="flex items-center justify-between gap-3 rounded-[8px] border border-border/70 bg-background/78 px-3 py-2.5 text-sm dark:border-white/10 dark:bg-white/[0.04]"
          >
            <span className="min-w-0 truncate font-medium text-foreground">
              {text(workspace.name, "Workspace")}
            </span>
            <StatusPill>{workspace.canWrite === true ? "can write" : "read only"}</StatusPill>
          </div>
        ))}
      </div>
    </DataCardFrame>
  );
}

export function RealEstateCard({ data }: RealEstateCardProps) {
  if (data.kind === "real-estate-workspaces") {
    return <WorkspacesCard data={data} />;
  }

  if (data.ok === false) {
    return (
      <DataCardMessage
        icon={CircleAlert}
        title="Real estate action needed"
        message={text(data.message, "The real estate request could not be completed.")}
        tone="amber"
      />
    );
  }

  switch (data.kind) {
    case "real-estate-daily-briefing":
      return <DailyBriefingCard data={data} />;
    case "real-estate-properties":
      return <PropertiesCard data={data} />;
    case "real-estate-property-matches":
      return <PropertyMatchesCard data={data} />;
    case "real-estate-contact-brief":
      return <ContactBriefCard data={data} />;
    case "real-estate-record-saved":
      return <SavedRecordCard data={data} />;
    case "real-estate-viewing":
      return <ViewingCard data={data} />;
    case "real-estate-inquiry-suggestions":
      return <InquirySuggestionsCard data={data} />;
    case "real-estate-inquiry-review":
      return <InquiryReviewCard data={data} />;
    case "real-estate-viewing-confirmation":
      return <ViewingConfirmationCard data={data} />;
    default:
      return (
        <DataCardMessage
          icon={Mail}
          title="Real estate result"
          message={text(data.message, "Real estate workspace updated.")}
          tone="cyan"
        />
      );
  }
}
