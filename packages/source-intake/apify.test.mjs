import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { collectTranscripts } from "./apify.mjs";

test("credit exhaustion, interrupted upload and same-day retry", async (t) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE attempts(video_id TEXT PRIMARY KEY, started INTEGER, day TEXT, run_id TEXT, retry_after INTEGER);
    CREATE TABLE starts(day TEXT NOT NULL)`);
  const video = { videoId: "abcdefghijk", publishedAt: "2026-11-30", bucket: "bucket",
    url: "https://www.youtube.com/watch?v=abcdefghijk", transcriptPrefix: "matthew-berman" };
  let used = 5;
  let launches = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    switch (url.pathname.split("/v2/")[1]) {
      case "users/me": return Response.json({ data: { username: "tester", plan: { monthlyUsageCreditsUsd: 5 } } });
      case "users/me/limits": return Response.json({ data: { limits: { maxMonthlyUsageUsd: 50 }, current: { monthlyUsageUsd: used } } });
      case "acts/starvibe~youtube-video-transcript/runs":
        assert.equal(options.method, "POST");
        assert.equal(url.searchParams.get("maxTotalChargeUsd"), "0.005");
        launches++;
        return Response.json({ data: { id: "run1" } });
      case "actor-runs/run1": return Response.json({ data: { status: "SUCCEEDED", defaultDatasetId: "test" } });
      case "datasets/test/items": return Response.json([{ video_id: video.videoId, status: "success", transcript_text: "Caption text." }]);
      default: assert.fail(url.pathname);
    }
  });
  const args = { db, token: "test", profile: "tester", candidates: [video], dailyLimit: 1,
    storage: async () => { throw new Error("upload interrupted"); } };
  assert.equal((await collectTranscripts(args)).attempted, 0);
  used = 0;
  await assert.rejects(collectTranscripts(args), /upload interrupted/);
  used = 5;
  args.storage = async (path, body) => {
    assert.equal(path, "bucket/matthew-berman/abcdefghijk.txt");
    assert.equal(body, "Caption text.");
  };
  assert.equal((await collectTranscripts(args)).saved, 1);
  used = 0;
  assert.equal((await collectTranscripts(args)).attempted, 0);
  assert.equal(launches, 1);
});
