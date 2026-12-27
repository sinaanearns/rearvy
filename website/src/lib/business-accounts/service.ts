import {
  BusinessIdentityError,
  OWNER_EMPLOYEE_NAME,
  memberAuthEmail,
  memberDocumentId,
  normalizeBusinessId,
  normalizeEmployeeName,
} from "./ids";
import {
  generateInviteToken,
  hashInviteToken,
  inviteExpiry,
  isWellFormedInviteToken,
} from "./invite-token";
import { parseCapSet, CapError, type CapSet } from "./caps";
import { isSupportedCountry } from "../phone/compliance";
import {
  CAPTURE_NOTICE_VERSION,
  type BusinessCapturePolicy,
  type PersonCaptureState,
} from "../capture/policy";

export type BusinessRole = "owner" | "employee";
export type BusinessStatus = "active" | "suspended";
export type InviteStatus = "pending" | "consumed" | "revoked";

export interface BusinessRecord {
  id: string;
  name: string;
  status: BusinessStatus;
  /** Highest monthly spend (USD) any owner cap may be set to. Set only by the platform admin. */
  platformCeilingUsdMonthly: number;
  /** The owner's own caps. Absent until the owner sets them; the ceiling applies meanwhile. */
  caps?: CapSet;
  /** Work Twin capture settings. Absent means capture is off. */
  capture?: BusinessCapturePolicy;
  /** Countries the platform admin enabled phone calling for. Absent or empty means none. */
  phoneCountries?: string[];
  /** The platform admin has confirmed this business's US messaging campaign (10DLC) is registered. US texting needs it. */
  smsCampaignRegistered?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InviteRecord {
  /** SHA-256 of the token. Also the document ID. */
  id: string;
  businessId: string;
  role: BusinessRole;
  status: InviteStatus;
  createdAt: string;
  expiresAt: string;
  consumedAt: string | null;
  consumedBy: string | null;
}

export interface MemberRecord {
  id: string;
  businessId: string;
  employeeName: string;
  uid: string;
  role: BusinessRole;
  status: "active" | "disabled";
  /** This person's capture acknowledgement, pause and exclusions. */
  capture?: PersonCaptureState;
  /** The person's own mobile number in international form (+91...), so Rearvy and their assistant can reach them. */
  phone?: string;
  createdAt: string;
}

/** Persistence the service needs. Firestore implements it in production. */
export interface BusinessStore {
  /** Returns false when the business ID is already taken. */
  createBusiness(business: BusinessRecord): Promise<boolean>;
  getBusiness(id: string): Promise<BusinessRecord | null>;
  listBusinesses(): Promise<BusinessRecord[]>;
  saveInvite(invite: InviteRecord): Promise<void>;
  getInvite(id: string): Promise<InviteRecord | null>;
  listInvites(businessId: string): Promise<InviteRecord[]>;
  revokePendingInvites(businessId: string, role: BusinessRole): Promise<number>;
  /**
   * In one transaction: confirms the invite is still pending and unexpired,
   * marks it consumed, and creates the member. Returns the reason on refusal.
   */
  consumeInvite(
    inviteId: string,
    member: MemberRecord,
    now: Date
  ): Promise<"ok" | "invite-unavailable" | "name-taken">;
  /** Undoes consumeInvite when creating the sign-in account failed afterwards. */
  restoreInvite(inviteId: string, memberId: string): Promise<void>;
  attachMemberUid(memberId: string, uid: string): Promise<void>;
  /** Creates a member directly (for an existing sign-in made an owner). Returns false when the ID is taken. */
  createMember(member: MemberRecord): Promise<boolean>;
  getMember(id: string): Promise<MemberRecord | null>;
  listMembers(businessId: string): Promise<MemberRecord[]>;
  setMemberStatus(id: string, status: MemberRecord["status"]): Promise<void>;
  setBusinessCaps(id: string, caps: CapSet, updatedAt: string): Promise<void>;
  setBusinessCapture(id: string, capture: BusinessCapturePolicy, updatedAt: string): Promise<void>;
  setMemberCapture(id: string, capture: PersonCaptureState): Promise<void>;
  /** Saves the person's own number, or removes it when `phone` is null. */
  setMemberPhone(id: string, phone: string | null): Promise<void>;
  setBusinessPhoneCountries(id: string, countries: string[], updatedAt: string): Promise<void>;
  setSmsCampaignRegistered(id: string, registered: boolean, updatedAt: string): Promise<void>;
}

export interface MemberAuthPort {
  createUser(input: { email: string; password: string; displayName: string }): Promise<string>;
  /** `memberId` is set only for an existing sign-in that was made an owner; invited members are found by their hidden email. */
  setClaims(uid: string, claims: { businessId: string; role: BusinessRole; memberId?: string }): Promise<void>;
  deleteUser(uid: string): Promise<void>;
  setDisabled(uid: string, disabled: boolean): Promise<void>;
  /** Signs the person out everywhere: refresh tokens stop working. */
  revokeSessions(uid: string): Promise<void>;
}

export type AuditSink = (event: {
  action: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
}) => Promise<void>;

const PHONE_E164 = /^\+[1-9]\d{6,14}$/;

/**
 * A person's number as +<country code><digits>, or null to remove it. Spaces, dashes, dots and brackets are ignored;
 * a leading 00 is read as +. A number without a country code is refused rather than guessed.
 */
export function normalizePhoneNumber(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new BusinessAccountsError("Enter the phone number as text.");
  const trimmed = value.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[\s().-]/g, "").replace(/^00/, "+");
  if (!PHONE_E164.test(cleaned)) {
    throw new BusinessAccountsError("Enter the number with its country code, for example +91 98765 43210.");
  }
  return cleaned;
}

