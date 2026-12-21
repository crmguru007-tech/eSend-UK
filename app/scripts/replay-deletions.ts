/**
 * Run straight after restoring a database backup, before the service is opened to users.
 * Carries out again every deletion certified since the backup was taken, so a restore never brings back
 * records that were deleted under the retention schedule (UK GDPR Article 5(1)(e)).
 *   npx tsx scripts/replay-deletions.ts 2026-12-20T02:00:00Z
 */
import { replayDeletionsAfterRestore } from "../src/lib/retention";

async function main() {
  const at = new Date(process.argv[2] ?? "");
  if (Number.isNaN(at.getTime())) {
    console.error("Give the time the restored backup was taken, for example 2026-12-20T02:00:00Z");
    process.exit(2);
  }
  const done = await replayDeletionsAfterRestore(at);
  console.log(`Deletions carried out again since ${at.toISOString()}: ${done.length}`);
  for (const d of done) console.log(`- certificate ${d.certificateId} (${d.scope}): ${JSON.stringify(d.deleted)}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
