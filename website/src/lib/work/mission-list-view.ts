/** Roster cards need tasks and approvals, not historical plans or execution cycles. */
export async function readMissionListDetails<P, C, A>(view: string | null, readers: {
  plans: () => Promise<P[]>;
  cycles: () => Promise<C[]>;
  actionRequests: () => Promise<A[]>;
}) {
  const includeHistory = view !== "roster";
  const [plans, cycles, actionRequests] = await Promise.all([
    includeHistory ? readers.plans() : Promise.resolve([] as P[]),
    includeHistory ? readers.cycles() : Promise.resolve([] as C[]),
    readers.actionRequests(),
  ]);
  return { plans, cycles, actionRequests };
}
