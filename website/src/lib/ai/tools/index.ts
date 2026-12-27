import type { ToolContext } from "../types";
import { applyChatApprovalPolicy } from "../tool-risk";
import { runComputerTask } from "./computer-use";
import { computerUseEnabled } from "@/lib/computer-use/policy";
import { createServerLogger } from "@/lib/server-logger";
import {
  getCollectionsOverview,
  getCollectionsBreakdown,
} from "./collections";
import { getRevenue, getRevenueBreakdown } from "./revenue";
import { getOrders, getOrderDetails } from "./orders";
import {
  getTopProducts,
  getProductDetails,
  getInventoryStatus,
} from "./products";
import { comparePerformance } from "./compare";
import { getCustomerMetrics } from "./customers";
import { searchMemories, saveMemory } from "./memories";
import { forgetMemories } from "./forget-memories";
import { planBusinessSetupTool } from "./business-blueprint";
import { listPlaybooksTool, suggestPlaybookFromTaskTool, teachPlaybookTool } from "./playbooks";
import { forgetCompanyFactTool, listCompanyFactsTool, setCompanyFactTool, undoCompanyFactTool } from "./company-facts";
import { buildSharedPage } from "./shared-pages";

import { getRecentInsights } from "./insights";
import { calculateRunwayTool, scanBusinessRisksTool } from "./business-risk";
import { getIntegrationStatus, getCurrentDate } from "./utility";
import { searchWeb, fetchWebPage } from "./web";
import { readChannel, getChannelStatusTool } from "./channels";
import { generateMap } from "./generate-map";
import { geocode } from "./geocode";
import { getOsintTools } from "./osint";
import { getPublicDataTools } from "./public-data";
import { getExtraDataTools } from "./public-data-extra";
import { getKeyedDataTools } from "./public-data-keyed";
import { getComposioTools } from "../composio";
import { getOperatingProfile } from "./operating-profile";
import { saveChatAsAgent } from "./save-agent";
import {
  getYouTubeChannelStats,
  getTopYouTubeVideos,
  getYouTubeVideoPerformance,
  getYouTubeComments,
  recreateYouTubeVideoFrameByFrame,
} from "./youtube";
import {
  getInstagramAccountStats,
  getTopInstagramPosts,
  getInstagramPostPerformance,
  getInstagramComments,
} from "./instagram";
import { getProductReviews, getReviewSummary } from "./reviews";
import {
  getWebsiteOverview,
  getTopPages,
  getTrafficSources,
} from "./website";
import {
  getGoogleAnalyticsOverview,
  getGoogleAnalyticsTopPages,
  getGoogleAnalyticsTrafficSources,
} from "./google-analytics";
import {
  getGmailInboxSummary,
  getRecentGmailMessages,
  searchGmailMessages,
  getGmailSettings,
  prepareGmailMessage,
  getGmailThread,
  draftGmailReply,
  sendGmailMessage,
} from "./gmail";
import { runWhispernetAnalysis } from "./whispernet";
import { getBestTradeOpportunityTool, getTradingOpinionTool } from "./trading-opinion";
import { getVerifiedTraderSignalsTool } from "./trader-signals";
import { askUserTool } from "./ask-user";
import { firecrawlInteract } from "./firecrawl-interact";
import { requestBrowserConnectionTool } from "./browser-connection";
import { getMcpTools } from "../mcp/hub";
import { getConnectorTools } from "@/lib/rearvy-connectors/connector-tools";
import { getServiceTools } from "@/lib/rearvy-connectors/services/service-tools";
import { chooseConnectedAccount, listConnectedAccounts } from "./connected-accounts";
import type { ServiceExecutor } from "@/lib/rearvy-connectors/services/service-executor";
import {
  runBrowserTask,
  controlBrowserSession,
  stopBrowserSessionTool,
} from "./browser";
import {
  runTerminalCommand,
  listDirectoryTool,
  readFileTool,
  writeFileTool,
  appendFileTool,
} from "./terminal";
import { analyzeMedia } from "./media-analysis";
import { clipVideo, getClipJobStatus, listClipLibrary } from "./clips";
import { generateSubtitles } from "./subtitles";
import { generateDocument } from "./document";
import { generatePresentation, revisePresentation } from "./presentation";
import {
  listCloudFiles,
  uploadCloudFile,
  downloadCloudFile,
} from "./storage";
import {
  getCalendarEvents,
  createCalendarEvent,
  updateCalendarEvent,
  findFreeTime,
} from "./calendar";
import { getReminderTools } from "./reminders";
import { findLocalFiles } from "./local-files";
import { lookAtScreen } from "./look-at-screen";
import { executiveRun } from "./executive";
import { executionRun } from "./execution";
import { sendSlackMessage, listSlackChannels, readSlackChannel } from "./slack";
import {
  searchNotionTool,
  createNotionPageTool,
  updateNotionPageTool,
} from "./notion";
import {
  searchGoogleDriveTool,
  readGoogleDriveFileTool,
  createGoogleDriveFileTool,
} from "./google-drive";
import { updateProfile } from "./update-profile";
import {
  getRealEstateWorkspaces,
  getRealEstateDailyBriefing,
  searchRealEstateProperties,
  getRealEstateContactBrief,
  matchRealEstateProperties,
  saveRealEstateContactTool,
  saveRealEstatePropertyTool,
  linkRealEstateGmailThread,
  proposeRealEstateViewing,
  getRealEstateInquirySuggestions,
  acceptRealEstateInquirySuggestionTool,
  dismissRealEstateInquirySuggestionTool,
  reviewRealEstateViewingConfirmation,
  confirmRealEstateViewing,
} from "./real-estate";
import { scheduleMonitor } from "./schedule-monitor";
import { getAutomationTools } from "./automations";
import {
  computerListFilesTool,
  computerDesktopTool,
  computerReadFileTool,
  computerRunTool,
  computerStatusTool,
  computerWriteFileTool,
} from "./agent-computer";
import { windowsComputerTool } from "./windows-computer";
import { getAgentComputerAvailability } from "@/lib/work/agent/computer/computer-config";
import { isAgentDesktopAvailable } from "@/lib/work/agent/computer/desktop/agent-desktop";
import { callApiWithKeyTool, listApiKeysTool } from "./api-keys";
import { setPhoneNumberTool } from "./phone-number";
import {
  webApiCallTool,
  webApiListOperationsTool,
  webApiListSitesTool,
  webApiLoginTool,
  webApiScoutTool,
  webApiTeachTool,
  webApiVerifyTool,
} from "./web-apis";
import { auditSeo } from "./seo-audit";
import { generateImage } from "./image-generation";
import { assignToSlaves, getSlaveWorkspace, handOffToSlave, manageSlaveTeam, prepareSlaveChange, hireFromRoster, searchRosterTool, proposeSlaveAssignment } from "./coworkers";
import { askOwner, checkSavedLogins, findLoginInMemories, prepareNewLogin, recordReplyFeedback } from "./owner-contact";

