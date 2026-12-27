import type {
  BusinessRecord,
  BusinessRole,
  BusinessStore,
  InviteRecord,
  MemberAuthPort,
  MemberRecord,
} from "./service";

/** In-memory stand-in for the Firestore store, used only by tests. */
export function createMemoryStore() {
  const businesses = new Map<string, BusinessRecord>();
  const invites = new Map<string, InviteRecord>();
  const members = new Map<string, MemberRecord>();

  const store: BusinessStore = {
    async createBusiness(business) {
      if (businesses.has(business.id)) return false;
      businesses.set(business.id, business);
      return true;
    },
    async getBusiness(id) {
      return businesses.get(id) ?? null;
    },
    async listBusinesses() {
      return [...businesses.values()];
    },
    async saveInvite(invite) {
      invites.set(invite.id, invite);
    },
    async getInvite(id) {
      return invites.get(id) ?? null;
    },
    async listInvites(businessId) {
      return [...invites.values()].filter((invite) => invite.businessId === businessId);
    },
    async revokePendingInvites(businessId: string, role: BusinessRole) {
      let revoked = 0;
      for (const invite of invites.values()) {
        if (invite.businessId === businessId && invite.role === role && invite.status === "pending") {
          invite.status = "revoked";
          revoked += 1;
        }
      }
      return revoked;
    },
    async consumeInvite(inviteId, member, now) {
      const invite = invites.get(inviteId);
      if (!invite || invite.status !== "pending" || Date.parse(invite.expiresAt) <= now.getTime()) {
        return "invite-unavailable";
      }
      if (members.has(member.id)) return "name-taken";
      invite.status = "consumed";
      invite.consumedAt = now.toISOString();
      invite.consumedBy = member.id;
      members.set(member.id, member);
      return "ok";
    },
    async restoreInvite(inviteId, memberId) {
      const invite = invites.get(inviteId);
      if (invite) {
        invite.status = "pending";
        invite.consumedAt = null;
        invite.consumedBy = null;
      }
      members.delete(memberId);
    },
    async attachMemberUid(memberId, uid) {
      const member = members.get(memberId);
      if (member) member.uid = uid;
    },
    async createMember(member) {
      if (members.has(member.id)) return false;
      members.set(member.id, member);
      return true;
    },
    async getMember(id) {
      return members.get(id) ?? null;
    },
    async listMembers(businessId) {
      return [...members.values()].filter((member) => member.businessId === businessId);
    },
    async setMemberStatus(id, status) {
      const member = members.get(id);
      if (member) member.status = status;
    },
    async setBusinessCapture(id, capture, updatedAt) {
      const business = businesses.get(id);
      if (business) {
        business.capture = capture;
        business.updatedAt = updatedAt;
      }
    },
    async setMemberCapture(id, capture) {
      const member = members.get(id);
      if (member) member.capture = capture;
    },
    async setMemberPhone(id, phone) {
      const member = members.get(id);
      if (!member) return;
      if (phone === null) delete member.phone;
      else member.phone = phone;
    },
    async setSmsCampaignRegistered(id, registered, updatedAt) {
      const business = businesses.get(id);
      if (business) {
        business.smsCampaignRegistered = registered;
        business.updatedAt = updatedAt;
      }
    },
    async setBusinessPhoneCountries(id, countries, updatedAt) {
      const business = businesses.get(id);
      if (business) {
        business.phoneCountries = countries;
        business.updatedAt = updatedAt;
      }
    },
    async setBusinessCaps(id, caps, updatedAt) {
      const business = businesses.get(id);
      if (business) {
        business.caps = caps;
        business.updatedAt = updatedAt;
      }
    },
  };

  return { store, businesses, invites, members };
}

export function createFakeAuth(options: { failCreate?: boolean } = {}) {
  const users = new Map<
    string,
    { email: string; password: string; claims?: unknown; disabled?: boolean; revoked?: number }
  >();
  let counter = 0;
  const auth: MemberAuthPort = {
    async createUser({ email, password }) {
      if (options.failCreate) throw new Error("auth unavailable");
      counter += 1;
      const uid = `uid-${counter}`;
      users.set(uid, { email, password });
      return uid;
    },
    async setClaims(uid, claims) {
      const user = users.get(uid);
      if (user) user.claims = claims;
    },
    async deleteUser(uid) {
      users.delete(uid);
    },
    async setDisabled(uid, disabled) {
      const user = users.get(uid);
      if (user) user.disabled = disabled;
    },
    async revokeSessions(uid) {
      const user = users.get(uid);
      if (user) user.revoked = (user.revoked ?? 0) + 1;
    },
  };
  return { auth, users };
}
