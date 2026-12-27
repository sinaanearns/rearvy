"use client";

import type { ComponentProps } from "react";
import dynamic from "next/dynamic";
import { RevenueCard } from "./revenue-card";
import { ScheduledTaskCard } from "./scheduled-task-card";
import { McpConnectorCard } from "./mcp-connector-card";
import { McpInstallApprovalCard } from "./mcp-install-approval-card";
import { OrdersCard } from "./orders-card";
import { ProductsCard } from "./products-card";
import { InventoryCard } from "./inventory-card";
import { ComparisonCard } from "./comparison-card";
import { CustomerCard } from "./customer-card";
import { InstagramCard } from "./instagram-card";
import { ReviewsCard } from "./reviews-card";
import { GenericMetricCard } from "./generic-metric-card";
import { WebCard } from "./web-card";
import type { MapVisualizationPayload } from "@/lib/maps/map-types";
import { MediaAnalysisCard } from "./media-analysis-card";
import { ClipLibraryCard, ClipStudioCard } from "./clip-studio-card";
import { DocumentCard } from "./document-card";
import { PresentationCard } from "./presentation-card";
import { SubtitlesCard } from "./subtitles-card";
import {
    DesktopWorkflowInlineApprovalCard,
    HumanResponseCard,
    ToolApprovalCard,
    isPendingDesktopWorkflowOutput,
} from "@/components/chat/human-response-card";
import { BrowserConnectionCard } from "@/components/chat/browser-connection-card";
import { SignInCard } from "@/components/chat/sign-in-card";
import { readSignInRequest } from "@/lib/chat/sign-in-request";
import type { BrowserConnectionCardDisplay } from "@/lib/chat/browser-connection-rendering";


import { GmailComposeCard } from "./gmail-compose-card";
import { AlertTriangle, Loader2, Sparkles, Wrench } from "lucide-react";
import { TradingOpinion } from "@/types/trading";
import { DataCardFrame } from "./data-card-frame";
import { ConnectorWorkflowCard } from "@/components/work/connector-workflow-card";
import { RealEstateCard } from "./real-estate-card";
import { ConnectorToolCard } from "./connector-tool-card";
import { readConnectorAttribution } from "@/lib/chat/connector-attribution";
import { ScheduledMonitorCard } from "./scheduled-monitor-card";

// Trading charts (lightweight-charts) and the map card (maplibre-gl) together add
// ~1MB to the client bundle. Both render only for rare card types, so they are
// code-split: SSR output is unchanged, but the chunks are fetched on demand.
const TradingOpinionCard = dynamic(() => import("./trading-opinion-card"));
const TradingMapCard = dynamic(() => import("./trading-map-card"));


interface CardRouterProps {
    toolName: string;
    state: string;
    toolCallId?: string;
    input?: unknown;
    output?: unknown;
    approval?: unknown;
    chatId?: string;
    browserCardMode?: "full" | "details";
    browserConnectionDisplay?: BrowserConnectionCardDisplay;
    /** A later message exists, so a pending question can no longer be answered. */
    superseded?: boolean;
    onToolOutput?: (params: {
        tool: string;
        toolCallId: string;
        output: unknown;
    }) => void | PromiseLike<void>;
    onToolApprovalResponse?: (params: {
        id: string;
        approved: boolean;
        reason?: string;
    }) => void | PromiseLike<void>;
}

type RevenueCardData = ComponentProps<typeof RevenueCard>["data"];
type OrdersCardData = ComponentProps<typeof OrdersCard>["data"];
type ProductsCardData = ComponentProps<typeof ProductsCard>["data"];
type InventoryCardData = ComponentProps<typeof InventoryCard>["data"];
type ComparisonCardData = ComponentProps<typeof ComparisonCard>["data"];
type CustomerCardData = ComponentProps<typeof CustomerCard>["data"];
type InstagramCardData = ComponentProps<typeof InstagramCard>["data"];
type ReviewsCardData = ComponentProps<typeof ReviewsCard>["data"];

