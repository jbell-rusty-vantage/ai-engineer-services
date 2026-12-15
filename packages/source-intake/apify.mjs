import { setTimeout as delay } from "node:timers/promises";

const actor = "acts/starvibe~youtube-video-transcript";
const priceCeiling = 0.005;

function client(token) {
  return async (path, input) => {
    const response = await fetch(new URL(path, "https://api.apify.com/v2/"), {
      method: input ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: input && JSON.stringify(input), signal: AbortSignal.timeout(60000), redirect: "error",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(`Apify HTTP ${response.status} (${body.error?.type ?? "unknown"})`);
      error.status = response.status;
      throw error;
    }
    return body;
  };
}

// A start request can reach Apify even if the local process never receives the run ID.
async function recoverStart(api, since, url) {
  for (let offset = 0; ; offset += 100) {
    const { data } = await api(`${actor}/runs?desc=true&limit=100&offset=${offset}`);
    for (const run of data.items) {
      if (Date.parse(run.startedAt) < since - 60000) return;
      const input = await api(`key-value-stores/${run.defaultKeyValueStoreId}/records/INPUT`);
      if (input.youtube_url === url) return run.id;
    }
    if (data.items.length < 100) return;
  }
}

export async function collectTranscripts({ token, profile, candidates, storage, db, dailyLimit }) {
  const api = client(token);
  const { data: user } = await api("users/me");
  if (user.username !== profile) throw new Error("Apify profile mismatch");
  const { data: usage } = await api("users/me/limits");
  const credits = Math.min(user.plan.monthlyUsageCreditsUsd, usage.limits.maxMonthlyUsageUsd);
  const available = credits - usage.current.monthlyUsageUsd;
  const day = new Date().toLocaleDateString("en-CA");
  const update = db.prepare("UPDATE attempts SET run_id=?, retry_after=? WHERE video_id=?");
  const latest = db.prepare("SELECT * FROM attempts WHERE video_id=?");
  const claim = db.prepare(`INSERT INTO attempts(video_id, started, day, run_id, retry_after) VALUES(?,?,?,NULL,0)
    ON CONFLICT(video_id) DO UPDATE SET started=excluded.started, day=excluded.day, run_id=NULL, retry_after=0`);
  let remaining = Math.min(Math.floor(available / priceCeiling),
    dailyLimit - db.prepare("SELECT COUNT(*) AS n FROM starts WHERE day=?").get(day).n);
  if (!Number.isFinite(remaining)) remaining = 0;
  const summary = { missing: candidates.length, attempted: 0, saved: 0, unavailable: 0, deferred: 0 };
  // Finish existing paid runs first, even when the account is out of credit.
  const jobs = candidates.map((video) => ({ video, previous: latest.get(video.videoId) }));
  jobs.sort((a, b) => Number(Boolean(b.previous && !b.previous.retry_after)) -
    Number(Boolean(a.previous && !a.previous.retry_after)) || b.video.publishedAt.localeCompare(a.video.publishedAt));
  for (const { video, previous } of jobs) {
    const { videoId, url, bucket, transcriptPrefix } = video;
    if (previous?.retry_after > Date.now()) continue;
    let runId = previous?.run_id;
    if (previous && !runId && !previous.retry_after) {
      runId = await recoverStart(api, previous.started, url);
      if (!runId && Date.now() - previous.started < 600000) continue;
    }
    if (!runId) {
      if (remaining <= 0) continue;
      db.exec("BEGIN");
      try {
        claim.run(videoId, Date.now(), day);
        db.prepare("INSERT INTO starts(day) VALUES(?)").run(day);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      remaining--;
      summary.attempted++;
      try {
        const result = await api(`${actor}/runs?maxItems=1&maxTotalChargeUsd=${priceCeiling}&timeout=180`,
          { youtube_url: url, language: "en", include_transcript_text: true });
        runId = result.data.id;
      } catch (error) {
        if ([402, 403, 429].includes(error.status)) {
          update.run(null, Date.now() + 3600000, videoId);
          console.warn(error.message);
          break;
        }
        throw error;
      }
    }
    update.run(runId, 0, videoId);
    let run;
    try {
      ({ data: run } = await api(`actor-runs/${runId}?waitForFinish=45`));
    } catch (error) {
      if (error.status !== 404) throw error;
      update.run(null, Date.now() + 86400000, videoId);
      continue;
    }
    if (["READY", "RUNNING", "TIMING-OUT", "ABORTING"].includes(run.status)) continue;
    const rows = await api(`datasets/${run.defaultDatasetId}/items?limit=2`);
    const item = rows.find((row) => row.video_id === videoId && row.status === "success");
    const content = item?.transcript_text?.trim() || item?.transcript?.map((segment) => segment.text).join(" ").trim();
    if (!content) {
      update.run(null, Date.now() + 7 * 86400000, videoId);
      summary.unavailable++;
      if (rows.some((row) => /daily limit|quota|rate limit|credits|insufficient funds/i.test(row.message ?? ""))) break;
      continue;
    }
    await storage(`${bucket}/${transcriptPrefix}/${videoId}.txt`, content, true);
    db.prepare("DELETE FROM attempts WHERE video_id=?").run(videoId);
    summary.saved++;
    await delay(100);
  }
  summary.deferred = candidates.length - summary.saved;
  return summary;
}
