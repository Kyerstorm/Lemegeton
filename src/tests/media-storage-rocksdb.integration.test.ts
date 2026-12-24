import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDatabase, initDatabase, query } from "../utility/database/libsql/database.js";
import {
  deleteArchiveAsset,
  downloadTimeCapsuleUpload,
  TIME_CAPSULE_ATTACHMENT_MAX_BYTES,
  readTimeCapsuleAttachment,
  storeTimeCapsuleAttachment,
  deleteCustomRoleIconSource,
  readArchiveAsset,
  readCustomRoleIconSource,
  storeArchiveUpload,
  storeCustomRoleIconSource,
  configureMediaStorage,
  downloadIdentifyAttachment,
  readIdentifyAttachment,
  storeIdentifyAttachment,

} from "../../helpers/storage/media-storage.js";
import { closeRocksDb } from "../utility/database/rocksdb/rocksdb.js";
import {
  addIdentifyAttachment,
  createIdentifyCase,
  getIdentifyAttachment,
  removeIdentifyAttachment,
} from "../../helpers/community/identify.js";
import {
  cancelTimeCapsule,claimDueTimeCapsules,contributeToTimeCapsule,createTimeCapsule,
  finishTimeCapsuleReveal,getTimeCapsule,sealTimeCapsule,
} from "../../helpers/community/time-capsules.js";

test("Time Capsule attachment downloads are restricted to Discord CDN and the 8 MB limit", async () => {
  const expected = Buffer.from("capsule attachment");
  const fetcher: typeof fetch = async (input,init) => {
    assert.equal(new URL(String(input)).hostname,"cdn.discordapp.com");
    assert.equal(init?.redirect,"error");
    assert.equal(init?.signal instanceof AbortSignal,true);
    return new Response(expected);
  };
  assert.deepEqual(
    await downloadTimeCapsuleUpload("https://cdn.discordapp.com/attachments/1/2/file.mp3",fetcher),
    expected,
  );
  await assert.rejects(
    () => downloadTimeCapsuleUpload("https://example.com/file.mp3",fetcher),
    /Discord's attachment CDN/,
  );
  await assert.rejects(
    () => downloadTimeCapsuleUpload("http://cdn.discordapp.com/file.mp3",fetcher),
    /Discord's attachment CDN/,
  );
  const oversizedFetcher: typeof fetch = async () => new Response(null,{
    headers:{"content-length":String(TIME_CAPSULE_ATTACHMENT_MAX_BYTES+1)},
  });
  await assert.rejects(
    () => downloadTimeCapsuleUpload("https://cdn.discordapp.com/attachments/1/2/large.mp3",oversizedFetcher),
    /limited to 8388608 bytes/,
  );
});

test("private RocksDB media round-trips chunked Archive uploads and guild-scoped role icons", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-rocks-media-"));
  const guildId = "987654321098765432";
  const otherGuildId = "987654321098765433";
  const userId = "123456789012345678";
  const objectBytes = Buffer.alloc(1024 * 1024 + 37, 0x5a);
  const iconBytes = Buffer.from("private-role-icon-image");
  try {
    await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: guildId });
    configureMediaStorage({
      archiveUploadMaxBytes: 20 * 1024 * 1024,
      rocksDbPath: join(directory, "objects"),
    });

    const assetId = await storeArchiveUpload(
      guildId,
      userId,
      "panels",
      { name: "panel.png", contentType: "image/png", bytes: objectBytes },
      ["image"],
    );
    assert.deepEqual(await readArchiveAsset(assetId, guildId), objectBytes);
    assert.equal(await readArchiveAsset(assetId, otherGuildId), null);
    assert.equal(await deleteArchiveAsset(assetId), true);
    assert.equal(await readArchiveAsset(assetId, guildId), null);

    const iconId = await storeCustomRoleIconSource(guildId, userId, iconBytes, "image/png");
    assert.deepEqual(await readCustomRoleIconSource(iconId, guildId), iconBytes);
    assert.equal(await readCustomRoleIconSource(iconId, otherGuildId), null);
    assert.equal(await deleteCustomRoleIconSource(iconId, otherGuildId), false);
    assert.equal(await deleteCustomRoleIconSource(iconId, guildId), true);
    assert.equal(await readCustomRoleIconSource(iconId, guildId), null);
  } finally {
    closeRocksDb();
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});


