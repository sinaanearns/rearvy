# Rearvy Workspace

Rearvy Workspace is the shared surface for conversation and coordinated work across connected business systems.

## Surfaces

- **Chat** keeps the existing Rearvy conversation and exposes connected websites and services above the message stream. Selecting a connection adds it to the current task context.
- **Workspace** accepts an outcome and sends it to the authenticated multi-connector orchestrator. It also lists the available websites and integrations so a user can add them to the goal.

## Connected context

GET /api/integrations/connected returns a bounded, authenticated projection of a user's integrations and connected websites. It only exposes display metadata such as provider, account label, domain, status, and sync time. Connector tokens and website tracking secrets never leave the server.

The client keeps this projection in WorkspaceAppsProvider so Chat and Workspace share one refreshable view without reusing the heavier integrations status dashboard query.

## Coordinated execution

Workspace goals are submitted to POST /api/mcp/orchestrate. The existing orchestrator plans a dependency graph, resolves available connector capabilities, runs safe ready steps, and persists the workflow execution. Steps involving writes, publishing, sending, spending, account changes, file changes, or destructive actions remain behind the existing approval boundary.

The run panel displays the returned plan, assumptions, confidence, connected sources, step status, and approval state. It does not simulate completion or claim a result that the orchestrator did not return.
