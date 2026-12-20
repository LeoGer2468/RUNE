// RUNE media Worker: the only way photos, videos and files get into or out of Cloudinary.
//
//   PUT    /upload               store a photo or video for the signed-in person
//   PUT    /upload?file=<ending> store any other kind of file listed in FILES
//   DELETE /media/<kind>/<id>    delete one of your own files, if nothing uses it
//   POST   /cleanup              delete your own abandoned uploads
//   GET    /status               are uploads open? (plus credit usage, for admins)
//
// Phone notifications (push.js), for the signed-in person's own record only:
//   POST   /push                 send a message, notice, invite or call they just made
//   GET    /push/settings        their notification choices
//   PUT    /push/settings        change choices, or the blocked and muted list
//   POST   /push/devices         add this device
//   DELETE /push/devices         forget this device
//   DELETE /push/all             forget every device and choice (account deletion)
//
// Every route needs a Firebase ID token ("Authorization: Bearer …"). Files are
// stored as rune/<uid>/<random>, and people can only touch their own folder.
// Viewers load files straight from Cloudinary's CDN, not through here.

import { json, httpError } from "./http.js";
import { requireUser, idsInUse } from "./firebase.js";
import { POSTER, MP4, isConfigured, upload, destroy, makeMp4, listFiles } from "./cloudinary.js";
import { usageStatus } from "./usage.js";
import { routePush } from "./push.js";

const MB = 1024 * 1024;
const ascii = (b, at, text) => [...text].every((ch, i) => b[at + i] === ch.charCodeAt(0));
const isFtyp = (b) => ascii(b, 4, "ftyp");

// 90 MB: under Cloudinary's 100 MB for a free-plan video and the 100 MB a
// free Worker can receive. Must match CLIP_MAX_BYTES in app.js.
const VIDEO_MAX = 90 * MB;

