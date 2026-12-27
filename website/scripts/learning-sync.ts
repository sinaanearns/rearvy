/**
 * Feeds the training folder from the live database (needs website/.env.local credentials).
 *
 *   npm run learning:export -- --tenant <id> --audience staff
 *   npm run learning:export -- --rearvy
 *   npm run learning:status -- --tenant <id> --manifest ../training/data/<hash>/staff/manifest.json
 */
import { adminDb } from "@/lib/firebase/admin";
import { parseArgs, runLearningCommand } from "@/lib/learning/cli";

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = await runLearningCommand(adminDb, args);
  console.log(result.message);
  process.exit(0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