const TRADING_ACTIONS: TradingOpinion["action"][] = ["Buy", "Sell", "Hold"];
const TRADING_TIMEFRAMES: TradingOpinion["timeframe"][] = ["M15", "M30", "H1", "H4", "D1", "W1"];

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isTradingAction(value: unknown): value is TradingOpinion["action"] {
    return typeof value === "string" && TRADING_ACTIONS.includes(value as TradingOpinion["action"]);
}

function isTradingTimeframe(value: unknown): value is TradingOpinion["timeframe"] {
    return typeof value === "string" && TRADING_TIMEFRAMES.includes(value as TradingOpinion["timeframe"]);
}

function isTradingOpinionRecord(data: unknown): data is TradingOpinion {
    if (!isRecord(data)) {
        return false;
    }

    return (
        isTradingAction(data.action) &&
        typeof data.confidence === "number" &&
        typeof data.reason === "string" &&
        typeof data.symbol === "string" &&
        isTradingTimeframe(data.timeframe) &&
        typeof data.riskNotes === "string" &&
        typeof data.fetchedAt === "number"
    );
}

function normalizeBestTradeToOpinion(output: unknown): TradingOpinion | null {
    if (!isRecord(output)) {
        return null;
    }

    const fromBest = isRecord(output.bestTrade) ? output.bestTrade : null;

    if (
        typeof fromBest?.symbol === "string" &&
        isTradingTimeframe(fromBest.timeframe) &&
        isTradingAction(fromBest.action)
    ) {
        return {
            action: fromBest.action,
            confidence: typeof fromBest.confidence === "number" ? fromBest.confidence : 0,
            reason:
                typeof fromBest.reasoning === "string" && fromBest.reasoning.trim().length > 0
                    ? fromBest.reasoning
                    : typeof output.reason === "string"
                        ? output.reason
                        : "Trade setup generated.",
            symbol: fromBest.symbol,
            timeframe: fromBest.timeframe,
            entry: typeof fromBest.entry === "number" ? fromBest.entry : undefined,
            stopLoss: typeof fromBest.stopLoss === "number" ? fromBest.stopLoss : undefined,
            takeProfit: typeof fromBest.takeProfit === "number" ? fromBest.takeProfit : undefined,
            riskNotes:
                typeof fromBest.riskNotes === "string" && fromBest.riskNotes.trim().length > 0
                    ? fromBest.riskNotes
                    : "Use disciplined risk management and wait for confirmation.",
            fetchedAt: typeof fromBest.fetchedAt === "number" ? fromBest.fetchedAt : Date.now(),
        };
    }

    if (output.action === "Hold") {
        const firstRanked = Array.isArray(output.rankedCandidates)
            ? output.rankedCandidates.find(
                  (entry) =>
                      isRecord(entry) &&
                      typeof entry.symbol === "string" &&
                      isTradingTimeframe(entry.timeframe)
              )
            : undefined;

        return {
            action: "Hold",
            confidence: typeof output.confidence === "number" ? output.confidence : 0,
            reason:
                typeof output.reason === "string" && output.reason.trim().length > 0
                    ? output.reason
                    : "No valid trade found across evaluated candidates.",
            symbol: firstRanked?.symbol ?? "Market Basket",
            timeframe: firstRanked?.timeframe ?? "H1",
            riskNotes: "No recommendation issued. Wait for stronger directional evidence.",
            fetchedAt: typeof output.evaluatedAt === "number" ? output.evaluatedAt : Date.now(),
        };
    }

    return null;
}

function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((item) => typeof item === "string");
}



function isMapVisualizationPayload(data: Record<string, unknown>): data is MapVisualizationPayload {
    const viewport = isRecord(data.viewport) ? data.viewport : null;
    return (
        data.kind === "map" &&
        typeof data.title === "string" &&
        viewport !== null &&
        Array.isArray(viewport.center) &&
        viewport.center.length === 2 &&
        viewport.center.every((coordinate) => typeof coordinate === "number") &&
        typeof viewport.zoom === "number" &&
        Array.isArray(data.markers) &&
        Array.isArray(data.routes)
    );
}

