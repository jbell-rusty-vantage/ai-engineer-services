import assert from "node:assert/strict";
import { test } from "node:test";
import { catalog, sources, stage } from "./youtube.mjs";

test("a new talk added to overlapping World's Fair playlists is staged once", async (t) => {
  const source = sources.find(({ handle }) => handle === "aiDotEngineer");
  const existing = "existing123";
  const added = "new_video12";
  const item = (videoId) => ({
    contentDetails: { videoId, videoPublishedAt: "2026-10-01" },
    snippet: { title: videoId, videoOwnerChannelId: source.channel }, status: { privacyStatus: "public" },
  });
  t.mock.method(globalThis, "fetch", async (url) => {
    const page = url.searchParams.get("pageToken");
    if (url.pathname.endsWith("/channels")) {
      assert.equal(url.searchParams.get("id"), source.channel);
      return Response.json({ items: [{ contentDetails: { relatedPlaylists: { uploads: "uploads" } } }] });
    }
    if (url.pathname.endsWith("/playlists")) {
      const playlist = (id, title) => ({ id, snippet: { title } });
      return Response.json(page ? { items: [playlist("track", "AIEWF workshops")] } :
        { items: [playlist("fair", "AI Engineer World's Fair"), playlist("other", "AI Engineer Summit")], nextPageToken: "2" });
    }
    switch (url.searchParams.get("playlistId")) {
      case "uploads": return Response.json(page ? { items: [item(added)] } : { items: [item(existing)], nextPageToken: "2" });
      case "fair": return Response.json(page ? { items: [item(added)] } : { items: [item(existing)], nextPageToken: "2" });
      case "track": return Response.json({ items: [item(added)] });
      default: assert.fail("Fetched an unrelated playlist");
    }
  });
  const stored = new Set([existing + ".json"]);
  const storage = async (path, body, create) => {
    if (path === "list/" + source.bucket) return [...stored].map((name) => ({ name, id: name }));
    assert.equal(path, source.bucket + "/youtube-metadata/" + added + ".json");
    assert.equal(create, true);
    assert.deepEqual(body.playlistIds, ["uploads", "fair", "track"]);
    assert.equal(stored.has(added + ".json"), false);
    stored.add(added + ".json");
    return { Key: path };
  };
  const run = async () => stage(storage, source.bucket, await catalog("fixture", source));
  assert.deepEqual(await run(), { created: 1, alreadyPresent: 1 });
  assert.deepEqual(await run(), { created: 0, alreadyPresent: 2 });
});

test("public uploads survive missing event playlists, private items are excluded", async (t) => {
  const source = sources.find(({ handle }) => handle === "aiDotEngineer");
  const warning = t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.pathname.endsWith("/channels")) {
      return Response.json({ items: [{ contentDetails: { relatedPlaylists: { uploads: "all" } } }] });
    }
    if (url.pathname.endsWith("/playlists")) {
      return Response.json({ items: [{ id: "gone", snippet: { title: "AIEWF" } }] });
    }
    if (url.searchParams.get("playlistId") === "gone") return Response.json({}, { status: 404 });
    const item = (videoId, privacyStatus) => ({ contentDetails: { videoId, videoPublishedAt: "2026-12-01" },
      snippet: { title: "Summit", videoOwnerChannelId: source.channel }, status: { privacyStatus } });
    return Response.json({ items: [item("outside1234", "public"), item("private1234", "private")] });
  });
  const records = await catalog("fixture", source);
  assert.deepEqual([...records.keys()], ["outside1234"]);
  assert.deepEqual(records.get("outside1234").playlistIds, ["all"]);
  assert.equal(warning.mock.callCount(), 1);
});

test("a missing uploads feed fails discovery", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ items: [] }));
  await assert.rejects(catalog("fixture", sources[1]), /Missing uploads playlist/);
});