test("Time Capsule files stay private until reveal and are removed safely on cancellation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-capsule-media-"));
  const guildId = "987654321098765432";
  const ownerId = "123456789012345678";
  const contributorId = "234567890123456789";
  const outsiderId = "345678901234567890";
  try {
    await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: guildId });
    configureMediaStorage({
      archiveUploadMaxBytes: 1,
      rocksDbPath: join(directory, "objects"),
    });

    const capsuleId = await createTimeCapsule({
      guildId,
      ownerId,
      channelId: "456789012345678901",
      title: "Future audio",
      releaseAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      audience: "contributors",
    });
    const upload = await storeTimeCapsuleAttachment(guildId, contributorId, {
      name: "memory.mp3",
      contentType: "audio/mpeg",
      bytes: Buffer.from("capsule audio payload"),
    });
    await assert.rejects(() => contributeToTimeCapsule({
      guildId,capsuleId,contributorId,content:"Mismatched metadata",
      attachment:{...upload,sizeBytes:upload.sizeBytes+1},
    }),/metadata does not match/);
    await contributeToTimeCapsule({
      guildId, capsuleId, contributorId, content: "A message for later", attachment: upload,
      sourceUrl: "https://example.com/source",
    });

    const asset = await query<{ id: string }>(
      "SELECT id::text AS id FROM media_assets WHERE object_key=$1 AND guild_id=$2",
      [upload.objectKey,guildId],
    );
    const assetId = Number(asset[0]?.id);
    assert.ok(assetId > 0);
    assert.deepEqual(await readTimeCapsuleAttachment(upload.objectKey,guildId),Buffer.from("capsule audio payload"));
    assert.equal(await readTimeCapsuleAttachment(upload.objectKey,"876543210987654321"),null);
    assert.equal(await deleteArchiveAsset(assetId),false,"a linked contribution must keep its file");

    const contributorView = await getTimeCapsule(guildId,capsuleId,contributorId);
    assert.equal(contributorView?.contributions[0]?.content,"A message for later");
    assert.equal(contributorView?.contributions[0]?.attachment_name,"memory.mp3");
    assert.equal(contributorView?.contributions[0]?.source_url,"https://example.com/source");
    const outsiderView = await getTimeCapsule(guildId,capsuleId,outsiderId);
    assert.equal(outsiderView?.contributions[0]?.content,"");
    assert.equal(outsiderView?.contributions[0]?.attachment_name,null);
    assert.equal(outsiderView?.contributions[0]?.source_url,null);

    await sealTimeCapsule({guildId,capsuleId,ownerId});
    await query("UPDATE time_capsules SET release_at='2000-01-01T00:00:00.000Z' WHERE id=$1 AND guild_id=$2",[capsuleId,guildId]);
    const due = await claimDueTimeCapsules();
    const claimed = due.find(item => item.id === capsuleId);
    assert.ok(claimed);
    assert.equal(await finishTimeCapsuleReveal({guildId,capsuleId,claimToken:claimed.claim_token}),true);
    const revealedForContributor = await getTimeCapsule(guildId,capsuleId,contributorId);
    assert.equal(revealedForContributor?.contributions[0]?.attachment_name,"memory.mp3");
    const revealedForOutsider = await getTimeCapsule(guildId,capsuleId,outsiderId);
    assert.equal(revealedForOutsider?.contributions[0]?.attachment_name,null);

    const removableId = await createTimeCapsule({
      guildId,ownerId,channelId:"456789012345678901",title:"Removable file",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),
    });
    const removableUpload = await storeTimeCapsuleAttachment(guildId,contributorId,{
      name:"remove.mp3",contentType:"audio/mpeg",bytes:Buffer.from("remove this attachment"),
    });
    await contributeToTimeCapsule({
      guildId,capsuleId:removableId,contributorId,content:"",attachment:removableUpload,
    });
    await contributeToTimeCapsule({
      guildId,capsuleId:removableId,contributorId,content:"",
    });
    assert.equal((await getTimeCapsule(guildId,removableId,contributorId))?.contributions[0]?.attachment_name,"remove.mp3");
    const removableAsset = await query<{ id: string }>(
      "SELECT id::text AS id FROM media_assets WHERE object_key=$1 AND guild_id=$2",
      [removableUpload.objectKey,guildId],
    );
    await contributeToTimeCapsule({
      guildId,capsuleId:removableId,contributorId,content:"File removed",removeAttachment:true,
    });
    assert.equal((await getTimeCapsule(guildId,removableId,contributorId))?.contributions[0]?.attachment_name,null);
    const cleanup = await query<{ due: boolean }>(
      "SELECT next_attempt_at <= NOW() AS due FROM media_asset_cleanup_queue WHERE asset_id=$1",
      [Number(removableAsset[0]?.id)],
    );
    assert.equal(Boolean(cleanup[0]?.due),true,"removed capsule files must not wait for the orphan-cleanup delay");
    assert.equal(await deleteArchiveAsset(Number(removableAsset[0]?.id)),true);

    const cancelledId = await createTimeCapsule({
      guildId,ownerId,channelId:"456789012345678901",title:"Cancelled audio",
      releaseAt:new Date(Date.now()+60*60_000).toISOString(),
    });
    const cancelledUpload = await storeTimeCapsuleAttachment(guildId,ownerId,{
      name:"cancel.mp3",contentType:"audio/mpeg",bytes:Buffer.from("remove this file"),
    });
    await contributeToTimeCapsule({
      guildId,capsuleId:cancelledId,contributorId:ownerId,content:"Cancel this capsule",attachment:cancelledUpload,
    });
    const cancelledAsset = await query<{ id: string }>(
      "SELECT id::text AS id FROM media_assets WHERE object_key=$1 AND guild_id=$2",
      [cancelledUpload.objectKey,guildId],
    );
    await cancelTimeCapsule({guildId,capsuleId:cancelledId,ownerId});
    const cancelled = await getTimeCapsule(guildId,cancelledId,ownerId);
    assert.equal(cancelled?.capsule.description,"");
    assert.equal(cancelled?.contributions[0]?.content,"");
    assert.equal(cancelled?.contributions[0]?.source_url,null);
    assert.equal(cancelled?.contributions[0]?.attachment_name,null);
    assert.equal(await getTimeCapsule(guildId,cancelledId,outsiderId),null,"cancelled capsule detail is owner-only");
    assert.equal(await deleteArchiveAsset(Number(cancelledAsset[0]?.id)),true);
    assert.equal(await readTimeCapsuleAttachment(cancelledUpload.objectKey,guildId),null);
  } finally {
    closeRocksDb();
    await closeDatabase().catch(() => undefined);
    await rm(directory,{recursive:true,force:true});
  }
});


