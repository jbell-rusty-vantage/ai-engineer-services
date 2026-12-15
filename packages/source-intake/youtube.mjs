import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";

export const sources = [
  { handle: "matthew_berman", transcriptPrefix: "matthew-berman", channel: "UCawZsQWqfGSbCI5yjkdVkTA", bucket: "matthew-berman-transcripts" },
  { handle: "aiDotEngineer", transcriptPrefix: "ai-dot-engineer", channel: "UCLKPca3kwwd-B59HNr-_lvA", bucket: "ai-engineer-transcripts" },
];
const prefix = "youtube-metadata";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(url, options, allowDuplicate = false) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetch(url, { ...options, redirect: "error", signal: AbortSignal.timeout(45000) });
    } catch (error) {
      if (attempt >= 3) throw error;
    }
    if (response?.ok) return response.json();
    if (response) {
      const body = await response.json().catch(() => ({}));
      const reason = body.error?.errors?.[0]?.reason ?? body.code ?? body.error ?? "";
      if (allowDuplicate && [400, 409].includes(response.status) &&
          ["Duplicate", "ResourceAlreadyExists", "KeyAlreadyExists"].includes(reason)) return null;
      if (attempt >= 3 || ![429, 500, 502, 503, 504].includes(response.status)) {
        throw new Error(`${url.pathname}: HTTP ${response.status} ${String(reason)}`);
      }
    }
    await sleep(1000 * 2 ** attempt);
  }
}

async function* pages(key, resource, params) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
  url.search = new URLSearchParams({ ...params, maxResults: "50" });
  do {
    const page = await request(url, { headers: { "X-Goog-Api-Key": key } });
    yield* page.items;
    if (!page.nextPageToken) return;
    url.searchParams.set("pageToken", page.nextPageToken);
  } while (true);
}

export async function catalog(key, source) {
  const playlists = [];
  if (source.handle === "matthew_berman") {
    for await (const channel of pages(key, "channels", { part: "contentDetails", id: source.channel })) {
      playlists.push(channel.contentDetails.relatedPlaylists.uploads);
    }
  } else {
    for await (const playlist of pages(key, "playlists", { part: "snippet", channelId: source.channel })) {
      if (/world['’]?s\s+fair|\baiewf/i.test(playlist.snippet.title)) playlists.push(playlist.id);
    }
  }
  if (!playlists.length) throw new Error(`No qualifying playlists for ${source.handle}`);
  const records = new Map();
  for (const playlistId of playlists) {
    const params = { part: "snippet,contentDetails,status", playlistId };
    for await (const item of pages(key, "playlistItems", params)) {
      const { videoId, videoPublishedAt } = item.contentDetails;
      const { title, description, videoOwnerChannelId } = item.snippet;
      if (item.status.privacyStatus !== "public" || !videoPublishedAt) continue;
      if (!/^[\w-]{11}$/.test(videoId)) throw new Error("Unexpected YouTube video ID");
      if (!records.has(videoId)) {
        records.set(videoId, { videoId, title, description, publishedAt: videoPublishedAt,
          channelId: videoOwnerChannelId, url: `https://www.youtube.com/watch?v=${videoId}`, playlistIds: [] });
      }
      const memberships = records.get(videoId).playlistIds;
      if (!memberships.includes(playlistId)) memberships.push(playlistId);
    }
  }
  return records;
}

export async function storageClient(envPath) {
  const config = envPath ? parseEnv(await readFile(envPath, "utf8")) : process.env;
  const url = new URL(config.AIENG_DB_URL);
  const ref = process.env.AIENG_DB_REMOTE_CONFIRM;
  if (!ref || url.origin !== `https://${ref}.supabase.co` || !config.AIENG_DB_SECRET_KEY) {
    throw new Error("Set AIENG_DB_REMOTE_CONFIRM to the storage project ref and supply its storage credentials");
  }
  const headers = { apikey: config.AIENG_DB_SECRET_KEY, "Content-Type": "application/json" };
  if (config.AIENG_DB_SECRET_KEY.startsWith("eyJ")) headers.Authorization = `Bearer ${config.AIENG_DB_SECRET_KEY}`;
  return (path, body, create = false) => request(new URL(`/storage/v1/object/${path}`, url), {
    method: "POST", headers: { ...headers, "x-upsert": "false",
      "Content-Type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }, create);
}

export async function listObjects(storage, bucket, prefix) {
  const existing = new Set();
  const limit = 500;
  for (let offset = 0; ; offset += limit) {
    const page = await storage(`list/${bucket}`, { prefix, limit, offset, sortBy: { column: "name", order: "asc" } });
    for (const item of page) if (item.id) existing.add(item.name);
    if (page.length < limit) break;
  }
  return existing;
}

export async function stage(storage, bucket, records) {
  const existing = await listObjects(storage, bucket, prefix);
  const pending = [...records.values()].filter(({ videoId }) => !existing.has(`${videoId}.json`));
  let created = 0;
  for (let index = 0; index < pending.length; index += 8) {
    const batch = pending.slice(index, index + 8);
    const results = await Promise.all(batch.map((record) =>
      storage(`${bucket}/${prefix}/${record.videoId}.json`, record, true)));
    created += results.filter(Boolean).length;
  }
  return { created, alreadyPresent: records.size - created };
}