export class BusinessAccountsError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "BusinessAccountsError";
  }
}

// Firebase Auth rejects anything shorter than 6, so this is the lowest the sign-in provider allows.
const MIN_PASSWORD_LENGTH = 6;
const MAX_PASSWORD_LENGTH = 128;
const MAX_BUSINESS_NAME = 120;

export function normalizeBusinessDisplayName(input: unknown): string {
  const name = typeof input === "string" ? input.trim().replace(/\s+/g, " ") : "";
  if (name.length < 2 || name.length > MAX_BUSINESS_NAME || /[\u0000-\u001f]/.test(name)) {
    throw new BusinessAccountsError("Enter the business name (2 to 120 characters).");
  }
  return name;
}

export function normalizeCeiling(input: unknown): number {
  const value = typeof input === "number" ? input : Number(input);
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw new BusinessAccountsError("The monthly spending ceiling must be a number from 0 to 1,000,000.");
  }
  return Math.round(value * 100) / 100;
}

export function validatePassword(input: unknown): string {
  const password = typeof input === "string" ? input : "";
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new BusinessAccountsError(
      `Password must be ${MIN_PASSWORD_LENGTH} to ${MAX_PASSWORD_LENGTH} characters.`
    );
  }
  return password;
}

export interface BusinessAccountsDeps {
  store: BusinessStore;
  auth: MemberAuthPort;
  audit: AuditSink;
  now?: () => Date;
  emailDomain?: string;
}

