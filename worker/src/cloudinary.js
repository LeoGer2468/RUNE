// Cloudinary: signed uploads and deletes (Upload API), listing and usage
// (Admin API). The API secret is only ever used in this file.

import { httpError } from "./http.js";

// Versions of a clip made in the background right after upload. app.js builds
// the same URLs, so these strings must match POSTER and MP4 there.
export const POSTER = "c_limit,q_auto,so_0,w_720";
export const MP4 = "c_limit,h_1280,q_auto,vc_h264,w_1280"; // 720p keeps conversions at the cheaper rate

export const isConfigured = (env) => !!(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

// CLOUDINARY_API_BASE lets the local tests use a stand-in server. It's ignored outside the emulator setup.
const apiBase = (env) =>
  `${env.DEV_EMULATOR === "1" && env.PROJECT_ID.startsWith("demo-") && env.CLOUDINARY_API_BASE ? env.CLOUDINARY_API_BASE : "https://api.cloudinary.com"}/v1_1/${env.CLOUDINARY_CLOUD_NAME}`;

// Signature: parameters sorted by name, joined, followed by the secret, hashed.
async function sign(env, params) {
  const text = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&") + env.CLOUDINARY_API_SECRET;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function signedParams(env, params) {
  const all = { ...params, timestamp: String(Math.floor(Date.now() / 1000)) };
  return { ...all, api_key: env.CLOUDINARY_API_KEY, signature: await sign(env, all) };
}

const unavailable = () => httpError(502, "The media service isn't responding. Try again in a moment.", { retry: true });

// Streams a file to Cloudinary without holding it in memory.
// first: the bytes already read from body. size: the whole file's size.
export async function upload(env, { kind, params, body, first, size }) {
  const boundary = `rune${crypto.randomUUID().replaceAll("-", "")}`;
  const enc = new TextEncoder();
  const fields = Object.entries(await signedParams(env, params))
    .map(([k, v]) => `--${boundary}\r\ncontent-disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join("");
  const head = enc.encode(`${fields}--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="upload"\r\ncontent-type: application/octet-stream\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--\r\n`);

  const { readable, writable } = new FixedLengthStream(head.length + size + tail.length);
  const abort = new AbortController();
  let timer;
  const send = async () => {
    let writer = writable.getWriter();
    await writer.write(head);
    await writer.write(first);
    writer.releaseLock();
    await body.pipeTo(writable, { preventClose: true });
    writer = writable.getWriter();
    await writer.write(tail);
    await writer.close();
    // The person's connection sets the pace until here; after that Cloudinary has two minutes.
    timer = setTimeout(() => abort.abort(), 120000);
  };
  const sending = send().catch((e) => { abort.abort(); throw e; });
  sending.catch(() => {}); // reported through the await below

  let res, data;
  try {
    res = await fetch(`${apiBase(env)}/${kind}/upload`, {
      method: "POST",
      headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
      body: readable,
      signal: abort.signal
    });
    data = await res.json();
  } catch (e) {
    console.error("Upload to Cloudinary failed", e.message);
    throw unavailable();
  } finally {
    clearTimeout(timer);
  }
  if (res.ok && data.public_id) return data;
  console.error("Cloudinary refused an upload", res.status, data?.error?.message);
  if (res.status === 400) throw httpError(415, kind === "raw" ? "The media service wouldn't take that file." : "That file couldn't be read as a photo or video.");
  throw unavailable();
}

async function uploadApi(env, path, params) {
  let res, data;
  try {
    res = await fetch(`${apiBase(env)}/${path}`, {
      method: "POST",
      body: new URLSearchParams(await signedParams(env, params)),
      signal: AbortSignal.timeout(30000)
    });
    data = await res.json();
  } catch (e) {
    console.error(`Cloudinary ${path} failed`, e.message);
    throw unavailable();
  }
  if (!res.ok) {
    console.error(`Cloudinary ${path} answered`, res.status, data?.error?.message);
    throw unavailable();
  }
  return data;
}

// Deletes a file and asks the CDN to drop its copies. Already gone counts as done.
export async function destroy(env, kind, id) {
  const data = await uploadApi(env, `${kind}/destroy`, { invalidate: "true", public_id: id });
  if (data.result !== "ok" && data.result !== "not found") throw unavailable();
}

// Makes the MP4 version of a clip that's already stored.
export const makeMp4 = (env, id) =>
  uploadApi(env, "video/explicit", { eager: `${MP4}/mp4`, eager_async: "true", public_id: id, type: "upload" });

async function adminApi(env, path) {
  let res;
  try {
    res = await fetch(`${apiBase(env)}/${path}`, {
      headers: { authorization: `Basic ${btoa(`${env.CLOUDINARY_API_KEY}:${env.CLOUDINARY_API_SECRET}`)}` },
      signal: AbortSignal.timeout(15000)
    });
    if (res.ok) return await res.json();
  } catch (e) {
    console.error("Cloudinary Admin API failed", e.message);
    throw unavailable();
  }
  console.error("Cloudinary Admin API answered", res.status);
  if (res.status === 420 || res.status === 429) throw httpError(503, "Uploads are busy right now. Try again in a little while.", { retry: true });
  throw unavailable();
}

// Everything one person has stored: [{ id, kind, bytes, created }].
export async function listFiles(env, uid) {
  const files = [];
  for (const kind of ["image", "video", "raw"]) {
    let cursor = "";
    do {
      const q = new URLSearchParams({ prefix: `rune/${uid}/`, max_results: "500", ...(cursor && { next_cursor: cursor }) });
      const page = await adminApi(env, `resources/${kind}/upload?${q}`);
      for (const r of page.resources) files.push({ id: r.public_id, kind, bytes: r.bytes, created: Date.parse(r.created_at) });
      cursor = page.next_cursor;
    } while (cursor);
  }
  return files;
}

export const fetchUsage = (env) => adminApi(env, "usage");
