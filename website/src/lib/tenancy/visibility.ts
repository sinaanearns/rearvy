/**
 * Who may see and change a piece of company data.
 *
 * Three levels of visibility, from most to least private:
 *  - owner:  only the business owner (prices, bank details, plans)
 *  - staff:  the owner and employees (the default for company knowledge)
 *  - public: also fine to tell outsiders such as clients (opening hours, what the company sells)
 *
 * A reader has one of three roles. "public" is not a person who signed in: it is an outsider an assistant is
 * talking to, for example a client on the phone, who may only ever receive public data.
 */

export type Visibility = "owner" | "staff" | "public";
export type TenantRole = "owner" | "employee" | "public";

export const VISIBILITIES: readonly Visibility[] = ["owner", "staff", "public"];

const READS: Record<TenantRole, ReadonlySet<Visibility>> = {
  owner: new Set<Visibility>(["owner", "staff", "public"]),
  employee: new Set<Visibility>(["staff", "public"]),
  public: new Set<Visibility>(["public"]),
};

/** Old records say "all" (everyone in the company). That is "staff". Anything unknown is the safest level. */
export function normalizeVisibility(value: unknown): Visibility {
  if (value === "owner" || value === "staff" || value === "public") return value;
  if (value === "all") return "staff";
  return "owner";
}

export function canSee(role: TenantRole, visibility: unknown): boolean {
  return READS[role].has(normalizeVisibility(visibility));
}

/**
 * Owners may change anything. Employees may add and change what staff and outsiders may see, but not owner-only
 * data and not sensitive facts (names, prices, owners, bank details). Outsiders may change nothing.
 */
export function canWrite(role: TenantRole, visibility: unknown, options: { sensitive?: boolean } = {}): boolean {
  if (role === "owner") return true;
  if (role === "public") return false;
  if (options.sensitive) return false;
  return normalizeVisibility(visibility) !== "owner";
}

/** The visibilities a role may read, for queries and filters. */
export const visibilitiesFor = (role: TenantRole): Visibility[] => [...READS[role]];