test("Identify attachments use private guild-scoped RocksDB objects and access-checked links", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lemegeton-identify-media-"));
  const guildId = "987654321098765432";
  const otherGuildId = "987654321098765433";
  const ownerId = "123456789012345678";
  const uploaderId = "234567890123456789";
  const outsiderId = "345678901234567890";
  const channelId = "456789012345678901";
  const image = await sharp({
    create: {
      width: 32,
      height: 24,
      channels: 3,
      background: { r: 90, g: 110, b: 140 },
    },
  }).jpeg().withExif({ IFD0: { ImageDescription: "private clue metadata" } }).toBuffer();
  try {
    await initDatabase({ path: join(directory, "bot.db"), primaryGuildId: guildId });
    configureMediaStorage({
      archiveUploadMaxBytes: 8 * 1024 * 1024,
      rocksDbPath: join(directory, "objects"),
    });

    const cdnBytes = Buffer.from("discord attachment bytes");
    const fetcher: typeof fetch = async (input, init) => {
      assert.equal(new URL(String(input)).hostname, "cdn.discordapp.com");
      assert.equal(init?.redirect, "error");
      return new Response(cdnBytes);
    };
    assert.deepEqual(
      await downloadIdentifyAttachment("https://cdn.discordapp.com/attachments/1/2/clue.jpg", fetcher),
      cdnBytes,
    );
    await assert.rejects(
      () => downloadIdentifyAttachment("https://example.com/clue.jpg", fetcher),
      /Discord's attachment CDN/,
    );

    const stored = await storeIdentifyAttachment(guildId, uploaderId, {
      name: "clue.jpg",
      contentType: "image/jpeg",
      bytes: image,
    });
    const caseId = await createIdentifyCase({
      guildId,
      ownerId,
      channelId,
      visibility: "restricted",
      title: "Unknown illustrated work",
      description: "A recurring symbol appears on a silver pendant.",
    });
    const attachmentId = await addIdentifyAttachment({
      guildId,
      caseId,
      uploadedBy: uploaderId,
      channelId,
      assetId: stored.assetId,
      name: stored.name,
      contentType: stored.contentType,
      sizeBytes: stored.sizeBytes,
    });

    const linked = await getIdentifyAttachment({
      guildId,
      caseId,
      attachmentId,
      viewerId: ownerId,
      channelId,
    });
    assert.equal(linked?.asset_id, String(stored.assetId));
    const privateBytes = await readIdentifyAttachment(stored.assetId, guildId);
    assert.ok(privateBytes);
    assert.equal((await sharp(privateBytes!).metadata()).exif, undefined);
    assert.equal(await readIdentifyAttachment(stored.assetId, otherGuildId), null);
    assert.equal(await getIdentifyAttachment({
      guildId,
      caseId,
      attachmentId,
      viewerId: outsiderId,
      channelId: "567890123456789012",
    }), null);

    await assert.rejects(() => removeIdentifyAttachment({
      guildId,
      caseId,
      attachmentId,
      actorId: outsiderId,
    }), /Only the case owner/);
    assert.equal(await removeIdentifyAttachment({
      guildId,
      caseId,
      attachmentId,
      actorId: ownerId,
    }), true);
    assert.equal(await deleteArchiveAsset(stored.assetId), true);
    assert.equal(await readIdentifyAttachment(stored.assetId, guildId), null);
  } finally {
    closeRocksDb();
    await closeDatabase().catch(() => undefined);
    await rm(directory, { recursive: true, force: true });
  }
});