export function CardRouter({
    toolName,
    state,
    toolCallId,
    input,
    output,
    approval,
    chatId,
    browserCardMode,
    browserConnectionDisplay,
    superseded = false,
    onToolOutput,
    onToolApprovalResponse,
}: CardRouterProps) {
    const isEarlySchemaProviderTool = /tiktok|woo/i.test(toolName);

    if (toolName === "askUser") {
        const signInRequest = readSignInRequest(input);
        if (signInRequest) {
            return (
                <SignInCard
                    request={signInRequest}
                    toolCallId={toolCallId}
                    state={state}
                    output={output}
                    superseded={superseded}
                    onToolOutput={onToolOutput}
                />
            );
        }
        return (
            <HumanResponseCard
                toolCallId={toolCallId}
                state={state}
                input={input}
                output={output}
                superseded={superseded}
                onToolOutput={onToolOutput}
            />
        );
    }

    if (toolName === "requestBrowserConnection") {
        return (
            <BrowserConnectionCard
                toolCallId={toolCallId}
                state={state}
                input={input}
                output={output}
                browserCardMode={browserCardMode}
                display={browserConnectionDisplay}
                onToolOutput={onToolOutput}
            />
        );
    }

    if (state === "approval-requested" || state === "approval-responded") {
        if (toolName === "connectMcpServer") {
            return (
                <McpInstallApprovalCard
                    state={state}
                    input={input}
                    approval={approval}
                    onToolApprovalResponse={onToolApprovalResponse}
                />
            );
        }
        return (
            <ToolApprovalCard
                toolName={toolName}
                state={state}
                toolCallId={toolCallId}
                input={input}
                approval={approval}
                onToolApprovalResponse={onToolApprovalResponse}
            />
        );
    }

    if (state === "running" || state === "partial") {
        return (
            <DataCardFrame
                icon={Sparkles}
                title="Analyzing request"
                subtitle={toolName.replace(/^get/, "").replace(/([A-Z])/g, " $1").toLowerCase()}
                tone="violet"
            >
                <div className="flex items-center gap-3 rounded-[8px] border border-border/70 bg-muted/30 p-3 text-sm text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Preparing the result card...
                </div>
            </DataCardFrame>
        );
    }

    if (state === "error") {
        return (
            <DataCardFrame
                icon={AlertTriangle}
                title="Tool error"
                subtitle={toolName}
                tone="rose"
            >
                <div className="rounded-[8px] border border-red-200 bg-red-50 p-3 text-sm leading-6 text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-200">
                    {typeof output === "string"
                        ? output
                        : isRecord(output) &&
                            "message" in output &&
                            typeof output.message === "string"
                          ? output.message
                          : "Something went wrong."}
                </div>
            </DataCardFrame>
        );
    }

    const data =
        isRecord(output)
            ? output
            : null;

    if (data && isPendingDesktopWorkflowOutput(toolName, data)) {
        return <DesktopWorkflowInlineApprovalCard output={data} />;
    }

    if (!data && output != null) {
        return (
            <DataCardFrame icon={Wrench} title={toolName} tone="cyan">
                <div className="rounded-[8px] border border-border/70 bg-muted/30 p-3 text-sm leading-6 text-foreground/90 dark:border-white/10 dark:bg-white/[0.04]">
                    {String(output)}
                </div>
            </DataCardFrame>
        );
    }

    if (!data) {
        if (isEarlySchemaProviderTool) {
            return (
                <DataCardFrame
                    icon={Wrench}
                    title="Coming soon"
                    subtitle="Integration card rollout"
                    tone="amber"
                >
                    <div className="rounded-[8px] border border-border/70 bg-muted/30 p-3 text-sm leading-6 text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
                        This integration is connected, but dashboard cards for this channel are still rolling out.
                    </div>
                </DataCardFrame>
            );
        }
        return null;
    }

    if (data.status === "coming_soon" || data.status === "unsupported_schema") {
        return (
            <DataCardFrame
                icon={Wrench}
                title="Coming soon"
                subtitle="Integration view unavailable"
                tone="amber"
            >
                <div className="rounded-[8px] border border-border/70 bg-muted/30 p-3 text-sm leading-6 text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
                    {typeof data.message === "string"
                        ? data.message
                        : "This integration is connected, but this view is not yet available."}
                </div>
            </DataCardFrame>
        );
    }

    // Third-party connector results are credited to the platform that produced
    // them, whatever the tool name happens to be.
    const connectorAttribution = readConnectorAttribution(data);
    if (connectorAttribution) {
        return <ConnectorToolCard attribution={connectorAttribution} output={data} />;
    }

    switch (toolName) {
        case "getRevenue":
        case "getRevenueBreakdown":
            return <RevenueCard data={data as RevenueCardData} />;
        case "getOrders":
        case "getOrderDetails":
            return <OrdersCard data={data as OrdersCardData} />;
        case "getTopProducts":
        case "getProductDetails":
            return <ProductsCard data={data as ProductsCardData} />;
        case "getInventoryStatus":
            return <InventoryCard data={data as InventoryCardData} />;
        case "comparePerformance":
            return <ComparisonCard data={data as ComparisonCardData} />;
        case "getCustomerMetrics":
            return <CustomerCard data={data as CustomerCardData} />;
        case "getInstagramAccountStats":
        case "getTopInstagramPosts":
        case "getInstagramPostPerformance":
        case "getInstagramComments":
            return <InstagramCard data={data as InstagramCardData} />;
        case "getProductReviews":
        case "getReviewSummary":
            return <ReviewsCard data={data as ReviewsCardData} />;
        case "searchWeb":
        case "fetchWebPage":
            return <WebCard data={data} />;

        case "prepareGmailMessage":
            return <GmailComposeCard data={data} />;
        case "scheduleTask":
            return <ScheduledTaskCard data={data} />;
        case "connectMcpServer":
            return <McpConnectorCard data={data} />;
        case "getRealEstateWorkspaces":
        case "getRealEstateDailyBriefing":
        case "searchRealEstateProperties":
        case "getRealEstateContactBrief":
        case "matchRealEstateProperties":
        case "saveRealEstateContact":
        case "saveRealEstateProperty":
        case "linkRealEstateGmailThread":
        case "proposeRealEstateViewing":
        case "getRealEstateInquirySuggestions":
        case "acceptRealEstateInquirySuggestion":
        case "dismissRealEstateInquirySuggestion":
        case "reviewRealEstateViewingConfirmation":
        case "confirmRealEstateViewing":
            return <RealEstateCard data={data} />;
        case "generateMap":
            if (isMapVisualizationPayload(data)) {
                return <TradingMapCard data={data} />;
            }
            return <GenericMetricCard data={data} toolName={toolName} />;

        case "analyzeMedia":
            return <MediaAnalysisCard data={data} />;
        case "clipVideo":
        case "getClipJobStatus":
            return <ClipStudioCard data={data} />;
        case "listClipLibrary":
            return <ClipLibraryCard data={data} />;
        case "generateSubtitles":
            return <SubtitlesCard data={data} />;
        case "generateDocument":
            return <DocumentCard data={data} />;
        case "generatePresentation":
        case "revisePresentation":
            return <PresentationCard data={data} chatId={chatId} toolCallId={toolCallId} />;
        case "tradingOpinion":
        case "getTradingOpinion":
            if (isTradingOpinionRecord(data)) {
                return <TradingOpinionCard opinion={data} chatId={chatId} />;
            }
            return <GenericMetricCard data={data} toolName={toolName} />;
        case "getBestTradeOpportunity": {
            const normalized = normalizeBestTradeToOpinion(data);
            if (normalized) {
                return <TradingOpinionCard opinion={normalized} chatId={chatId} />;
            }
            return <GenericMetricCard data={data} toolName={toolName} />;
        }
        case "planWorkflow":
        case "executeWorkflow":
            return null;
        case "scheduleMonitor":
        case "scheduleMission":
        case "scheduledTask":
            return <ScheduledMonitorCard data={data as any} />;
        case "executionRun":
            if (isRecord(data.execution) && typeof data.execution.executionId === "string") {
                return <ConnectorWorkflowCard output={data} />;
            }
            // A failed run already shows its reason in the trace row and the reply;
            // a metric card reading "ok: false" only repeats it.
            return data.ok === false ? null : <GenericMetricCard data={data} toolName={toolName} />;
        default:
            return <GenericMetricCard data={data} toolName={toolName} />;
    }
}