export function createBusinessAccounts(deps: BusinessAccountsDeps) {
  const clock = () => (deps.now ? deps.now() : new Date());

  /**
   * Every audit event carries the business it belongs to, so a business's trail
   * can be read back. The business is taken from the resource when it is the
   * business itself ("acme") or one of its people ("acme__sam").
   */
  const audit: AuditSink = (event) =>
    deps.audit({
      ...event,
      metadata: { ...event.metadata, businessId: event.metadata?.businessId ?? event.resourceId.split("__")[0] },
    });

  /** Platform admin: creates a business that has no owner yet. */
  async function createBusiness(input: {
    id: unknown;
    name: unknown;
    platformCeilingUsdMonthly: unknown;
  }): Promise<BusinessRecord> {
    const id = normalizeBusinessId(input.id);
    const now = clock().toISOString();
    const business: BusinessRecord = {
      id,
      name: normalizeBusinessDisplayName(input.name),
      status: "active",
      platformCeilingUsdMonthly: normalizeCeiling(input.platformCeilingUsdMonthly),
      createdAt: now,
      updatedAt: now,
    };
    if (!(await deps.store.createBusiness(business))) {
      throw new BusinessAccountsError("That Business ID is already taken.", 409);
    }
    await audit({
      action: "business.create",
      resourceId: id,
      metadata: { platformCeilingUsdMonthly: business.platformCeilingUsdMonthly },
    });
    return business;
  }

  /**
   * Platform admin: issues an owner invite. Any earlier pending owner invite
   * is revoked, so only the newest token can be redeemed. The token is returned
   * once and is never recoverable afterwards.
   */
  async function issueOwnerInvite(businessIdInput: unknown): Promise<{ token: string; invite: InviteRecord }> {
    const businessId = normalizeBusinessId(businessIdInput);
    const business = await deps.store.getBusiness(businessId);
    if (!business) throw new BusinessAccountsError("Business not found.", 404);
    if (business.status !== "active") throw new BusinessAccountsError("Business is suspended.", 409);

    await deps.store.revokePendingInvites(businessId, "owner");
    const token = generateInviteToken();
    const now = clock();
    const invite: InviteRecord = {
      id: hashInviteToken(token),
      businessId,
      role: "owner",
      status: "pending",
      createdAt: now.toISOString(),
      expiresAt: inviteExpiry(now).toISOString(),
      consumedAt: null,
      consumedBy: null,
    };
    await deps.store.saveInvite(invite);
    await audit({ action: "invite.issue", resourceId: businessId, metadata: { role: "owner" } });
    return { token, invite };
  }

  /**
   * Tells the invite page which form to show: an owner sets a password only,
   * an employee also chooses a name. Unknown, used and expired tokens all get
   * the same answer.
   */
  async function inspectInvite(token: unknown): Promise<{ role: BusinessRole }> {
    const unavailable = new BusinessAccountsError("This invite is invalid or has expired.", 400);
    if (!isWellFormedInviteToken(token)) throw unavailable;
    const invite = await deps.store.getInvite(hashInviteToken(token));
    if (!invite || invite.status !== "pending" || Date.parse(invite.expiresAt) <= clock().getTime()) {
      throw unavailable;
    }
    return { role: invite.role };
  }

  /**
   * Redeems an invite: the person chooses their employee name and password,
   * and a sign-in account is created. Every failure for a bad token gives the
   * same message so tokens cannot be probed.
   */
  async function acceptInvite(input: {
    token: unknown;
    /** Required for employee invites; ignored for owner invites, whose name is fixed. */
    employeeName?: unknown;
    password: unknown;
  }):Promise<{ businessId: string; employeeName: string; role: BusinessRole; loginName: string }> {
    const unavailable = new BusinessAccountsError("This invite is invalid or has expired.", 400);
    if (!isWellFormedInviteToken(input.token)) throw unavailable;

    const inviteId = hashInviteToken(input.token);
    const invite = await deps.store.getInvite(inviteId);
    const now = clock();
    if (!invite || invite.status !== "pending" || Date.parse(invite.expiresAt) <= now.getTime()) {
      throw unavailable;
    }

    // An owner's name is fixed to `owner`, so they sign in as <business>-owner
    // and only choose a password. Employees choose their own name.
    let employeeName: string;
    if (invite.role === "owner") {
      employeeName = OWNER_EMPLOYEE_NAME;
    } else {
      try {
        employeeName = normalizeEmployeeName(input.employeeName);
      } catch (error) {
        if (error instanceof BusinessIdentityError) throw new BusinessAccountsError(error.message);
        throw error;
      }
      if (employeeName === OWNER_EMPLOYEE_NAME) {
        throw new BusinessAccountsError("That employee name is reserved. Choose a different one.");
      }
    }
    const password = validatePassword(input.password);

    const business = await deps.store.getBusiness(invite.businessId);
    if (!business || business.status !== "active") throw unavailable;

    const member: MemberRecord = {
      id: memberDocumentId(invite.businessId, employeeName),
      businessId: invite.businessId,
      employeeName,
      uid: "",
      role: invite.role,
      status: "active",
      createdAt: now.toISOString(),
    };
    const claimed = await deps.store.consumeInvite(inviteId, member, now);
    if (claimed === "invite-unavailable") throw unavailable;
    if (claimed === "name-taken") {
      throw new BusinessAccountsError("That employee name is already taken in this business.", 409);
    }

    let uid: string | null = null;
    try {
      uid = await deps.auth.createUser({
        email: memberAuthEmail(invite.businessId, employeeName, deps.emailDomain),
        password,
        displayName: employeeName,
      });
      await deps.auth.setClaims(uid, { businessId: invite.businessId, role: invite.role });
      await deps.store.attachMemberUid(member.id, uid);
    } catch (error) {
      if (uid) await deps.auth.deleteUser(uid).catch(() => undefined);
      await deps.store.restoreInvite(inviteId, member.id);
      throw error;
    }

    await audit({
      action: "invite.accept",
      resourceId: member.id,
      metadata: { businessId: invite.businessId, role: invite.role },
    });
    return {
      businessId: invite.businessId,
      employeeName,
      role: invite.role,
      loginName: `${invite.businessId}-${employeeName}`,
    };
  }

  /** Most pending employee invites a business may hold at once. */
  const MAX_PENDING_EMPLOYEE_INVITES = 200;

  /**
   * Owner: issues a one-time employee invite. The employee chooses their own
   * name and password when they accept, so nothing about them is needed here.
   */
  async function issueEmployeeInvite(businessIdInput: unknown): Promise<{ token: string; invite: InviteRecord }> {
    const businessId = normalizeBusinessId(businessIdInput);
    const business = await deps.store.getBusiness(businessId);
    if (!business || business.status !== "active") throw new BusinessAccountsError("Business not found.", 404);

    const now = clock();
    const existing = await deps.store.listInvites(businessId);
    const pending = existing.filter(
      (invite) => invite.role === "employee" && invite.status === "pending" && Date.parse(invite.expiresAt) > now.getTime()
    );
    if (pending.length >= MAX_PENDING_EMPLOYEE_INVITES) {
      throw new BusinessAccountsError("Too many pending invites. Revoke some or wait for them to expire.", 429);
    }

    const token = generateInviteToken();
    const invite: InviteRecord = {
      id: hashInviteToken(token),
      businessId,
      role: "employee",
      status: "pending",
      createdAt: now.toISOString(),
      expiresAt: inviteExpiry(now).toISOString(),
      consumedAt: null,
      consumedBy: null,
    };
    await deps.store.saveInvite(invite);
    await audit({ action: "invite.issue", resourceId: businessId, metadata: { role: "employee" } });
    return { token, invite };
  }

  async function revokeInvite(businessIdInput: unknown, inviteId: unknown): Promise<void> {
    const businessId = normalizeBusinessId(businessIdInput);
    const id = typeof inviteId === "string" ? inviteId : "";
    const invite = id ? await deps.store.getInvite(id) : null;
    // Wrong business and unknown invite look the same, so IDs cannot be probed.
    if (!invite || invite.businessId !== businessId) throw new BusinessAccountsError("Invite not found.", 404);
    if (invite.status !== "pending") throw new BusinessAccountsError("Only pending invites can be revoked.", 409);
    await deps.store.saveInvite({ ...invite, status: "revoked" });
    await audit({ action: "invite.revoke", resourceId: businessId, metadata: { role: invite.role } });
  }

  async function listTeam(businessIdInput: unknown): Promise<{ members: MemberRecord[]; invites: InviteRecord[] }> {
    const businessId = normalizeBusinessId(businessIdInput);
    const [members, invites] = await Promise.all([
      deps.store.listMembers(businessId),
      deps.store.listInvites(businessId),
    ]);
    return { members, invites };
  }

  /**
   * Owner: turns a member off or on. Disabling blocks sign-in and signs the
   * person out everywhere; the record and its history are kept for the audit
   * trail and for handing their work to an assistant later.
   */
  /**
   * Saves a person's own phone number (or removes it). The owner may set anyone's; an employee only their own. The
   * number is kept in international form so it can be called or texted without guessing a country.
   */
  async function setMemberPhone(input: {
    businessId: unknown;
    memberId: unknown;
    phone: unknown;
    actorMemberId: string;
  }): Promise<MemberRecord> {
    const businessId = normalizeBusinessId(input.businessId);
    const memberId = typeof input.memberId === "string" ? input.memberId : "";
    const member = memberId ? await deps.store.getMember(memberId) : null;
    if (!member || member.businessId !== businessId) throw new BusinessAccountsError("Member not found.", 404);
    const actor = await deps.store.getMember(input.actorMemberId);
    if (!actor || actor.businessId !== businessId) throw new BusinessAccountsError("Forbidden.", 403);
    if (actor.id !== member.id && actor.role !== "owner") throw new BusinessAccountsError("Only the owner can set someone else's number.", 403);

    const phone = normalizePhoneNumber(input.phone);
    await deps.store.setMemberPhone(member.id, phone);
    await audit({ action: phone ? "member.phone_set" : "member.phone_cleared", resourceId: member.id, metadata: { businessId } });
    const { phone: _previous, ...rest } = member;
    void _previous;
    return phone ? { ...rest, phone } : rest;
  }

  async function setMemberDisabled(input: {
    businessId: unknown;
    memberId: unknown;
    disabled: boolean;
    actorMemberId: string;
  }): Promise<MemberRecord> {
    const businessId = normalizeBusinessId(input.businessId);
    const memberId = typeof input.memberId === "string" ? input.memberId : "";
    const member = memberId ? await deps.store.getMember(memberId) : null;
    if (!member || member.businessId !== businessId) throw new BusinessAccountsError("Member not found.", 404);
    if (member.role === "owner") throw new BusinessAccountsError("The owner cannot be disabled.", 409);
    if (member.id === input.actorMemberId) throw new BusinessAccountsError("You cannot disable yourself.", 409);

    const status: MemberRecord["status"] = input.disabled ? "disabled" : "active";
    if (member.status === status) return member;

    if (member.uid) {
      await deps.auth.setDisabled(member.uid, input.disabled);
      if (input.disabled) await deps.auth.revokeSessions(member.uid);
    }
    await deps.store.setMemberStatus(member.id, status);
    await audit({
      action: input.disabled ? "member.disable" : "member.enable",
      resourceId: member.id,
      metadata: { businessId },
    });
    return { ...member, status };
  }

  /**
   * Owner: sets the business's spending caps. The platform ceiling is enforced
   * here, on the server, so a client can never save a cap above it.
   */
  async function setBusinessCaps(businessIdInput: unknown, input: unknown): Promise<CapSet> {
    const businessId = normalizeBusinessId(businessIdInput);
    const business = await deps.store.getBusiness(businessId);
    if (!business || business.status !== "active") throw new BusinessAccountsError("Business not found.", 404);

    let caps: CapSet;
    try {
      caps = parseCapSet(input, { ceilingUsd: business.platformCeilingUsdMonthly });
    } catch (error) {
      if (error instanceof CapError) throw new BusinessAccountsError(error.message);
      throw error;
    }
    await deps.store.setBusinessCaps(businessId, caps, clock().toISOString());
    await audit({
      action: "caps.set",
      resourceId: businessId,
      metadata: { monthlyUsd: caps.monthlyUsd, resources: caps.resources },
    });
    return caps;
  }

  /** Longest a person can pause capture in one go. */
  const MAX_PAUSE_MINUTES = 24 * 60;
  const MAX_EXCLUDED_APPS = 50;

  function cleanApps(input: unknown): string[] {
    if (input === undefined || input === null) return [];
    if (!Array.isArray(input)) throw new BusinessAccountsError("Excluded apps must be a list.");
    const apps = input
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && item.length <= 80);
    return [...new Set(apps)].slice(0, MAX_EXCLUDED_APPS);
  }

  /**
   * Owner: turns capture on or off for the business. Turning it on stamps the
   * current notice version, so everyone must acknowledge the notice before any
   * capture starts, and a new notice version asks them again.
   */
  async function setCapturePolicy(
    businessIdInput: unknown,
    input: { enabled: unknown; excludedApps?: unknown }
  ): Promise<BusinessCapturePolicy> {
    const businessId = normalizeBusinessId(businessIdInput);
    const business = await deps.store.getBusiness(businessId);
    if (!business || business.status !== "active") throw new BusinessAccountsError("Business not found.", 404);
    if (typeof input.enabled !== "boolean") throw new BusinessAccountsError("enabled must be true or false.");

    const policy: BusinessCapturePolicy = {
      enabled: input.enabled,
      noticeVersion: CAPTURE_NOTICE_VERSION,
      excludedApps: cleanApps(input.excludedApps ?? business.capture?.excludedApps),
    };
    await deps.store.setBusinessCapture(businessId, policy, clock().toISOString());
    await audit({
      action: policy.enabled ? "capture.enable" : "capture.disable",
      resourceId: businessId,
      metadata: { noticeVersion: policy.noticeVersion },
    });
    return policy;
  }

  async function loadMember(businessIdInput: unknown, memberId: string): Promise<MemberRecord> {
    const businessId = normalizeBusinessId(businessIdInput);
    const member = await deps.store.getMember(memberId);
    if (!member || member.businessId !== businessId || member.status !== "active") {
      throw new BusinessAccountsError("Member not found.", 404);
    }
    return member;
  }

  /** A person acknowledges the capture notice the business is currently showing. */
  async function acknowledgeCaptureNotice(businessIdInput: unknown, memberId: string): Promise<PersonCaptureState> {
    const member = await loadMember(businessIdInput, memberId);
    const business = await deps.store.getBusiness(member.businessId);
    const version = Math.max(business?.capture?.noticeVersion ?? 0, CAPTURE_NOTICE_VERSION);
    const state: PersonCaptureState = { ...(member.capture ?? { acknowledgedNoticeVersion: null }), acknowledgedNoticeVersion: version };
    await deps.store.setMemberCapture(member.id, state);
    await audit({ action: "capture.acknowledge", resourceId: member.id, metadata: { noticeVersion: version } });
    return state;
  }

  /** A person pauses capture for a while, or resumes it (minutes = null). Their right, with no approval. */
  async function setCapturePause(
    businessIdInput: unknown,
    memberId: string,
    minutes: unknown
  ): Promise<PersonCaptureState> {
    const member = await loadMember(businessIdInput, memberId);
    let pausedUntil: string | null = null;
    if (minutes !== null) {
      if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0 || minutes > MAX_PAUSE_MINUTES) {
        throw new BusinessAccountsError("Pause for 1 minute up to 24 hours.");
      }
      pausedUntil = new Date(clock().getTime() + Math.round(minutes) * 60_000).toISOString();
    }
    const state: PersonCaptureState = { ...(member.capture ?? { acknowledgedNoticeVersion: null }), pausedUntil };
    await deps.store.setMemberCapture(member.id, state);
    await audit({ action: pausedUntil ? "capture.pause" : "capture.resume", resourceId: member.id });
    return state;
  }

  /** A person's own list of apps that are never captured. */
  async function setPersonExcludedApps(
    businessIdInput: unknown,
    memberId: string,
    apps: unknown
  ): Promise<PersonCaptureState> {
    const member = await loadMember(businessIdInput, memberId);
    const state: PersonCaptureState = {
      ...(member.capture ?? { acknowledgedNoticeVersion: null }),
      excludedApps: cleanApps(apps),
    };
    await deps.store.setMemberCapture(member.id, state);
    return state;
  }

  /**
   * Platform admin: chooses the countries a business may place calls in. This is
   * where each country's legal review is recorded, so only countries with
   * built-in rules can be enabled, and nothing is on by default.
   */
  async function setPhoneCountries(businessIdInput: unknown, input: unknown): Promise<string[]> {
    const businessId = normalizeBusinessId(businessIdInput);
    const business = await deps.store.getBusiness(businessId);
    if (!business) throw new BusinessAccountsError("Business not found.", 404);
    if (!Array.isArray(input)) throw new BusinessAccountsError("Countries must be a list.");
    const countries = [...new Set(input.map((item) => String(item).toUpperCase()))];
    const unsupported = countries.filter((code) => !isSupportedCountry(code));
    if (unsupported.length > 0) {
      throw new BusinessAccountsError(`Phone calling is not supported for: ${unsupported.join(", ")}.`);
    }
    await deps.store.setBusinessPhoneCountries(businessId, countries, clock().toISOString());
    await audit({ action: "phone.countries", resourceId: businessId, metadata: { countries } });
    return countries;
  }

  /** Platform admin: records that this business's US messaging campaign is registered with the carriers. */
  async function setSmsCampaignRegistered(businessIdInput: unknown, registered: unknown): Promise<boolean> {
    const businessId = normalizeBusinessId(businessIdInput);
    if (!(await deps.store.getBusiness(businessId))) throw new BusinessAccountsError("Business not found.", 404);
    if (typeof registered !== "boolean") throw new BusinessAccountsError("registered must be true or false.");
    await deps.store.setSmsCampaignRegistered(businessId, registered, clock().toISOString());
    await audit({ action: "phone.sms_campaign", resourceId: businessId, metadata: { registered } });
    return registered;
  }

  return {
    createBusiness,
    setPhoneCountries,
    setSmsCampaignRegistered,
    setCapturePolicy,
    acknowledgeCaptureNotice,
    setCapturePause,
    setPersonExcludedApps,
    setBusinessCaps,
    issueOwnerInvite,
    issueEmployeeInvite,
    revokeInvite,
    listTeam,
    setMemberDisabled,
    setMemberPhone,
    acceptInvite,
    inspectInvite,
  };
}

export type BusinessAccounts = ReturnType<typeof createBusinessAccounts>;