const log = createServerLogger("AITools");

// Note: desktop automation tools import desktop-only modules (robotjs, node-window-manager).
// We avoid importing them at top-level to prevent server/web bundlers from trying to resolve
// native modules during Next.js builds. Instead we dynamically import the module only
// when `includeFLERBAITools` is truthy at runtime.

type ToolRegistryOptions = {
  includeWebTools?: boolean;
  includeBrowserTools?: boolean;
  includeTerminalTools?: boolean;
  includeFLERBAITools?: boolean;
  includeMcpTools?: boolean;
  /**
   * Tools published by third-party platforms through the Rearvy connector
   * programme and installed by this user. Off for surfaces that must only ever
   * expose first-party capabilities.
   */
  includeConnectorTools?: boolean;
  // Real, irreversible-send tools that must never reach ordinary chat turns
  // (no confirmation card exists there). Only the mission runtime, which
  // gates every consequential action behind its own approval-digest queue
  // before calling execute(), should set this to true.
  includeMissionOnlyTools?: boolean;
  /**
   * True only for surfaces with a UI that can answer an approval prompt (the
   * chat and Maria's voice dock). Tools that publish, delete or create outside
   * Rearvy then pause for the owner. Everything else (worker replies, flows,
   * the execution brain, the public API) either never offers those tools or
   * runs its own gate, and an unanswered prompt would just stall the turn.
   */
  interactiveApprovals?: boolean;
  allowedToolNames?: string[] | null;
  allowedMcpServerIds?: string[] | null;
  allowedConnectorInstallationIds?: string[] | null;
  /**
   * The request's service executor, shared with the routing note the chat
   * builds so the reasons shown after a call match the model's instructions.
   * Built on demand when absent.
   */
  serviceExecutor?: ServiceExecutor | null;
};

