/**
 * Creates the Firebase sign-in account for a new member, replacing a squatter.
 *
 * Member emails are predictable (`<name>@<business>.members...`), and Firebase's
 * own sign-up endpoint can be left open, so someone could register that address
 * first and make a real invite fail. By the time this runs the invite was
 * already consumed and the member record created in one transaction, so a real
 * member with this name cannot exist. An existing account with no business
 * claims is therefore a squatter and is replaced; one that does carry business
 * claims is never touched.
 */

export interface UserOps {
  create(input: { email: string; password: string; displayName: string }): Promise<{ uid: string }>;
  findByEmail(email: string): Promise<{ uid: string; claims: Record<string, unknown> | undefined } | null>;
  remove(uid: string): Promise<void>;
}

export class MemberEmailTakenError extends Error {
  constructor() {
    super("That sign-in is already in use. Ask your administrator to resolve it.");
    this.name = "MemberEmailTakenError";
  }
}

function isAlreadyExists(error: unknown): boolean {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return code === "auth/email-already-exists";
}

export async function createMemberUser(
  ops: UserOps,
  input: { email: string; password: string; displayName: string }
): Promise<string> {
  try {
    return (await ops.create(input)).uid;
  } catch (error) {
    if (!isAlreadyExists(error)) throw error;
  }

  const existing = await ops.findByEmail(input.email);
  if (!existing) throw new MemberEmailTakenError();
  if (typeof existing.claims?.businessId === "string") throw new MemberEmailTakenError();

  await ops.remove(existing.uid);
  return (await ops.create(input)).uid;
}