// What can be uploaded. formats: what Cloudinary may find inside the file.
const TYPES = {
  "image/jpeg": { kind: "image", formats: "jpg", max: 8 * MB, magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "image/png": { kind: "image", formats: "png", max: 8 * MB, magic: (b) => b[0] === 0x89 && ascii(b, 1, "PNG") },
  "image/webp": { kind: "image", formats: "webp", max: 8 * MB, magic: (b) => ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP") },
  "video/mp4": { kind: "video", formats: "mp4,mov", max: VIDEO_MAX, magic: isFtyp },
  "video/quicktime": { kind: "video", formats: "mov,mp4", max: VIDEO_MAX, magic: isFtyp },
  "video/webm": { kind: "video", formats: "webm", max: VIDEO_MAX, magic: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 }
};
// Other files, by ending. They're stored and served exactly as they came, so
// there's nothing here a browser would run. Endings must match FILES in app.js
// and fileOk() in firestore.rules; the limit is Cloudinary's on the free plan.
const isZip = (b) => b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5); // also Office and EPUB files
const isText = (b) => !b.includes(0);
const isMp3 = (b) => ascii(b, 0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
const FILES = {
  pdf: (b) => ascii(b, 0, "%PDF"), zip: isZip, docx: isZip, xlsx: isZip, pptx: isZip, odt: isZip, ods: isZip, odp: isZip, epub: isZip,
  txt: isText, md: isText, csv: isText, json: isText,
  mp3: isMp3, wav: (b) => ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE"), ogg: (b) => ascii(b, 0, "OggS"), m4a: isFtyp, flac: (b) => ascii(b, 0, "fLaC")
};
const FILE_MAX = 10 * MB;
const MAX_SECONDS = 90.5; // must match CLIP_MAX_SECONDS in app.js
const MAX_EDGE = 10000;   // must match mediaItem() in firestore.rules
const ID_RE = /^rune\/([A-Za-z0-9]{1,128})\/[a-f0-9]{32}(?:\.[a-z0-9]{2,4})?$/; // only other files have an ending
const ABANDONED_MS = 24 * 60 * 60 * 1000; // an upload is published seconds later, so a day is generous
const CLEANUP_CHECK = 300;  // files looked at per cleanup
const CLEANUP_DELETE = 20;  // files deleted per cleanup (the free plan allows 50 outgoing requests)

export default {
  async fetch(request, env, ctx) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    let res;
    try {
      res = await route(request, env, ctx);
    } catch (e) {
      if (!e.status) console.error(e);
      res = json({ error: e.status ? e.message : "Something went wrong on the media server.", retry: e.status ? e.retry : true }, e.status || 500);
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  }
};

async function route(request, env, ctx) {
  const { pathname } = new URL(request.url);
  const is = (method, path) => request.method === method && pathname === path;
  // Push doesn't need media storage, so it's sent on before that check.
  if (pathname === "/push" || pathname.startsWith("/push/")) return routePush(request, env, ctx, await requireUser(request, env));
  const isDelete = request.method === "DELETE" && pathname.startsWith("/media/");
  if (!is("PUT", "/upload") && !is("POST", "/cleanup") && !is("GET", "/status") && !isDelete) return json({ error: "Not found" }, 404);

  const user = await requireUser(request, env);
  if (!isConfigured(env)) throw httpError(503, "Media storage isn't set up yet.");
  if (isDelete) return remove(env, user, pathname);
  if (pathname === "/upload") return store(request, env, ctx, user);
  if (pathname === "/cleanup") return cleanup(env, user);
  return status(env, user);
}

/* ─── Upload ──────────────────────────────────────────────────────────── */

async function store(request, env, ctx, { uid, verified }) {
  if (!verified) throw httpError(403, "Confirm your email address before uploading.");
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const ending = new URL(request.url).searchParams.get("file");
  const spec = ending === null ? TYPES[type] : Object.hasOwn(FILES, ending) && { kind: "raw", max: FILE_MAX, magic: FILES[ending] };
  if (!spec) throw httpError(415, "RUNE can't take that kind of file.");
  const size = Number(request.headers.get("content-length"));
  if (!size || !request.body) throw httpError(411, "The upload is missing its size.");
  if (size > spec.max) throw httpError(413, `That file is too large (limit ${spec.max / MB} MB).`);

  // Look at the first bytes before anything leaves for Cloudinary.
  const first = await readStart(request.body, 16);
  if (!spec.magic(first)) throw httpError(415, ending ? `That doesn't look like a real .${ending} file.` : "That file doesn't look like a valid photo or video.");

  if ((await usageStatus(env)).level === "paused") throw httpError(503, "Uploads are paused for now. You can still use words.");

  const release = await reserveSpace(env, uid, size);
  const id = `rune/${uid}/${crypto.randomUUID().replaceAll("-", "")}${ending ? `.${ending}` : ""}`;
  let saved = false;
  try {
    const params = { ...(spec.formats && { allowed_formats: spec.formats }), overwrite: "false", public_id: id };
    if (spec.kind === "video") {
      params.eager = `${POSTER}/jpg${type === "video/quicktime" ? `|${MP4}/mp4` : ""}`;
      params.eager_async = "true"; // required for clips over 40 MB on the free plan
    }
    const file = await upload(env, { kind: spec.kind, params, body: request.body, first, size });

    // Trust what Cloudinary measured, not what the browser said.
    if (file.public_id !== id) throw new Error("Cloudinary stored the file under another name");
    if (file.bytes > spec.max) throw httpError(413, `That file is too large (limit ${spec.max / MB} MB).`);
    if (spec.kind === "raw") {
      await checkSpaceAfter(env, uid);
      saved = true;
      return json({ id, url: `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/raw/upload/v${file.version}/${id}`, type: "file", bytes: file.bytes }, 201);
    }
    if (!(file.width > 0 && file.height > 0 && file.width <= MAX_EDGE && file.height <= MAX_EDGE)) throw httpError(415, "That file's dimensions aren't supported.");
    if (spec.kind === "video" && !(file.duration > 0 && file.duration <= MAX_SECONDS)) throw httpError(413, `Clips can be up to ${Math.floor(MAX_SECONDS)} seconds long.`);
    await checkSpaceAfter(env, uid);

    // MOV and HEVC don't play in every browser, so those are shown as MP4 (H.264).
    let ext = file.format, version = "";
    if (spec.kind === "video" && (type === "video/quicktime" || ext === "mov" || /hevc|h265/i.test(file.video?.codec || ""))) {
      if (type !== "video/quicktime") await makeMp4(env, id);
      ext = "mp4";
      version = `${MP4}/`;
    }
    const url = `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/${spec.kind}/upload/${version}v${file.version}/${id}.${ext}`;
    saved = true;
    return json({ id, url, type: spec.kind, w: file.width, h: file.height }, 201);
  } finally {
    release(saved);
    // After any failure the file may or may not exist, so delete it to be sure.
    // If this fails too, the next cleanup finds it.
    if (!saved) ctx.waitUntil(destroy(env, spec.kind, id).catch(() => {}));
  }
}

// Reads at least n bytes (or everything, if shorter) and leaves the rest of the stream unread.
async function readStart(stream, n) {
  const reader = stream.getReader();
  let bytes = new Uint8Array(0);
  while (bytes.length < n) {
    const { done, value } = await reader.read();
    if (done) break;
    const joined = new Uint8Array(bytes.length + value.length);
    joined.set(bytes);
    joined.set(value, bytes.length);
    bytes = joined;
  }
  reader.releaseLock();
  return bytes;
}

/* ─── Storage per person ──────────────────────────────────────────────── */

const quota = (env) => (Number(env.USER_QUOTA_MB) || 300) * MB;
const fullError = () => httpError(413, "You've used all your media storage. Delete some posts or messages with files in them to free up space.");
const stored = new Map();  // uid -> { bytes, at }: a recent total, to save Admin API calls
const pending = new Map(); // uid -> bytes being uploaded right now

// Holds space for an upload so several at once can't slip past the limit together.
async function reserveSpace(env, uid, size) {
  let entry = stored.get(uid);
  if (!entry || Date.now() - entry.at > 60000) {
    const files = await listFiles(env, uid);
    entry = { bytes: files.reduce((sum, f) => sum + f.bytes, 0), at: Date.now() };
    if (stored.size > 1000) stored.clear();
    stored.set(uid, entry);
  }
  const waiting = pending.get(uid) || 0;
  if (entry.bytes + waiting + size > quota(env)) throw fullError();
  pending.set(uid, waiting + size);
  return (saved) => {
    const left = (pending.get(uid) || 0) - size;
    if (left > 0) pending.set(uid, left); else pending.delete(uid);
    const now = stored.get(uid);
    if (saved && now) now.bytes += size;
  };
}

// Uploads handled by other copies of this Worker aren't in `pending`. Once
// someone is past half their space, count again after storing the file.
async function checkSpaceAfter(env, uid) {
  const known = (stored.get(uid)?.bytes || 0) + (pending.get(uid) || 0);
  if (known < quota(env) / 2) return;
  const files = await listFiles(env, uid);
  if (files.reduce((sum, f) => sum + f.bytes, 0) > quota(env)) {
    stored.delete(uid);
    throw fullError();
  }
}

/* ─── Delete and clean up ─────────────────────────────────────────────── */

async function remove(env, user, pathname) {
  const { uid } = user;
  const m = /^\/media\/(image|video|raw)\/(.+)$/.exec(pathname);
  const owner = m && ID_RE.exec(m[2])?.[1];
  if (!owner) return json({ error: "Not found" }, 404);
  if (owner !== uid) throw httpError(403, "You can only delete your own files.");
  if ((await idsInUse(env, user, [m[2]])).size) throw httpError(409, "Something you posted still uses this file. Delete that first.");
  await destroy(env, m[1], m[2]);
  stored.delete(uid);
  return new Response(null, { status: 204 });
}

// Deletes this person's uploads that are over a day old and not in use: ones
// left behind by a closed tab, a lost connection, or a delete that failed.
async function cleanup(env, user) {
  const { uid } = user;
  const before = Date.now() - ABANDONED_MS;
  const old = (await listFiles(env, uid)).filter((f) => ID_RE.exec(f.id)?.[1] === uid && f.created < before); // a missing date is never "old"
  // A random sample, so someone with thousands of files gets them all checked over time.
  for (let i = old.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [old[i], old[j]] = [old[j], old[i]];
  }
  const sample = old.slice(0, CLEANUP_CHECK);
  const used = await idsInUse(env, user, sample.map((f) => f.id)); // throws, deleting nothing, if unsure
  const abandoned = sample.filter((f) => !used.has(f.id)).slice(0, CLEANUP_DELETE);
  const results = await Promise.allSettled(abandoned.map((f) => destroy(env, f.kind, f.id)));
  stored.delete(uid);
  return json({ checked: sample.length, deleted: results.filter((r) => r.status === "fulfilled").length });
}

/* ─── Status ──────────────────────────────────────────────────────────── */

async function status(env, { uid }) {
  const usage = await usageStatus(env);
  const admins = (env.ADMIN_UIDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  return json({ uploads: usage.level === "paused" ? "paused" : "open", ...(admins.includes(uid) && { usage }) });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const headers = {
    "access-control-allow-methods": "GET, PUT, POST, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-max-age": "86400",
    vary: "origin"
  };
  if (origin && allowed.includes(origin)) headers["access-control-allow-origin"] = origin;
  return headers;
}
