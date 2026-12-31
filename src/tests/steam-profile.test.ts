import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { SteamClient, parseOwnedSteamGames } from "@/helpers/integration/gaming/steam.js";
import { cacheInvalidateNamespace, closeCache, openCache } from "@/src/utility/database/Redis/cache.js";

before(async () => {
  await openCache({ l3Path: null, l1MaxBytes: 2 * 1024 * 1024 });
});

after(async () => {
  await closeCache();
});

test("owned Steam games normalize total playtime and top games",()=>{
 const summary=parseOwnedSteamGames([{appid:1,name:"First",playtime_forever:120,img_icon_url:"abc"},{appid:2,name:"Second",playtime_forever:360},{appid:3,name:"Invalid",playtime_forever:-20},{appid:0,name:"Invalid app"},{appid:4,name:"Third",playtime_forever:60}]);
 assert.equal(summary.totalPlaytimeMinutes,540);
 assert.deepEqual(summary.topGames.map(game=>game.name),["Second","First","Third"]);
 assert.equal(summary.topGames[1]?.icon,"https://media.steampowered.com/steamcommunity/public/images/apps/1/abc.jpg");
});

test("missing owned-game lists are treated as empty summaries",()=>{
 assert.deepEqual(parseOwnedSteamGames(null),{totalPlaytimeMinutes:0,topGames:[]});
});


test("public Steam profile responses are reused from the shared provider cache", async () => {
  await cacheInvalidateNamespace("steam-summary");
  await cacheInvalidateNamespace("steam-profile");
  const calls: string[] = [];
  const fetcher: typeof fetch = async input => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.pathname.endsWith("/GetPlayerSummaries/v2/")) {
      return new Response(JSON.stringify({
        response: {
          players: [{
            steamid: "76561198000000000",
            personaname: "Example",
            communityvisibilitystate: 3,
            timecreated: 1_700_000_000,
            avatarfull: "https://cdn.example/avatar.jpg",
          }],
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("/GetOwnedGames/v1/")) {
      return new Response(JSON.stringify({
        response: { game_count: 1, games: [{ appid: 10, name: "Example Game", playtime_forever: 42 }] },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.pathname.endsWith("/GetRecentlyPlayedGames/v1/")) {
      return new Response(JSON.stringify({ response: { games: [] } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    throw new Error("Unexpected Steam API endpoint: " + url.pathname);
  };
  const client = new SteamClient("test-api-key", fetcher);

  const first = await client.getProfile("76561198000000000");
  const second = await client.getProfile("76561198000000000");

  assert.equal(first.gameCount, 1);
  assert.equal(second.totalPlaytimeMinutes, 42);
  assert.deepEqual(calls, [
    "/ISteamUser/GetPlayerSummaries/v2/",
    "/IPlayerService/GetOwnedGames/v1/",
    "/IPlayerService/GetRecentlyPlayedGames/v1/",
  ]);
});
