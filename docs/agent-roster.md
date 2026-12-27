# Agent roster

Rearvy's "Start from a role" picker (Work → add a worker) offers two tiers, both
defined in `website/src/lib/work/coworkers/`:

- `coworker-presets.ts` — the 8 original core roles (unchanged).
- `coworker-roster.ts` — 50 further specialists in Marketing, Sales, Support,
  Product, Operations, Finance, Engineering, Security, Research and Personal (travel, home, study, wellness, shopping, life admin). The editor
  shows them behind a **More roles** chip using the existing chip styling.

A roster entry is plain data (name, title, role prompt, ability ids, computer).
Choosing one only pre-fills the editor; the owner can edit everything, and a
role never grants an ability that could not be given by hand. Each specialist
prompt is ≤ ~500 characters to keep per-run token cost low and ends with the
standing rules: draft only, ask before money, contracts or deletion.

## Adding a role

Add an `entry(...)` in `coworker-roster.ts`. `coworker-roster.test.ts` checks
unique ids/names, field limits, valid ability ids, and that the approval rule is
present.

## Attribution

Specialist roles are condensed and rewritten from the MIT-licensed
[agency-agents](https://github.com/msitarzewski/agency-agents) roster
(© 2025 AgentLand Contributors). Only roles a small business delegates were
kept; the rest of that 300+ agent catalog (game dev, blockchain, region-specific
platforms, etc.) was deliberately left out.
