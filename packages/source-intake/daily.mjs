import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
import { collectTranscripts } from "./apify.mjs";
import { catalog, listObjects, sources, stage, storageClient } from "./youtube.mjs";

async function main() {
  const { values } = parseArgs({ options: {
    "storage-env": { type: "string" }, state: { type: "string" },
    profile: { type: "string" }, limit: { type: "string", default: "12" },
  } });
  const dailyLimit = Number(values.limit);
  if (!Number.isSafeInteger(dailyLimit) || dailyLimit < 0) throw new Error("Invalid daily attempt limit");
  const { youtube, apify } = JSON.parse(await text(process.stdin));
  if (!youtube) throw new Error("Missing YouTube project key");
  await mkdir(values.state, { recursive: true });
  // SQLite releases this process-wide lock even if Task Scheduler terminates the process.
  const lock = new DatabaseSync(join(values.state, "run-lock.sqlite"));
  const db = new DatabaseSync(join(values.state, "transcripts.sqlite"));
  try {
    lock.exec("BEGIN IMMEDIATE");
    db.exec(`CREATE TABLE IF NOT EXISTS attempts(video_id TEXT PRIMARY KEY, started INTEGER, day TEXT,
      run_id TEXT, retry_after INTEGER);
      CREATE TABLE IF NOT EXISTS starts(day TEXT NOT NULL)`);
    const storage = await storageClient(values["storage-env"]);
    const candidates = [];
    for (const source of sources) {
      try {
        const records = await catalog(youtube, source);
        const counts = await stage(storage, source.bucket, records);
        const transcripts = await listObjects(storage, source.bucket, source.transcriptPrefix);
        let missing = 0;
        for (const record of records.values()) {
          if (transcripts.has(`${record.videoId}.txt`)) continue;
          candidates.push({ ...record, ...source });
          missing++;
        }
        console.log(JSON.stringify({ source: source.handle, videos: records.size, ...counts, missing }));
      } catch (error) {
        console.error(`${source.handle}: ${error.message}`);
        process.exitCode = 1;
      }
    }
    if (!apify) {
      console.warn("Transcript stage deferred: Apify session unavailable");
      process.exitCode = 1;
    } else if (candidates.length) {
      console.log(JSON.stringify(await collectTranscripts({
        token: apify, profile: values.profile, candidates, storage, db, dailyLimit,
      })));
    }
  } finally {
    db.close();
    lock.close();
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
