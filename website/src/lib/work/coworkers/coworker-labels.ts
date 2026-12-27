/**
 * The product's name for a roster worker, in the one place it is defined.
 *
 * Everything a person reads (navigation, headings, buttons, empty states,
 * toasts) takes its noun from here. Code, routes, collections and API paths use
 * "coworker", the term the upstream OpenBot project uses, so changing what the
 * product calls these workers is a one-line edit to this object and touches no
 * stored data, URL or API contract.
 */
export const COWORKER_LABEL = {
  singular: "Employee",
  plural: "Employees",
} as const;

export function coworkerNoun(count: number) {
  return count === 1 ? COWORKER_LABEL.singular : COWORKER_LABEL.plural;
}

export function lowerCoworkerNoun(count: number) {
  return coworkerNoun(count).toLowerCase();
}
