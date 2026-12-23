// Run with Node 22+ from the service checkout. The YouTube project key comes from stdin.
import { sources, storageClient, catalog, stage } from "../packages/source-intake/youtube.mjs";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    source: { type: "string" },
    apply: { type: "boolean" },
    "storage-env": { type: "string" },
    help: { type: "boolean" },
  },
});
if (values.help) {
  console.log(`Pipe a YouTube Data API project key to node scripts/stage-youtube.mjs to preview.
Add --apply --storage-env <path-to-aieng-db.env> to create missing metadata JSONs.
Set AIENG_DB_REMOTE_CONFIRM to the AI Engineer storage project ref for that run.
Use --source aiDotEngineer to restrict staging to AI Engineer.
Each source uses youtube-metadata/<video-id>.json inside its existing transcript bucket.`);
  process.exit(0);
}

async function main() {
  if (process.stdin.isTTY) throw new Error("Pipe the YouTube API key on stdin. See --help.");
  const key = (await text(process.stdin)).trim();
  if (!key) throw new Error("Missing YouTube API key on stdin");
  const selected = values.source === undefined ? sources : sources.filter((s) => s.handle === values.source);
  if (!selected.length) throw new Error("Unknown YouTube source");
  const storage = values.apply ? await storageClient(values["storage-env"]) : null;
  for (const source of selected) {
    const records = await catalog(key, source);
    const counts = storage ? await stage(storage, source.bucket, records) : {};
    console.log(JSON.stringify({ source: source.handle, bucket: source.bucket, videos: records.size, ...counts }));
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