type DesktopAutomationToolsModule = {
  getFLERBAITools: (
    ctx: ToolContext
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
};

function isDesktopAutomationToolsModule(
  value: unknown
): value is DesktopAutomationToolsModule {
  if (!value || typeof value !== "object") {
    return false;
  }

  const mod = value as { getFLERBAITools?: unknown };
  return typeof mod.getFLERBAITools === "function";
}

export async function createToolRegistry(
  ctx: ToolContext,
  options: ToolRegistryOptions = {}
) {
  const {
    includeWebTools = true,
    includeBrowserTools = true,
    includeTerminalTools = true,
    includeFLERBAITools = ctx.isDesktopApp,
    includeMcpTools = true,
    includeConnectorTools = true,
    includeMissionOnlyTools = false,
    interactiveApprovals = false,
    allowedToolNames = null,
    allowedMcpServerIds = null,
    allowedConnectorInstallationIds = null,
    serviceExecutor = null,
  } = options;

  // Prepare FLERB tools only if requested. Use dynamic import with computed path
  // so bundlers don't try to statically resolve desktop-only modules during web builds.
  let flerbaTools: Record<string, unknown> = {};
  if (includeFLERBAITools) {
    try {
      const modPath = "./" + "desktop-automation";
      const mod: unknown = await import(modPath);
      if (isDesktopAutomationToolsModule(mod)) {
        flerbaTools = await mod.getFLERBAITools(ctx);
      }
    } catch (err) {
      log.warn("FLERB AI tools not available in this environment:", err);
      flerbaTools = {};
    }
  }

  const baseTools = {
    ...(ctx.isDesktopApp && ctx.computerUseAvailable && computerUseEnabled() ? { runComputerTask: runComputerTask(ctx) } : {}),
    getCollectionsOverview: getCollectionsOverview(ctx),
    getCollectionsBreakdown: getCollectionsBreakdown(ctx),
    getRevenue: getRevenue(ctx),
    getRevenueBreakdown: getRevenueBreakdown(ctx),
    getOrders: getOrders(ctx),
    getOrderDetails: getOrderDetails(ctx),
    getTopProducts: getTopProducts(ctx),
    getProductDetails: getProductDetails(ctx),
    getInventoryStatus: getInventoryStatus(ctx),
    comparePerformance: comparePerformance(ctx),
    getCustomerMetrics: getCustomerMetrics(ctx),
    searchMemories: searchMemories(ctx),
    saveMemory: saveMemory(ctx),
    forgetMemories: forgetMemories(ctx),
    // The company's current facts, corrected by talking ("we are now called UYI").
    setCompanyFact: setCompanyFactTool(ctx),
    undoCompanyFact: undoCompanyFactTool(ctx),
    forgetCompanyFact: forgetCompanyFactTool(ctx),
    listCompanyFacts: listCompanyFactsTool(ctx),
    planBusinessSetup: planBusinessSetupTool(ctx),
    teachPlaybook: teachPlaybookTool(ctx),
    listPlaybooks: listPlaybooksTool(ctx),
    suggestPlaybookFromTask: suggestPlaybookFromTaskTool(ctx),
    getRecentInsights: getRecentInsights(ctx),
    scanBusinessRisks: scanBusinessRisksTool(ctx),
    calculateRunway: calculateRunwayTool(ctx),
    getIntegrationStatus: getIntegrationStatus(ctx),
    getCurrentDate: getCurrentDate(),
    askUser: askUserTool(ctx),
    checkSavedLogins: checkSavedLogins(ctx),
    getOperatingProfile: getOperatingProfile(ctx),
    saveChatAsAgent: saveChatAsAgent(ctx),
    getSlaveWorkspace: getSlaveWorkspace(ctx),
    proposeSlaveAssignment: proposeSlaveAssignment(ctx),
    assignToSlaves: assignToSlaves(ctx),
    auditSeo: auditSeo(ctx),
    generateImage: generateImage(ctx),
    prepareSlaveChange: prepareSlaveChange(ctx),
    searchRoster: searchRosterTool(ctx),
    hireFromRoster: hireFromRoster(ctx),
    firecrawlInteract: firecrawlInteract(ctx),
    requestBrowserConnection: requestBrowserConnectionTool(ctx),
    generateMap: generateMap(ctx),
    geocode: geocode(ctx),
    ...(includeWebTools ? { ...getOsintTools(ctx), ...getPublicDataTools(ctx), ...getExtraDataTools(ctx), ...getKeyedDataTools(ctx) } : {}),
    ...(includeWebTools
      ? {
          searchWeb: searchWeb(ctx),
          fetchWebPage: fetchWebPage(ctx),
          readChannel: readChannel(ctx),
          getChannelStatus: getChannelStatusTool(ctx),
        }
      : {}),
    ...(includeBrowserTools
      ? {
          runBrowserTask: runBrowserTask(ctx),
          controlBrowserSession: controlBrowserSession(ctx),
          stopBrowserSession: stopBrowserSessionTool(ctx),
        }
      : {}),
    getYouTubeChannelStats: getYouTubeChannelStats(ctx),
    getTopYouTubeVideos: getTopYouTubeVideos(ctx),
    getYouTubeVideoPerformance: getYouTubeVideoPerformance(ctx),
    getYouTubeComments: getYouTubeComments(ctx),
    recreateYouTubeVideoFrameByFrame: recreateYouTubeVideoFrameByFrame(ctx),
    getInstagramAccountStats: getInstagramAccountStats(ctx),
    getTopInstagramPosts: getTopInstagramPosts(ctx),
    getInstagramPostPerformance: getInstagramPostPerformance(ctx),
    getInstagramComments: getInstagramComments(ctx),
    getProductReviews: getProductReviews(ctx),
    getReviewSummary: getReviewSummary(ctx),
    getGoogleAnalyticsOverview: getGoogleAnalyticsOverview(ctx),
    getGoogleAnalyticsTopPages: getGoogleAnalyticsTopPages(ctx),
    getGoogleAnalyticsTrafficSources: getGoogleAnalyticsTrafficSources(ctx),
    getWebsiteOverview: getWebsiteOverview(ctx),
    getTopPages: getTopPages(ctx),
    getTrafficSources: getTrafficSources(ctx),
    getGmailInboxSummary: getGmailInboxSummary(ctx),
    getRecentGmailMessages: getRecentGmailMessages(ctx),
    searchGmailMessages: searchGmailMessages(ctx),
    getGmailSettings: getGmailSettings(ctx),
    prepareGmailMessage: prepareGmailMessage(ctx),
    getGmailThread: getGmailThread(ctx),
    draftGmailReply: draftGmailReply(ctx),
    runWhispernetAnalysis: runWhispernetAnalysis(ctx),
    getTradingOpinion: getTradingOpinionTool(ctx),
    getBestTradeOpportunity: getBestTradeOpportunityTool(ctx),
    getVerifiedTraderSignals: getVerifiedTraderSignalsTool(ctx),
    ...(includeTerminalTools
      ? {
          runTerminalCommand: runTerminalCommand(ctx),
          listDirectory: listDirectoryTool(ctx),
          readFile: readFileTool(ctx),
          writeFile: writeFileTool(ctx),
          appendFile: appendFileTool(ctx),
        }
      : {}),
    ...flerbaTools,
    analyzeMedia: analyzeMedia(ctx),
    clipVideo: clipVideo(ctx),
    getClipJobStatus: getClipJobStatus(ctx),
    listClipLibrary: listClipLibrary(ctx),
    generateSubtitles: generateSubtitles(ctx),
    generateDocument: generateDocument(ctx),
    generatePresentation: generatePresentation(ctx),
    revisePresentation: revisePresentation(ctx),
    buildSharedPage: buildSharedPage(ctx),
    listCloudFiles: listCloudFiles(ctx),
    uploadCloudFile: uploadCloudFile(ctx),
    downloadCloudFile: downloadCloudFile(ctx),
    getCalendarEvents: getCalendarEvents(ctx),
    createCalendarEvent: createCalendarEvent(ctx),
    updateCalendarEvent: updateCalendarEvent(ctx),
    findFreeTime: findFreeTime(ctx),
    // Spoken reminders that Maria brings back on the desktop at the right time.
    ...getReminderTools(ctx),
    // People may connect several accounts of one platform; these choose which.
    listConnectedAccounts: listConnectedAccounts(ctx),
    useConnectedAccount: chooseConnectedAccount(ctx),
    // Read-only name search of the user's own folders; only on the desktop app.
    ...(ctx.isDesktopApp ? { findLocalFiles: findLocalFiles(ctx) } : {}),
    // The model decides when it needs a screenshot; the desktop chat attaches it.
    ...(ctx.isDesktopApp ? { lookAtScreen: lookAtScreen(ctx) } : {}),
    executiveRun: executiveRun(ctx),
    executionRun: executionRun(ctx),
    updateProfile: updateProfile(ctx),
    getRealEstateWorkspaces: getRealEstateWorkspaces(ctx),
    getRealEstateDailyBriefing: getRealEstateDailyBriefing(ctx),
    searchRealEstateProperties: searchRealEstateProperties(ctx),
    getRealEstateContactBrief: getRealEstateContactBrief(ctx),
    matchRealEstateProperties: matchRealEstateProperties(ctx),
    saveRealEstateContact: saveRealEstateContactTool(ctx),
    saveRealEstateProperty: saveRealEstatePropertyTool(ctx),
    linkRealEstateGmailThread: linkRealEstateGmailThread(ctx),
    proposeRealEstateViewing: proposeRealEstateViewing(ctx),
    getRealEstateInquirySuggestions: getRealEstateInquirySuggestions(ctx),
    acceptRealEstateInquirySuggestion:
      acceptRealEstateInquirySuggestionTool(ctx),
    dismissRealEstateInquirySuggestion:
      dismissRealEstateInquirySuggestionTool(ctx),
    reviewRealEstateViewingConfirmation:
      reviewRealEstateViewingConfirmation(ctx),
    confirmRealEstateViewing: confirmRealEstateViewing(ctx),
    sendSlackMessage: sendSlackMessage(ctx),
    listSlackChannels: listSlackChannels(ctx),
    readSlackChannel: readSlackChannel(ctx),
    searchNotion: searchNotionTool(ctx),
    createNotionPage: createNotionPageTool(ctx),
    updateNotionPage: updateNotionPageTool(ctx),
    searchGoogleDrive: searchGoogleDriveTool(ctx),
    readGoogleDriveFile: readGoogleDriveFileTool(ctx),
    createGoogleDriveFile: createGoogleDriveFileTool(ctx),
    scheduleMonitor: scheduleMonitor(ctx),
    // Chat-built automations: design, test, run and manage n8n-style workflows.
    ...getAutomationTools(ctx),
    // The agent's own cloud computer. Registered only where it can actually run,
    // so a model is never offered a computer that would always refuse.
    ...(getAgentComputerAvailability().available
      ? {
          computerStatus: computerStatusTool(ctx),
          computerRun: computerRunTool(ctx),
          computerWriteFile: computerWriteFileTool(ctx),
          computerReadFile: computerReadFileTool(ctx),
          computerListFiles: computerListFilesTool(ctx),
        }
      : {}),
    ...(isAgentDesktopAvailable() ? { computerDesktop: computerDesktopTool(ctx) } : {}),
    // The owner's Windows computer, on their own PC through the Rearvy desktop app. Reports plainly when it is off.
    windowsComputer: windowsComputerTool(ctx),
    // A person's own phone number, saved by talking ("my number is +91 ...").
    setPhoneNumber: setPhoneNumberTool(ctx),
    // The owner's own API keys for any service, used without the model seeing them.
    listApiKeys: listApiKeysTool(ctx),
    callApiWithKey: callApiWithKeyTool(ctx),
    // Websites as APIs (API Anything): calls run here; teaching and sign-in run on the owner's desktop.
    ...(includeWebTools
      ? {
          webApiListSites: webApiListSitesTool(ctx),
          webApiListOperations: webApiListOperationsTool(ctx),
          webApiCall: webApiCallTool(ctx),
          webApiScout: webApiScoutTool(ctx),
          webApiTeach: webApiTeachTool(ctx),
          webApiVerify: webApiVerifyTool(ctx),
          webApiLogin: webApiLoginTool(ctx),
        }
      : {}),
    ...(includeMissionOnlyTools
      ? { manageSlaveTeam: manageSlaveTeam(ctx), handOffToSlave: handOffToSlave(ctx) }
      : {}),
    ...(includeMissionOnlyTools
      ? { sendGmailMessage: sendGmailMessage(ctx) }
      : {}),
    ...(includeMissionOnlyTools && ctx.missionId
      ? {
          askOwner: askOwner(ctx),
          findLoginInMemories: findLoginInMemories(ctx),
          prepareNewLogin: prepareNewLogin(ctx),
          recordReplyFeedback: recordReplyFeedback(ctx),
        }
      : {}),
  };

  const filteredBaseTools =
    allowedToolNames === null
      ? baseTools
      : Object.fromEntries(
          Object.entries(baseTools).filter(([name]) => allowedToolNames.includes(name))
        );
  const governedBaseTools =
    interactiveApprovals && !includeMissionOnlyTools
      ? applyChatApprovalPolicy(filteredBaseTools)
      : filteredBaseTools;

  return {
    ...governedBaseTools,
    ...(includeMcpTools
      ? await getMcpTools(ctx.userId, {
          isDesktopApp: ctx.isDesktopApp,
          allowedServerIds: allowedMcpServerIds,
        })
      : {}),
    ...(includeConnectorTools
      ? await getConnectorTools(ctx.userId, {
          allowedInstallationIds: allowedConnectorInstallationIds,
        })
      : {}),
    // Composio apps (Gmail, Calendar, GitHub, ...), read-only. Mission runs are
    // left out until their approval queue can vouch for Composio's write tools.
    ...(includeConnectorTools && !includeMissionOnlyTools && allowedConnectorInstallationIds === null
      ? await getComposioTools(ctx.userId)
      : {}),
    // Services registered through a setup package are connectors with API-key
    // transport. A caller that pins specific installations gets none of them.
    ...(includeConnectorTools && allowedConnectorInstallationIds === null
      ? await getServiceTools(ctx.userId, { executor: serviceExecutor })
      : {}),
  };
}

