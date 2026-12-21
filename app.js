/* RUNE app. Auth and data live in Firebase (Auth + Firestore).
   Access rules are enforced on the server by firestore.rules, not here. */

import { GAME_ICONS } from "./game-icons.js";
import { popupsOn, setPopupsOn, showPopup, clearPopups } from "./popups.js";
import { initPush, pushState, turnOnPush, turnOffPush, loadPushSettings, savePushSettings, syncQuiet, resyncDevice, forgetDevice, forgetAccount, announce } from "./push-client.js";

const SDK = "https://www.gstatic.com/firebasejs/13.4.0";

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const FEED_LIMIT = 30;     // posts fetched at a time
const SEARCH_WINDOW = 100; // Explore search looks through this many recent posts
const LONG_POST = 600;     // characters before a post is shown as long-form
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const RESERVED_RE = /^(.*_)?(rune|runeonline|shards|admin|administrator|moderator|mod|official|staff|support|security|system)(_.*)?$/; // must match firestore.rules
// Display names that could pass for the people running RUNE. Must match reservedDisplay() in firestore.rules.
const RESERVED_NAME_RE = /^(.*[^a-z0-9])?(admin|administrator|moderator|mod|mods|official|staff|support|security|system)([^a-z0-9].*)?$/s;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// RUNE's admins, by user id. Must match adminIds() in firestore.rules.
const ADMINS = ["EeqbKVgXuoVOfPpO5EeSiFXJHH82"];
// Document ids go into the page, so anything that isn't a plain id is left out.
// (The rules only allow Firestore's own ids now; this also covers anything older.)
const SAFE_ID = /^[A-Za-z0-9_]{1,128}$/;
const safeDocs = (snap) => snap.docs.filter((d) => SAFE_ID.test(d.id));
// Who can start a conversation with you. Must match mayStart() in firestore.rules.
const DM_SETTINGS = { following: "People you follow, and friends", friends: "Friends only", everyone: "Anyone (others arrive as requests)", none: "Nobody new" };
const REPLY_SETTINGS = { all: "Everyone", following: "People you follow", friends: "Your friends", none: "Only you" };
const POLL_KEYS = ["a", "b", "c", "d"]; // must match pollOk() in firestore.rules
// How often things can be done. The rules enforce these; here they're only used
// to explain. gap: seconds between two. cap: an hour's worth, with newCap for
// accounts under a day old. min: shorter texts can be repeated.
const LIMITS = {
  post: { gap: 15, newCap: 5, cap: 20, min: 1, word: "posts" },
  reply: { gap: 3, newCap: 20, cap: 100, min: 20, word: "replies" },
  message: { gap: 0, newCap: 300, cap: 300, word: "messages" },
  follow: { gap: 0, newCap: 20, cap: 60, word: "follows" },
  report: { gap: 3, newCap: 20, cap: 20, word: "reports" },
  community: { gap: 5, newCap: 2, cap: 5, word: "new communities" },
  like: { gap: 0, newCap: 150, cap: 500, word: "likes" },
  call: { gap: 10, newCap: 10, cap: 30, word: "calls" }
};
const GROUP_MAX = 20; // people in a group conversation; must match firestore.rules
const REASONS = { // ids must match reportOk() in firestore.rules
  spam: "Spam or repeated posting", harassment: "Harassment or threats", hate: "Hate or discrimination", violence: "Violence or incitement",
  sexual: "Sexual content or intimate images", impersonation: "Pretending to be someone else", scam: "A scam or malicious link",
  copyright: "Uses someone's work without permission", illegal: "Something else illegal", other: "Something else"
};
const AVATAR_PX = 256;
const AVATAR_MAX_CHARS = 150000; // must match validAvatar() in firestore.rules
// Photos and clips (stored in Cloudinary through the media Worker; see worker/).
const MAX_PHOTOS = 4;
const PHOTO_EDGE = 2048;            // longest side after resizing
const PHOTO_INPUT_MAX = 30 * 1024 * 1024;
const PHOTO_MAX_BYTES = 8 * 1024 * 1024;  // must match the Worker
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const CLIP_MAX_BYTES = 90 * 1024 * 1024; // must match the Worker
const CLIP_MAX_SECONDS = 90; // must match the Worker
const CLIP_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
// Delivery URLs saved with posts: .../<cloud>/<image|video>/upload/[<mp4 version>/]v<n>/rune/<uid>/<id>.<ext>
const MEDIA_URL_RE = /^(https:\/\/res\.cloudinary\.com\/[A-Za-z0-9_-]+\/(image|video)\/upload\/)(?:[a-z0-9_,]+\/)?(v\d+\/(rune\/[A-Za-z0-9]{1,128}\/[a-f0-9]{32}))\.(?:jpg|png|webp|mp4|webm)$/;
// Anything else people can attach, by ending. Must match FILES in the Worker and fileOk() in firestore.rules.
const FILES = ["pdf", "txt", "md", "csv", "json", "docx", "xlsx", "pptx", "odt", "ods", "odp", "epub", "zip", "mp3", "wav", "ogg", "m4a", "flac"];
const SOUNDS = ["mp3", "wav", "ogg", "m4a", "flac"];
const FILE_MAX_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHED = 4;
const FILE_URL_RE = /^https:\/\/res\.cloudinary\.com\/[A-Za-z0-9_-]+\/raw\/upload\/v\d+\/(rune\/[A-Za-z0-9]{1,128}\/[a-f0-9]{32}\.([a-z0-9]{2,4}))$/;
// Versions Cloudinary makes of a file. Each one counts towards the monthly
// allowance the first time, so there are only these three.
const POSTER = "c_limit,q_auto,so_0,w_720"; // a clip's first frame; must match the Worker
const PHOTO_SMALL = "c_limit,f_auto,q_auto,w_640";
const PHOTO_LARGE = "c_limit,f_auto,q_auto,w_1280";
const CLIPS_LIMIT = 30;

// The starting channels. Ids must match channelIds() in firestore.rules.
// Each has a dye (a colour class in styles.css) and a mark (see MARKS).
const CHANNELS = [
  { id: "general", dye: "woad", name: "The Commons", description: "The common room. No subject required." },
  { id: "photography", dye: "iron", name: "Photography", description: "Pictures, and how you got them." },
  { id: "technology", dye: "moss", name: "Technology", description: "Tools worth keeping and software worth arguing about." },
  { id: "programming", dye: "walnut", name: "Programming", description: "Things you built. Things that broke." },
  { id: "gaming", dye: "orchil", name: "Gaming", description: "What you're playing, and what you're building." },
  { id: "art", dye: "madder", name: "Art", description: "Work made by hand, finished or not." },
  { id: "music", dye: "weld", name: "Music", description: "What's on repeat, and what you're writing." },
  { id: "movies", dye: "ochre", name: "Movies", description: "Films worth staying up for." }
].sort((a, b) => a.name.localeCompare(b.name));
const DYES = ["woad", "iron", "moss", "walnut", "orchil", "madder", "weld", "ochre"];

let fb = null;              // Firebase modules + instances
let me = null;              // the signed-in user's profile + email
let channels = [];          // CHANNELS plus live member counts
let joined = new Set();     // channel ids the user has joined
let following = new Set();  // user ids the user follows
const profiles = new Map(); // uid -> profile, a cache for authors and people
let conversations = [];     // the user's DM conversations, kept live
let pageUnsubs = [];        // live listeners for the current page
let globalUnsubs = [];      // live listeners for the whole session (badges)
let creatingAccount = false;
let authMode = "signup";
let feedMode = "for-you";
let profileTab = "posts";
let renderToken = 0;
let mediaBase = "";         // media Worker URL from config.js; "" = photos and clips are off
let mediaStatus = null;     // the Worker's answer about uploads (and credit usage, for admins)
let pendingMedia = [];      // files attached in the composer: { blob, type, kind, w, h, url }
const postCache = new Map(); // id -> post, for menus and deleting a post's files
const commentCache = new Map(); // id -> { ...comment, postId }
let visitor = false;        // known to be signed out
let bootFailed = false;     // Firebase didn't load
let blocked = new Set();    // people I've blocked
let muted = new Set();      // people I've muted
let isModerator = false;    // decides what's shown; the rules decide what's allowed
let isAdmin = false;        // the same, for admins (ADMINS)
let restricted = new Set(); // people I've restricted
let friends = new Set();    // my friends' ids
let friendsIn = new Set();  // people who've asked to be my friend
let friendsOut = new Set(); // people I've asked
let followAsks = new Set();  // people asking to follow my private account
let followAsked = new Set(); // private accounts I've asked to follow
let groupInvites = [];      // invitations to group conversations, kept live
let calls = null;           // calls.js, loaded after signing in
let filterRe = null;        // the admins' word filter, so a post can be refused before it's sent
let filterWords = [];
let suspension = null;      // { reason, until } while I'm suspended
let saved = new Map();      // post id -> when I saved it
const quoted = new Map();   // id -> a post that another post quotes, or null if it's gone
let pendingQuote = "";      // the post being quoted in the composer
const olderPages = [];      // one function per "Older posts" button
let hall = null;            // communities.js, loaded after signing in
let mineGame = null;        // mine.js, loaded when #/mine first opens
let chatFiles = [];         // files attached to a message being written
const shownMedia = new Map(); // id -> a post or message on the page, for the photo viewer

/* ─── Icons and marks ─────────────────────────────────────────────────── */
// RUNE's own icons, on a 24px grid, and they follow the same rule as the marks
// below: strokes run upright or at a slant, never level, and never curve.
const ICONS = {
  home: "M4 21V10l8-7 8 7v11M12 21v-7",
  explore: "M12 2l10 10-10 10L2 12zM15.5 8.5L13.5 13.5 8.5 15.5 10.5 10.5z",
  channels: "M3 7l4.5-2.5v13L3 20zM9.8 7l4.5-2.5v13L9.8 20zM16.6 7l4.5-2.5v13L16.6 20z",
  clips: "M6 3v18l14-9z",
  communities: "M3 21V9l5-5 4 4 4-4 5 5v12M9 21v-7l3-3 3 3v7",
  room: "M9 4L7 20M17 4l-2 16M4 10l17-2M3 16l17-2",
  file: "M5 3l9 2 5 5v11L5 19zM14 5v5h5",
  attach: "M19 10l-8 9-5-1-1-5 9-9 4 1 1 4-8 8-3-2 6-6",
  react: "M12 2.5l8.5 5v9L12 21.5 3.5 16.5v-9zM9 9v2.5M15 9v2.5M8 14.5l4 2.5 4-2.5",
  plus: "M12 4v16M4.5 14.5l15-5",
  door: "M6 21V5l9-3v19zM12 11v3M18 5v14",
  crown: "M4 19V7l4.5 5L12 4l3.5 8L20 7v12",
  live: "M12 9l3 3-3 3-3-3zM7 5l-5 7 5 7M17 5l5 7-5 7",
  dms: "M3 8.5L12 3l9 5.5v9L12 21l-9-3.5zM3 8.5l9 6 9-6",
  bell: "M12 4l6 5v6l3 3.5-9 2.5-9-2.5L6 15V9zM12 4V1.5",
  saved: "M6 3l6 2.5L18 3v18l-6-5-6 5z",
  settings: "M7 2v6M7 14v8M7 8l3 3-3 3-3-3zM17 2v8M17 16v6M17 10l3 3-3 3-3-3z",
  heart: "M12 21L3 11.5v-4l4.5-4L12 8l4.5-4.5 4.5 4v4z",
  reply: "M12 3l9 4.5v8L12 20l-4-2-5 3.5v-14z",
  quote: "M10 4L4 12v7l6-3.5v-5M20 4l-6 8v7l6-3.5v-5",
  trash: "M6 9v10l6 3 6-3V9M3 7l9-4 9 4M12 11v6",
  link: "M9 15l6-6M8 10.5L3.5 15 9 20.5l4.5-4.5M16 13.5L20.5 9 15 3.5 10.5 8",
  user: "M10 3l4 4-4 4-4-4zM3 21v-3l7-4 7 4v3M18 9l4-4M18 5l4 4",
  people: "M9 4l4 4-4 4-4-4zM2 21v-2.5L9 15l7 3.5V21M16 5l3.5 3.5L16 12M18 16l4 2v3",
  send: "M21 3L3 10.5l7 3.5 3.5 7zM21 3L10 14",
  calendar: "M4 6l8 2 8-2v13l-8 2.5L4 19zM8 3v4M16 3v4M12 12v5",
  image: "M3 4v16M21 4v16M3 19l6-8 5 7 3-3.5 4 4.5M15 5l2.5 2.5L15 10l-2.5-2.5z",
  close: "M5 5l14 14M19 5L5 19",
  back: "M15 4l-8 8 8 8",
  prev: "M15 4l-8 8 8 8",
  next: "M9 4l8 8-8 8",
  pen: "M4 20l1.5-5.5L16 4l4 4L9.5 18.5zM13 7l4 4",
  pin: "M8 3l8 2v5l3 4-7 2-7-2 3-4zM12 16v6",
  search: "M10 2.5l7.5 7.5-7.5 7.5L2.5 10zM14 14l7.5 7.5",
  sun: "M12 7.5l4.5 4.5-4.5 4.5L7.5 12zM12 1.5v3M12 19.5v3M4 4l2.5 2.5M17.5 17.5L20 20M4 20l2.5-2.5M17.5 6.5L20 4",
  moon: "M11 3L5 6.5 3 13l4 6.5 7 1.5 5.5-4L21 13l-6 1-4.5-4z",
  play: '<path fill="currentColor" d="M7 4v16l13-8z"/>',
  more: '<path fill="currentColor" stroke="none" d="M4.5 9.7L6.8 12l-2.3 2.3L2.2 12zM12 9.7l2.3 2.3-2.3 2.3L9.7 12zM19.5 9.7l2.3 2.3-2.3 2.3-2.3-2.3z"/>',
  flag: "M5 22V3l7 3 7-3v11l-7 3-7-3",
  friends: "M8 3l3.5 3.5L8 10 4.5 6.5zM16 3l3.5 3.5L16 10l-3.5-3.5zM2 21v-3l6-4 4 3 4-3 6 4v3",
  restrict: "M12 2.5L20 6v8l-8 7.5L4 14V6zM8.5 13.5l7-3",
  poll: "M5 21V11M10 21V4M15 21v-7M20 21V8",
  download: "M12 3v12M6.5 10L12 15.5 17.5 10M4 21.5l16-2",
  key: "M8 4l4 4-4 4-4-4zM11 11l9 9M16 16l2.5-2.5M18.5 18.5L21 16",
  block: "M12 2l10 10-10 10L2 12zM7 7l10 10",
  mute: "M11 4v16l-7-5V9zM15 9l6 6M21 9l-6 6",
  unmute: "M11 4v16l-7-5V9zM14.5 9l3 3-3 3M18 5l4 7-4 7",
  lock: "M5 11l14-1v11l-14-1zM8 10.5V7l4-4 4 4v3.5",
  phone: "M5 3l4 1 1 5-2 2 5 5 2-2 5 1 1 4-3 3-8-3-6-6-3-8z",
  video: "M2 6l12 1v10l-12 1zM14 10l8-4v12l-8-4",
  mic: "M12 2l3 2v8l-3 2-3-2V4zM5 10l2 5 5 3 5-3 2-5M12 18v4",
  micoff: "M12 2l3 2v8l-3 2-3-2V4zM5 10l2 5 5 3 5-3 2-5M12 18v4M3 3l18 18",
  videooff: "M2 6l12 1v10l-12 1zM14 10l8-4v12l-8-4M3 2l18 20",
  sound: "M11 4v16l-7-5V9zM15 8l2 4-2 4M18 5l3 7-3 7",
  copy: "M9 3l11 2-2 12-11-2zM5 8l-1.5 11 11 2",
  game: "M12 3l9 9-9 9-9-9zM9.5 9.5l5 5M14.5 9.5l-5 5",
  pick: "M3 21l9.5-14.5M6 8l6-5 6 1.5L21 10l-5-3-4.5-.5z",
  shield: "M12 2.5L20 6v8l-8 7.5L4 14V6z",
  logout: "M10 3L4 6v12l6 3M11 7l5 5-5 5M16.5 7l5 5-5 5"
};
const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-miterlimit="10" aria-hidden="true">${ICONS[name]?.startsWith("<") ? ICONS[name] : `<path d="${ICONS[name] || ""}"/>`}</svg>`;
$$("[data-icon]").forEach((el) => el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon)));

// One mark per channel, on a 48px grid. The rule: only vertical and diagonal
// strokes, the way runes are cut across wood grain. These are original
// drawings, not historical runes; keep it that way when adding channels.
const MARKS = {
  lock: "M12 22l24-2v20l-24-2zM17 21.5V13l7-7 7 7v8.5",
  general: "M18 9l14 15-14 15L4 24zM30 9l14 15-14 15-14-15z",
  photography: "M24 4l20 20-20 20L4 24zM24 15l9 9-9 9-9-9z",
  technology: "M24 4l17 10v20L24 44 7 34V14zM7 14l17 10 17-10M24 24v20",
  programming: "M15 11L4 24l11 13M33 11l11 13-11 13M28 6l-8 36",
  gaming: "M24 4l6.5 6.5L24 17l-6.5-6.5zM24 31l6.5 6.5L24 44l-6.5-6.5zM10.5 17.5L17 24l-6.5 6.5L4 24zM37.5 17.5L44 24l-6.5 6.5L31 24z",
  art: "M24 44L10 24 24 4l14 20zM24 44V22",
  music: "M6 19v10M15 11v26M24 4v40M33 13v22M42 19v10",
  movies: "M8 5v38l34-19zM18 18v12l11-6z",
  live: "M24 18l6 6-6 6-6-6zM14 11L5 24l9 13M34 11l9 13-9 13"
};
const mark = (id) =>
  `<svg class="mark" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3.6" stroke-miterlimit="10" aria-hidden="true"><path d="${MARKS[id] || MARKS.general}"/></svg>`;
const channelTile = (c) => `<span class="tile dye-${c.dye}" aria-hidden="true">${mark(c.id)}</span>`;

/* ─── Helpers ─────────────────────────────────────────────────────────── */
function escapeHTML(s = "") {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// People without a picture get a dye colour too, always the same one.
const dyeFor = (text = "") => DYES[[...String(text)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % DYES.length];
const personDye = (p) => (DYES.includes(p?.dye) ? p.dye : dyeFor(p?.username));
const plural = (n, w, many = w + "s") => `${n} ${n === 1 ? w : many}`;
const toDate = (ts) => (ts?.toDate ? ts.toDate() : new Date());
const safeAvatar = (a) => typeof a === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(a);

// size: "" (40px), "sm" (28px), "lg" (72px), "xl" (112px)
function avatar(person, size = "") {
  const name = person?.displayName || "?";
  const cls = `avatar${size ? " avatar-" + size : ""}`;
  if (safeAvatar(person?.avatar)) return `<img class="${cls}" src="${person.avatar}" alt="" loading="lazy">`;
  return `<span class="${cls} dye-${personDye(person)}" aria-hidden="true">${escapeHTML(name.trim().charAt(0).toUpperCase() || "?")}</span>`;
}

// Links, @names and #tags inside what people write. Everything else is escaped.
const RICH_RE = /(https?:\/\/[^\s<>"]+)|(?<![\w@/&])@([a-zA-Z0-9_]{3,20})(?!\w)|(?<![\p{L}\p{N}_#&/])#(?=[\p{N}_]*\p{L})([\p{L}\p{N}_]{2,30})(?![\p{L}\p{N}_])/gu;
function richText(raw) {
  let out = "", at = 0;
  for (const m of raw.matchAll(RICH_RE)) {
    out += escapeHTML(raw.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1]) {
      // Punctuation after an address belongs to the sentence, not the link.
      let url = m[1].replace(/[.,;:!?'\u2019\u201d]+$/, "");
      if (url.endsWith(")") && !url.includes("(")) url = url.slice(0, -1).replace(/[.,;:!?]+$/, "");
      at -= m[1].length - url.length;
      const label = url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
      out += `<a class="in-text" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer nofollow ugc">${escapeHTML(label.length > 48 ? label.slice(0, 47) + "…" : label)}</a>`;
    } else if (m[2]) out += `<a class="in-text" href="#/u/${m[2].toLowerCase()}">@${m[2]}</a>`;
    else out += `<a class="in-text" href="#/t/${encodeURIComponent(m[3].toLowerCase())}">#${escapeHTML(m[3])}</a>`;
  }
  return out + escapeHTML(raw.slice(at));
}
// The words a post can be found by: lowercase, each once, 2 to 30 letters long.
// Must fit wordsOk() in firestore.rules.
const SEARCH_WORD_RE = /[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu;
function wordsIn(...texts) {
  const words = new Set();
  let size = 0;
  for (const w of texts.join(" ").toLowerCase().match(SEARCH_WORD_RE) || []) {
    const word = w.replace(/['’]s$/, "").replace(/['’]/g, "");
    if (word.length < 2 || word.length > 30 || words.has(word)) continue;
    if (words.size >= 60 || size + word.length + 1 > 1200) break;
    words.add(word);
    size += word.length + 1;
  }
  return [...words];
}
const tagsIn = (raw) => [...new Set([...raw.matchAll(RICH_RE)].filter((m) => m[3]).map((m) => m[3].toLowerCase()))].slice(0, 5);
// A text with more than ten @ signs tells nobody; the rules say the same.
const namesIn = (raw) => (raw.split("@").length > 11 ? [] : [...new Set([...raw.matchAll(RICH_RE)].filter((m) => m[2]).map((m) => m[2].toLowerCase()))]);

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  // Re-opening the popover keeps the toast above any open dialog.
  if (el.matches(":popover-open")) el.hidePopover();
  el.showPopover();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.matches(":popover-open") && el.hidePopover(), 2800);
}

function timeAgo(date) {
  const s = Math.floor((Date.now() - date) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const OFFLINE_MSG = "RUNE is out of reach. Check your connection and try again.";
const isNetworkError = (e) => !!e && /network|unavailable|deadline|offline|fetch/i.test(`${e.code} ${e.message}`);

// An error whose message is written for the person reading it.
class Notice extends Error {}

function fail(error, msg = "That didn't work. Try again.") {
  if (error instanceof Notice) return toast(error.message);
  console.error(error);
  toast(isNetworkError(error) ? OFFLINE_MSG : msg);
}

/* ─── Who may act, and how often ──────────────────────────────────────── */
const isVerified = () => !!fb.auth.currentUser?.emailVerified;
// Posting, replying, messaging, liking and following need a confirmed email and
// no suspension. The rules check the same; this says why before they refuse.
function checkMayAct() {
  if (suspension) throw new Notice("Your account is suspended. Settings has the details.");
  if (!isVerified()) throw new Notice("Confirm your email first. The link is in your inbox.");
}

async function fingerprint(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Works out the next "turn" for this kind of action (see /limits in the rules).
// Returns a function that adds it to the write it belongs to. id is the new document.
async function takeTurn(kind, id, text) {
  const { doc, getDoc, serverTimestamp, db } = fb;
  const limit = LIMITS[kind];
  const ref = doc(db, "limits", me.id, "turns", kind);
  const old = (await getDoc(ref)).data();
  const recent = [];
  if (text !== undefined) {
    const mark = text.length < limit.min ? "" : await fingerprint(text);
    if (mark && old?.recent.includes(mark)) throw new Notice(`You've already ${kind === "post" ? "posted" : "said"} exactly that.`);
    recent.push(mark, ...(old?.recent || []).slice(0, 4));
  }
  const fresh = (batch) => batch.set(ref, { at: serverTimestamp(), start: serverTimestamp(), n: 1, last: id, recent });
  if (!old) return fresh;
  const since = (Date.now() - toDate(old.at)) / 1000;
  // Less than zero means this device's clock is behind, so leave it to the rules.
  const wait = limit.gap && since >= 0 ? limit.gap + 1 - since : 0;
  if (wait > 4) throw new Notice(`Give it ${Math.ceil(wait)} seconds before the next one.`);
  if (wait > 0) await new Promise((done) => setTimeout(done, wait * 1000));
  // A new hour starts a minute late, in case the clock is a little ahead.
  if (Date.now() - toDate(old.start) > 61 * 60000) return fresh;
  const cap = Date.now() - toDate(me.createdAt) < 24 * 60 * 60 * 1000 ? limit.newCap : limit.cap;
  if (old.n >= cap) {
    const again = new Date(toDate(old.start).getTime() + 61 * 60000).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    throw new Notice(`That's ${cap} ${limit.word} in an hour, which is the limit${cap < limit.cap ? " for a new account" : ""}. You can carry on at ${again}.`);
  }
  return (batch) => batch.update(ref, { at: serverTimestamp(), n: old.n + 1, last: id, recent });
}

// Two-step confirm for destructive buttons, without a popup.
function confirmed(btn, label) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = "1";
  const original = btn.innerHTML;
  btn.innerHTML = `<span>${label}</span>`;
  btn.classList.add("armed");
  setTimeout(() => {
    if (!btn.isConnected) return;
    delete btn.dataset.armed;
    btn.innerHTML = original;
    btn.classList.remove("armed");
  }, 4000);
  return false;
}

/* ─── Theme ───────────────────────────────────────────────────────────── */
// The preference ("system", "light" or "dark") is per device. index.html
// applies it before first paint; this keeps it in step afterwards.
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
function themePref() {
  try { return localStorage.getItem("rune-theme") || "system"; } catch { return "system"; }
}
function applyTheme(pref = themePref()) {
  const dark = pref === "dark" || (pref !== "light" && darkQuery.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $('meta[name="theme-color"]').content = dark ? "#0a1814" : "#17362e";
  const toggle = $("#theme-toggle");
  toggle.innerHTML = icon(dark ? "sun" : "moon");
  toggle.title = dark ? "Switch to light theme" : "Switch to dark theme";
  toggle.setAttribute("aria-label", toggle.title);
  $$('input[name="theme"]').forEach((i) => (i.checked = i.value === pref));
}
function setTheme(pref) {
  try { localStorage.setItem("rune-theme", pref); } catch { /* private window: applies until reload */ }
  applyTheme(pref);
}
darkQuery.addEventListener("change", () => applyTheme());
applyTheme();

// Font and text size: this person's screen only. theme.js holds the list
// (window.RUNE_TYPE) and applies it before first paint.
function typePref() {
  const d = document.documentElement.dataset;
  return { font: d.font || "rune", size: d.size || "default" };
}
function typeSettingsHTML() {
  const { font, size } = typePref();
  const { fonts, sizes } = window.RUNE_TYPE;
  return `<fieldset class="font-pick"><legend>Font</legend>
      ${fonts.map(([id, label, stack]) => `<label><input type="radio" name="font" value="${id}" ${font === id ? "checked" : ""}><span${stack ? ` style='font-family:${stack}'` : ""}><b aria-hidden="true">Aa</b>${label}</span></label>`).join("")}
    </fieldset>
    <p class="field-hint">Changes how RUNE looks on your screen only.</p>
    <fieldset class="segmented size-pick"><legend class="visually-hidden">Text size</legend>
      ${sizes.map(([id, label]) => `<label><input type="radio" name="size" value="${id}" ${size === id ? "checked" : ""}><span>${label}</span></label>`).join("")}
    </fieldset>`;
}
// save: also keep it with the account (prefs/{uid}), so it follows them.
function setType(font, size, save = true) {
  const applied = window.runeApplyType(font, size);
  try {
    localStorage.setItem("rune-font", applied.font);
    localStorage.setItem("rune-size", applied.size);
  } catch { /* private window: applies until reload */ }
  $$('input[name="font"]').forEach((i) => (i.checked = i.value === applied.font));
  $$('input[name="size"]').forEach((i) => (i.checked = i.value === applied.size));
  if (save && me) savePrefs(applied);
  return applied;
}
// "rune-type-unsaved" holds a choice that hasn't reached the account yet, with
// whose it is: { id, font, size }. It's written before saving and cleared once
// the save lands, so a choice made offline, or refused, survives a reload.
const UNSAVED_KEY = "rune-type-unsaved";
function unsavedFor(id) {
  try {
    const u = JSON.parse(localStorage.getItem(UNSAVED_KEY) || "null");
    return u && u.id === id ? u : null;
  } catch { return null; }
}
function savePrefs(applied, quiet = false) {
  const id = me.id;
  try { localStorage.setItem(UNSAVED_KEY, JSON.stringify({ id, font: applied.font, size: applied.size })); } catch { /* private window */ }
  let settled = false;
  // Offline, the write waits for the connection instead of failing.
  const slow = quiet ? 0 : setTimeout(() => settled || toast("Saved on this device. It'll reach your account when you're back online."), 4000);
  const finish = () => { settled = true; clearTimeout(slow); };
  return fb.setDoc(fb.doc(fb.db, "prefs", id), applied).then(() => {
    finish();
    const u = unsavedFor(id); // a newer choice may be on its way
    if (u && u.font === applied.font && u.size === applied.size) try { localStorage.removeItem(UNSAVED_KEY); } catch { /* private window */ }
  }, (e) => {
    finish();
    console.error(e);
    if (!quiet) toast("Saved on this device. It couldn't be saved to your account.");
  });
}
// On sign-in: this person's unsaved choice, if the device has one, is applied
// and saved again. Otherwise their account's choice wins. With nothing saved
// yet, the device's current look isn't copied into their account: it may be
// someone else's.
async function loadPrefs() {
  try {
    const u = unsavedFor(me.id);
    if (u) {
      savePrefs(setType(u.font, u.size, false), true); // not awaited: sign-in doesn't wait on it
      return;
    }
    const d = await fb.getDoc(fb.doc(fb.db, "prefs", me.id));
    if (d.exists()) setType(d.data().font, d.data().size, false);
  } catch (e) {
    console.error(e);
  }
}

/* ─── Boot ────────────────────────────────────────────────────────────── */
async function boot() {
  const cfg = window.RUNE_CONFIG || {};
  const fbConfig = cfg.firebase || {};
  if (!fbConfig.apiKey || !fbConfig.projectId) {
    $("#setup-notice").classList.remove("hidden");
    $("#auth-form").classList.add("hidden");
    $(".auth-switch").classList.add("hidden");
    signedOut();
    return;
  }
  try {
    const [app, auth, store] = await Promise.all([
      import(`${SDK}/firebase-app.js`),
      import(`${SDK}/firebase-auth.js`),
      import(`${SDK}/firebase-firestore.js`)
    ]);
    if (typeof cfg.mediaUrl === "string" && /^https?:\/\/[^\s"'<>]+$/.test(cfg.mediaUrl)) mediaBase = cfg.mediaUrl.replace(/\/+$/, "");
    // Phone notifications go through the media Worker, so they need it and a key.
    initPush({
      getToken: () => fb.auth.currentUser.getIdToken(),
      getUid: () => fb.auth.currentUser?.uid,
      base: mediaBase,
      vapidKey: mediaBase && typeof cfg.vapidPublicKey === "string" ? cfg.vapidPublicKey : "",
      origin: typeof cfg.pushOrigin === "string" ? cfg.pushOrigin : ""
    });
    const instance = app.initializeApp(fbConfig);
    // App Check proves requests come from RUNE itself, not a script. It needs a
    // reCAPTCHA v3 site key in config.js (see README), and is skipped without one.
    if (typeof cfg.appCheckKey === "string" && cfg.appCheckKey && !cfg.useEmulators) {
      const check = await import(`${SDK}/firebase-app-check.js`);
      check.initializeAppCheck(instance, { provider: new check.ReCaptchaV3Provider(cfg.appCheckKey), isTokenAutoRefreshEnabled: true });
    }
    fb = { ...auth, ...store, auth: auth.getAuth(instance), db: store.getFirestore(instance) };
    // Local development against the Firebase Emulator Suite (see README).
    if (cfg.useEmulators && ["localhost", "127.0.0.1"].includes(location.hostname)) {
      fb.connectAuthEmulator(fb.auth, "http://127.0.0.1:9099", { disableWarnings: true });
      fb.connectFirestoreEmulator(fb.db, "127.0.0.1", 8080);
    }
  } catch (e) {
    console.error(e);
    $("#boot-msg").textContent = "RUNE didn't load. Check your connection, then reload.";
    bootFailed = true;
    signedOut(); // the public pages still work
    return;
  }

  fb.onAuthStateChanged(fb.auth, (user) => {
    if (!user) {
      // After a real log out, start the next session at Home. (On first load a
      // signed-out visitor keeps their link, e.g. #/u/alice, for after login.)
      if (me) forgetDraft();
      if (me) history.replaceState(null, "", location.pathname + location.search);
      // Already done by logOut(); this covers a session that ended some other way
      // (expired, revoked), so the next person here doesn't get this account's pushes.
      forgetDevice();
      stopListeners(true);
      conversations = [];
      blocked = new Set();
      muted = new Set();
      restricted = new Set();
      friends = new Set();
      friendsIn = new Set();
      friendsOut = new Set();
      filterRe = null;
      filterWords = [];
      isModerator = false;
      isAdmin = false;
      setBadge("friends", 0);
      suspension = null;
      saved = new Map();
      quoted.clear();
      shownMedia.clear();
      dropChatFiles();
      hall?.stop();
      calls?.stop();
      followAsks = new Set();
      followAsked = new Set();
      groupInvites = [];
      commentCache.clear();
      postCache.clear();
      shownRoute = null;
      setBadge("dms", 0);
      setBadge("notifications", 0);
      me = null;
      feedMode = "for-you";
      profiles.clear();
      $("#auth-password").value = "";
      // Leave nothing of this person's behind for whoever signs in next.
      ["#page-content", "#rail", "#side-channels"].forEach((sel) => ($(sel).innerHTML = ""));
      discardDraft();
      closeOverlays();
      scrollMemory.clear();
      suggestedPeople = null;
      exploreCache = null;
      mediaStatus = null;
      showUsageNotice();
      signedOut();
    } else if (!creatingAccount && me?.id !== user.uid) {
      enterApp(user);
    }
  });
}

async function enterApp(user) {
  visitor = false;
  try {
    const snap = await fb.getDoc(fb.doc(fb.db, "users", user.uid));
    if (!snap.exists()) throw new Error("profile missing");
    me = { id: user.uid, email: user.email, ...snap.data() };
    profiles.set(me.id, me);
    [hall, calls] = await Promise.all([import("./communities.js"), import("./calls.js"), loadChannels(), loadPrefs(), loadFollowing(), loadSafety(), loadSaved()]);
    startGlobalListeners();
    hall.start();
    calls.start();
    upkeepMine();
    showApp();
    startMedia();
    resyncDevice().then(() => syncQuiet([...blocked, ...muted]));
  } catch (e) {
    fail(e, "Your profile didn't load, so you've been logged out. Try again.");
    forgetDevice(); // not waited on: the sign-out shouldn't wait for the worker
    await fb.signOut(fb.auth);
  }
}

// Every sign-out a person asks for. This device stops getting the account's
// pushes first, even if the worker can't be reached (forgetDevice never throws).
async function logOut() {
  await forgetDevice();
  await fb.signOut(fb.auth);
}

// The starting channels, plus any the admins have made (channels/<id>).
const CHANNEL_ID_RE = /^[a-z0-9]{2,24}$/; // must match /channels in firestore.rules
async function loadChannels() {
  const { collection, query, where, getDocs, getCountFromServer, db } = fb;
  const members = collection(db, "channelMembers");
  const made = await getDocs(collection(db, "channels")).catch((e) => { console.error(e); return { docs: [] }; });
  // A document with a starting channel's id is an admin's edit of it.
  const edits = new Map(made.docs.filter((d) => CHANNELS.some((c) => c.id === d.id)).map((d) => [d.id, d.data()]));
  const starting = CHANNELS.map((c) => {
    const e = edits.get(c.id);
    if (!e) return c;
    return { ...c, name: String(e.name || "").trim() ? String(e.name) : c.name, description: typeof e.description === "string" ? e.description : c.description, dye: DYES.includes(e.dye) ? e.dye : c.dye, edited: true };
  });
  const extra = made.docs
    .filter((d) => CHANNEL_ID_RE.test(d.id) && !CHANNELS.some((c) => c.id === d.id))
    .map((d) => ({ id: d.id, name: String(d.data().name || d.id), description: String(d.data().description || ""), dye: DYES.includes(d.data().dye) ? d.data().dye : "iron", custom: true }));
  const all = [...starting, ...extra].sort((a, b) => a.name.localeCompare(b.name));
  const [mine, ...counts] = await Promise.all([
    getDocs(query(members, where("uid", "==", me.id))),
    ...all.map((c) => getCountFromServer(query(members, where("channelId", "==", c.id))))
  ]);
  channels = all.map((c, i) => ({ ...c, members: counts[i].data().count }));
  joined = new Set(mine.docs.map((d) => d.data().channelId).filter((id) => channels.some((c) => c.id === id)));
}

async function loadFollowing() {
  const { collection, query, where, getDocs, db } = fb;
  const snap = await getDocs(query(collection(db, "follows"), where("followerId", "==", me.id)));
  following = new Set(snap.docs.map((d) => d.data().followingId));
}

async function loadSaved() {
  const { collection, query, where, getDocs, db } = fb;
  const snap = await getDocs(query(collection(db, "bookmarks"), where("uid", "==", me.id)));
  saved = new Map(snap.docs.map((d) => [d.data().postId, toDate(d.data().createdAt)]));
}

// Who I've blocked, muted or restricted, my friends, whether I'm suspended,
// whether I moderate, and the word filter.
async function loadSafety() {
  const { collection, query, where, getDocs, getDoc, doc, db } = fb;
  const mine = (col, field) => getDocs(query(collection(db, col), where(field, "==", me.id)));
  const [blocks, mutes, restricts, mod, sus, pals, asks, filter] = await Promise.all([
    mine("blocks", "blockerId"), mine("mutes", "muterId"), mine("restricts", "restricterId"),
    getDoc(doc(db, "moderators", me.id)),
    getDoc(doc(db, "suspensions", me.id)),
    getDocs(query(collection(db, "friends"), where("members", "array-contains", me.id))),
    mine("friendRequests", "from"),
    getDoc(doc(db, "settings", "filter")).catch(() => null)
  ]);
  blocked = new Set(blocks.docs.map((d) => d.data().blockedId));
  muted = new Set(mutes.docs.map((d) => d.data().mutedId));
  restricted = new Set(restricts.docs.map((d) => d.data().restrictedId));
  friends = new Set(pals.docs.map((d) => d.data().members.find((m) => m !== me.id)));
  friendsOut = new Set(asks.docs.map((d) => d.data().to));
  isAdmin = ADMINS.includes(me.id);
  isModerator = isAdmin || mod.exists();
  const s = sus.data();
  suspension = s?.active && (!s.until || toDate(s.until) > new Date()) ? s : null;
  setFilter(filter?.data());
}
const isHidden = (uid) => blocked.has(uid) || muted.has(uid);

// The filter is kept as a list of words. The pattern sent to the rules is
// built from them here, with everything escaped, so it always compiles (in
// JavaScript and in the rules' RE2 alike).
const FILTER_WORD_RE = /^[\p{L}\p{N}][\p{L}\p{N} '-]{0,39}$/u;
function filterPattern(words) {
  const esc = words.map((w) => w.toLowerCase().trim().split(/\s+/).join("\\s+")); // - and ' need no escaping in either engine
  return `(?s)(.*[^\\p{L}\\p{N}])?(${esc.join("|")})([^\\p{L}\\p{N}].*)?`;
}
function setFilter(data) {
  filterWords = Array.isArray(data?.words) ? data.words.filter((w) => typeof w === "string" && FILTER_WORD_RE.test(w)) : [];
  try {
    filterRe = filterWords.length ? new RegExp("^" + filterPattern(filterWords).replace("(?s)", "") + "$", "su") : null;
  } catch { filterRe = null; }
}
function checkFilter(text) {
  if (filterRe && filterRe.test(text.toLowerCase())) throw new Notice("That uses a word RUNE doesn't allow. Change it and try again.");
}
const pairId = (a, b) => [a, b].sort().join("_");

// Load any profiles not already cached. Firestore "in" takes up to 30 ids.
async function loadProfiles(ids) {
  const { collection, query, where, getDocs, documentId, db } = fb;
  const missing = [...new Set(ids)].filter((id) => id && !profiles.has(id));
  for (let i = 0; i < missing.length; i += 30) {
    const snap = await getDocs(query(collection(db, "users"), where(documentId(), "in", missing.slice(i, i + 30))));
    snap.forEach((d) => profiles.set(d.id, { id: d.id, ...d.data() }));
  }
}

/* ─── Sounds ──────────────────────────────────────────────────────────── */
// Made in the browser with Web Audio, so there are no sound files to fetch.
// Browsers stay silent until the person has clicked or typed on the page.
const soundsOn = () => { try { return localStorage.getItem("rune-sounds") !== "off"; } catch { return true; } };
let audio = null;
function audioContext() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  audio ||= new Ctx();
  if (audio.state === "suspended") audio.resume().catch(() => {});
  return audio;
}
["pointerdown", "keydown"].forEach((type) => document.addEventListener(type, () => audioContext(), { once: true, capture: true }));
// [frequency, start, length, wave]: two rising notes for a message, one for
// anything else, and a falling pair, repeated, for a call.
const CHIMES = {
  message: [[880, 0, 0.14], [1318.5, 0.1, 0.24]],
  notice: [[659.25, 0, 0.3, "triangle"]],
  ring: [[740, 0, 0.35], [587.3, 0.42, 0.5]]
};
let lastChime = 0;
function chime(kind, always = false) {
  if (!always && !soundsOn()) return;
  const ctx = audioContext();
  if (!ctx || ctx.state !== "running") return;
  if (!always && kind !== "ring" && Date.now() - lastChime < 1500) return; // a burst plays once
  lastChime = Date.now();
  const now = ctx.currentTime;
  CHIMES[kind].forEach(([freq, at, length, type = "sine"]) => {
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + at);
    gain.gain.exponentialRampToValueAtTime(0.09, now + at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + at + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + at);
    osc.stop(now + at + length + 0.05);
  });
}
let ringTimer = null;
function startRinging() {
  stopRinging();
  chime("ring");
  ringTimer = setInterval(() => chime("ring"), 2400);
}
function stopRinging() {
  clearInterval(ringTimer);
  ringTimer = null;
}
// Something new arrived: the ids seen for the first time, for a sound and a popup.
// Never what was already there when the page loaded.
function newArrivals(seen, ids) {
  const fresh = seen.primed ? ids.filter((id) => !seen.ids.has(id)) : [];
  seen.ids = new Set(ids);
  seen.primed = true;
  return fresh;
}

/* ─── Live listeners & unread badges ──────────────────────────────────── */
// Popups wait their turn here (see popFrom).
let popChain = Promise.resolve();
let popGen = 0; // goes up when the listeners stop, so popups still on their way are dropped
function stopListeners(includeGlobal = false) {
  pageUnsubs.forEach((u) => u());
  pageUnsubs = [];
  if (includeGlobal) {
    globalUnsubs.forEach((u) => u());
    globalUnsubs = [];
    // Nothing of this account's pops up after it (signing out runs this).
    popGen++;
    popChain = Promise.resolve();
    clearPopups();
  }
}

function setBadge(name, n) {
  $$(`[data-badge="${name}"]`).forEach((el) => {
    el.textContent = n > 99 ? "99+" : n ? String(n) : "";
    el.hidden = !n;
  });
  const label = { dms: "unread conversations", notifications: "unread notifications", communities: "with something new", friends: "friend requests" }[name];
  $$(`[data-page="${name}"][data-label]`).forEach((el) => {
    el.setAttribute("aria-label", n ? `${el.dataset.label}, ${n} ${label}` : el.dataset.label);
  });
}

const conversationId = (a, b) => [a, b].sort().join("_");
const isGroupChat = (c) => c?.group === true;
// One to one: the other person. (A group has no single other person.)
const otherMemberId = (c) => (isGroupChat(c) ? "" : c.members.find((m) => m !== me.id));
function isUnread(c) {
  if (!c.lastMessage || c.lastMessage.senderId === me.id) return false;
  const read = c.readAt?.[me.id];
  return !read || toDate(read) < toDate(c.updatedAt);
}

// A conversation waiting for me to accept it. Those sit under Requests and don't count as unread.
const isRequest = (c) => c.pending === me.id;
const updateMessageBadge = () => setBadge("dms",
  conversations.filter((c) => isUnread(c) && !isRequest(c) && (isGroupChat(c) ? !isHidden(c.lastMessage.senderId) : !isHidden(otherMemberId(c)))).length
  + groupInvites.filter((i) => !blocked.has(i.from)).length);

// The conversation on screen, if the window has focus: no sound for what you're already reading.
const watching = (cid) => document.hasFocus() && openThread?.cid === cid && !!$("#dm-messages");

// A popup about something someone did, once their profile is in. href and label
// can depend on the profile (a link to their conversation needs their username).
// Profiles load side by side, but the popups show in the order things arrived.
function popFrom(id, key, text, href, label) {
  if (!popupsOn()) return;
  const gen = popGen;
  const loaded = loadProfiles([id]).catch(console.error);
  popChain = popChain.then(() => loaded).then(() => {
    if (gen !== popGen) return;
    const p = profiles.get(id) || GONE;
    const of = (x) => (typeof x === "function" ? x(p) : x);
    showPopup({ key, face: avatar(p), name: p.displayName, text, href: of(href), label: label ? of(label) : `${p.displayName} ${text}` });
  }).catch(console.error);
}
// A popup for a conversation's newest message.
function chatPopup(c) {
  const last = c.lastMessage, group = isGroupChat(c), asking = isRequest(c);
  const body = last.body || wordless(last);
  const chars = Array.from(body); // whole characters, so an emoji is never cut in half
  const said = chars.length > 80 ? chars.slice(0, 80).join("").trimEnd() + "…" : body;
  popFrom(last.senderId, `chat:${c.id}`, asking ? "wants to message you" : group ? `in ${c.name}: ${said}` : said,
    (p) => (group ? `#/dms/+${encodeURIComponent(c.id)}` : p.username ? `#/dms/${encodeURIComponent(p.username)}` : "#/dms"),
    (p) => (asking ? `${p.displayName} wants to message you` : `New message from ${p.displayName}${group ? ` in ${c.name}` : ""}: ${said}`));
}

function startGlobalListeners() {
  stopListeners(true);
  const { collection, query, where, orderBy, limit, onSnapshot, db } = fb;
  const heard = { notes: {}, asks: {}, invites: {}, follows: {} };
  const lastSaid = new Map(); // conversation id -> when its latest message was sent, as last heard
  let convosPrimed = false;
  // Unread notifications count.
  globalUnsubs.push(onSnapshot(
    query(collection(db, "notifications"), where("recipientId", "==", me.id), where("read", "==", false), limit(100)),
    (snap) => {
      const shown = snap.docs.filter((d) => !isHidden(d.data().actorId));
      setBadge("notifications", shown.length);
      const fresh = newArrivals(heard.notes, shown.map((d) => d.id));
      if (!fresh.length) return;
      chime("notice");
      // The Notifications page shows them already.
      if (currentRoute().section === "notifications") return;
      // Friend and follow requests pop up from their own listeners below, not twice.
      shown.filter((d) => fresh.includes(d.id) && !ASKS.includes(d.data().type)).forEach((d) => {
        const n = d.data();
        popFrom(n.actorId, `notice:${d.id}`, SAID[n.type] || "", (p) => noticeHref(n, p), (p) => noticeLine(n, p));
      });
    },
    (e) => console.error(e)
  ));
  // Conversations (for the DM list and its unread count).
  globalUnsubs.push(onSnapshot(
    query(collection(db, "conversations"), where("members", "array-contains", me.id), orderBy("updatedAt", "desc"), limit(50)),
    async (snap) => {
      conversations = snap.docs.map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
      updateMessageBadge();
      // A sound and a popup for a new message from someone else, unless it's muted or already on screen.
      let ring = "";
      conversations.forEach((c) => {
        const last = c.lastMessage;
        const at = last ? toDate(last.at).getTime() : 0;
        if (convosPrimed && last && last.senderId !== me.id && at > (lastSaid.get(c.id) || 0)
          && !isHidden(last.senderId) && !watching(c.id)) {
          ring = isRequest(c) ? ring || "notice" : "message";
          chatPopup(c);
        }
        lastSaid.set(c.id, Math.max(at, lastSaid.get(c.id) || 0));
      });
      convosPrimed = true;
      if (ring) chime(ring);
      await loadProfiles(conversations.flatMap((c) => (isGroupChat(c) ? c.members : [otherMemberId(c)]))).catch(console.error);
      const list = $("#dm-list");
      if (list) list.innerHTML = conversationListHTML();
    },
    (e) => console.error(e)
  ));
  // Invitations to group conversations.
  globalUnsubs.push(onSnapshot(
    query(collection(db, "groupInvites"), where("to", "==", me.id), limit(50)),
    async (snap) => {
      groupInvites = safeDocs(snap).map((d) => ({ id: d.id, ...d.data() })).filter((i) => SAFE_ID.test(i.cid));
      updateMessageBadge();
      const fresh = newArrivals(heard.invites, groupInvites.filter((i) => !blocked.has(i.from)).map((i) => i.id));
      if (fresh.length) chime("notice");
      groupInvites.filter((i) => fresh.includes(i.id) && !isHidden(i.from)).forEach((i) => popFrom(i.from, `invite:${i.id}`, "invited you to a group", "#/dms"));
      await loadProfiles(groupInvites.map((i) => i.from)).catch(console.error);
      const list = $("#dm-list");
      if (list) list.innerHTML = conversationListHTML();
    },
    (e) => console.error(e)
  ));
  // People asking to follow me, if my account is private.
  globalUnsubs.push(onSnapshot(
    query(collection(db, "followRequests"), where("to", "==", me.id), limit(200)),
    (snap) => {
      followAsks = new Set(snap.docs.map((d) => d.data().from).filter((id) => !blocked.has(id)));
      const fresh = newArrivals(heard.follows, [...followAsks]);
      if (fresh.length) chime("notice");
      fresh.filter((id) => !isHidden(id)).forEach((id) => popFrom(id, `follow-ask:${id}`, "asked to follow you", "#/notifications"));
      if (currentRoute().section === "notifications" && !$("dialog[open]")) renderPage(window.scrollY);
    },
    (e) => console.error(e)
  ));
  // My own follow requests: one that's approved or declined disappears here.
  globalUnsubs.push(onSnapshot(
    query(collection(db, "followRequests"), where("from", "==", me.id), limit(200)),
    (snap) => { followAsked = new Set(snap.docs.map((d) => d.data().to)); },
    (e) => console.error(e)
  ));
  // People asking to be my friend (the Friends badge).
  globalUnsubs.push(onSnapshot(
    query(collection(db, "friendRequests"), where("to", "==", me.id), limit(200)),
    (snap) => {
      friendsIn = new Set(snap.docs.map((d) => d.data().from).filter((id) => !blocked.has(id)));
      setBadge("friends", friendsIn.size);
      const fresh = newArrivals(heard.asks, [...friendsIn]);
      if (fresh.length) chime("notice");
      fresh.filter((id) => !isHidden(id)).forEach((id) => popFrom(id, `friend-ask:${id}`, "asked to be your friend", "#/friends"));
      if (currentRoute().section === "friends" && !$("dialog[open]")) renderPage(window.scrollY);
    },
    (e) => console.error(e)
  ));
  // My friendships, live: someone accepting my request (or unfriending me) changes who I
  // can message and where I can reply, so the page shouldn't wait for a reload to know.
  const busy = () => $("dialog[open]") || document.activeElement?.matches?.("textarea, input");
  globalUnsubs.push(onSnapshot(
    query(collection(db, "friends"), where("members", "array-contains", me.id)),
    (snap) => {
      const now = new Set(snap.docs.map((d) => d.data().members.find((m) => m !== me.id)));
      const changed = now.size !== friends.size || [...now].some((id) => !friends.has(id));
      friends = now;
      now.forEach((id) => friendsOut.delete(id));
      if (changed && !busy()) renderPage(window.scrollY);
    },
    (e) => console.error(e)
  ));
  // My own requests, live: one that's declined disappears here.
  globalUnsubs.push(onSnapshot(
    query(collection(db, "friendRequests"), where("from", "==", me.id), limit(200)),
    (snap) => {
      const now = new Set(snap.docs.map((d) => d.data().to));
      const changed = now.size !== friendsOut.size || [...now].some((id) => !friendsOut.has(id));
      friendsOut = now;
      if (changed && currentRoute().section === "friends" && !busy()) renderPage(window.scrollY);
    },
    (e) => console.error(e)
  ));
}

async function profileByUsername(username) {
  if (!USERNAME_RE.test(username)) return null;
  const claim = await fb.getDoc(fb.doc(fb.db, "usernames", username));
  if (!claim.exists()) return null;
  const uid = claim.data().uid;
  await loadProfiles([uid]);
  return profiles.get(uid) || null;
}

/* ─── Auth screen ─────────────────────────────────────────────────────── */
function showAuth() {
  $("#boot").classList.add("hidden");
  $("#public").classList.add("hidden");
  $("#app").classList.add("hidden");
  $("#auth-screen").classList.remove("hidden");
  renderAuth();
}

function renderAuth() {
  const signup = authMode === "signup";
  $("#signup-fields").classList.toggle("hidden", !signup);
  $("#auth-title").textContent = signup ? "Go looking again" : "Good to see you again";
  $("#auth-copy").textContent = signup ? "Posts, photos and clips, sorted into channels and shown newest first. Nothing is ranked, and every feed has an end." : "Everything is where you left it.";
  $("#auth-terms").classList.toggle("hidden", !signup);
  $("#auth-forgot").classList.toggle("hidden", signup);
  document.title = signup ? "RUNE" : "Log in to RUNE";
  $("#auth-wall").innerHTML = CHANNELS.map((c) => `<div class="plank dye-${c.dye}">${mark(c.id)}<p class="plank-words">${escapeHTML(c.description)}</p><h2>${escapeHTML(c.name)}</h2></div>`).join("");
  $("#auth-submit").textContent = signup ? "Create account" : "Log in";
  $("#auth-switch-text").textContent = signup ? "Been here before?" : "New here?";
  $("#auth-switch").textContent = signup ? "Log in" : "Create an account";
  $("#auth-password").autocomplete = signup ? "new-password" : "current-password";
  $("#auth-password").placeholder = signup ? "At least 8 characters" : "Your password";
}

$("#auth-switch").addEventListener("click", () => {
  authMode = authMode === "signup" ? "login" : "signup";
  $("#auth-error").textContent = "";
  $("#auth-info").textContent = "";
  renderAuth();
});

$("#auth-username").addEventListener("input", (e) => {
  e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "");
});

const AUTH_ERRORS = {
  "auth/email-already-in-use": "There's already an account with that email. Log in instead?",
  "auth/invalid-email": "That email address doesn't look right.",
  "auth/weak-password": "That password is too easy to guess. Try a longer one.",
  "auth/invalid-credential": "That email and password don't match.",
  "auth/wrong-password": "That email and password don't match.",
  "auth/user-not-found": "That email and password don't match.",
  "auth/user-disabled": "This account has been closed.",
  "auth/too-many-requests": "Too many tries. Wait a few minutes, then try again.",
  "auth/operation-not-allowed": "Email sign-in isn't switched on for this Firebase project yet."
};
const authMessage = (e) => (isNetworkError(e) ? OFFLINE_MSG : AUTH_ERRORS[e.code] || "That didn't work. Try again.");

const sendReset = (email) => fb.sendPasswordResetEmail(fb.auth, email).catch((e) => { if (e.code !== "auth/user-not-found") throw e; });
$("#auth-forgot").addEventListener("click", async (e) => {
  const email = $("#auth-email").value.trim().toLowerCase();
  $("#auth-error").textContent = $("#auth-info").textContent = "";
  if (!EMAIL_RE.test(email)) {
    $("#auth-error").textContent = "Enter your email above, then press this again.";
    return $("#auth-email").focus();
  }
  e.target.disabled = true;
  try {
    await sendReset(email);
    // Said either way, so this can't be used to find out who has an account.
    $("#auth-info").textContent = `If ${email} has an account, a link to set a new password is on its way.`;
  } catch (err) {
    console.error(err);
    $("#auth-error").textContent = authMessage(err);
  } finally {
    e.target.disabled = false;
  }
});

$("#auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = (m) => ($("#auth-error").textContent = m);
  err("");
  $("#auth-info").textContent = "";

  const email = $("#auth-email").value.trim().toLowerCase();
  const password = $("#auth-password").value;
  if (!EMAIL_RE.test(email)) return err("That email address doesn't look right.");

  const btn = $("#auth-submit");
  btn.disabled = true;
  try {
    if (authMode === "signup") await signUp(email, password, err);
    else {
      if (!password) return err("Enter your password.");
      await fb.signInWithEmailAndPassword(fb.auth, email, password);
    }
  } catch (e) {
    console.error(e);
    err(authMessage(e));
  } finally {
    btn.disabled = false;
  }
});

async function signUp(email, password, err) {
  const displayName = $("#auth-name").value.trim();
  const username = $("#auth-username").value.trim();
  if (!displayName) return err("Add a name people will know you by.");
  if (RESERVED_NAME_RE.test(displayName.toLowerCase())) return err("Names that sound like RUNE's staff (admin, moderator, official, support and so on) are set aside. Try another.");
  if (!USERNAME_RE.test(username)) return err("Usernames are 3 to 20 lowercase letters, numbers or underscores.");
  if (RESERVED_RE.test(username)) return err("That username is set aside. Try another.");
  if (password.length < 8) return err("Make your password at least 8 characters.");

  const { doc, getDoc, writeBatch, serverTimestamp, db } = fb;
  if ((await getDoc(doc(db, "usernames", username))).exists()) return err("Someone already has that username.");

  creatingAccount = true;
  let cred;
  try {
    cred = await fb.createUserWithEmailAndPassword(fb.auth, email, password);
    // Profile and username claim are written together; the rules require both.
    const batch = writeBatch(db);
    batch.set(doc(db, "users", cred.user.uid), { username, displayName, bio: "", createdAt: serverTimestamp() });
    batch.set(doc(db, "usernames", username), { uid: cred.user.uid });
    await batch.commit();
  } catch (e) {
    // Don't leave behind a login with no profile.
    if (cred) await cred.user.delete().catch(console.error);
    creatingAccount = false;
    if (e.code === "permission-denied") return err("Someone took that username a moment ago. Try another.");
    throw e;
  }
  creatingAccount = false;
  fb.sendEmailVerification(cred.user).catch(console.error); // the bar at the top offers another
  await enterApp(cred.user);
}

/* ─── App shell & routing ─────────────────────────────────────────────── */
// Routes live in the URL hash so Back works and pages can be linked:
// #/  #/explore  #/channels  #/c/<id>  #/u/<username>  #/settings  ...
function currentRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const [section = "home", arg, sub] = parts;
  return { section, arg, sub };
}

// Pages anyone can read without an account. Their words are in pages.js.
const PUBLIC_PAGES = new Set(["about", "updates", "help", "contact", "shards", "terms", "privacy", "guidelines", "cookies", "copyright"]);
async function docPage(slug, sectionId) {
  const { pageHTML, PAGES } = await import("./pages.js");
  if (slug === "updates") markUpdatesSeen();
  document.title = `${PAGES[slug].title} on RUNE`;
  return {
    html: pageHTML(slug),
    after: () => {
      const heading = sectionId && document.getElementById(`doc-${sectionId}`)?.querySelector("h2");
      if (!heading) return;
      heading.scrollIntoView({ block: "start" });
      heading.focus({ preventScroll: true });
    }
  };
}

// What a signed-out visitor sees: a public page if the link is to one, or the way in.
async function signedOut() {
  visitor = true;
  const { section, arg } = currentRoute();
  const isPublic = PUBLIC_PAGES.has(section);
  if (!isPublic && !bootFailed) return showAuth();
  const result = isPublic ? await docPage(section, arg).catch(console.error) : null;
  if (!visitor) return; // signed in while it loaded
  ["#app", "#auth-screen"].forEach((sel) => $(sel).classList.add("hidden"));
  $("#boot").classList.toggle("hidden", !!result);
  $("#public").classList.toggle("hidden", !result);
  if (!result) return;
  $("#public-content").innerHTML = result.html;
  if (!arg) window.scrollTo(0, 0);
  result.after();
}

// The same footer everywhere; the app links are left out where they wouldn't work.
function footerHTML(inApp) {
  const links = (title, items) => `<nav aria-label="${title}"><h2>${title}</h2>${items.map(([path, label]) => `<a href="#/${path}">${label}</a>`).join("")}</nav>`;
  return `<div class="footer-in">
    <div class="footer-brand"><a href="#/" class="wordmark-link" aria-label="RUNE home"><svg class="wordmark" aria-hidden="true"><use href="#wordmark"/></svg></a><p>An independent place to post, read and wander.</p></div>
    ${links("Platform", [["about", "About RUNE"], ["updates", "Updates"], ...(inApp ? [["explore", "Explore"], ["channels", "Channels"], ["communities", "Communities"]] : []), ["help", "Help and support"]])}
    ${links("Legal", [["terms", "Terms of Service"], ["privacy", "Privacy Policy"], ["guidelines", "Community Guidelines"], ["cookies", "Cookie Policy"], ["copyright", "Copyright Policy"]])}
    ${links("Organization", [["shards", "About SHaRDS"], ["contact", "Contact"]])}
    <p class="footer-base"><span>© ${new Date().getFullYear()} RUNE</span><a href="#/shards">RUNE is a product of SHaRDS.</a></p>
  </div>`;
}
$$("[data-footer]").forEach((el) => (el.innerHTML = footerHTML(el.dataset.footer === "app")));

const scrollMemory = new Map(); // hash -> scroll position, so Back returns to the same spot
let movingForward = false;
history.scrollRestoration = "manual"; // pages load after navigation, so the browser's own guess comes too early
function leavingPage() {
  scrollMemory.set(location.hash, window.scrollY);
  movingForward = true;
}

function go(path) {
  const target = "#" + path;
  if (location.hash === target || (path === "/" && !location.hash)) {
    closeOverlays();
    renderPage();
    window.scrollTo(0, 0);
  } else {
    leavingPage();
    location.hash = target;
  }
}

document.addEventListener("click", (e) => {
  const a = e.target.closest?.('a[href^="#/"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (a.getAttribute("href") === location.hash) return closeOverlays();
  leavingPage();
}, true);

window.addEventListener("hashchange", () => {
  if (!me) return visitor && !creatingAccount ? signedOut() : undefined;
  const restoreTo = movingForward ? 0 : scrollMemory.get(location.hash) || 0;
  movingForward = false;
  profileTab = "posts";
  closeOverlays();
  renderPage(restoreTo);
  if (!restoreTo) window.scrollTo(0, 0);
});

// The mobile menu is the same sidebar, slid in.
// While it's open, everything behind it is inert, so Tab and a screen reader
// stay in the menu; closing it puts focus back on the menu button.
function setMenu(open, refocus = false) {
  const app = $("#app");
  const was = app.classList.contains("menu-open");
  app.classList.toggle("menu-open", open);
  $("#menu-button").setAttribute("aria-expanded", String(open));
  [...app.children].forEach((el) => { if (el.id !== "sidebar" && el.id !== "scrim") el.inert = open; });
  if (open) $("#sidebar .nav-item").focus();
  else if (was && refocus) $("#menu-button").focus({ preventScroll: true });
}
matchMedia("(min-width: 761px)").addEventListener("change", (e) => e.matches && setMenu(false));
function closeOverlays() {
  setMenu(false);
  $$("dialog[open]").forEach((d) => !d.querySelector(".busy") && d.close());
}
$("#menu-button").addEventListener("click", () => setMenu(true));
$("#scrim").addEventListener("click", () => setMenu(false, true));
$("#skip-link").addEventListener("click", (e) => { e.preventDefault(); $("#page-content").focus(); });
$("#theme-toggle").addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));

function updateMeBits() {
  $("#side-name").textContent = me.displayName;
  $("#side-handle").textContent = "@" + me.username;
  $("#side-avatar").innerHTML = avatar(me);
  $("#menu-button").innerHTML = avatar(me);
}

function showApp() {
  $("#boot").classList.add("hidden");
  $("#auth-screen").classList.add("hidden");
  $("#public").classList.add("hidden");
  $("#app").classList.remove("hidden");
  $("#nav-moderation").hidden = !isModerator;
  $$("[data-needs-media]").forEach((el) => (el.hidden = !mediaBase)); // no Clips link until there can be clips
  updateMeBits();
  showAccountNotice();
  renderPage();
}

// A bar for the two things that stop someone taking part.
function showAccountNotice() {
  const el = $("#account-notice");
  el.hidden = !suspension && isVerified();
  if (el.hidden) return;
  el.innerHTML = suspension
    ? `<p><strong>Your account is suspended${suspension.until ? ` until ${toDate(suspension.until).toLocaleDateString(undefined, { day: "numeric", month: "long" })}` : ""}.</strong> You can still read.</p><a class="text-button" href="#/settings">See why</a>`
    : `<p><strong>Confirm your email to join in.</strong> The link went to ${escapeHTML(me.email)}.</p><span><button class="text-button" data-verify="check">I've done it</button><button class="text-button" data-verify="send">Send another</button></span>`;
}

// Firebase only notices a confirmed email when asked, and the rules only when the sign-in token is renewed.
async function checkVerified(quiet) {
  const user = fb.auth.currentUser;
  if (!user || user.emailVerified) return;
  try {
    await user.reload();
    if (!user.emailVerified) return quiet ? undefined : toast("Not confirmed yet. Open the link in the email, then try again.");
    await user.getIdToken(true);
    showAccountNotice();
    if (currentRoute().section === "settings") renderPage();
    toast("Confirmed. You're in.");
  } catch (e) {
    if (!quiet) fail(e, "Couldn't check just now. Try again.");
  }
}
async function sendVerification() {
  try {
    await fb.sendEmailVerification(fb.auth.currentUser);
    toast(`Sent to ${me.email}`);
  } catch (e) {
    fail(e.code === "auth/too-many-requests" ? new Notice("One was sent a moment ago. Check your spam folder too.") : e, "The email didn't send. Try again in a minute.");
  }
}
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && me && checkVerified(true));

function renderSideChannels() {
  const mine = channels.filter((c) => joined.has(c.id));
  const { section, arg } = currentRoute();
  $("#side-channels").innerHTML = mine.length
    ? `<h2>Your channels</h2>${mine.map((c) => {
        const here = section === "c" && arg === c.id;
        return `<a class="side-channel${here ? " active" : ""}" href="#/c/${c.id}" title="${escapeHTML(c.name)}"${here ? ' aria-current="page"' : ""}>${channelTile(c)}<span class="nav-text">${escapeHTML(c.name)}</span></a>`;
      }).join("")}`
    : "";
  if (hall) $("#side-channels").insertAdjacentHTML("beforeend", hall.sideHTML());
}

/* ─── Right rail (wide screens only) ──────────────────────────────────── */
const railQuery = matchMedia("(min-width: 1200px)");
const RAIL_SECTIONS = ["home", "c", "u", "p", "t", "saved", "notifications", "settings", "friends"];
let suggestedPeople = null; // newest members, fetched once per session
let pendingSearch = "";     // a search typed in the rail, picked up by Explore

async function renderRail(section) {
  const show = RAIL_SECTIONS.includes(section);
  $("#layout").classList.toggle("has-rail", show);
  if (!show || !railQuery.matches) return;
  if (!suggestedPeople) {
    const { collection, query, orderBy, limit, getDocs, db } = fb;
    try {
      const snap = await getDocs(query(collection(db, "users"), orderBy("createdAt", "desc"), limit(20)));
      if (!me) return;
      suggestedPeople = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      suggestedPeople.forEach((p) => p.id !== me.id && profiles.set(p.id, p));
    } catch (e) {
      return console.error(e);
    }
  }
  const people = suggestedPeople.filter((p) => p.id !== me.id && !following.has(p.id) && !isHidden(p.id)).slice(0, 4);
  const chans = channels.filter((c) => !joined.has(c.id)).sort((a, b) => b.members - a.members).slice(0, 4);
  $("#rail").innerHTML = `<form class="search-field" id="rail-search" role="search">${icon("search")}<input type="search" placeholder="Look for something" aria-label="Search people, channels and posts"></form>
    ${people.length ? `<section><h2>Just arrived</h2>${people.map((p) => personRow(p)).join("")}</section>` : ""}
    ${chans.length ? `<section><h2>Channels you haven't joined</h2>${chans.map((c) => channelRow(c, "div", false)).join("")}</section>` : ""}`;
}
railQuery.addEventListener("change", () => me && renderRail(currentRoute().section));

const NAV_PATHS = { home: "/", explore: "/explore", live: "/live", clips: "/clips", channels: "/channels", communities: "/communities", dms: "/dms", friends: "/friends", saved: "/saved", mine: "/mine", notifications: "/notifications", settings: "/settings", moderation: "/moderation" };

$$("#app [data-page]").forEach((btn) =>
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    const pageName = btn.dataset.page;
    go(pageName === "profile" ? `/u/${me.username}` : NAV_PATHS[pageName] || "/");
  })
);

const pageHead = (title, desc, action = "") =>
  `<div class="page-heading"><div><h1>${title}</h1>${desc ? `<p>${desc}</p>` : ""}</div>${action}</div>`;
const empty = (title, desc, markId = "", actions = "") =>
  `<div class="empty-state">${markId ? mark(markId) : ""}<h2>${title}</h2>${desc ? `<p>${desc}</p>` : ""}${actions ? `<div class="empty-actions">${actions}</div>` : ""}</div>`;
const loading = () => `<p class="loading">Fetching…</p>`;

// Placeholders shaped like the page that's on its way.
const bone = (cls) => `<span class="bone ${cls}"></span>`;
function skeleton(section, arg) {
  let shape;
  if (section === "explore") shape = `${bone("b-title")}${bone("b-field")}<div class="wall">${bone("b-tile big")}${bone("b-tile").repeat(7)}</div>`;
  else if (section === "clips" && !arg) shape = `${bone("b-title")}<div class="clip-grid">${bone("b-clip").repeat(6)}</div>`;
  else shape = `${section === "u" || section === "c" ? bone("b-banner") : ""}${`<div class="bone-post">${bone("b-round")}<div>${bone("b-line w30")}${bone("b-line w90")}${bone("b-line w60")}</div></div>`.repeat(5)}`;
  return `<div class="skeleton" role="status" aria-label="Loading">${shape}</div>`;
}

let shownRoute = null;
const renderLost = async () => empty("Nothing lives here", "The address might be wrong, or the page has moved.", "photography", `<a class="outline-button" href="#/">Back to Home</a>`);

async function renderPage(restoreTo = 0) {
  const token = ++renderToken;
  stopListeners();
  dropChatFiles();
  const { section, arg, sub } = currentRoute();
  const ownProfile = section === "u" && arg === me.username;
  const navKey = section === "c" ? "channels" : section === "u" ? (ownProfile ? "profile" : "") : section === "p" ? "" : section === "join" ? "communities" : section;
  $$(".nav-item[data-page], .tab-item[data-page], .sidebar-bottom [data-page]").forEach((b) => {
    const on = b.dataset.page === navKey;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
  renderSideChannels();
  renderRail(section);
  const titles = { home: "Home", explore: "Explore", live: "Live", clips: "Clips", channels: "Channels", c: "Channels", communities: "Communities", join: "An invitation", dms: "Messages", friends: "Friends", saved: "Saved", mine: "Mine", notifications: "Notifications", u: "Profile", p: "Post", settings: "Settings", moderation: "Moderation" };
  const channelName = section === "c" && channels.find((c) => c.id === arg)?.name;
  if (!PUBLIC_PAGES.has(section)) document.title = `${section === "u" && arg ? "@" + arg : section === "t" && arg ? "#" + arg : channelName || titles[section] || "Nothing here"} on RUNE`; // docPage names its own
  $("#layout").classList.toggle("thread", !!(section === "dms" ? arg : section === "communities" && sub));
  $("#layout").dataset.section = PUBLIC_PAGES.has(section) ? "doc" : section;
  $("#layout").classList.toggle("wide", section === "dms" || (section === "communities" && !!arg) || (section === "clips" && !!arg && !!mediaBase));

  // Show a loading line only if the page takes a moment.
  const slow = setTimeout(() => { if (token === renderToken) $("#page-content").innerHTML = skeleton(section, arg); }, 180);
  const pages = {
    home: renderHome, explore: renderExplore, channels: renderChannels, c: () => renderChannel(arg),
    u: () => (["followers", "following", "friends"].includes(sub) ? renderPeople(arg, sub) : renderProfile(arg)), friends: () => renderFriends(arg), t: () => renderTag(arg), saved: renderSaved, p: () => renderPost(arg), live: renderLive, clips: () => renderClips(arg),
    communities: () => hall.renderCommunities(arg, sub), join: () => hall.renderJoin(arg),
    dms: () => renderDMs(arg), notifications: renderNotifications, mine: async () => (mineGame ||= await import("./mine.js")).renderMine(), settings: renderSettings, moderation: () => renderModeration(arg)
  };
  // A page returns its HTML, or { html, after } when it needs to run code once shown.
  let result;
  try {
    result = await (PUBLIC_PAGES.has(section) ? docPage(section, arg) : (Object.hasOwn(pages, section) ? pages[section] : renderLost)());
  } catch (e) {
    console.error(e);
    result = empty("This page didn't load", isNetworkError(e) ? OFFLINE_MSG : "Reload to have another go.");
  }
  clearTimeout(slow);
  if (token !== renderToken) return; // a newer render started while this one was loading
  const { html, after } = typeof result === "string" ? { html: result } : result;
  const content = $("#page-content");
  content.innerHTML = html;
  // Screen readers find their way by headings, so every page has a main one.
  if (!$("h1", content)) content.insertAdjacentHTML("afterbegin", `<h1 class="visually-hidden">${escapeHTML(document.title.replace(/ on RUNE$/, ""))}</h1>`);
  // A short fade when the page changes, but not when the same one refreshes.
  if (shownRoute !== location.hash) {
    shownRoute = location.hash;
    content.classList.remove("arriving");
    void content.offsetWidth; // restarts the animation
    content.classList.add("arriving");
  }
  if (restoreTo) window.scrollTo(0, restoreTo);
  if (after) after(token);
}

/* ─── Posts ───────────────────────────────────────────────────────────── */
// Post queries only ask for public posts, unless they're for one person whose
// private posts I can see (mine, or someone I follow). The rules refuse a
// query that could return a post I can't see, so this isn't optional.
const publicOnly = () => fb.where("private", "==", false);
const seesAllOf = (uid) => uid === me.id || following.has(uid) || isModerator;
function byAuthor(uid, ...more) {
  const filters = [fb.where("authorId", "==", uid), ...more];
  filters.open = seesAllOf(uid);
  return filters;
}
async function queryPosts(filters = [], max = FEED_LIMIT, after = null) {
  const { collection, query, orderBy, startAfter, limit, getDocs, db } = fb;
  const snap = await getDocs(query(collection(db, "posts"), ...filters, ...(filters.open ? [] : [publicOnly()]), orderBy("createdAt", "desc"), ...(after ? [startAfter(after)] : []), limit(max)));
  return safeDocs(snap).map((d) => ({ id: d.id, ...d.data(), created: toDate(d.data().createdAt) }));
}

// Posts by id, in the order asked for. Any that have been deleted, or that are
// private to people I don't follow, are left out.
async function postsById(ids) {
  const { doc, getDoc, db } = fb;
  const found = await Promise.all(ids.filter((id) => SAFE_ID.test(id)).map((id) => getDoc(doc(db, "posts", id)).then(
    (d) => (d.exists() ? { id: d.id, ...d.data(), created: toDate(d.data().createdAt) } : null),
    (e) => { if (e.code !== "permission-denied") console.error(e); return null; })));
  return found.filter(Boolean);
}

// Adds "liked by me" and loads the posts they quote, and author profiles (for current names and pictures).
async function decoratePosts(posts) {
  const { collection, query, where, getDocs, documentId, db } = fb;
  const liked = new Set();
  for (let i = 0; i < posts.length; i += 30) {
    const ids = posts.slice(i, i + 30).map((p) => `${p.id}_${me.id}`);
    const likes = await getDocs(query(collection(db, "likes"), where(documentId(), "in", ids)));
    likes.forEach((l) => liked.add(l.data().postId));
  }
  const quotes = [...new Set(posts.map((p) => p.quoteId).filter((id) => id && !quoted.has(id)))];
  if (quotes.length) {
    quotes.forEach((id) => quoted.set(id, null));
    (await postsById(quotes)).forEach((q) => quoted.set(q.id, q));
  }
  // Which polls I've voted in (votes are private, so only my own can be read).
  const polls = posts.filter((p) => p.kind === "poll").map((p) => p.id);
  const votes = new Map();
  for (let i = 0; i < polls.length; i += 30) {
    const snap = await getDocs(query(collection(db, "votes"), where("uid", "==", me.id), where("postId", "in", polls.slice(i, i + 30))));
    snap.forEach((v) => votes.set(v.data().postId, v.data().choice));
  }
  await loadProfiles(posts.flatMap((p) => [p.authorId, quoted.get(p.quoteId)?.authorId]));
  return posts.map((p) => ({ ...p, liked: liked.has(p.id), myVote: votes.get(p.id) || "" }));
}

// Runs one or more post queries, merges them newest first, returns null on failure.
// Leaves out people I've blocked or muted, unless everyone is set (their own profile).
// If there may be more, the list has an older() that fetches the next stretch.
async function fetchPosts(filterSets = [[]], max = FEED_LIMIT, { everyone = false, after = null } = {}) {
  try {
    const results = await Promise.all(filterSets.map((f) => queryPosts(f, max, after)));
    const byId = new Map();
    results.flat().forEach((p) => byId.set(p.id, p));
    const all = [...byId.values()].sort((a, b) => b.created - a.created).slice(0, max);
    const posts = await decoratePosts(all.filter((p) => everyone || !isHidden(p.authorId)));
    posts.older = all.length === max ? () => fetchPosts(filterSets, max, { everyone, after: all.at(-1).createdAt }) : null;
    return posts;
  } catch (e) {
    fail(e, "The posts didn't load. Try again.");
    return null;
  }
}

function authorOf(p) {
  return profiles.get(p.authorId) || { id: p.authorId, displayName: p.authorName, username: p.authorUsername };
}

// A media item ready to show, or null if its URL isn't one of ours.
function readMedia(m) {
  if (m?.type === "file") {
    const match = typeof m.url === "string" && FILE_URL_RE.exec(m.url);
    return match && match[1] === m.id && FILES.includes(match[2]) ? { ...m, ending: match[2] } : null;
  }
  const match = typeof m?.url === "string" && MEDIA_URL_RE.exec(m.url);
  return match && match[2] === m.type && match[4] === m.id ? { ...m, root: match[1], path: match[3] } : null;
}
const validMedia = (p) => (Array.isArray(p.media) ? p.media.map(readMedia).filter(Boolean) : []);
const photoSrc = (m, version) => `${m.root}${version}/${m.path}`;
const posterSrc = (m) => `${m.root}${POSTER}/${m.path}.jpg`;
const dims = (m) => (Number.isInteger(m.w) && Number.isInteger(m.h) && m.w > 0 && m.h > 0 ? `width="${m.w}" height="${m.h}"` : "");

// What to call a post or message that has no words of its own.
function wordless(p) {
  const media = p.media || [];
  if (media.some((m) => m.type === "file")) return media.length === 1 ? media[0].name : plural(media.length, "file");
  return p.kind === "clip" || media[0]?.type === "video" ? "A clip" : media.length === 1 ? "A photo" : "Photos";
}
const fileSize = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

// Everything attached to a post or a message (p needs an id and media).
function mediaHTML(p) {
  const media = validMedia(p);
  // Some of it may be in a form this version of RUNE doesn't recognise.
  if (!media.length) return Array.isArray(p.media) && p.media.length ? `<p class="media-missing">Something is attached here that won't open.</p>` : "";
  const photos = media.filter((m) => m.type === "image"), clips = media.filter((m) => m.type === "video"), files = media.filter((m) => m.type === "file");
  if (photos.length) shownMedia.set(p.id, photos);
  return `${photos.length ? `<div class="post-media photos n${photos.length}">${photos
    .map((m, i) => `<a href="${escapeHTML(m.url)}" target="_blank" rel="noopener" data-photo="${p.id}/${i}" aria-label="Open photo ${i + 1} of ${photos.length}${m.alt ? ": " + escapeHTML(m.alt) : ""}"><img src="${escapeHTML(photoSrc(m, photos.length === 1 ? PHOTO_LARGE : PHOTO_SMALL))}" ${dims(m)} alt="${escapeHTML(m.alt || "")}" loading="lazy" decoding="async"></a>`)
    .join("")}</div>` : ""}${clips
    // No autoplay and no loop: clips play when you press play, and stop at the end.
    .map((m) => `<div class="post-media clip${m.h > m.w ? " portrait" : ""}"><video src="${escapeHTML(m.url)}" poster="${escapeHTML(posterSrc(m))}" ${dims(m)} controls playsinline preload="none"></video></div>`)
    .join("")}${files.length ? `<div class="files">${files.map(fileHTML).join("")}</div>` : ""}`;
}
function fileHTML(m) {
  const name = escapeHTML(m.name || `file.${m.ending}`);
  return `<div class="file${SOUNDS.includes(m.ending) ? " sound" : ""}"><a class="file-link" href="${escapeHTML(m.url)}" target="_blank" rel="noopener" data-save-file="${name}" title="Download ${name}">
    <span class="file-kind" aria-hidden="true">${icon("file")}<b>${m.ending}</b></span><span class="file-text"><strong>${name}</strong><small>${fileSize(m.bytes)}</small></span></a>${SOUNDS.includes(m.ending) ? `<audio src="${escapeHTML(m.url)}" controls preload="none" aria-label="${name}"></audio>` : ""}</div>`;
}
// Files are stored under a random name. Fetching one first lets it be saved under its own.
async function saveFile(link) {
  try {
    const res = await fetch(link.href);
    if (!res.ok) throw new Notice("That file can't be downloaded right now.");
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = link.dataset.saveFile;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    if (e instanceof Notice) return fail(e);
    open(link.href, "_blank", "noopener"); // it still opens, only without its name
  }
}

// A long post whose first line is short is shown with that line as its title.
function splitTitle(body) {
  const m = body.match(/^\s*([^\n]{3,100})\n+([\s\S]+)$/);
  return m ? { title: m[1].trim(), text: m[2].trim() } : { title: "", text: body };
}
const readingTime = (text) => `${Math.max(1, Math.round(text.trim().split(/\s+/).length / 220))} min read`;

// Like and comment buttons show a number, or just the icon at zero.
function setCount(btn, n, word) {
  const count = Math.max(0, n);
  btn.dataset.count = count;
  btn.querySelector("span").textContent = count || "";
  btn.setAttribute("aria-label", word === "reply" ? plural(count, word, "replies") : plural(count, word));
}

// The post inside a post. Plain text, because the whole thing is a link.
function quoteHTML(id, link = true) {
  if (!id) return "";
  const q = quoted.get(id);
  if (!q) return `<p class="quote gone">The post quoted here is gone.</p>`;
  if (isHidden(q.authorId)) return `<p class="quote gone">This quotes someone you've hidden.</p>`;
  const a = authorOf(q);
  const c = channels.find((x) => x.id === q.channelId);
  const words = q.body || wordless(q);
  const tag = link ? "a" : "div";
  return `<${tag} class="quote${c ? ` dye-${c.dye}` : ""}"${link ? ` href="#/p/${q.id}"` : ""}>
    <span class="quote-who">${avatar(a, "sm")}<strong>${escapeHTML(a.displayName)}</strong> <span>@${escapeHTML(a.username)}</span></span>
    <span class="quote-words">${escapeHTML(words.length > 280 ? words.slice(0, 280) + "…" : words)}</span></${tag}>`;
}

const saveLabel = (on) => (on ? "Remove from saved" : "Save");

// A poll: buttons until you've voted, then how it stands. Its author sees the counts from the start.
function pollHTML(p) {
  if (p.kind !== "poll" || !Array.isArray(p.poll?.options)) return "";
  const options = p.poll.options.slice(0, POLL_KEYS.length);
  const counts = options.map((_, i) => Math.max(0, Number(p.poll.counts?.[POLL_KEYS[i]]) || 0));
  const total = counts.reduce((a, b) => a + b, 0);
  const results = !!p.myVote || p.authorId === me.id;
  return `<div class="poll${results ? " results" : ""}" role="group" aria-label="Poll">${options.map((o, i) => {
    const k = POLL_KEYS[i], pct = total ? Math.round((counts[i] / total) * 100) : 0;
    return results
      ? `<div class="poll-row${p.myVote === k ? " mine" : ""}"><span class="poll-bar" style="width:${pct}%"></span><span class="poll-label">${escapeHTML(String(o))}</span><span class="poll-pct">${pct}%</span></div>`
      : `<button class="poll-option" data-vote="${p.id}/${k}">${escapeHTML(String(o))}</button>`;
  }).join("")}<p class="poll-total">${plural(total, "vote")}${p.myVote ? ", including yours" : ""}</p></div>`;
}

// Who can reply to a post, as far as this browser can tell. The rules decide.
const replySetting = (p) => (Object.hasOwn(REPLY_SETTINGS, p.replies || "all") ? p.replies || "all" : "all");
function mayReply(p) {
  const who = replySetting(p);
  return who === "all" || p.authorId === me.id || who === "following" || (who === "friends" && friends.has(p.authorId));
}
function replyLimitText(p) {
  const who = replySetting(p);
  if (who === "all") return "";
  const name = authorOf(p).username, self = p.authorId === me.id;
  return { following: self ? "Only people you follow can reply." : `Only people @${name} follows can reply.`,
    friends: self ? "Only your friends can reply." : `Only @${name}'s friends can reply.`,
    none: self ? "Only you can reply." : "Replies are turned off." }[who];
}
const replyLimitNote = (p) => (replySetting(p) === "all" ? "" : `<p class="reply-limit">${icon("reply")}${escapeHTML(replyLimitText(p))}</p>`);
// full: show the whole text (a post's own page). media: false when the page shows the clip itself.
// The strip at the left is the channel: its colour, with its mark cut into it.
function postHTML(p, { full = false, media = true } = {}) {
  postCache.set(p.id, p);
  const long = p.body.length > LONG_POST;
  const channel = channels.find((c) => c.id === p.channelId);
  const a = authorOf(p);
  const profileLink = `#/u/${encodeURIComponent(a.username)}`;
  const { title, text } = long ? splitTitle(p.body) : { title: "", text: p.body };
  const isSaved = saved.has(p.id);
  return `<article class="post${channel ? ` dye-${channel.dye}` : ""}${long ? " post-long" : ""}${full ? " post-full" : ""}" data-post="${p.id}" data-author="${escapeHTML(p.authorId)}" tabindex="-1" aria-label="Post by ${escapeHTML(a.displayName)}">
    ${channel ? `<a class="stave" href="#/c/${channel.id}" tabindex="-1" aria-hidden="true" title="${escapeHTML(channel.name)}">${mark(channel.id)}</a>` : `<span class="stave"></span>`}
    <a href="${profileLink}" class="avatar-link" tabindex="-1" aria-hidden="true">${avatar(a)}</a>
    <div class="post-main">
      ${p.isPinned ? `<p class="post-note">${icon("pin")}Pinned</p>` : ""}
      <header class="post-meta">
        <a href="${profileLink}" class="author-link"><strong>${escapeHTML(a.displayName)}</strong> <span>@${escapeHTML(a.username)}</span></a>
        <a class="post-time" href="#/p/${p.id}"><time datetime="${p.created.toISOString()}" title="${p.created.toLocaleString()}">${timeAgo(p.created)}</time>${p.editedAt ? `<span class="edited" title="Edited ${toDate(p.editedAt).toLocaleString()}">edited</span>` : ""}</a>
        ${channel ? `<a class="channel-link" href="#/c/${channel.id}">${escapeHTML(channel.name)}</a>` : ""}
      </header>
      ${title ? `<h2 class="post-title"><a href="#/p/${p.id}">${escapeHTML(title)}</a></h2>` : ""}
      ${long ? `<p class="post-length">${readingTime(p.body)}</p>` : ""}
      ${text ? `<div class="post-content${long && !full ? " clamped" : ""}">${richText(text)}</div>` : ""}
      ${long && !full ? `<button class="text-button read-more" data-expand="${p.id}">Read the rest</button>` : ""}
      ${media ? mediaHTML(p) : ""}
      ${pollHTML(p)}
      ${quoteHTML(p.quoteId)}
      <div class="post-actions">
        <button class="post-action like${p.liked ? " liked" : ""}" data-like="${p.id}" data-count="${p.likeCount}" aria-pressed="${p.liked}" aria-label="${plural(p.likeCount, "like")}" title="Like">${icon("heart")}<span>${p.likeCount || ""}</span></button>
        <button class="post-action" data-comment-toggle="${p.id}" data-count="${p.commentCount}" aria-expanded="false" aria-label="${plural(p.commentCount, "reply", "replies")}" title="Replies">${icon("reply")}<span>${p.commentCount || ""}</span></button>
        ${p.private ? `<span class="post-action private-mark" title="Only ${p.authorId === me.id ? "your" : "their"} followers can see this">${icon("lock")}<span class="visually-hidden">Followers only</span></span>` : `<button class="post-action" data-quote="${p.id}" aria-label="Quote this post" title="Quote">${icon("quote")}</button>`}
        <button class="post-action save${isSaved ? " saved" : ""}" data-save="${p.id}" aria-pressed="${isSaved}" aria-label="${saveLabel(isSaved)}" title="${saveLabel(isSaved)}">${icon("saved")}</button>
        <button class="post-action more" data-menu="post/${p.id}" aria-haspopup="menu" aria-label="More for this post" title="More">${icon("more")}</button>
      </div>
      <div class="comment-area hidden" id="comments-${p.id}">
        <div class="comment-list"></div>
        ${replyLimitNote(p)}
        ${mayReply(p) ? `<form class="comment-form" data-comment="${p.id}">
          ${avatar(me, "sm")}
          <input placeholder="Say something back" maxlength="1000" required aria-label="Write a reply">
          <button class="subtle-button" type="submit">Reply</button>
        </form>` : ""}
      </div>
    </div>
  </article>`;
}

// Draws a post again where it stands, after its words have changed.
function redrawPost(id) {
  $$(`article[data-post="${id}"]`).forEach((el) => {
    const open = !el.querySelector(".comment-area").classList.contains("hidden");
    el.outerHTML = postHTML(postCache.get(id), { full: el.classList.contains("post-full"), media: !el.closest(".clip-side") });
    if (open) openComments(id);
  });
}

function postList(posts, emptyTitle, emptyDesc) {
  if (posts === null) return empty("The posts didn't load", "Check your connection, then reload.");
  if (!posts.length && !posts.older) return empty(emptyTitle, emptyDesc, "general");
  return `<div class="post-list">${posts.map((p) => postHTML(p)).join("")}</div>${feedEnd(posts)}`;
}
// Feeds end. Until then there's a button, so going further is always a choice.
function feedEnd(posts) {
  if (!posts.older) return `<p class="feed-end">That's the bottom. You've seen it all.</p>`;
  return `<div class="feed-end"><button class="outline-button" data-older="${olderPages.push(posts.older) - 1}">Older posts</button></div>`;
}
async function showOlder(btn) {
  btn.disabled = true;
  btn.textContent = "Fetching…";
  const posts = await olderPages[btn.dataset.older]();
  if (!btn.isConnected) return; // moved on to another page
  if (!posts) {
    btn.disabled = false;
    btn.textContent = "Older posts";
    return;
  }
  const end = btn.closest(".feed-end");
  const list = end.previousElementSibling;
  const count = list.children.length;
  list.insertAdjacentHTML("beforeend", posts.map((p) => postHTML(p)).join(""));
  end.outerHTML = feedEnd(posts);
  list.children[count]?.focus({ preventScroll: true });
}

/* ─── Composer (one dialog, opened from anywhere) ─────────────────────── */
// The button at the top of a feed that invites a post.
const composePrompt = (text, channelId = "") =>
  `<button class="compose-prompt" data-compose="${escapeHTML(channelId)}"><span class="stave">${icon("pen")}</span>${avatar(me)}<span>${text}</span></button>`;

function discardDraft() {
  pendingMedia.forEach((m) => URL.revokeObjectURL(m.url));
  pendingMedia = [];
  pendingQuote = "";
  const dialog = $("#compose-dialog");
  if (dialog.open) dialog.close();
  dialog.innerHTML = "";
}

// The words of an unfinished post are kept in this browser, so a reload doesn't
// lose them. Photos aren't. Publishing or logging out clears it.
const DRAFT_KEY = "rune-draft";
function keepDraft() {
  const body = $("#post-text")?.value ?? "";
  try {
    if (body.trim()) localStorage.setItem(DRAFT_KEY, JSON.stringify({ uid: me.id, body, channelId: $("#post-channel").value }));
    else localStorage.removeItem(DRAFT_KEY);
  } catch { /* private window */ }
}
function keptDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT_KEY));
    return d?.uid === me.id && typeof d.body === "string" ? d : null;
  } catch { return null; }
}
function forgetDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* private window */ }
}

function openComposer({ channelId = "", clipsOnly = false, quoteId = "" } = {}) {
  const dialog = $("#compose-dialog");
  const current = $("#composer");
  // Closing the dialog keeps an unfinished post; opening it again brings it back.
  const draft = current && ($("#post-text").value.trim() || pendingMedia.length);
  if (!draft || clipsOnly !== "clipsOnly" in current.dataset) {
    const kept = clipsOnly ? null : keptDraft();
    discardDraft();
    dialog.innerHTML = composerHTML({ channelId: channelId || kept?.channelId || "", clipsOnly });
    if (kept) $("#post-text").value = kept.body;
  }
  if (quoteId) {
    quoted.set(quoteId, postCache.get(quoteId));
    pendingQuote = quoteId;
  }
  renderComposerQuote();
  setMenu(false);
  if (!dialog.open) dialog.showModal();
  const text = $("#post-text");
  text.focus();
  text.setSelectionRange(text.value.length, text.value.length);
  text.dispatchEvent(new Event("input", { bubbles: true })); // sizes the box to a draft
}

function renderComposerQuote() {
  const box = $("#composer-quote");
  box.hidden = !pendingQuote;
  box.innerHTML = pendingQuote ? `${quoteHTML(pendingQuote, false)}<button type="button" class="media-remove" data-remove-quote aria-label="Remove the quoted post" title="Remove">${icon("close")}</button>` : "";
}

const ATTACHABLE = [...PHOTO_TYPES, ...CLIP_TYPES, ...FILES.map((x) => "." + x)];
function composerHTML({ channelId, clipsOnly }) {
  const accept = (clipsOnly ? CLIP_TYPES : ATTACHABLE).join(",");
  // The attach button only exists when a media server is configured.
  const attach = mediaBase && mediaStatus?.uploads === "paused"
    ? `<span class="composer-hint">Uploads are on hold for now. Words still work.</span>`
    : mediaBase
    ? `<label class="attach-button">${icon(clipsOnly ? "clips" : "attach")}<span>${clipsOnly ? "Choose a video" : "Photo, video or file"}</span>
        <input type="file" id="media-input" class="visually-hidden" accept="${accept}" ${clipsOnly ? "" : "multiple"}></label>`
    : "";
  const selected = channelId || "general";
  return `<form class="composer" id="composer"${clipsOnly ? " data-clips-only" : ""}>
    <header class="composer-head">
      <h2 id="compose-title">${clipsOnly ? "New clip" : "New post"}</h2>
      <button type="button" class="icon-button" data-close-dialog aria-label="Close" title="Close">${icon("close")}</button>
    </header>
    <div class="composer-body">
      <div class="composer-picks">
        <label class="channel-pick">Post in <select id="post-channel">${channels
          .map((c) => `<option value="${escapeHTML(c.id)}" ${c.id === selected ? "selected" : ""}>${escapeHTML(c.name)}</option>`)
          .join("")}</select></label>
        <label class="channel-pick">Replies from <select id="post-replies">${Object.entries(REPLY_SETTINGS).map(([v, label]) => `<option value="${v}">${label}</option>`).join("")}</select></label>
      </div>
      <textarea id="post-text" placeholder="${clipsOnly ? "Anything to say about it? (optional)" : "Put something into words"}" maxlength="5000" rows="4" aria-label="Write a post"></textarea>
      <div class="composer-media" id="composer-media" hidden></div>
      <fieldset class="composer-poll" id="composer-poll" hidden><legend>Poll <span class="muted">(the words above are the question)</span></legend>
        ${POLL_KEYS.map((k, i) => `<input class="poll-input" data-poll-choice="${k}" maxlength="80" placeholder="Choice ${i + 1}${i > 1 ? " (optional)" : ""}" aria-label="Choice ${i + 1}">`).join("")}
      </fieldset>
      <div class="composer-quote" id="composer-quote" hidden></div>
      <p class="composer-error" id="composer-error" role="alert"></p>
    </div>
    <footer class="composer-footer">
      ${attach}
      ${clipsOnly ? "" : `<button type="button" class="attach-button" data-poll-toggle aria-pressed="false">${icon("poll")}<span>Poll</span></button>`}
      <span class="composer-hint" id="char-count"></span>
      <button class="primary" type="submit" title="Ctrl + Enter">Publish</button>
    </footer>
  </form>`;
}

$("#compose-dialog").addEventListener("cancel", (e) => {
  if ($("#composer")?.classList.contains("busy")) e.preventDefault(); // still uploading
});

// Clicking outside a dialog's content closes it.
$$("dialog").forEach((d) => d.addEventListener("click", (e) => {
  if (e.target === d && !d.querySelector(".busy")) d.close();
}));

/* ─── Photo viewer ────────────────────────────────────────────────────── */
let viewing = null; // { photos, i }
function openViewer(postId, i) {
  const photos = shownMedia.get(postId);
  if (!photos?.[i]) return false;
  viewing = { photos, i };
  showPhoto();
  $("#viewer").showModal();
  return true;
}
function showPhoto(step = 0) {
  const { photos } = viewing;
  viewing.i = (viewing.i + step + photos.length) % photos.length;
  const m = photos[viewing.i];
  $("#viewer").innerHTML = `<img src="${escapeHTML(m.url)}" ${dims(m)} alt="${escapeHTML(m.alt || `Photo ${viewing.i + 1} of ${photos.length}`)}">
    <button class="icon-button viewer-close" data-close-dialog aria-label="Close" title="Close">${icon("close")}</button>
    ${photos.length > 1 ? `<button class="icon-button viewer-prev" data-photo-step="-1" aria-label="Previous photo" title="Previous">${icon("prev")}</button>
      <button class="icon-button viewer-next" data-photo-step="1" aria-label="Next photo" title="Next">${icon("next")}</button>
` : ""}
    <p class="viewer-count">${m.alt ? `<span>${escapeHTML(m.alt)}</span>` : ""}${photos.length > 1 ? `${viewing.i + 1} of ${photos.length}` : ""}</p>`;
}
$("#viewer").addEventListener("keydown", (e) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!step || viewing.photos.length < 2) return;
  showPhoto(step);
  $(`#viewer [data-photo-step="${step}"]`).focus();
});

// Clips are shown as a still until someone opens them, so browsing costs no video data.
const clipStill = (m) => `<img src="${escapeHTML(posterSrc(m))}" ${dims(m)} alt="" loading="lazy" decoding="async">`;

// A new clip's still and MP4 version are made in the background, and Cloudinary
// answers with an error until they're ready. Try again for a couple of minutes.
const RETRY_AFTER = [3, 5, 8, 12, 20, 30, 45];
document.addEventListener("error", (e) => {
  const el = e.target;
  if (!/^(IMG|VIDEO)$/.test(el.tagName) || !MEDIA_URL_RE.test((el.currentSrc || el.src).split("?")[0])) return;
  const isVideo = el.tagName === "VIDEO";
  const tries = Number(el.dataset.tries || 0);
  const note = isVideo && (el.parentElement.querySelector(".clip-wait") || el.insertAdjacentElement("afterend", Object.assign(document.createElement("p"), { className: "clip-wait" })));
  if (tries >= RETRY_AFTER.length) {
    if (note) note.textContent = "This clip won't play right now. Try again later.";
    return;
  }
  el.dataset.tries = tries + 1;
  if (note) note.textContent = "Getting this clip ready. It won't be long.";
  setTimeout(() => {
    if (!el.isConnected) return;
    const base = el.src.split("?")[0];
    el.src = `${base}?retry=${tries + 1}`; // a new address, in case the error was cached
    if (isVideo) el.play().catch(() => {});
  }, RETRY_AFTER[tries] * 1000);
}, true);
document.addEventListener("loadeddata", (e) => {
  if (e.target.tagName === "VIDEO") e.target.parentElement?.querySelector(".clip-wait")?.remove();
}, true);

/* ─── Photos and clips ────────────────────────────────────────────────── */
function composerError(msg = "") {
  const el = $("#composer-error");
  if (el) el.textContent = msg;
}

// Shrinks a photo to at most PHOTO_EDGE px and saves it again in its own
// format (JPEG if that's too big, or the browser can't write it). This also
// drops the photo's hidden metadata (camera details and GPS location).
async function resizePhoto(file) {
  if (file.size > PHOTO_INPUT_MAX) throw new Error("That photo is over 30 MB. Try a smaller one.");
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("That photo won't open. Try a JPEG or PNG.");
  }
  const scale = Math.min(1, PHOTO_EDGE / Math.max(source.width, source.height));
  const w = Math.round(source.width * scale), h = Math.round(source.height * scale);
  const draw = (background) => {
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(source, 0, 0, w, h);
    return canvas;
  };
  const save = (canvas, type) => new Promise((done) => canvas.toBlob(done, type, 0.86));
  let blob = null;
  if (file.type !== "image/jpeg" && PHOTO_TYPES.includes(file.type)) blob = await save(draw(), file.type);
  if (!blob || blob.type !== file.type || blob.size > PHOTO_MAX_BYTES) blob = await save(draw("#fff"), "image/jpeg"); // JPEG has no transparency
  source.close?.();
  if (!blob) throw new Error("That photo couldn't be prepared. Try another.");
  if (blob.size > PHOTO_MAX_BYTES) throw new Error("That photo is still too big after shrinking it. Try another.");
  return { blob, type: blob.type, kind: "image", w, h, url: URL.createObjectURL(blob) };
}

const runTime = (sec) => `${Math.floor(Math.round(sec) / 60)}:${String(Math.round(sec) % 60).padStart(2, "0")}`;

// Checks a video's length and that this browser can play it.
function readVideo(file) {
  if (!CLIP_TYPES.includes(file.type)) return Promise.reject(new Error("Clips need to be MP4, MOV or WebM."));
  if (file.size > CLIP_MAX_BYTES) return Promise.reject(new Error("That video is over 90 MB. Trim it, or export it at 1080p or lower."));
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => {
      // Some recorded WebM files don't state their length; seeking far ahead makes the browser work it out.
      if (v.duration === Infinity && !v.dataset.probed) {
        v.dataset.probed = "1";
        v.ondurationchange = () => { if (isFinite(v.duration)) { v.ondurationchange = null; v.onloadedmetadata(); } };
        v.currentTime = 1e7;
        return;
      }
      if (!v.videoWidth || !isFinite(v.duration)) {
        URL.revokeObjectURL(url);
        return reject(new Error("Browsers can't play that video. Try exporting it as MP4."));
      }
      if (v.duration > CLIP_MAX_SECONDS + 0.5) {
        URL.revokeObjectURL(url);
        return reject(new Error(`Videos can run to 1 minute 30 seconds. This one is ${runTime(v.duration)}. Trim it and try again.`));
      }
      resolve({ blob: file, type: file.type, kind: "video", w: v.videoWidth, h: v.videoHeight, url });
    };
    v.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Browsers can't play that video. Try exporting it as MP4."));
    };
    setTimeout(() => reject(new Error("That video is taking too long to open. Try exporting it as MP4.")), 15000);
    v.src = url;
  });
}

// Any file someone picks, drops or pastes, checked and ready to send.
async function readAttachment(file) {
  if (file.type.startsWith("image/")) return resizePhoto(file);
  if (file.type.startsWith("video/")) return readVideo(file);
  const ending = /\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase();
  if (!FILES.includes(ending)) throw new Error(ending ? `RUNE can't take .${ending.slice(0, 8)} files. Zipping it works.` : "RUNE can't take that kind of file.");
  if (file.size > FILE_MAX_BYTES) throw new Error("That file is over 10 MB, which is the most RUNE can hold.");
  if (!file.size) throw new Error("That file is empty.");
  const name = file.name.length > 120 ? `${file.name.slice(0, 119 - ending.length)}.${ending}` : file.name;
  return { blob: file, type: "application/octet-stream", kind: "file", ending, name, bytes: file.size, url: "" };
}
const letGo = (items) => items.forEach((m) => m.url && URL.revokeObjectURL(m.url));

// A post holds one sort of thing: up to four photos, one video, or up to four files.
async function addMedia(files) {
  composerError();
  const clipsOnly = "clipsOnly" in ($("#composer")?.dataset || {});
  const sort = (f) => (f.type.startsWith("video/") ? "video" : f.type.startsWith("image/") ? "image" : "file");
  const sorts = new Set(files.map(sort));
  try {
    if (!files.length) return;
    const [kind] = sorts;
    if ($("#composer-poll") && !$("#composer-poll").hidden) throw new Error("A poll can't have photos or files as well.");
    if (clipsOnly && kind !== "video") throw new Error("Choose a video first.");
    if (sorts.size > 1) throw new Error("A post holds photos, one video, or files. Pick one sort.");
    const keep = kind !== "video" && pendingMedia[0]?.kind === kind ? pendingMedia : [];
    const most = kind === "video" ? 1 : MAX_ATTACHED;
    if (files.length + keep.length > most) throw new Error(kind === "video" ? "One video to a post." : `${most} ${kind === "image" ? "photos" : "files"} is the most a post can hold.`);
    const added = [];
    for (const f of files) added.push(await readAttachment(f));
    if (!keep.length) letGo(pendingMedia);
    pendingMedia = [...keep, ...added];
  } catch (err) {
    composerError(err.message);
  }
  renderComposerMedia();
}

// One attached file, before it's sent. remove: the data attribute for its button.
const thumbHTML = (m, i, remove) => `${m.kind === "video" ? `<video src="${m.url}" muted playsinline preload="metadata"></video>`
  : m.kind === "file" ? `<span class="file-thumb"><span class="file-kind" aria-hidden="true">${icon("file")}<b>${m.ending}</b></span><span class="file-text"><strong>${escapeHTML(m.name)}</strong><small>${fileSize(m.bytes)}</small></span></span>`
  : `<img src="${m.url}" alt="">`}
  <button type="button" class="media-remove" data-${remove}="${i}" aria-label="Remove" title="Remove">${icon("close")}</button>`;

function renderComposerMedia() {
  const box = $("#composer-media");
  if (!box) return;
  const kind = pendingMedia[0]?.kind;
  box.hidden = !kind;
  box.className = `composer-media${kind === "video" ? " has-video" : kind === "file" ? " has-files" : ""}`;
  box.innerHTML = pendingMedia
    .map((m, i) => `<div class="media-thumb">${thumbHTML(m, i, "remove-media")}
      ${m.kind === "image" ? `<input class="alt-input" data-alt="${i}" maxlength="500" value="${escapeHTML(m.alt || "")}" placeholder="Describe it" aria-label="Describe photo ${i + 1} for people who can't see it">` : ""}
    </div>`)
    .join("");
}

/* ─── Writing a message (direct messages and communities) ─────────────── */
// The box at the bottom of a conversation. Only one is ever on the page.
const chatBox = (placeholder, data) => `<form class="dm-composer" id="chat-form" ${data}>
    <div class="chat-context" id="chat-context" hidden></div>
    <div class="chat-files" id="chat-files" hidden></div>
    <div class="chat-line">
      ${mediaBase && mediaStatus?.uploads !== "paused" ? `<label class="icon-button chat-attach" title="Attach a photo, video or file">${icon("attach")}<input type="file" id="chat-input" class="visually-hidden" accept="${ATTACHABLE.join(",")}" multiple aria-label="Attach a photo, video or file"></label>` : ""}
      <textarea id="chat-text" rows="1" maxlength="2000" placeholder="${placeholder}" aria-label="Write a message"></textarea>
      <button class="primary" type="submit" aria-label="Send" title="Send">${icon("send")}</button>
    </div>
  </form>`;
function dropChatFiles() {
  letGo(chatFiles);
  chatFiles = [];
}
function renderChatFiles() {
  const box = $("#chat-files");
  if (!box) return;
  box.hidden = !chatFiles.length;
  box.innerHTML = chatFiles.map((m, i) => `<div class="media-thumb">${thumbHTML(m, i, "remove-chat-file")}</div>`).join("");
}
async function addChatFiles(files) {
  try {
    if (files.length + chatFiles.length > MAX_ATTACHED) throw new Error(`${MAX_ATTACHED} files is the most a message can hold.`);
    for (const f of files) {
      const item = await readAttachment(f);
      if (!$("#chat-text")) return letGo([item]); // they've moved on
      chatFiles.push(item);
    }
  } catch (err) {
    toast(err.message);
  }
  renderChatFiles();
  $("#chat-text")?.focus();
}

// Sends what's in the box. commit(body, attached) does the actual write;
// attached is {} or { media, mediaIds }. Nothing is cleared unless it works.
async function sendChat(form, commit, word = "That message didn't send.") {
  const text = $("#chat-text"), btn = form.querySelector("[type=submit]");
  const body = text.value.trim();
  if (btn.disabled) return; // Enter was pressed while the last one was sending
  if (!body && !chatFiles.length) return text.focus();
  const items = [...chatFiles], uploaded = [];
  btn.disabled = true;
  form.classList.add("sending");
  try {
    checkMayAct();
    await uploadAll(items, uploaded, (percent) => { text.placeholder = `Uploading ${percent}%`; });
    await commit(body, uploaded.length ? { media: uploaded, mediaIds: uploaded.map((m) => m.id) } : {});
    if (!form.isConnected) return;
    text.value = "";
    text.style.height = "auto";
    dropChatFiles();
    renderChatFiles();
  } catch (e) {
    deleteMedia(uploaded);
    fail(e instanceof Error && !e.code && items.length && !(e instanceof Notice) ? new Notice(e.message) : e, word);
  } finally {
    btn.disabled = false;
    form.classList.remove("sending");
    text.placeholder = form.dataset.placeholder;
    if (form.isConnected) text.focus();
  }
}

// Files dropped on, or pasted into, whichever box is open.
const takesFiles = (el) => mediaBase && (el.closest?.("#composer") ? addMedia : el.closest?.(".dm-pane")?.querySelector("#chat-input") ? addChatFiles : null);
document.addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files") && takesFiles(e.target)) e.preventDefault(); });
document.addEventListener("drop", (e) => {
  const take = e.dataTransfer?.files.length && takesFiles(e.target);
  if (!take) return;
  e.preventDefault();
  take([...e.dataTransfer.files]);
});
document.addEventListener("paste", (e) => {
  const take = e.clipboardData?.files.length && takesFiles(e.target);
  if (!take) return;
  e.preventDefault();
  take([...e.clipboardData.files]);
});

// Updates a list in place, leaving items that haven't changed alone, so a video
// keeps playing when something new arrives. entries: [key, html] pairs.
function patchList(box, entries) {
  const old = new Map([...box.children].filter((el) => el.dataset.key).map((el) => [el.dataset.key, el]));
  $$(":scope > :not([data-key])", box).forEach((el) => el.remove());
  let at = box.firstElementChild;
  for (const [key, html] of entries) {
    let el = old.get(key);
    old.delete(key);
    if (el?.sourceHTML !== html) {
      const t = document.createElement("template");
      t.innerHTML = html.trim();
      const fresh = t.content.firstElementChild;
      fresh.dataset.key = key;
      fresh.sourceHTML = html;
      if (el) {
        if (at === el) at = fresh;
        el.replaceWith(fresh);
      } else box.insertBefore(fresh, at);
      el = fresh;
    }
    if (el === at) at = at.nextElementSibling;
    else box.insertBefore(el, at);
  }
  old.forEach((el) => el.remove());
}

// Talks to the media Worker as the signed-in person.
async function mediaFetch(path, method) {
  const token = await fb.auth.currentUser.getIdToken();
  return fetch(`${mediaBase}${path}`, { method, headers: { Authorization: `Bearer ${token}` } });
}

// Sends one file to the media Worker and returns { id, url, type, w, h }.
async function sendFile(item, onProgress) {
  const token = await fb.auth.currentUser.getIdToken();
  return new Promise((resolve, reject) => {
    const failed = (message, retry) => reject(Object.assign(new Error(message), { retry }));
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `${mediaBase}/upload${item.kind === "file" ? `?file=${item.ending}` : ""}`);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("Content-Type", item.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      const media = { id: data.id, url: data.url, type: item.kind, ...(item.kind === "file" ? { name: item.name, bytes: data.bytes } : { w: item.w, h: item.h }) };
      if (xhr.status === 201 && readMedia(media)) resolve(media);
      else failed(data.error || "The upload didn't finish. Try again.", data.retry ?? xhr.status >= 500);
    };
    xhr.onerror = () => failed("The upload didn't get through. Check your connection and try again.", true);
    xhr.send(item.blob);
  });
}

// One quiet second try, for a dropped connection or a hiccup on the server.
async function uploadFile(item, onProgress) {
  try {
    return await sendFile(item, onProgress);
  } catch (e) {
    if (!e.retry) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    onProgress(0);
    return sendFile(item, onProgress);
  }
}

// Sends files one at a time, adding each to "uploaded" as it lands, so that a
// failure part way leaves a list of what to take back.
async function uploadAll(items, uploaded, onPercent) {
  const total = items.reduce((sum, m) => sum + m.blob.size, 0);
  let done = 0;
  for (const m of items) {
    const file = await uploadFile(m, (frac) => onPercent(Math.min(99, Math.round(((done + frac * m.blob.size) / total) * 100))));
    done += m.blob.size;
    if (m.alt?.trim()) file.alt = m.alt.trim();
    uploaded.push(file);
  }
}

// Best effort: the Worker refuses if a post still uses the file, and anything
// missed here is picked up by the next clean-up.
async function deleteMedia(media) {
  if (!mediaBase || !media.length) return;
  const results = await Promise.allSettled(media.map((m) => mediaFetch(`/media/${m.type === "file" ? "raw" : m.type}/${m.id}`, "DELETE")));
  results.forEach((res) => (res.reason || !res.value.ok) && console.warn("Couldn't delete media", res.reason || res.value.status));
}

// After signing in: are uploads open, and is there anything to tidy up?
async function startMedia() {
  if (!mediaBase) return;
  const uid = me.id;
  try {
    const res = await mediaFetch("/status", "GET");
    if (res.ok && me?.id === uid) {
      mediaStatus = await res.json();
      showUsageNotice();
      const panel = $("#usage-panel");
      if (panel) panel.innerHTML = usagePanelHTML();
    }
  } catch (e) {
    console.warn("Couldn't check the media server", e);
  }
  // Once a day, have the Worker delete this person's abandoned uploads.
  const key = `rune-cleanup-${uid}`;
  try {
    if (Date.now() - Number(localStorage.getItem(key) || 0) < 24 * 60 * 60 * 1000) return;
    if (me?.id === uid && (await mediaFetch("/cleanup", "POST")).ok) localStorage.setItem(key, Date.now());
  } catch (e) {
    console.warn("Couldn't tidy up uploads", e);
  }
}

// Credit usage, for the people listed in the Worker's ADMIN_UIDS.
function showUsageNotice() {
  const usage = mediaStatus?.usage;
  const el = $("#usage-notice");
  el.hidden = !usage || usage.level === "ok";
  if (el.hidden) return;
  el.innerHTML = `<p><strong>${usage.percent}% of the Cloudinary allowance is used.</strong> ${usage.level === "paused"
    ? "Uploads are on hold until that drops."
    : `Uploads stop at ${usage.pauseAt}%.`}</p><a class="text-button" href="#/settings">See usage</a>`;
}

function usagePanelHTML() {
  const u = mediaStatus?.usage;
  if (!u) return "";
  const n = (x) => (x == null ? "?" : Math.round(x * 100) / 100);
  return `<section class="settings-section">
    <h2>Media storage</h2>
    <p>${n(u.credits.used)} of ${n(u.credits.limit)} Cloudinary credits used in the last 30 days (${u.percent}%).</p>
    <div class="meter ${u.level}" role="meter" aria-label="Credits used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, u.percent)}"><span style="width:${Math.min(100, u.percent)}%"></span></div>
    <dl class="settings-list">
      <dt>Storage</dt><dd>${plural(n(u.parts.storage), "credit")}</dd>
      <dt>Views</dt><dd>${plural(n(u.parts.views), "credit")}</dd>
      <dt>Conversions</dt><dd>${plural(n(u.parts.conversions), "credit")}</dd>
      ${u.plan ? `<dt>Plan</dt><dd>${escapeHTML(u.plan)}</dd>` : ""}
    </dl>
    <p class="field-hint">There's a warning at ${u.warnAt}%, and uploads stop at ${u.pauseAt}%. RUNE never changes the plan or buys credits. Only admins see this.</p>
  </section>`;
}

// Only one video plays at a time.
document.addEventListener("play", (e) => {
  if (e.target.tagName !== "VIDEO") return;
  $$("video").forEach((v) => v !== e.target && !v.paused && v.pause());
}, true);

/* ─── Home ────────────────────────────────────────────────────────────── */
// Home says once that RUNE has changed, until it's opened or dismissed.
// Must match the first entry of UPDATES in pages.js.
const LATEST_UPDATE = { id: "2026-12-20-b", date: "2026-12-20", title: "Popups and phone notifications" };
const UPDATES_KEY = "rune-updates-seen";
function updatesSeen() { try { return localStorage.getItem(UPDATES_KEY); } catch { return LATEST_UPDATE.id; } }
function markUpdatesSeen() { try { localStorage.setItem(UPDATES_KEY, LATEST_UPDATE.id); } catch { /* private window */ } }
function updatesNoteHTML() {
  const seen = updatesSeen();
  if (seen === LATEST_UPDATE.id) return "";
  // Someone who joined after it has nothing to catch up on.
  if (!seen && me.createdAt?.toDate?.() > new Date(LATEST_UPDATE.date + "T00:00:00")) { markUpdatesSeen(); return ""; }
  return `<aside class="updates-note" aria-label="RUNE was updated">${icon("bell")}<span>RUNE was updated: ${escapeHTML(LATEST_UPDATE.title.toLowerCase().replace(/^./, (c) => c))}. <a href="#/updates" data-updates-seen>See what changed</a></span>
    <button class="icon-button" data-updates-seen data-dismiss aria-label="Dismiss" title="Dismiss">${icon("close")}</button></aside>`;
}

async function renderHome() {
  const isFollowing = feedMode === "following";
  let posts = [];
  const nothingFollowed = !following.size && !joined.size;
  if (!isFollowing) posts = await fetchPosts();
  else if (!nothingFollowed) {
    const sets = [];
    await loadProfiles([...following]).catch(console.error);
    // Private accounts one at a time (so their followers-only posts come too), everyone else in groups of 30.
    const shut = [...following].filter((id) => profiles.get(id)?.private).slice(0, 30);
    const people = [...following].filter((id) => !shut.includes(id));
    shut.forEach((id) => sets.push(byAuthor(id)));
    for (let i = 0; i < people.length; i += 30) sets.push([fb.where("authorId", "in", people.slice(i, i + 30))]);
    if (joined.size) sets.push([fb.where("channelId", "in", [...joined])]);
    posts = await fetchPosts(sets);
  }

  return { after: (token) => !isFollowing && watchForNew(posts, token), html: `<h1 class="visually-hidden">Home</h1>
  <div class="feed-tabs sticky" role="tablist">
    <button class="feed-tab ${!isFollowing ? "active" : ""}" data-feed="for-you" role="tab" aria-selected="${!isFollowing}">For you</button>
    <button class="feed-tab ${isFollowing ? "active" : ""}" data-feed="following" role="tab" aria-selected="${isFollowing}">Following</button>
  </div>
  <button class="new-posts" id="new-posts" data-refresh hidden></button>
  ${updatesNoteHTML()}
  ${composePrompt("Put something into words")}
  ${!isFollowing && nothingFollowed ? startHereHTML() : ""}
  ${isFollowing && nothingFollowed
    ? empty("This feed is yours to fill", "Follow people or join channels, and what they post gathers here.", "general",
        `<a class="outline-button" href="#/explore">Look around</a><a class="outline-button" href="#/channels">See the channels</a>`)
    : postList(posts, "Nothing has surfaced here yet", isFollowing ? "The people and channels you follow have been quiet." : "Somebody has to go first.")}` };
}

// Says when something new has been posted. It never moves the page by itself.
function watchForNew(posts, token) {
  if (!posts?.length) return;
  const { collection, query, where, orderBy, limit, onSnapshot, db } = fb;
  pageUnsubs.push(onSnapshot(
    query(collection(db, "posts"), where("private", "==", false), where("createdAt", ">", posts[0].createdAt), orderBy("createdAt", "desc"), limit(20)),
    (snap) => {
      const btn = $("#new-posts");
      if (token !== renderToken || !btn) return;
      const n = snap.docs.filter((d) => d.data().authorId !== me.id && !isHidden(d.data().authorId)).length;
      btn.hidden = !n;
      btn.textContent = `${n === 20 ? "20 or more" : n} new ${n === 1 ? "post" : "posts"}`;
    },
    (e) => console.error(e)
  ));
}

// For someone who hasn't joined or followed anything: a first step.
const startHereHTML = () => `<section class="start-here"><h2>Pick a channel or two</h2><p>Their posts gather in your Following feed. Leave whenever you like.</p>
  <div class="start-tiles">${channels.map((c) => `<button class="start-tile" data-join="${c.id}" aria-pressed="false">${channelTile(c)}<span>${escapeHTML(c.name)}</span></button>`).join("")}</div></section>`;

/* ─── Explore ─────────────────────────────────────────────────────────── */
let exploreCache = null; // recent posts that Explore search filters through

let wallFilter = "all";
const WALL_LIMIT = 30;

async function renderExplore() {
  const { collection, query, orderBy, limit, getDocs, db } = fb;
  const [posts, newest] = await Promise.all([
    fetchPosts([[]], SEARCH_WINDOW),
    getDocs(query(collection(db, "users"), orderBy("createdAt", "desc"), limit(7)))
  ]);
  exploreCache = posts;
  wallFilter = "all";
  const people = newest.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => p.id !== me.id && !isHidden(p.id)).slice(0, 6);
  people.forEach((p) => profiles.set(p.id, p));
  const search = pendingSearch;
  pendingSearch = "";

  return {
    html: `${pageHead("Explore", "See what's circulating.")}
    <label class="search-field">${icon("search")}<input id="explore-search" type="search" value="${escapeHTML(search)}" placeholder="A name, a channel, a half-remembered phrase" aria-label="Search people, channels and posts"></label>
    <div id="explore-default">
      <nav class="channel-strip" aria-label="Channels">${channels.map((c) => `<a href="#/c/${c.id}">${channelTile(c)}<span>${escapeHTML(c.name)}</span></a>`).join("")}</nav>
      ${tagStrip(posts || [])}
      <div id="wall-box">${wallHTML()}</div>
      ${people.length ? `<section class="explore-section"><h2 class="section-title">Just arrived</h2><div class="people-grid">${people.map((p) => personRow(p, true)).join("")}</div></section>` : ""}
    </div>
    <div id="explore-results" hidden></div>`,
    after: () => { if (search) runExploreSearch(search); }
  };
}

// The #tags in the newest posts, most used first. A count, not a ranking of people.
function tagStrip(posts) {
  const counts = new Map();
  posts.forEach((p) => (p.tags || []).forEach((t) => counts.set(t, (counts.get(t) || 0) + 1)));
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12);
  return top.length ? `<nav class="tag-strip" aria-label="Tags in use lately">${top.map(([t]) => `<a class="chip" href="#/t/${encodeURIComponent(t)}">#${escapeHTML(t)}</a>`).join("")}</nav>` : "";
}

async function renderTag(raw) {
  const tag = (raw || "").toLowerCase();
  if (!tag) return renderLost();
  const posts = await fetchPosts([[fb.where("tags", "array-contains", tag)]]);
  return `${pageHead(`#${escapeHTML(tag)}`, "Every post that uses this tag, newest first.")}
    ${postList(posts, "Nothing under this tag", `Put #${escapeHTML(tag)} in a post and it turns up here.`)}`;
}

/* ─── Saved posts ─────────────────────────────────────────────────────── */
async function renderSaved() {
  const ids = [...saved].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  return `${pageHead("Saved", "Posts you've kept, last saved first. Only you can see this.")}
    ${postList(await savedPosts(ids), "Nothing saved yet", "The bookmark under a post keeps it here.")}`;
}
async function savedPosts(ids) {
  try {
    const now = ids.slice(0, FEED_LIMIT), rest = ids.slice(FEED_LIMIT);
    const found = await postsById(now);
    const have = new Set(found.map((p) => p.id));
    // Forget saves whose post has been deleted.
    now.filter((id) => !have.has(id)).forEach((id) => {
      saved.delete(id);
      fb.deleteDoc(fb.doc(fb.db, "bookmarks", `${me.id}_${id}`)).catch(console.error);
    });
    const posts = await decoratePosts(found.filter((p) => !blocked.has(p.authorId)));
    posts.older = rest.length ? () => savedPosts(rest) : null;
    return posts;
  } catch (e) {
    fail(e, "The posts didn't load. Try again.");
    return null;
  }
}
async function toggleSave(btn) {
  const { doc, setDoc, deleteDoc, serverTimestamp, db } = fb;
  const postId = btn.dataset.save;
  const was = saved.has(postId);
  const ref = doc(db, "bookmarks", `${me.id}_${postId}`);
  btn.disabled = true;
  try {
    if (was) await deleteDoc(ref);
    else await setDoc(ref, { uid: me.id, postId, createdAt: serverTimestamp() });
    if (was) saved.delete(postId); else saved.set(postId, new Date());
    $$(`[data-save="${postId}"]`).forEach((b) => {
      b.classList.toggle("saved", !was);
      b.setAttribute("aria-pressed", String(!was));
      b.setAttribute("aria-label", saveLabel(!was));
      b.title = saveLabel(!was);
    });
    toast(was ? "Removed from saved" : "Saved");
  } catch (e) {
    fail(e, "That didn't go through. Try again.");
  } finally {
    btn.disabled = false;
  }
}

const postKind = (p) => (!validMedia(p).length || p.kind === "files" ? "writing" : p.kind === "clip" ? "clips" : "photos");

// The wall: recent posts as a mosaic. Photos and clips show themselves;
// writing is set on its channel's colour.
function wallHTML() {
  if (exploreCache === null) return empty("The posts didn't load", "Check your connection, then reload.");
  if (!exploreCache.length) return empty("Nothing has surfaced here yet", "When people post, it turns up here.", "general");
  const kinds = { photos: "Photos", clips: "Clips", writing: "Writing" };
  const present = Object.keys(kinds).filter((k) => exploreCache.some((p) => postKind(p) === k));
  const shown = exploreCache.filter((p) => wallFilter === "all" || postKind(p) === wallFilter).slice(0, WALL_LIMIT);
  const chips = present.length < 2 ? "" : `<div class="chips" role="group" aria-label="Show">${["all", ...present]
    .map((k) => `<button class="chip${wallFilter === k ? " active" : ""}" data-wall="${k}" aria-pressed="${wallFilter === k}">${kinds[k] || "Everything"}</button>`).join("")}</div>`;
  let visuals = 0;
  const tiles = shown.map((p, i) => {
    postCache.set(p.id, p);
    const kind = postKind(p);
    const name = escapeHTML(authorOf(p).displayName);
    const foot = `<span class="wall-foot"><span>${name}</span>${p.likeCount ? `<span class="wall-likes">${icon("heart")}${p.likeCount}</span>` : ""}</span>`;
    if (kind === "writing") {
      const c = channels.find((x) => x.id === p.channelId) || channels[0];
      const { title, text } = p.body.length > LONG_POST ? splitTitle(p.body) : { title: "", text: p.body };
      const words = title || text || wordless(p);
      return `<a class="wall-tile words dye-${c.dye}${words.length > 110 ? " wide" : ""}${title ? " titled" : ""}" href="#/p/${p.id}">${mark(c.id)}<span class="wall-words">${escapeHTML(words.slice(0, 260))}</span>${foot}</a>`;
    }
    const media = validMedia(p)[0];
    const big = visuals++ % 5 === 0 && (i === 0 || i < shown.length - 4); // a big tile near the end would leave a hole
    const clip = kind === "clips";
    return `<a class="wall-tile media${big ? " big" : ""}" href="#/${clip ? "clips" : "p"}/${p.id}" aria-label="${p.body ? escapeHTML(p.body.slice(0, 120)) : clip ? "Clip" : "Photo"}, by ${name}">
      ${clip ? `${clipStill(media)}<span class="play-mark">${icon("play")}</span>` : `<img src="${escapeHTML(photoSrc(media, big ? PHOTO_LARGE : PHOTO_SMALL))}" ${dims(media)} alt="" loading="lazy" decoding="async">`}${foot}</a>`;
  });
  return `${chips}<div class="wall">${tiles.join("")}</div>`;
}

// Following, waiting on a private account's answer, or neither.
function followLabel(person) {
  if (following.has(person.id)) return "Following";
  if (followAsked.has(person.id)) return "Requested";
  return person.private ? "Ask to follow" : "Follow";
}
function followButton(person) {
  if (person.id === me.id) return "";
  const on = following.has(person.id) || followAsked.has(person.id);
  return `<button class="outline-button follow-button ${on ? "is-joined" : ""}" data-follow="${person.id}" aria-pressed="${on}">${followLabel(person)}</button>`;
}

function personRow(p, withBio = false, extra = "") {
  return `<div class="person-row">
    <a href="#/u/${encodeURIComponent(p.username)}" class="person-link">${avatar(p)}<span><strong>${escapeHTML(p.displayName)}</strong><small>@${escapeHTML(p.username)}</small></span></a>
    <span class="person-actions">${extra}${followButton(p)}</span>
    ${withBio && p.bio ? `<p>${escapeHTML(p.bio.length > 90 ? p.bio.slice(0, 90) + "…" : p.bio)}</p>` : ""}
  </div>`;
}

let searchToken = 0;
async function runExploreSearch(q) {
  const target = $("#explore-results");
  if (!target) return;
  const token = ++searchToken;
  if (!q) {
    target.hidden = true;
    target.innerHTML = "";
    $("#explore-default").hidden = false;
    return;
  }
  const ql = q.toLowerCase();
  const chans = channels.filter((c) => (c.name + " " + c.description).toLowerCase().includes(ql));
  const hits = (exploreCache || []).filter((p) => {
    const a = authorOf(p);
    return (p.body + " " + a.displayName + " " + a.username).toLowerCase().includes(ql);
  });

  // Every post, however old, by its words: the index finds posts with the longest
  // word, and the rest are checked here. Posts from before the index existed
  // are found among the recent ones above until an admin runs Upkeep.
  const terms = q.startsWith("@") ? [] : wordsIn(q);
  const searchWords = terms.length ? (async () => {
    const { collection, query, where, orderBy, limit, getDocs, db } = fb;
    const longest = [...terms].sort((a, b) => b.length - a.length)[0];
    const snap = await getDocs(query(collection(db, "posts"), where("words", "array-contains", longest), where("private", "==", false), orderBy("createdAt", "desc"), limit(60)));
    const found = safeDocs(snap).map((d) => ({ id: d.id, ...d.data(), created: toDate(d.data().createdAt) }))
      .filter((p) => !isHidden(p.authorId) && terms.every((t) => p.words?.includes(t)));
    return decoratePosts(found);
  })().catch((e) => { console.error(e); return []; }) : [];

  // People: usernames starting with the search text.
  const handle = ql.replace(/^@/, "").replace(/[^a-z0-9_]/g, "");
  let people = [];
  if (handle) {
    try {
      const { collection, query, orderBy, startAt, endAt, limit, getDocs, db } = fb;
      const snap = await getDocs(query(collection(db, "users"), orderBy("username"), startAt(handle), endAt(handle + "\uf8ff"), limit(8)));
      people = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => !blocked.has(p.id));
    } catch (e) {
      console.error(e);
    }
  }
  const indexed = await searchWords;
  const seen = new Set(hits.map((p) => p.id));
  indexed.forEach((p) => !seen.has(p.id) && hits.push(p));
  hits.sort((a, b) => b.created - a.created);
  if (token !== searchToken || !target.isConnected) return; // a newer search replaced this one
  people.forEach((p) => p.id !== me.id && profiles.set(p.id, p));
  const tag = /^#?([\p{L}\p{N}_]{2,30})$/u.exec(q)?.[1].toLowerCase();
  const tagLink = tag ? `<p class="tag-jump"><a class="text-button" href="#/t/${encodeURIComponent(tag)}">See every post tagged #${escapeHTML(tag)}</a></p>` : "";
  const section = (title, body) => `<section class="explore-section"><h2 class="section-title">${title}</h2>${body}</section>`;
  target.innerHTML = !people.length && !chans.length && !hits.length
    ? empty(`No sign of “${escapeHTML(q)}”`, "Search looks through usernames, channels, and the words of every public post. Try fewer words, or a different spelling.", "photography", tagLink)
    : `${tagLink}${people.length ? section("People", `<div class="people-grid">${people.map((p) => personRow(p, true)).join("")}</div>`) : ""}
       ${chans.length ? section("Channels", `<ul class="channel-list">${chans.map((c) => channelRow(c)).join("")}</ul>`) : ""}
       ${hits.length ? section("Posts", `<div class="post-list">${hits.map((p) => postHTML(p)).join("")}</div>`) : ""}`;
  $("#explore-default").hidden = true;
  target.hidden = false;
}

/* ─── Channels ────────────────────────────────────────────────────────── */
function joinButton(c) {
  const on = joined.has(c.id);
  return `<button class="outline-button join-button ${on ? "is-joined" : ""}" data-join="${escapeHTML(c.id)}" aria-pressed="${on}" aria-label="${on ? "Leave" : "Join"} ${escapeHTML(c.name)}">${on ? "Joined" : "Join"}</button>`;
}
const memberCount = (c) => `<span data-members="${c.id}">${plural(c.members, "member")}</span>`;

function channelRow(c, tag = "li", withDescription = true) {
  return `<${tag} class="channel-row">
    <a class="channel-row-link" href="#/c/${escapeHTML(c.id)}">${channelTile(c)}<span><strong>${escapeHTML(c.name)}</strong><small>${memberCount(c)}</small></span></a>
    ${joinButton(c)}
    ${withDescription ? `<p>${escapeHTML(c.description)}</p>` : ""}
  </${tag}>`;
}

function channelBlock(c) {
  return `<article class="channel-block dye-${c.dye}">
    ${mark(c.id)}
    <h2><a href="#/c/${escapeHTML(c.id)}">${escapeHTML(c.name)}</a></h2>
    <p>${escapeHTML(c.description)}</p>
    <footer>${memberCount(c)}${joinButton(c)}</footer>
  </article>`;
}

async function renderChannels() {
  return `${pageHead("Channels", "Every post lives in one of these. Join the ones you'd walk into.")}
  <label class="search-field">${icon("search")}<input id="channel-search" type="search" placeholder="Find a channel" aria-label="Find a channel"></label>
  <div class="channel-grid" id="channel-list">${channels.map(channelBlock).join("")}</div>`;
}

async function renderChannel(id) {
  const c = channels.find((x) => x.id === id);
  if (!c) return empty("There's no channel by that name", "", "", `<a class="outline-button" href="#/channels">See the channels</a>`);
  const posts = await fetchPosts([[fb.where("channelId", "==", c.id)]]);
  return `<header class="channel-banner dye-${c.dye}">
    ${mark(c.id)}
    <h1>${escapeHTML(c.name)}</h1>
    <p>${escapeHTML(c.description)}</p>
    <footer>${memberCount(c)}${joinButton(c)}</footer>
  </header>
  ${composePrompt(`Say something in ${escapeHTML(c.name)}`, c.id)}
  ${postList(posts, "Quiet in here", "The first post sets the tone.")}`;
}

/* ─── Profiles ────────────────────────────────────────────────────────── */
// Followers, or who someone follows.
async function renderPeople(username, which) {
  const person = username === me.username ? me : await profileByUsername(username);
  if (!person) return empty("Nobody by that name", `There's no @${escapeHTML(username || "")} on RUNE.`);
  const { collection, query, where, limit, getDocs, db } = fb;
  const isFollowers = which === "followers";
  const ids = which === "friends"
    ? (await getDocs(query(collection(db, "friends"), where("members", "array-contains", person.id), limit(500)))).docs.map((d) => d.data().members.find((m) => m !== person.id))
    : (await getDocs(query(collection(db, "follows"), where(isFollowers ? "followingId" : "followerId", "==", person.id), limit(200)))).docs.map((d) => d.data()[isFollowers ? "followerId" : "followingId"]);
  await loadProfiles(ids);
  const people = ids.map((id) => profiles.get(id)).filter((p) => p && !blocked.has(p.id));
  const self = person.id === me.id;
  const name = escapeHTML(person.displayName);
  return `<a class="back-link" href="#/u/${encodeURIComponent(person.username)}">${icon("back")}${self ? "Your profile" : name}</a>
    ${pageHead(which === "friends" ? (self ? "Your friends" : `${name}'s friends`) : isFollowers ? (self ? "Your followers" : `Who follows ${name}`) : self ? "Who you follow" : `Who ${name} follows`, "")}
    ${people.length
      ? `<div class="people-list">${people.map((p) => personRow(p, true, self && isFollowers ? `<button class="text-button" data-drop-follower="${p.id}">Remove</button>` : "")).join("")}</div>`
      : empty("Nobody yet", which === "friends" ? "Friends are listed here." : isFollowers ? "Followers are listed here." : "People worth following are in Explore.")}`;
}

async function dropFollower(btn) {
  if (!confirmed(btn, "Remove them?")) return;
  try {
    await fb.deleteDoc(fb.doc(fb.db, "follows", `${btn.dataset.dropFollower}_${me.id}`));
    btn.closest(".person-row").remove();
    toast("Removed. They aren't told.");
  } catch (e) {
    fail(e);
  }
}

// What someone has said under other people's posts.
async function repliesHTML(person, self) {
  const { collectionGroup, query, where, orderBy, limit, getDocs, db } = fb;
  // Someone else's replies: only the public ones (others are under the posts they answer).
  const snap = await getDocs(query(collectionGroup(db, "comments"), where("authorId", "==", person.id), ...(self || isModerator ? [] : [where("private", "==", false)]), orderBy("createdAt", "desc"), limit(50)));
  const replies = snap.docs.map((d) => ({ id: d.id, postId: d.ref.parent.parent.id, ...d.data() }));
  const posts = new Map((await postsById([...new Set(replies.map((c) => c.postId))])).map((p) => [p.id, p]));
  await loadProfiles([...posts.values()].map((p) => p.authorId));
  const shown = replies.filter((c) => posts.has(c.postId) && !blocked.has(posts.get(c.postId).authorId));
  if (!shown.length) return empty("No replies yet", self ? "What you say under other posts is kept here." : `@${escapeHTML(person.username)} hasn't answered anyone.`);
  return `<div class="post-list">${shown.map((c) => {
    const p = posts.get(c.postId);
    const channel = channels.find((x) => x.id === p.channelId);
    const when = toDate(c.createdAt);
    const words = p.body || wordless(p);
    return `<article class="reply-row${channel ? ` dye-${channel.dye}` : ""}"><span class="stave">${channel ? mark(channel.id) : ""}</span>
      <div><p class="reply-to">To <a href="#/p/${p.id}"><strong>${escapeHTML(authorOf(p).displayName)}</strong>: ${escapeHTML(words.length > 90 ? words.slice(0, 90) + "…" : words)}</a></p>
      <p class="reply-words">${richText(c.body)}</p><time datetime="${when.toISOString()}">${timeAgo(when)}</time></div></article>`;
  }).join("")}</div>`;
}

// The pinned post comes first, and isn't repeated further down.
async function profilePosts(person) {
  const posts = await fetchPosts([byAuthor(person.id)], FEED_LIMIT, { everyone: true });
  const pin = posts && person.pinned ? (await postsById([person.pinned])).find((p) => p.authorId === person.id) : null;
  if (!pin) return posts;
  const without = (list) => {
    if (!list) return list;
    const rest = list.filter((p) => p.id !== pin.id);
    rest.older = list.older && (async () => without(await list.older()));
    return rest;
  };
  const rest = without(posts);
  const all = [{ ...(await decoratePosts([pin]))[0], isPinned: true }, ...rest];
  all.older = rest.older;
  return all;
}
async function setPinned(postId) {
  try {
    if (postId) checkMayAct();
    await fb.updateDoc(fb.doc(fb.db, "users", me.id), { pinned: postId });
    me.pinned = postId;
    toast(postId ? "Pinned to the top of your profile" : "Unpinned");
    if (currentRoute().arg === me.username) renderPage();
  } catch (e) {
    fail(e, "That didn't go through. Try again.");
  }
}

async function renderProfile(username) {
  const person = username === me.username ? me : await profileByUsername(username);
  if (!person) return empty("Nobody by that name", `There's no @${escapeHTML(username || "")} on RUNE.`);
  const { collection, query, where, getDocs, getCountFromServer, db } = fb;
  const follows = collection(db, "follows");
  const self = person.id === me.id;
  const [followers, followingCount, friendCount, memberships, followsMe] = await Promise.all([
    getCountFromServer(query(follows, where("followingId", "==", person.id))),
    getCountFromServer(query(follows, where("followerId", "==", person.id))),
    getCountFromServer(query(collection(db, "friends"), where("members", "array-contains", person.id))),
    getDocs(query(collection(db, "channelMembers"), where("uid", "==", person.id))),
    self ? null : fb.getDoc(fb.doc(db, "follows", `${person.id}_${me.id}`))
  ]);
  const isBlocked = blocked.has(person.id);
  const canMessage = !self && !isBlocked && (conversations.some((c) => !isGroupChat(c) && c.members.includes(person.id)) || mayStartWith(person, followsMe?.exists()));
  const joinedHere = memberships.docs.map((d) => channels.find((c) => c.id === d.data().channelId)).filter(Boolean);
  const since = person.createdAt ? toDate(person.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "";

  let body;
  const locked = person.private && !self && !following.has(person.id) && !isModerator;
  if (isBlocked) {
    body = empty(`You've blocked @${escapeHTML(person.username)}`, "Their posts are hidden, and they can't reply, message, follow or like.", "", `<button class="outline-button" data-safety="unblock/${person.id}">Unblock</button>`);
  } else if (locked && profileTab !== "channels") {
    body = empty("This account is private", followAsked.has(person.id)
      ? `You've asked to follow @${escapeHTML(person.username)}. Their posts show up here if they say yes.`
      : `Only the people @${escapeHTML(person.username)} approves can see their posts and replies.`, "lock");
  } else if (profileTab === "channels") {
    body = joinedHere.length
      ? `<ul class="channel-list">${joinedHere.map((c) => channelRow(c)).join("")}</ul>`
      : empty("No channels yet", self ? "The ones you join are listed here." : `@${escapeHTML(person.username)} hasn't joined any.`);
  } else if (profileTab === "replies") {
    body = await repliesHTML(person, self);
  } else if (profileTab === "media") {
    const posts = await fetchPosts([byAuthor(person.id, where("kind", "in", ["photo", "clip"]))], FEED_LIMIT, { everyone: true });
    body = postList(posts, "No photos or clips yet", "");
  } else {
    const posts = await profilePosts(person);
    body = postList(posts, self ? "Your page is blank" : "Nothing posted yet", self ? "Whatever you publish is kept here." : `@${escapeHTML(person.username)} is still finding the words.`);
  }

  const website = person.website ? `<a class="profile-fact" href="${escapeHTML(person.website)}" target="_blank" rel="noopener noreferrer nofollow ugc">${icon("link")}${escapeHTML(person.website.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>` : "";
  return `<header class="profile-header">
    <div class="profile-cover dye-${personDye(person)}" aria-hidden="true">${mark(joinedHere[0]?.id)}</div>
    ${avatar(person, "xl")}
    <div class="profile-info">
      <h1>${escapeHTML(person.displayName)}${person.private ? `<span class="lock-mark" title="Private account">${icon("lock")}<span class="visually-hidden"> (private account)</span></span>` : ""}${ADMINS.includes(person.id) ? `<span class="staff-badge" title="Runs RUNE">${icon("shield")}Admin</span>` : ""}</h1>
      <p class="handle">@${escapeHTML(person.username)}${person.pronouns ? `<span class="pronouns">${escapeHTML(person.pronouns)}</span>` : ""}</p>
      ${person.status ? `<p class="status-line">${escapeHTML(person.status)}</p>` : ""}
      ${person.bio ? `<p class="bio">${richText(person.bio)}</p>` : self ? `<p class="bio muted">Nothing about you yet. <a class="text-button" href="#/settings">Add a line</a></p>` : ""}
      <div class="profile-facts">
        ${website}
        ${since ? `<span class="profile-fact">${icon("calendar")}Joined ${since}</span>` : ""}
      </div>
      <p class="profile-counts"><a href="#/u/${encodeURIComponent(person.username)}/followers"><strong id="follower-count" data-count="${followers.data().count}">${followers.data().count}</strong> ${followers.data().count === 1 ? "follower" : "followers"}</a><a href="#/u/${encodeURIComponent(person.username)}/following"><strong>${followingCount.data().count}</strong> following</a><a href="#/u/${encodeURIComponent(person.username)}/friends"><strong>${friendCount.data().count}</strong> ${friendCount.data().count === 1 ? "friend" : "friends"}</a>${followsMe?.exists() ? `<span class="follows-you">Follows you</span>` : ""}${friends.has(person.id) ? `<span class="follows-you">Friends</span>` : ""}</p>
    </div>
    <div class="profile-actions">${self
      ? `<a class="outline-button" href="#/settings">Edit profile</a>`
      : `${canMessage ? `<a class="outline-button" href="#/dms/${encodeURIComponent(person.username)}">Message</a>` : ""}${isBlocked ? "" : friendButton(person) + followButton(person)}<button class="outline-button square" data-menu="person/${person.id}" aria-haspopup="menu" aria-label="More for @${escapeHTML(person.username)}" title="More">${icon("more")}</button>`}</div>
  </header>
  ${muted.has(person.id) && !isBlocked ? `<p class="muted-line">You've muted @${escapeHTML(person.username)}. <button class="text-button" data-safety="unmute/${person.id}">Unmute</button></p>` : ""}
  ${isBlocked ? "" : extrasHTML(person)}
  ${restricted.has(person.id) && !isBlocked ? `<p class="muted-line">You've restricted @${escapeHTML(person.username)}. <button class="text-button" data-safety="unrestrict/${person.id}">Unrestrict</button></p>` : ""}
  <div class="feed-tabs profile-tabs" role="tablist"${isBlocked ? " hidden" : ""}>
    ${[["posts", "Posts"], ["replies", "Replies"], ...(mediaBase ? [["media", "Photos and clips"]] : []), ["channels", "Channels"]].map(([k, label]) => `<button class="feed-tab ${profileTab === k ? "active" : ""}" data-profile-tab="${k}" role="tab" aria-selected="${profileTab === k}">${label}</button>`).join("")}
  </div>
  ${body}`;
}

/* ─── Profile extras: songs and games ─────────────────────────────────── */
// Must match extrasOk() in firestore.rules.
const SONGS_MAX = 5, GAMES_MAX = 8;
// [name, what the name in it is called, tile colour, logo colour]. Logos are in
// game-icons.js; ones without a logo get their initials. Ids must match gameOk()
// in firestore.rules.
const GAMES = {
  roblox: ["Roblox", "Username", "#1c1c1c", "#fff"], minecraft: ["Minecraft", "Username", "#3c8527", "#fff"],
  fortnite: ["Fortnite", "Epic display name", "#1c1c1c", "#fff"], valorant: ["Valorant", "Riot ID", "#fa4454", "#fff"],
  league: ["League of Legends", "Riot ID", "#0a1428", "#c28f2c"], cs2: ["Counter-Strike 2", "Steam name", "#1c1c1c", "#de9b35"],
  apex: ["Apex Legends", "EA ID", "#1c1c1c", "#fff"], overwatch: ["Overwatch 2", "BattleTag", "#148eff", "#fff"],
  rocketleague: ["Rocket League", "Epic display name", "#0b5ed7", "#fff"], genshin: ["Genshin Impact", "UID", "#4ea4dd", "#fff"],
  pubg: ["PUBG", "Username", "#f4b942", "#1c1c1c"], dota2: ["Dota 2", "Steam name", "#bf2e1a", "#fff"],
  steam: ["Steam", "Profile name", "#1b2838", "#fff"], epic: ["Epic Games", "Display name", "#313131", "#fff"],
  xbox: ["Xbox", "Gamertag", "#107c10", "#fff"], playstation: ["PlayStation", "PSN ID", "#0070d1", "#fff"],
  switch: ["Nintendo Switch", "Friend code", "#e60012", "#fff"], ubisoft: ["Ubisoft", "Ubisoft name", "#1c1c1c", "#fff"],
  rockstar: ["Rockstar Games", "Social Club name", "#fcaf17", "#1c1c1c"], discord: ["Discord", "Username", "#5865f2", "#fff"],
  twitch: ["Twitch", "Username", "#9146ff", "#fff"], other: ["Something else", "Name in the game", "var(--weld)", "var(--on-weld)"]
};
const songsOf = (p) => (Array.isArray(p.songs) ? p.songs.filter((x) => x && x.title && (x.artist || SPOTIFY_RE.test(x.link || ""))).slice(0, SONGS_MAX) : []);
const gamesOf = (p) => (Array.isArray(p.games) ? p.games.filter((x) => x && Object.hasOwn(GAMES, x.game) && x.handle).slice(0, GAMES_MAX) : []);
const ART_RE = /^https:\/\/is\d{1,2}-ssl\.mzstatic\.com\/image\/thumb\/[A-Za-z0-9/._~%-]{10,400}$/;
const SONG_LINK_RE = /^https:\/\/music\.apple\.com\/[A-Za-z0-9/._~%?=&-]{5,400}$/;
const PREVIEW_RE = /^https:\/\/audio-ssl\.itunes\.apple\.com\/[A-Za-z0-9/._~%-]{10,400}$/;
// Spotify: a song added from a pasted link. Its cover comes from Spotify's oEmbed.
const SPOTIFY_RE = /^https:\/\/open\.spotify\.com\/track\/[A-Za-z0-9]{22}$/;
const SPOTIFY_ART_RE = /^https:\/\/(i\.scdn\.co|image-cdn-[a-z]{2}\.spotifycdn\.com)\/image\/[a-f0-9]{20,64}$/;
// Apple's covers come in any size: ask for the one that's needed.
const artAt = (url, px) => (ART_RE.test(url || "") ? url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/, `/${px}x${px}bb.jpg`) : SPOTIFY_ART_RE.test(url || "") ? url : "");
const gameName = (g) => (g.game === "other" ? g.name : GAMES[g.game][0]);
const initials = (name) => [...name.split(/\s+/).map((w) => [...w].find((c) => /[\p{L}\p{N}]/u.test(c)) || "")].join("").slice(0, 2).toUpperCase() || "?";
// Minecraft has no free logo, so it gets a plain block: a cube with a green top.
const BLOCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#7cbd4b" d="M12 2l9 5-9 5-9-5z"/><path fill="#866043" d="M3 7l9 5v10l-9-5z"/><path fill="#5f4430" d="M21 7l-9 5v10l9-5z"/><path fill="#5e9c35" d="M3 7l9 5 9-5v2.4l-9 5-9-5z"/></svg>`;
function gameTile(g) {
  const [, , bg, fg] = GAMES[g.game];
  const logo = GAME_ICONS[g.game] ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="${GAME_ICONS[g.game]}"/></svg>` : g.game === "minecraft" ? BLOCK : `<b>${escapeHTML(initials(gameName(g)))}</b>`;
  return `<span class="game-tile" style="--tile:${bg};--logo:${fg}" aria-hidden="true">${logo}</span>`;
}
function songCover(x, px, cls = "song-cover") {
  const art = artAt(x.art, px);
  return art ? `<img class="${cls}" src="${escapeHTML(art)}" alt="" loading="lazy" decoding="async" width="${px}" height="${px}">` : `<span class="${cls} no-art" aria-hidden="true">${icon("sound")}</span>`;
}

// On a profile: songs on repeat, and games in rotation.
function extrasHTML(person) {
  const songs = songsOf(person), games = gamesOf(person);
  if (!songs.length && !games.length) return "";
  return `<div class="profile-extras">
    ${songs.length ? `<section class="extras-block"><h2 class="extras-title">${icon("sound")}On repeat</h2>
      <ol class="song-list">${songs.map((x, i) => `<li class="song">
        <span class="song-art">${songCover(x, 300)}${SPOTIFY_RE.test(x.link || "")
          ? `<button class="song-play" data-spotify="${i}" data-owner="${escapeHTML(person.id)}" aria-expanded="false" aria-controls="spotify-player" aria-label="Open the Spotify player for ${escapeHTML(x.title)}" title="Play in Spotify's player">${icon("play")}</button>`
          : PREVIEW_RE.test(x.preview || "") ? `<button class="song-play" data-preview="${i}" data-owner="${escapeHTML(person.id)}" aria-label="Play a preview of ${escapeHTML(x.title)}" title="30-second preview">${icon("play")}</button>` : ""}</span>
        <span class="song-text"><strong>${escapeHTML(x.title)}</strong><small>${escapeHTML(x.artist || "On Spotify")}</small>${SPOTIFY_RE.test(x.link || "")
          ? `<a class="text-button" href="${escapeHTML(x.link)}" target="_blank" rel="noopener noreferrer nofollow">Spotify</a>`
          : SONG_LINK_RE.test(x.link || "") ? `<a class="text-button" href="${escapeHTML(x.link)}" target="_blank" rel="noopener noreferrer nofollow">Apple Music</a>` : ""}</span>
      </li>`).join("")}</ol>
      <div class="spotify-player" id="spotify-player" hidden></div></section>` : ""}
    ${games.length ? `<section class="extras-block"><h2 class="extras-title">${icon("game")}In rotation</h2>
      <ul class="game-list">${games.map((g) => `<li class="game">${gameTile(g)}
        <span class="game-text"><strong>${escapeHTML(gameName(g))}</strong><small>${escapeHTML(GAMES[g.game][1])}: <span class="game-handle">${escapeHTML(g.handle)}</span></small></span>
        <button class="icon-button" data-copy-handle="${escapeHTML(g.handle)}" aria-label="Copy ${escapeHTML(g.handle)}" title="Copy">${icon("copy")}</button></li>`).join("")}</ul></section>` : ""}
  </div>`;
}

// One preview at a time, and only when asked: it plays its 30 seconds and stops.
let previewAudio = null, previewBtn = null;
function playPreview(btn) {
  const person = profiles.get(btn.dataset.owner);
  const song = person && songsOf(person)[Number(btn.dataset.preview)];
  if (!song || !PREVIEW_RE.test(song.preview || "")) return;
  const same = previewBtn === btn;
  stopPreview();
  if (same) return;
  previewAudio = new Audio(song.preview);
  previewBtn = btn;
  btn.classList.add("playing");
  btn.innerHTML = icon("close");
  btn.setAttribute("aria-label", `Stop the preview of ${song.title}`);
  previewAudio.addEventListener("ended", stopPreview);
  previewAudio.play().catch(() => { stopPreview(); toast("The preview didn't play."); });
}
function stopPreview() {
  previewAudio?.pause();
  previewAudio = null;
  if (previewBtn) {
    previewBtn.classList.remove("playing");
    previewBtn.innerHTML = icon("play");
    previewBtn.setAttribute("aria-label", "Play a preview");
  }
  previewBtn = null;
}
window.addEventListener("hashchange", stopPreview);

// Spotify's own player, opened under the covers when asked. It plays a preview,
// or the whole song for someone signed in to Spotify, and only when pressed.
function toggleSpotify(btn) {
  const person = profiles.get(btn.dataset.owner);
  const song = person && songsOf(person)[Number(btn.dataset.spotify)];
  const box = $("#spotify-player");
  if (!song || !box || !SPOTIFY_RE.test(song.link)) return;
  const open = btn.getAttribute("aria-expanded") === "true";
  stopPreview();
  $$("[data-spotify]").forEach((b) => { b.setAttribute("aria-expanded", "false"); b.classList.remove("playing"); b.innerHTML = icon("play"); });
  if (open) { box.hidden = true; box.innerHTML = ""; return; }
  const id = song.link.split("/").pop();
  box.innerHTML = `<iframe title="Spotify player: ${escapeHTML(song.title)}" src="https://open.spotify.com/embed/track/${id}?utm_source=generator&theme=0" width="100%" height="80" loading="lazy" allow="encrypted-media; clipboard-write" referrerpolicy="strict-origin"></iframe>
    <button class="text-button" data-close-spotify>Close the player</button>`;
  box.hidden = false;
  btn.setAttribute("aria-expanded", "true");
  btn.classList.add("playing");
  btn.innerHTML = icon("close");
}
// A cover Apple has since taken down shows the plain tile instead of a broken image.
document.addEventListener("error", (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.classList.contains("song-cover")) return;
  const tile = document.createElement("span");
  tile.className = img.className + " no-art";
  tile.setAttribute("aria-hidden", "true");
  tile.innerHTML = icon("sound");
  img.replaceWith(tile);
}, true);

// In Settings: changes here save straight away.
function extrasEditorHTML() {
  const songs = songsOf(me), games = gamesOf(me);
  const move = (kind, i, n) => `${i > 0 ? `<button type="button" class="icon-button" data-extra="${kind}/up/${i}" aria-label="Move up" title="Move up">${icon("prev")}</button>` : `<span class="icon-button off" aria-hidden="true">${icon("prev")}</span>`}${i < n - 1 ? `<button type="button" class="icon-button" data-extra="${kind}/down/${i}" aria-label="Move down" title="Move down">${icon("next")}</button>` : `<span class="icon-button off" aria-hidden="true">${icon("next")}</span>`}<button type="button" class="icon-button" data-extra="${kind}/remove/${i}" aria-label="Remove" title="Remove">${icon("close")}</button>`;
  return `<h2>Songs and games</h2>
    <p class="muted">Shown on your profile. Changes here save as you make them.</p>
    <h3>On repeat <span class="muted">${songs.length}/${SONGS_MAX}</span></h3>
    ${songs.length ? `<ol class="edit-list">${songs.map((x, i) => `<li>${songCover(x, 96, "song-cover small")}<span class="edit-text"><strong>${escapeHTML(x.title)}</strong><small>${escapeHTML(x.artist || "On Spotify")}</small></span><span class="edit-actions">${move("song", i, songs.length)}</span></li>`).join("")}</ol>` : `<p class="field-hint">No songs yet.</p>`}
    ${songs.length < SONGS_MAX ? `<form id="spotify-form" class="spotify-form" novalidate>
      <span class="grow"><label for="spotify-link">Paste a Spotify link</label>
      <input id="spotify-link" name="link" inputmode="url" autocomplete="off" placeholder="https://open.spotify.com/track/…" aria-describedby="spotify-hint"></span>
      <span><label for="spotify-artist">Artist <span class="muted">(optional)</span></label>
      <input id="spotify-artist" name="artist" maxlength="120" autocomplete="off"></span>
      <button class="outline-button" type="submit">${icon("plus")}Add</button>
    </form>
    <p class="field-hint" id="spotify-hint">In Spotify, open a song's menu and choose Share, then Copy song link. RUNE asks Spotify for its title and cover.</p>
    <p class="error" id="spotify-error" role="alert"></p>
    <label for="song-search">Or search Apple Music</label>
    <div class="search-field">${icon("search")}<input id="song-search" type="search" autocomplete="off" placeholder="A title, an artist, or both" aria-describedby="song-search-hint"></div>
    <p class="field-hint" id="song-search-hint">What you type is sent to Apple. Some networks and ad blockers stop it; a Spotify link works instead.</p>
    <ul class="song-results" id="song-results" aria-live="polite"></ul>` : ""}
    <h3>In rotation <span class="muted">${games.length}/${GAMES_MAX}</span></h3>
    ${games.length ? `<ol class="edit-list">${games.map((g, i) => `<li>${gameTile(g)}<span class="edit-text"><strong>${escapeHTML(gameName(g))}</strong><small>${escapeHTML(g.handle)}</small></span><span class="edit-actions">${move("game", i, games.length)}</span></li>`).join("")}</ol>` : `<p class="field-hint">No games yet.</p>`}
    ${games.length < GAMES_MAX ? `<form id="game-form" class="game-form">
      <span><label for="game-pick">Game</label><select id="game-pick" name="game">${Object.entries(GAMES).map(([id, [name]]) => `<option value="${id}">${escapeHTML(name)}</option>`).join("")}</select></span>
      <span id="game-name-field" hidden><label for="game-name">Which game</label><input id="game-name" name="name" maxlength="40"></span>
      <span><label for="game-handle" id="game-handle-label">${GAMES.roblox[1]}</label><input id="game-handle" name="handle" maxlength="40" required autocomplete="off"></span>
      <button class="outline-button" type="submit">${icon("plus")}Add</button>
    </form>` : ""}`;
}

async function saveExtras(change, done) {
  if (suspension) return toast("A suspended account can't change its profile.");
  try {
    await fb.updateDoc(fb.doc(fb.db, "users", me.id), change);
    Object.assign(me, change);
    profiles.set(me.id, me);
    const box = $("#extras-editor");
    if (box) {
      box.innerHTML = extrasEditorHTML();
      done?.(box);
    }
  } catch (e) {
    fail(e, "That didn't save. Try again.");
  }
}
function extraAction(btn) {
  const [kind, action, at] = btn.dataset.extra.split("/");
  const i = Number(at);
  const field = kind === "song" ? "songs" : "games";
  const list = [...(kind === "song" ? songsOf(me) : gamesOf(me))];
  if (action === "remove") list.splice(i, 1);
  else {
    const j = action === "up" ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
  }
  btn.disabled = true;
  saveExtras({ [field]: list }, (box) => box.querySelector(`[data-extra="${kind}/${action}/${action === "up" ? i - 1 : action === "down" ? i + 1 : i}"]`)?.focus());
}

let songResults = [], songSearchTimer = 0, songSearchToken = 0;
function searchSongs(q) {
  clearTimeout(songSearchTimer);
  const box = $("#song-results");
  if (!box) return;
  if (q.trim().length < 2) { box.innerHTML = ""; return; }
  songSearchTimer = setTimeout(async () => {
    const token = ++songSearchToken;
    box.innerHTML = `<li class="muted">Looking…</li>`;
    try {
      const res = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term: q.trim(), media: "music", entity: "song", limit: "8" })}`);
      const data = await res.json();
      if (token !== songSearchToken) return;
      songResults = (data.results || []).filter((r) => r.trackName && r.artistName).map((r) => ({
        title: String(r.trackName).slice(0, 120), artist: String(r.artistName).slice(0, 120),
        art: ART_RE.test(r.artworkUrl100 || "") ? r.artworkUrl100 : "",
        link: SONG_LINK_RE.test(r.trackViewUrl || "") ? r.trackViewUrl : "",
        preview: PREVIEW_RE.test(r.previewUrl || "") ? r.previewUrl : ""
      }));
      box.innerHTML = songResults.length ? songResults.map((x, i) => `<li>${songCover(x, 96, "song-cover small")}<span class="edit-text"><strong>${escapeHTML(x.title)}</strong><small>${escapeHTML(x.artist)}</small></span><button type="button" class="outline-button" data-add-song="${i}">Add</button></li>`).join("")
        : `<li class="muted">Nothing by that name. Try fewer words.</li>`;
    } catch (e) {
      console.error(e);
      if (token === songSearchToken) box.innerHTML = `<li class="muted">Apple's search didn't answer. Something on this network or in this browser (an ad blocker, say) may be stopping it. Paste a Spotify link above instead.</li>`;
    }
  }, 350);
}
function addSong(btn) {
  const song = songResults[Number(btn.dataset.addSong)];
  const songs = songsOf(me);
  if (!song) return;
  if (songs.length >= SONGS_MAX) return toast(`${SONGS_MAX} songs is the most.`);
  if (songs.some((x) => x.title === song.title && x.artist === song.artist)) return toast("That one's already there.");
  btn.disabled = true;
  saveExtras({ songs: [...songs, song] }, (box) => { box.querySelector("#song-search")?.focus(); toast(`Added ${song.title}`); });
}
// A Spotify link, as shared from the app or the web player.
function spotifyTrack(text) {
  const t = text.trim();
  const uri = /^spotify:track:([A-Za-z0-9]{22})$/.exec(t);
  if (uri) return { id: uri[1] };
  let url;
  try { url = new URL(/^https?:\/\//i.test(t) ? t : "https://" + t); } catch { return { error: "That doesn't look like a link." }; }
  if (url.hostname === "spotify.link" || url.hostname.endsWith(".app.link")) return { error: "That's a short link, which RUNE can't open. In Spotify, use Share, then Copy song link, and paste that." };
  if (url.hostname !== "open.spotify.com") return { error: "That isn't a Spotify link. It should start with open.spotify.com." };
  const m = /^\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]{22})/.exec(url.pathname);
  if (!m) return { error: "That Spotify link doesn't point at a song." };
  if (m[1] !== "track") return { error: `That's a link to ${m[1] === "artist" ? "an artist" : `${m[1] === "album" ? "an" : "a"} ${m[1]}`}. Copy the link to one song.` };
  return { id: m[2] };
}
async function addSpotify(form) {
  const err = (m) => ($("#spotify-error").textContent = m);
  err("");
  const songs = songsOf(me);
  if (songs.length >= SONGS_MAX) return err(`${SONGS_MAX} songs is the most.`);
  const raw = form.elements.link.value;
  if (!raw.trim()) return form.elements.link.focus();
  const { id, error } = spotifyTrack(raw);
  if (error) return err(error);
  const link = `https://open.spotify.com/track/${id}`;
  if (songs.some((x) => x.link === link)) return err("That one's already there.");
  const btn = form.querySelector("[type=submit]");
  btn.disabled = true;
  try {
    const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(link)}`);
    if (!res.ok) throw new Notice(res.status === 404 ? "Spotify doesn't know that song. Check the link." : "Spotify didn't answer. Try again in a moment.");
    const data = await res.json();
    const title = String(data.title || "").trim().slice(0, 120);
    if (!title) throw new Notice("Spotify didn't say what that song is called. Try another link.");
    const artist = form.elements.artist.value.trim().slice(0, 120);
    const song = { title, artist, art: SPOTIFY_ART_RE.test(data.thumbnail_url || "") ? data.thumbnail_url : "", link, preview: "" };
    await saveExtras({ songs: [...songs, song] }, (box) => { box.querySelector("#spotify-link")?.focus(); toast(`Added ${title}`); });
  } catch (e) {
    console.error(e);
    err(e instanceof Notice ? e.message : "Spotify couldn't be reached. Something on this network or in this browser may be blocking it.");
    btn.disabled = false;
  }
}

function addGame(form) {
  const game = form.elements.game.value;
  const handle = form.elements.handle.value.trim();
  const name = game === "other" ? form.elements.name.value.trim() : "";
  if (!Object.hasOwn(GAMES, game)) return;
  if (game === "other" && !name) return form.elements.name.focus();
  if (!handle) return form.elements.handle.focus();
  const games = gamesOf(me);
  if (games.length >= GAMES_MAX) return toast(`${GAMES_MAX} games is the most.`);
  saveExtras({ games: [...games, { game, name, handle }] }, (box) => { box.querySelector("#game-pick")?.focus(); toast(`Added ${game === "other" ? name : GAMES[game][0]}`); });
}

/* ─── Settings ────────────────────────────────────────────────────────── */
let pendingAvatar = null; // undefined = unchanged, "" = removed, data URL = new picture

/* ─── Phone notifications (Settings) ──────────────────────────────────── */
const PUSH_TYPES = [
  ["messages", "Messages and calls", "Direct and group messages, group invites and incoming calls."],
  ["replies", "Replies and mentions", "Replies to you, mentions, quotes and mentions in communities."],
  ["requests", "Requests", "Friend, follow and message requests."],
  ["follows", "Follows", "New followers, accepted follow requests and new friends."],
  ["likes", "Likes", "Likes on your posts."]
];
// What shows in place of the switch when this browser or address can't have it.
const PUSH_SAYS = {
  "ios-install": "On iPhone and iPad, phone notifications work once RUNE is on your Home Screen: tap Share, then Add to Home Screen, open RUNE from there, and turn this on.",
  blocked: "Notifications are blocked for RUNE in this browser. Allow them in the browser's site settings, then come back.",
  unsupported: "This browser can't show phone notifications.",
  "other-host": `Phone notifications work at <a href="https://runeonline.web.app/#/settings">runeonline.web.app</a>.`
};
const pushCheck = (id, attrs, checked, title, hint) =>
  `<label class="check-row"><input type="checkbox" ${id ? `id="${id}"` : ""} ${attrs} ${checked ? "checked" : ""}><span><strong>${title}</strong><small>${hint}</small></span></label>`;

async function pushSettingsHTML() {
  const state = await pushState().catch(() => "unsupported");
  if (Object.hasOwn(PUSH_SAYS, state)) return `<h3>Phone notifications</h3><p class="field-hint push-note">${PUSH_SAYS[state]}</p>`;
  const on = state === "on";
  const toggle = pushCheck("push-toggle", "", on, "Phone notifications", "New messages, calls and replies show on this device while RUNE is closed.");
  if (!on) return toggle;
  let choices;
  try {
    choices = await loadPushSettings();
  } catch (e) {
    console.error(e);
    return `${toggle}<p class="field-hint push-note">Your choices for phone notifications didn't load. Reload the page to change them.</p>`;
  }
  return `${toggle}
    <div class="push-choices">
      <fieldset><legend>Send me</legend>
        ${PUSH_TYPES.map(([k, title, hint]) => pushCheck("", `data-push-type="${k}"`, choices.types?.[k] === true, title, hint)).join("")}
      </fieldset>
      ${pushCheck("push-text", "", choices.showText !== false, "Show message text", "When it's off, a message only says who it's from.")}
    </div>`;
}

async function setPush(box) {
  const on = box.checked;
  box.disabled = true;
  // turnOnPush asks for permission before anything else, while the tap still counts.
  try {
    if (on) {
      await turnOnPush();
      syncQuiet([...blocked, ...muted], true);
      toast("Phone notifications are on for this device");
    } else {
      await turnOffPush();
      toast("Phone notifications are off for this device");
    }
  } catch (e) {
    console.error(e);
    toast(e?.message || "That didn't go through. Try again.");
  }
  if (currentRoute().section !== "settings") return;
  await renderPage(window.scrollY); // shows what's true now, whichever way it went
  $("#push-toggle")?.focus();
}

// Saved one after another, so quick changes arrive in order.
let pushSaving = Promise.resolve();
function savePushChoice(box, partial) {
  const value = box.checked;
  pushSaving = pushSaving.then(() => savePushSettings(partial)).catch((e) => {
    if (box.checked === value) box.checked = !value;
    toast(e?.message || "That didn't save. Try again.");
  });
  return pushSaving;
}

async function renderSettings() {
  pendingAvatar = undefined;
  const theme = themePref();
  const [reports, appeal, , push] = await Promise.all([
    myReports().catch((e) => { console.error(e); return null; }),
    suspension ? fb.getDoc(fb.doc(fb.db, "appeals", me.id)).then((d) => d.data(), () => null) : null,
    loadProfiles([...blocked, ...muted, ...restricted, ...followAsks]),
    pushSettingsHTML()
  ]);
  const dms = Object.hasOwn(DM_SETTINGS, me.dms) ? me.dms : "following";
  return `${pageHead("Settings", "")}
  <section class="settings-section">
    <h2>Appearance</h2>
    <fieldset class="segmented"><legend class="visually-hidden">Theme</legend>
      ${[["system", "Match device"], ["light", "Light"], ["dark", "Dark"]].map(([v, label]) => `<label><input type="radio" name="theme" value="${v}" ${theme === v ? "checked" : ""}><span>${label}</span></label>`).join("")}
    </fieldset>
    ${typeSettingsHTML()}
    <label class="check-row"><input type="checkbox" id="shortcuts-toggle" ${shortcutsOn() ? "checked" : ""}><span><strong>Keyboard shortcuts</strong><small>Press ? anywhere to see them.</small></span></label>
    <label class="check-row"><input type="checkbox" id="sounds-toggle" ${soundsOn() ? "checked" : ""}><span><strong>Sounds</strong><small>A short chime for new messages, notifications and requests, and a ring for calls. On this device only.</small></span></label>
  </section>
  <section class="settings-section">
    <h2>Notifications</h2>
    <label class="check-row"><input type="checkbox" id="popups-toggle" ${popupsOn() ? "checked" : ""}><span><strong>Popups</strong><small>New messages and notifications show for a few seconds while RUNE is open. On this device only.</small></span></label>
    ${push}
  </section>
  <section class="settings-section">
    <h2>Privacy</h2>
    <label class="check-row"><input type="checkbox" id="private-toggle" ${me.private ? "checked" : ""}><span><strong>Private account</strong><small>Only your followers see your posts and replies, and you approve each new follower. People who follow you now stay.</small></span></label>
    <p class="field-hint">Posts keep the privacy they were written with. To change ones you've already written:</p>
    <p class="link-row"><button class="text-button" data-privacy-all="private">Make all my posts private</button><button class="text-button" data-privacy-all="public">Make all my posts public</button></p>
    ${me.private ? followAsksHTML() : ""}
  </section>
  <section class="settings-section">
    <h2>Profile</h2>
    <form id="profile-form" class="profile-form" novalidate>
      <div class="avatar-edit">
        <span id="avatar-preview">${avatar(me, "lg")}</span>
        <div>
          <label class="outline-button file-button">Change picture<input type="file" id="avatar-input" class="visually-hidden" accept="image/png,image/jpeg,image/webp"></label>
          <button type="button" class="text-button" id="avatar-remove" ${me.avatar ? "" : "hidden"}>Remove</button>
          <p class="field-hint">JPEG, PNG or WebP, cropped to a square.</p>
        </div>
      </div>
      <label for="edit-name">Display name</label>
      <input id="edit-name" maxlength="40" value="${escapeHTML(me.displayName)}" required>
      <label for="edit-bio">Bio <span class="field-count" id="bio-count">${(me.bio || "").length}/280</span></label>
      <textarea id="edit-bio" maxlength="280" rows="3" placeholder="A line or two is plenty">${escapeHTML(me.bio || "")}</textarea>
      <div class="field-pair">
        <span><label for="edit-pronouns">Pronouns <span class="muted">(optional)</span></label>
        <input id="edit-pronouns" maxlength="30" placeholder="they/them" value="${escapeHTML(me.pronouns || "")}"></span>
        <span><label for="edit-website">Website</label>
        <input id="edit-website" maxlength="200" inputmode="url" placeholder="yoursite.com" value="${escapeHTML(me.website || "")}"></span>
      </div>
      <label for="edit-status">Status <span class="field-count" id="status-count">${(me.status || "").length}/80</span></label>
      <input id="edit-status" maxlength="80" placeholder="What you're up to, in a line" value="${escapeHTML(me.status || "")}">
      <fieldset class="dye-pick"><legend>Your colour</legend>${DYES.map((d) => `<label class="dye-${d}" title="${d[0].toUpperCase() + d.slice(1)}"><input type="radio" name="dye" value="${d}" ${personDye(me) === d ? "checked" : ""}><span class="visually-hidden">${d}</span></label>`).join("")}</fieldset>
      <p class="error" id="profile-error" role="alert"></p>
      <button class="primary" type="submit">Save profile</button>
    </form>
  </section>
  <section class="settings-section" id="extras-editor">${extrasEditorHTML()}</section>
  <section class="settings-section">
    <h2>Account</h2>
    ${suspension ? `<div class="suspended-box"><p><strong>Your account is suspended${suspension.until ? ` until ${toDate(suspension.until).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" })}` : ""}.</strong></p><p>Reason given: ${escapeHTML(suspension.reason)}</p><p>You can read, but not post, reply, message, like or follow.</p>
      ${appeal?.status === "open" ? `<p class="muted">You've asked for another look. A moderator will read it.</p>`
        : `${appeal?.status === "closed" ? `<p>Your last appeal was answered: ${escapeHTML(appeal.response || "")}</p>` : ""}<button class="outline-button" id="settings-appeal">Ask for another look</button>`}</div>` : ""}
    <dl class="settings-list">
      <dt>Email</dt><dd>${escapeHTML(me.email)} ${isVerified() ? `<span class="muted">(confirmed)</span>` : `<button class="text-button" data-verify="send">Send the confirmation link again</button>`} <button class="text-button" id="settings-email">Change</button></dd>
      <dt>Username</dt><dd>@${escapeHTML(me.username)} <span class="muted">(can't be changed)</span></dd>
      <dt>Password</dt><dd><button class="text-button" id="settings-password">Change it</button> <button class="text-button" id="settings-reset">Email me a link instead</button></dd>
    </dl>
    <button class="outline-button" id="settings-logout">${icon("logout")}Log out</button>
  </section>
  <section class="settings-section">
    <h2>Messages</h2>
    <label for="dm-setting">Who can start a conversation with you</label>
    <select id="dm-setting">${Object.entries(DM_SETTINGS).map(([v, label]) => `<option value="${v}" ${dms === v ? "selected" : ""}>${label}</option>`).join("")}</select>
    <p class="field-hint">Conversations you already have carry on either way. Messages from people you've restricted always arrive as requests.</p>
  </section>
  <section class="settings-section">
    <h2>People and reports</h2>
    ${safetyList("Blocked", blocked, "unblock", "Unblock", "Nobody. A block stops someone replying, messaging, following or liking, and ends any friendship.")}
    ${safetyList("Muted", muted, "unmute", "Unmute", "Nobody. Muting hides someone's posts without telling them.")}
    ${safetyList("Restricted", restricted, "unrestrict", "Unrestrict", "Nobody. Restricting someone holds back their replies on your posts until you let them through, and sends their messages to your requests. They aren't told.")}
    <h3>Your reports</h3>
    ${!reports ? `<p class="muted">Your reports didn't load.</p>` : reports.length ? `<ul class="report-mine">${reports.map((x) => `<li><span>${REASONS[x.reason]}<small>${{ user: "A person", post: "A post", comment: "A reply", message: "A community message", community: "A community", dm: "A direct message" }[x.targetType] || "Something"}, ${timeAgo(toDate(x.createdAt))}</small></span><strong>${{ open: "Waiting", actioned: "Acted on", dismissed: "No action" }[x.status]}</strong></li>`).join("")}</ul>` : `<p class="muted">You haven't reported anything.</p>`}
  </section>
  <section class="settings-section">
    <h2>The fine print</h2>
    <p class="link-row"><a class="text-button" href="#/terms">Terms of Service</a><a class="text-button" href="#/privacy">Privacy Policy</a><a class="text-button" href="#/guidelines">Community Guidelines</a><a class="text-button" href="#/cookies">Cookie Policy</a><a class="text-button" href="#/copyright">Copyright Policy</a></p>
  </section>
  <section class="settings-section">
    <h2>Your data</h2>
    <p class="muted">A copy of what RUNE holds about you, as a JSON file: your profile, posts, replies, likes, votes, follows, friends, saved posts, blocks, mutes, restrictions, notifications, direct messages, community messages and reports.</p>
    <button class="outline-button" data-export-data>${icon("download")}Download your data</button>
  </section>
  <section class="settings-section">
    <h2>Delete your account</h2>
    <p class="muted">Your profile, posts, replies, likes, votes, follows, friends and saved posts are deleted for good. Messages you've sent stay with the people you sent them to.</p>
    <button class="outline-button danger" id="settings-delete">${icon("trash")}Delete account</button>
  </section>
  <div id="usage-panel">${usagePanelHTML()}</div>`;
}

// Center-crop and shrink an image file to a small square JPEG data URL.
async function resizeAvatar(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Pictures need to be JPEG, PNG or WebP.");
  if (file.size > 15 * 1024 * 1024) throw new Error("That picture is over 15 MB. Try a smaller one.");
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_PX;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#1e201d";
  ctx.fillRect(0, 0, AVATAR_PX, AVATAR_PX);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_PX, AVATAR_PX);
  bitmap.close?.();
  for (const quality of [0.86, 0.75, 0.6, 0.45]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length <= AVATAR_MAX_CHARS) return url;
  }
  throw new Error("That picture won't shrink far enough. Try another.");
}

function normalizeWebsite(raw) {
  const v = raw.trim();
  if (!v) return "";
  const withScheme = /^https?:\/\//i.test(v) ? v : "https://" + v;
  try {
    const u = new URL(withScheme);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) return null;
    return u.href.length <= 200 && !/[\s<>"]/.test(u.href) ? u.href : null;
  } catch {
    return null;
  }
}

async function saveProfile(form) {
  const err = (m) => ($("#profile-error").textContent = m);
  err("");
  const displayName = $("#edit-name").value.trim();
  const bio = $("#edit-bio").value.trim();
  const website = normalizeWebsite($("#edit-website").value);
  if (!displayName) return err("You need a display name.");
  if (displayName !== me.displayName && RESERVED_NAME_RE.test(displayName.toLowerCase()) && !isAdmin) return err("Names that sound like RUNE's staff (admin, moderator, official, support and so on) are set aside. Try another.");
  if (bio.length > 280) return err("Your bio has room for 280 characters.");
  if (website === null) return err("That web address doesn't look right.");

  const pronouns = $("#edit-pronouns").value.trim();
  const status = $("#edit-status").value.trim();
  if (status) { try { checkFilter(status); } catch (e) { return err(e.message); } }
  const update = { displayName, bio, website, dye: form.elements.dye.value, pronouns, status };
  if (pendingAvatar !== undefined) update.avatar = pendingAvatar;
  if (suspension) return err("A suspended account can't change its profile.");
  const btn = form.querySelector("[type=submit]");
  btn.disabled = true;
  try {
    await fb.updateDoc(fb.doc(fb.db, "users", me.id), update);
    Object.assign(me, update);
    profiles.set(me.id, me);
    pendingAvatar = undefined;
    updateMeBits();
    toast("Profile saved");
    $("#edit-website").value = website;
  } catch (e) {
    fail(e, "Your profile didn't save. Try again.");
  } finally {
    btn.disabled = false;
  }
}

/* ─── Email, password, appeals and your data ──────────────────────────── */
async function reauthenticate(password) {
  const user = fb.auth.currentUser;
  try {
    await fb.reauthenticateWithCredential(user, fb.EmailAuthProvider.credential(user.email, password));
  } catch (e) {
    throw isNetworkError(e) ? e : new Notice(e.code === "auth/too-many-requests" ? AUTH_ERRORS[e.code] : "That isn't your password.");
  }
}
function openChangePassword() {
  openSheet({
    title: "Change your password", submit: "Change password",
    fields: `<label for="old-password">Current password</label><input id="old-password" name="old" type="password" autocomplete="current-password" required>
      <label for="new-password">New password</label><input id="new-password" name="fresh" type="password" autocomplete="new-password" minlength="8" required placeholder="At least 8 characters">`,
    run: async ({ old, fresh }) => {
      if (fresh.length < 8) throw new Notice("Make it at least 8 characters.");
      if (fresh === old) throw new Notice("That's the password you have now.");
      await reauthenticate(old);
      try {
        await fb.updatePassword(fb.auth.currentUser, fresh);
      } catch (e) {
        throw e.code === "auth/weak-password" ? new Notice(AUTH_ERRORS[e.code]) : e;
      }
      toast("Password changed");
    }
  });
}
function openChangeEmail() {
  openSheet({
    title: "Change your email", submit: "Send the link",
    intro: "A link goes to the new address. Your email changes once you open it; until then, nothing changes.",
    fields: `<label for="new-email">New email</label><input id="new-email" name="email" type="email" autocomplete="email" required>
      <label for="email-password">Password</label><input id="email-password" name="password" type="password" autocomplete="current-password" required>`,
    run: async ({ email, password }) => {
      const next = email.trim().toLowerCase();
      if (!EMAIL_RE.test(next)) throw new Notice("That email address doesn't look right.");
      if (next === me.email) throw new Notice("That's the address you have now.");
      await reauthenticate(password);
      try {
        await fb.verifyBeforeUpdateEmail(fb.auth.currentUser, next);
      } catch (e) {
        throw e.code === "auth/email-already-in-use" ? new Notice("Another account uses that address.") : e.code === "auth/invalid-email" ? new Notice(AUTH_ERRORS[e.code]) : e;
      }
      toast(`Sent to ${next}. Open the link to finish.`);
    }
  });
}
function openAppeal() {
  openSheet({
    title: "Ask for another look", submit: "Send",
    intro: "A moderator who didn't make the decision should read it. Say what happened, and why you think the suspension is wrong.",
    fields: `<label for="appeal-text" class="visually-hidden">Your appeal</label><textarea id="appeal-text" name="text" rows="6" maxlength="1000" required></textarea>`,
    run: async ({ text }) => {
      if (!text.trim()) throw new Notice("Write a line or two first.");
      await fb.setDoc(fb.doc(fb.db, "appeals", me.id), { text: text.trim(), status: "open", at: fb.serverTimestamp() });
      toast("Sent. A moderator will read it.");
      renderPage();
    }
  });
}

// Everything RUNE holds about the signed-in person, as one JSON file.
async function exportData(btn) {
  const { collection, collectionGroup, query, where, orderBy, getDocs, getDoc, doc, db } = fb;
  btn.disabled = true;
  const label = btn.innerHTML;
  btn.textContent = "Gathering…";
  const plain = (v) => (v?.toDate ? v.toDate().toISOString() : Array.isArray(v) ? v.map(plain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v);
  const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...plain(d.data()) }));
  const mine = async (col, field) => rows(await getDocs(query(collection(db, col), where(field, "==", me.id))));
  try {
    const [profile, posts, replies, likes, votes, following, followers, friendships, asked, askedMe, bookmarks, blocks, mutes, restricts, notes, reports, roomMessages] = await Promise.all([
      getDoc(doc(db, "users", me.id)).then((d) => plain(d.data())),
      mine("posts", "authorId"),
      getDocs(query(collectionGroup(db, "comments"), where("authorId", "==", me.id), orderBy("createdAt", "desc"))).then((snap) => snap.docs.map((d) => ({ id: d.id, postId: d.ref.parent.parent.id, ...plain(d.data()) }))),
      mine("likes", "uid"), mine("votes", "uid"), mine("follows", "followerId"), mine("follows", "followingId"),
      getDocs(query(collection(db, "friends"), where("members", "array-contains", me.id))).then(rows),
      mine("friendRequests", "from"), mine("friendRequests", "to"),
      mine("bookmarks", "uid"), mine("blocks", "blockerId"), mine("mutes", "muterId"), mine("restricts", "restricterId"),
      mine("notifications", "recipientId"), mine("reports", "reporterId"),
      getDocs(query(collectionGroup(db, "messages"), where("authorId", "==", me.id), orderBy("createdAt", "desc"))).then((snap) => snap.docs.map((d) => ({ id: d.id, path: d.ref.path, ...plain(d.data()) })))
    ]);
    // Direct messages: every conversation, both sides, since they're yours to read.
    const convs = rows(await getDocs(query(collection(db, "conversations"), where("members", "array-contains", me.id))));
    for (const c of convs) c.messages = rows(await getDocs(collection(db, "conversations", c.id, "messages")));
    const data = { exported: new Date().toISOString(), account: { uid: me.id, email: me.email }, profile, posts, replies, likes, pollVotes: votes, following, followers,
      friends: friendships, friendRequestsSent: asked, friendRequestsReceived: askedMe, saved: bookmarks, blocked: blocks, muted: mutes, restricted: restricts,
      notifications: notes, reportsYouMade: reports, communityMessages: roomMessages, conversations: convs };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `rune-${me.username}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast("Your data is downloading");
  } catch (e) {
    fail(e, "That didn't finish. Try again.");
  } finally {
    btn.disabled = false;
    btn.innerHTML = label;
  }
}

/* ─── Closing an account ──────────────────────────────────────────────── */
// Everything is deleted as the person themself, under the same rules as any
// other delete. It can be run again if it stops part way.
async function deleteAccount(password, say) {
  const { collection, collectionGroup, query, where, orderBy, getDocs, getDoc, doc, writeBatch, deleteDoc, increment, db } = fb;
  const user = fb.auth.currentUser, uid = me.id;
  const running = hall.owned();
  if (running.length) throw new Notice(`You run ${running.join(" and ")}. Hand ${running.length > 1 ? "them" : "it"} over, or delete ${running.length > 1 ? "them" : "it"}, then come back.`);
  await reauthenticate(password);
  try {
    const mine = async (col, field) => (await getDocs(query(collection(db, col), where(field, "==", uid)))).docs;
    const stillThere = (postId) => getDoc(doc(db, "posts", postId)).then((d) => d.exists(), () => false); // or private to me now
    say("Deleting replies…");
    for (const d of (await getDocs(query(collectionGroup(db, "comments"), where("authorId", "==", uid), orderBy("createdAt", "desc")))).docs) {
      const post = d.ref.parent.parent;
      const batch = writeBatch(db);
      batch.delete(d.ref);
      if (await stillThere(post.id)) batch.update(post, { commentCount: increment(-1), lastRemovedCommentId: d.id });
      await batch.commit();
      await deleteDoc(doc(db, "notifications", `comment_${d.id}`)).catch(() => {}); // it may already be gone
    }
    say("Deleting likes…");
    for (const d of await mine("likes", "uid")) {
      const { postId } = d.data();
      const batch = writeBatch(db);
      batch.delete(d.ref);
      if (await stillThere(postId)) batch.update(doc(db, "posts", postId), { likeCount: increment(-1) });
      await batch.commit();
      await deleteDoc(doc(db, "notifications", `like_${postId}_${uid}`)).catch(() => {});
    }
    say("Taking back poll votes…");
    for (const d of await mine("votes", "uid")) {
      const { postId, choice } = d.data();
      const batch = writeBatch(db);
      batch.delete(d.ref);
      if (await stillThere(postId)) batch.update(doc(db, "posts", postId), { [`poll.counts.${choice}`]: increment(-1) });
      await batch.commit();
    }
    say("Leaving communities…");
    await hall.leaveEverything();
    say("Deleting posts…");
    for (const d of await mine("posts", "authorId")) {
      await deleteDoc(d.ref);
      await deleteMedia(validMedia(d.data()));
    }
    say("Tidying up…");
    for (const d of (await getDocs(query(collection(db, "friends"), where("members", "array-contains", uid)))).docs) await deleteDoc(d.ref);
    say("Leaving groups…");
    for (const d of (await getDocs(query(collection(db, "conversations"), where("members", "array-contains", uid)))).docs) {
      const c = d.data();
      if (c.group !== true) continue;
      const rest = c.members.filter((m) => m !== uid);
      if (!rest.length) await deleteDoc(d.ref);
      else await fb.updateDoc(d.ref, { members: fb.arrayRemove(uid), ...(c.ownerId === uid && { ownerId: rest[0] }) });
    }
    for (const d of (await getDocs(query(collection(db, "followRequests"), where("from", "==", uid)))).docs) await deleteDoc(d.ref);
    for (const d of (await getDocs(query(collection(db, "followRequests"), where("to", "==", uid)))).docs) await deleteDoc(d.ref);
    for (const d of (await getDocs(query(collection(db, "groupInvites"), where("to", "==", uid)))).docs) await deleteDoc(d.ref);
    for (const [col, field] of [["follows", "followerId"], ["follows", "followingId"], ["channelMembers", "uid"], ["blocks", "blockerId"], ["mutes", "muterId"], ["restricts", "restricterId"], ["friendRequests", "from"], ["friendRequests", "to"], ["bookmarks", "uid"], ["notifications", "recipientId"]]) {
      for (const d of await mine(col, field)) {
        await deleteDoc(d.ref);
        if (field === "followerId") await deleteDoc(doc(db, "notifications", `follow_${uid}_${d.data().followingId}`)).catch(() => {});
      }
    }
    const last = writeBatch(db);
    last.delete(doc(db, "users", uid));
    last.delete(doc(db, "usernames", me.username));
    last.delete(doc(db, "prefs", uid));
    last.delete(doc(db, "mines", uid));
    Object.keys(LIMITS).forEach((kind) => last.delete(doc(db, "limits", uid, "turns", kind)));
    await last.commit();
    await forgetAccount(); // every device and choice kept for phone notifications; never throws
    await user.delete();
  } catch (e) {
    console.error(e);
    throw new Notice("That stopped part way, so some of it is still there. Try again to finish.");
  }
}
function openDeleteAccount() {
  openSheet({
    title: "Delete your account",
    intro: "Your profile, posts, replies, likes, follows and what you wrote in communities are deleted, and your username becomes free for someone else. Direct messages you've sent stay with the people you sent them to. This can't be undone.",
    fields: `<label for="delete-password">Password</label><input id="delete-password" name="password" type="password" autocomplete="current-password" required>`,
    submit: "Delete for good", danger: true,
    run: async ({ password }) => {
      const btn = $("#sheet-form [type=submit]");
      await deleteAccount(password, (words) => (btn.textContent = words)).catch((e) => { btn.textContent = "Delete for good"; throw e; });
      toast("Your account is gone. Go well.");
    }
  });
}

/* ─── Live (not built yet) ────────────────────────────────────────────── */
const notYet = (markId, title, desc, action = "") => `<div class="not-yet">${mark(markId)}<h1>${title}</h1><p>${desc}</p>${action}</div>`;
const renderLive = async () => notYet("live", "Nothing on air",
  "RUNE can't carry live broadcasts yet. When it can, this is where they'll be.",
  mediaBase ? `<a class="outline-button" href="#/clips">Watch a clip instead</a>` : `<a class="outline-button" href="#/channels">See the channels</a>`);

/* ─── Clips ───────────────────────────────────────────────────────────── */
let clipOrder = []; // ids of the clips last listed, for next and previous

async function renderClips(clipId) {
  if (!mediaBase) {
    return notYet("movies", "Clips aren't open yet",
      "Short videos will live here. The rest of RUNE is ready now.",
      `<a class="outline-button" href="#/explore">Look around</a>`);
  }
  if (clipId) return renderClip(clipId);
  const clips = await fetchPosts([[fb.where("kind", "==", "clip")]], CLIPS_LIMIT);
  clipOrder = (clips || []).map((p) => p.id);
  const head = pageHead("Clips", "A minute at most. They play once, then stop.", `<button class="primary" data-compose-clip>Post a clip</button>`);
  if (clips === null) return head + empty("The clips didn't load", "Check your connection, then reload.");
  if (!clips.length) return head + empty("No clips yet", "The first one could be yours: a video up to a minute and a half long.", "movies");
  const end = clips.length === CLIPS_LIMIT
    ? `The ${CLIPS_LIMIT} newest. Older ones live in their channels and on profiles.`
    : "That's every clip there is.";
  return `${head}<div class="clip-grid">${clips.map((p) => {
    const name = escapeHTML(authorOf(p).displayName);
    const m = validMedia(p)[0];
    if (!m) return "";
    return `<a class="clip-card" href="#/clips/${p.id}" aria-label="${p.body ? escapeHTML(p.body.slice(0, 120)) : "Clip"}, by ${name}">
      ${clipStill(m)}<span class="play-mark">${icon("play")}</span>
      <span class="clip-caption">${p.body ? `<strong>${escapeHTML(p.body.slice(0, 90))}</strong>` : ""}<span>${name}</span></span></a>`;
  }).join("")}</div><p class="feed-end">${end}</p>`;
}

// One clip, with the next and previous ones a click or arrow key away.
async function renderClip(id) {
  if (!SAFE_ID.test(id)) return empty("This clip is gone", "It was deleted or taken down.", "movies", `<a class="outline-button" href="#/clips">See all clips</a>`);
  const [snap, list] = await Promise.all([
    fb.getDoc(fb.doc(fb.db, "posts", id)).catch(() => ({ exists: () => false })),
    clipOrder.length ? null : queryPosts([fb.where("kind", "==", "clip")], CLIPS_LIMIT)
  ]);
  if (list) clipOrder = list.map((p) => p.id);
  const media = snap.exists() && validMedia(snap.data())[0];
  if (!media || media.type !== "video") return empty("This clip is gone", "It was deleted or taken down.", "movies", `<a class="outline-button" href="#/clips">See all clips</a>`);
  const [post] = await decoratePosts([{ id: snap.id, ...snap.data(), created: toDate(snap.data().createdAt) }]);
  const at = clipOrder.indexOf(id);
  const step = (target, name, label) => target
    ? `<a class="icon-button" href="#/clips/${target}" data-clip-step="${name}" aria-label="${label}" title="${label}">${icon(name)}</a>`
    : `<span class="icon-button off" aria-hidden="true">${icon(name)}</span>`;
  return {
    html: `<div class="clip-page">
      <div class="clip-stage"><video id="clip-video" src="${escapeHTML(media.url)}" poster="${escapeHTML(posterSrc(media))}" ${dims(media)} controls playsinline></video></div>
      <div class="clip-side">
        <nav class="clip-nav" aria-label="Clips"><a class="back-link" href="#/clips">${icon("back")}All clips</a>${step(at > 0 && clipOrder[at - 1], "prev", "Newer clip")}${step(at >= 0 && clipOrder[at + 1], "next", "Older clip")}</nav>
        ${postHTML(post, { full: true, media: false })}
      </div></div>`,
    after: () => {
      $("#clip-video").play().catch(() => {}); // the browser may want a click first
      openComments(post.id);
    }
  };
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") setMenu(false, true);
  if (e.target.closest?.("input, textarea, select, video, dialog")) return;
  const name = { ArrowLeft: "prev", ArrowRight: "next" }[e.key];
  if (name) $(`[data-clip-step="${name}"]`)?.click();
});

/* ─── Keyboard shortcuts ──────────────────────────────────────────────── */
// On unless switched off in Settings; remembered per device.
const shortcutsOn = () => { try { return localStorage.getItem("rune-shortcuts") !== "off"; } catch { return true; } };
function setShortcuts(on) {
  try { on ? localStorage.removeItem("rune-shortcuts") : localStorage.setItem("rune-shortcuts", "off"); } catch { /* private window */ }
}
const GO_KEYS = { h: ["/", "Home"], e: ["/explore", "Explore"], c: ["/channels", "Channels"], o: ["/communities", "Communities"], n: ["/notifications", "Notifications"], m: ["/dms", "Messages"], f: ["/friends", "Friends"], s: ["/saved", "Saved"] };
const POST_KEYS = { l: ["[data-like]", "Like it"], r: ["[data-comment-toggle]", "Reply"], q: ["[data-quote]", "Quote it"], b: ["[data-save]", "Save it"] };
function showShortcuts() {
  const rows = (list) => `<dl class="keys">${list.map(([k, what]) => `<div><dt>${k.split(" ").map((x) => `<kbd>${x}</kbd>`).join(" ")}</dt><dd>${what}</dd></div>`).join("")}</dl>`;
  openSheet({ title: "Keyboard shortcuts", fields: `
    ${rows([["n", "New post"], ["/", "Search"], ["?", "This list"]])}
    <h3>On a feed</h3>${rows([["j", "Next post"], ["k", "Previous post"], ...Object.entries(POST_KEYS).map(([k, [, what]]) => [k, what])])}
    <h3>Go to</h3>${rows(Object.entries(GO_KEYS).map(([k, [, what]]) => [`g ${k}`, what]))}` });
}
let goKeyAt = 0;
document.addEventListener("keydown", (e) => {
  if (!me || e.ctrlKey || e.metaKey || e.altKey || !shortcutsOn()) return;
  if (e.target.closest?.("input, textarea, select, video") || $("dialog[open]") || $("#menu").matches(":popover-open")) return;
  const key = e.key.toLowerCase();
  const going = Date.now() - goKeyAt < 1500;
  goKeyAt = 0;
  if (going && GO_KEYS[key]) go(GO_KEYS[key][0]);
  else if (key === "g") goKeyAt = Date.now();
  else if (key === "n") openComposer();
  else if (key === "?") showShortcuts();
  else if (key === "/") {
    const field = $("#explore-search, #rail-search input");
    field?.checkVisibility() ? field.focus() : go("/explore");
  } else if (key === "j" || key === "k") {
    const posts = $$("#page-content .post");
    const at = posts.indexOf(document.activeElement?.closest(".post"));
    const next = posts[at < 0 ? 0 : at + (key === "j" ? 1 : -1)];
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: "start" });
  } else if (POST_KEYS[key]) document.activeElement?.closest(".post")?.querySelector(POST_KEYS[key][0]).click();
  else return;
  e.preventDefault();
});

/* ─── Single post ─────────────────────────────────────────────────────── */
async function renderPost(postId) {
  const back = `<button class="back-link" data-history-back>${icon("back")}Back</button>`;
  if (!postId || !SAFE_ID.test(postId)) return empty("There's no post here", "The link might be missing its end.");
  const snap = await fb.getDoc(fb.doc(fb.db, "posts", postId)).catch((e) => {
    if (e.code === "permission-denied") return null;
    throw e;
  });
  if (!snap) return `${back}${empty("This post is private", "Only the people its author approves can see it.", "lock")}`;
  if (!snap.exists()) return `${back}${empty("This post is gone", "It was deleted or taken down.")}`;
  const [post] = await decoratePosts([{ id: snap.id, ...snap.data(), created: toDate(snap.data().createdAt) }]);
  return {
    html: `${back}<div class="post-list single-post">${postHTML(post, { full: true })}</div>`,
    after: () => openComments(post.id)
  };
}

/* ─── Notifications ───────────────────────────────────────────────────── */
// What each notification says after the person's name, and where it leads.
// The Notifications page, popups and phone notifications all use these.
const SAID = { like: "liked your post", comment: "wrote back", follow: "started following you", mention: "mentioned you", quote: "quoted your post", room: "wrote to you", friend_request: "asked to be your friend", friend: "accepted your friend request", follow_request: "asked to follow you", follow_ok: "approved your follow request" };
const PERSONAL = ["follow", "friend_request", "friend", "follow_request", "follow_ok"];
const ASKS = ["friend_request", "follow_request"]; // notices that come with a request of their own
const noticeHref = (n, actor) => (n.type === "friend_request" ? "#/friends" : PERSONAL.includes(n.type) ? `#/u/${encodeURIComponent(actor.username)}` : n.type === "room" ? `#/communities/${encodeURIComponent(n.communityId)}/${encodeURIComponent(n.roomId)}` : `#/p/${encodeURIComponent(n.postId)}`);
const noticeLine = (n, actor) => `${actor.displayName} ${SAID[n.type] || ""}`.trim();

async function renderNotifications() {
  const { collection, query, where, orderBy, limit, getDocs, getDoc, doc, documentId, writeBatch, db } = fb;
  const snap = await getDocs(query(collection(db, "notifications"), where("recipientId", "==", me.id), orderBy("createdAt", "desc"), limit(50)));
  const notes = snap.docs.map((d) => ({ id: d.id, ...d.data(), created: toDate(d.data().createdAt) })).filter((n) => !isHidden(n.actorId));

  // Fetch the people, posts and replies the notifications point to.
  await loadProfiles(notes.map((n) => n.actorId));
  const postIds = [...new Set(notes.filter((n) => n.postId).map((n) => n.postId))];
  const posts = new Map((await postsById(postIds)).map((p) => [p.id, p]));
  const replies = new Map();
  await Promise.all(notes.filter((n) => n.commentId && posts.has(n.postId)).map(async (n) => {
    const c = await getDoc(doc(db, "posts", n.postId, "comments", n.commentId));
    if (c.exists()) replies.set(n.commentId, c.data().body);
  }));

  // Messages in communities: what was said, if it's still there and still ours to read.
  const said = new Map();
  await Promise.all(notes.filter((n) => n.type === "room").map(async (n) => {
    const m = await getDoc(doc(db, "communities", n.communityId, "rooms", n.roomId, "messages", n.messageId)).catch(() => null);
    if (m?.exists()) said.set(n.messageId, m.data().body || wordless(m.data()));
  }));

  // Likes on the same post share a line.
  const rows = [];
  const likesOn = new Map();
  notes.forEach((n) => {
    const row = n.type === "like" && likesOn.get(n.postId);
    if (row) { row.actors.push(n.actorId); row.read &&= n.read; return; }
    rows.push({ ...n, actors: [n.actorId] });
    if (n.type === "like") likesOn.set(n.postId, rows.at(-1));
  });

  const snippet = (text) => escapeHTML(text.length > 120 ? text.slice(0, 120) + "…" : text);
  const items = rows.map((n) => {
    const actors = n.actors.map((id) => profiles.get(id) || GONE);
    const [actor] = actors;
    const strong = (p) => `<strong>${escapeHTML(p.displayName)}</strong>`;
    const who = actors.length === 1 ? strong(actor) : actors.length === 2 ? `${strong(actor)} and ${strong(actors[1])}` : `${strong(actor)} and ${actors.length - 1} others`;
    const post = posts.get(n.postId);
    const link = noticeHref(n, actor);
    let detail = "";
    if (n.type === "room") {
      const place = hall.nameOf(n.communityId);
      detail = `${said.has(n.messageId) ? `<p class="note-quote">${snippet(said.get(n.messageId))}</p>` : `<p class="note-snippet muted">That message is gone.</p>`}${place ? `<p class="note-snippet">In ${escapeHTML(place)}</p>` : ""}`;
    } else if (!PERSONAL.includes(n.type)) {
      if (replies.has(n.commentId)) detail = `<p class="note-quote">${snippet(replies.get(n.commentId))}</p>`;
      const postText = post && (post.body || wordless(post));
      detail += post ? `<p class="${["mention", "quote"].includes(n.type) && !n.commentId ? "note-quote" : "note-snippet"}">${snippet(postText)}</p>` : `<p class="note-snippet muted">That post is gone.</p>`;
    }
    return `<li class="note${n.read ? "" : " unread"}">
      <a class="note-link" href="${link}">
        <span class="note-kind${n.type === "like" ? " is-like" : ""}">${icon({ like: "heart", comment: "reply", follow: "user", mention: "pen", quote: "quote", room: "communities", friend_request: "friends", friend: "friends", follow_request: "lock", follow_ok: "user" }[n.type] || "bell")}</span>
        <div class="note-body">
          <span class="note-faces">${actors.slice(0, 6).map((p) => avatar(p, "sm")).join("")}</span>
          <p class="note-text">${who} ${SAID[n.type] || ""} <time datetime="${n.created.toISOString()}">${timeAgo(n.created)}</time></p>
          ${detail}
        </div>
      </a>
      ${n.type === "follow" && actor.id ? `<div class="note-action">${followButton(actor)}</div>` : ""}
      ${n.type === "friend_request" && actor.id && friendsIn.has(actor.id) ? `<div class="note-action">${friendButton(actor)}</div>` : ""}
      ${n.type === "follow_request" && actor.id && followAsks.has(actor.id) ? `<div class="note-action"><button class="outline-button" data-follow-answer="approve/${actor.id}">Approve</button><button class="text-button" data-follow-answer="decline/${actor.id}">Decline</button></div>` : ""}
    </li>`;
  }).join("");

  return {
    html: `${pageHead("Notifications", "")}
      ${notes.length ? `<ul class="note-list">${items}</ul>` : empty("All quiet", "Likes, replies, mentions, new followers, and friend and follow requests turn up here.", "general")}`,
    // Opening the page marks everything shown as read.
    after: async () => {
      const unread = notes.filter((n) => !n.read);
      if (!unread.length) return;
      const batch = writeBatch(db);
      unread.forEach((n) => batch.update(doc(db, "notifications", n.id), { read: true }));
      await batch.commit().catch(console.error);
    }
  };
}

// Stands in for someone who has deleted their account.
const GONE = { displayName: "Deleted account", username: "" };

/* ─── DMs ─────────────────────────────────────────────────────────────── */
// Can I start a conversation with this person? Mirrors mayStart() in firestore.rules.
function mayStartWith(person, followsMe) {
  const setting = Object.hasOwn(DM_SETTINGS, person.dms) ? person.dms : "following";
  const close = followsMe || friends.has(person.id);
  return setting !== "none" && (setting === "everyone" || (close && (setting === "following" || friends.has(person.id))));
}
let openThread = null; // { cid, other, msgs }: the conversation on screen, for its menus

function conversationListHTML() {
  const shown = conversations.filter((c) => isGroupChat(c) || !blocked.has(otherMemberId(c)));
  const invites = groupInvites.filter((i) => !blocked.has(i.from));
  const invitesHTML = invites.length ? `<h2 class="dm-list-head">Group invitations <span class="count">${invites.length}</span></h2>${invites.map((i) => {
    const from = profiles.get(i.from) || GONE;
    return `<div class="dm-invite">${groupTile(i.name)}<span class="dm-item-text"><strong>${escapeHTML(i.name)}</strong><small>From ${escapeHTML(from.displayName)}</small></span>
      <span class="dm-invite-actions"><button class="outline-button" data-group-invite="join/${escapeHTML(i.id)}">Join</button><button class="text-button" data-group-invite="decline/${escapeHTML(i.id)}">Decline</button></span></div>`;
  }).join("")}` : "";
  if (!shown.length) return invitesHTML || `<p class="dm-list-empty">No conversations yet.</p>`;
  const requests = shown.filter(isRequest), rest = shown.filter((c) => !isRequest(c));
  const head = invitesHTML || requests.length;
  return `${invitesHTML}${requests.length ? `<h2 class="dm-list-head">Requests <span class="count">${requests.length}</span></h2>${conversationItems(requests)}` : ""}${head && rest.length ? `<h2 class="dm-list-head">Conversations</h2>` : ""}${conversationItems(rest)}`;
}
const groupInitials = (name) => String(name || "").trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] || "").join("").toUpperCase();
const groupTile = (name, size = "") => `<span class="avatar group-tile ${size}" aria-hidden="true">${escapeHTML(groupInitials(name)) || icon("people")}</span>`;
function conversationItems(list) {
  const { arg } = currentRoute();
  return list.map((c) => {
    if (isGroupChat(c)) return groupItem(c, arg);
    const other = profiles.get(otherMemberId(c)) || { ...GONE, id: otherMemberId(c), username: "~" + otherMemberId(c) };
    const last = c.lastMessage;
    const preview = last ? (last.senderId === me.id ? "You: " : "") + last.body : "";
    const unread = isUnread(c) && !muted.has(other.id);
    return `<a class="dm-item${arg === other.username ? " active" : ""}${unread ? " unread" : ""}" href="#/dms/${encodeURIComponent(other.username)}">
      ${avatar(other)}
      <span class="dm-item-text">
        <span class="dm-item-top"><strong>${escapeHTML(other.displayName)}</strong>${c.updatedAt ? `<time>${timeAgo(toDate(c.updatedAt))}</time>` : ""}</span>
        <span class="dm-item-preview">${escapeHTML(preview.length > 70 ? preview.slice(0, 70) + "…" : preview)}</span>
      </span>
      ${unread ? `<span class="dm-dot" aria-label="Unread"></span>` : ""}
    </a>`;
  }).join("");
}

function groupItem(c, arg) {
  const last = c.lastMessage;
  const hidden = last && isHidden(last.senderId);
  const who = !last ? "" : last.senderId === me.id ? "You: " : `${(profiles.get(last.senderId) || GONE).displayName}: `;
  const preview = !last ? plural(c.members.length, "person", "people") : hidden ? "A message you've hidden" : who + last.body;
  const unread = isUnread(c) && !hidden;
  return `<a class="dm-item${arg === "+" + c.id ? " active" : ""}${unread ? " unread" : ""}" href="#/dms/+${encodeURIComponent(c.id)}">
      ${groupTile(c.name)}
      <span class="dm-item-text">
        <span class="dm-item-top"><strong>${escapeHTML(c.name)}</strong>${c.updatedAt ? `<time>${timeAgo(toDate(c.updatedAt))}</time>` : ""}</span>
        <span class="dm-item-preview">${escapeHTML(preview.length > 70 ? preview.slice(0, 70) + "…" : preview)}</span>
      </span>
      ${unread ? `<span class="dm-dot" aria-label="Unread"></span>` : ""}
    </a>`;
}

async function renderDMs(username) {
  // Built when the page is drawn, not before its loading: the list may change meanwhile.
  const listPane = () => `<aside class="dm-sidebar">
    <div class="dm-title-row"><h1 class="dm-title">Messages</h1><button class="outline-button" data-new-group>${icon("people")}New group</button></div>
    <nav class="dm-list" id="dm-list" aria-label="Conversations">${conversationListHTML()}</nav>
  </aside>`;
  // "+<id>" is a group conversation.
  if (username?.startsWith("+")) return renderGroup(username.slice(1), listPane);

  if (!username) {
    // No conversation open: offer people who follow you.
    const { collection, query, where, limit, getDocs, db } = fb;
    const snap = await getDocs(query(collection(db, "follows"), where("followingId", "==", me.id), limit(50)));
    const ids = snap.docs.map((d) => d.data().followerId);
    await loadProfiles(ids);
    await loadProfiles([...friends]);
    const people = [...new Set([...friends, ...ids])].map((id) => profiles.get(id)).filter((p) => p && !blocked.has(p.id));
    return `<div class="dm-layout">${listPane()}
      <section class="dm-pane dm-start">
        <h2>Say hello</h2>
        <p class="muted">You can write first to your friends and anyone who follows you, unless they've changed who can message them. Some people take messages from anyone, as requests. Who can write to you is in <a class="text-button" href="#/settings">Settings</a>.</p>
        ${people.length
          ? `<ul class="dm-people">${people.map((p) => `<li><a href="#/dms/${encodeURIComponent(p.username)}">${avatar(p, "sm")}<strong>${escapeHTML(p.displayName)}</strong><span>@${escapeHTML(p.username)}</span></a></li>`).join("")}</ul>`
          : `<p class="dm-none">No friends or followers yet. When you have some, you'll find them here.</p>`}
      </section></div>`;
  }

  // "~<id>" is a conversation with an account that has been deleted.
  const other = username.startsWith("~") ? { ...GONE, id: username.slice(1), gone: true } : await profileByUsername(username);
  if (!other || other.id === me.id) {
    return `<div class="dm-layout">${listPane()}<section class="dm-pane">${empty("Nobody by that name", `There's no @${escapeHTML(username)} on RUNE.`)}</section></div>`;
  }
  const { doc, getDoc, db } = fb;
  const cid = conversationId(me.id, other.id);
  const [conv, followsMe] = await Promise.all([
    getDoc(doc(db, "conversations", cid)),
    getDoc(doc(db, "follows", `${other.id}_${me.id}`))
  ]);
  const isBlocked = blocked.has(other.id);
  const canWrite = !isBlocked && !other.gone && (conv.exists() || mayStartWith(other, followsMe.exists()));
  const waitingOnMe = conv.exists() && conv.data().pending === me.id;
  const waitingOnThem = conv.exists() && conv.data().pending === other.id;
  const profileLink = `#/u/${encodeURIComponent(other.username)}`;
  const setting = Object.hasOwn(DM_SETTINGS, other.dms) ? other.dms : "following";
  const locked = other.gone ? "This account has been deleted."
    : isBlocked ? `You've blocked @${escapeHTML(other.username)}. <button class="text-button" data-safety="unblock/${other.id}">Unblock</button>`
    : setting === "none" ? `@${escapeHTML(other.username)} isn't taking new messages.`
    : setting === "friends" ? `@${escapeHTML(other.username)} only takes messages from friends.`
    : `You can write to @${escapeHTML(other.username)} once they follow you, or you're friends.`;

  const html = `<div class="dm-layout thread-open">${listPane()}
    <section class="dm-pane dm-thread" aria-label="Conversation with ${escapeHTML(other.displayName)}">
      <header class="dm-thread-head">
        <a class="dm-back" href="#/dms" aria-label="All conversations" title="All conversations">${icon("back")}</a>
        ${other.gone ? `<span class="dm-thread-who">${avatar(other)}<strong>Deleted account</strong></span>` : `<a href="${profileLink}" class="dm-thread-who">${avatar(other)}<span><strong>${escapeHTML(other.displayName)}</strong><small>@${escapeHTML(other.username)}</small></span></a>`}
        ${conv.exists() && !conv.data().pending && !isBlocked && !other.gone && calls?.supported ? `<button class="icon-button" data-call="${other.id}" data-call-kind="voice" aria-label="Voice call with ${escapeHTML(other.displayName)}" title="Voice call">${icon("phone")}</button><button class="icon-button" data-call="${other.id}" data-call-kind="video" aria-label="Video call with ${escapeHTML(other.displayName)}" title="Video call">${icon("video")}</button>` : ""}
        <button class="icon-button" ${other.gone ? "hidden " : ""}data-menu="person/${other.id}" aria-haspopup="menu" aria-label="More for @${escapeHTML(other.username)}" title="More">${icon("more")}</button>
      </header>
      <div class="dm-messages" id="dm-messages" aria-live="polite">${conv.exists() ? loading() : `<p class="dm-hello">${canWrite ? `You and ${escapeHTML(other.displayName)}, from the beginning.` : ""}</p>`}</div>
      ${waitingOnThem ? `<p class="dm-request-note">This is waiting as a request. @${escapeHTML(other.username)} sees it once they accept.</p>` : ""}
      ${waitingOnMe && !isBlocked
        ? `<div class="dm-request"><p><strong>${escapeHTML(other.displayName)} wants to message you.</strong> They won't know you've seen it unless you accept.</p>
            <div><button class="primary" data-dm-request="accept/${cid}">Accept</button><button class="outline-button" data-dm-request="block/${other.id}">Block</button></div></div>`
        : canWrite
        ? chatBox(`Write to ${escapeHTML(other.displayName)}`, `data-to="${other.id}" data-placeholder="Write to ${escapeHTML(other.displayName)}"`)
        : `<p class="dm-locked">${locked}</p>`}
    </section></div>`;

  return {
    html,
    after: (token) => {
      if (conv.exists()) watchThread(cid, other, token);
      $("#chat-text")?.focus();
    }
  };
}

const dayHTML = (when) => `<p class="dm-day">${when.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</p>`;
const clock = (when) => when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
function watchThread(cid, other, token, group = null) {
  const { collection, query, orderBy, limitToLast, onSnapshot, doc, updateDoc, serverTimestamp, db } = fb;
  pageUnsubs.push(onSnapshot(
    query(collection(db, "conversations", cid, "messages"), orderBy("createdAt"), limitToLast(200)),
    (snap) => {
      if (token !== renderToken) return;
      const box = $("#dm-messages");
      if (!box) return;
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      // In a group, messages from people I've blocked or muted are left out.
      const msgs = safeDocs(snap).map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) })).filter((m) => !group || !isHidden(m.senderId));
      openThread = { cid, other, group, msgs: new Map(msgs.map((m) => [m.id, m])) };
      let prev = null;
      const entries = [];
      msgs.forEach((m) => {
        const when = toDate(m.createdAt);
        const mine = m.senderId === me.id;
        const grouped = prev && prev.senderId === m.senderId && when - toDate(prev.createdAt) < 5 * 60 * 1000;
        const day = !prev || toDate(prev.createdAt).toDateString() !== when.toDateString();
        prev = m;
        if (day) entries.push([`day-${m.id}`, dayHTML(when)]);
        const sender = group && !mine && (!grouped || day) ? profiles.get(m.senderId) || GONE : null;
        entries.push([m.id, `<div class="dm-msg${mine ? " mine" : ""}${grouped && !day ? " grouped" : ""}">
            ${sender ? `<a class="dm-sender" href="${sender.username ? `#/u/${encodeURIComponent(sender.username)}` : "#/dms"}">${escapeHTML(sender.displayName)}</a>` : ""}
            ${mediaHTML(m)}${m.body ? `<p>${richText(m.body)}</p>` : ""}
            <time datetime="${when.toISOString()}" title="${when.toLocaleString()}">${clock(when)}</time>
            <button class="icon-button dm-more" data-menu="dm/${m.id}" aria-haspopup="menu" aria-label="More for this message" title="More">${icon("more")}</button>
          </div>`]);
      });
      patchList(box, entries.length ? entries : [["hello", `<p class="dm-hello">${group ? `The start of ${escapeHTML(group.name)}.` : `You and ${escapeHTML(other.displayName)}, from the beginning.`}</p>`]]);
      if (atBottom || msgs.at(-1)?.senderId === me.id || !box.dataset.scrolled) {
        box.scrollTop = box.scrollHeight;
        box.dataset.scrolled = "1";
      }
      // Mark as read when there's something new from them (but not a request: that waits until it's accepted).
      const c = conversations.find((x) => x.id === cid);
      if (c && isRequest(c)) return;
      if (!c || isUnread(c)) updateDoc(doc(db, "conversations", cid), { [`readAt.${me.id}`]: serverTimestamp() }).catch(() => {});
    },
    (e) => {
      console.error(e);
      const box = $("#dm-messages");
      if (box) box.innerHTML = `<p class="dm-hello">The messages didn't load. Reload to try again.</p>`;
    }
  ));
}

const sendGroupMessage = (form) => sendChat(form, async (body, attached) => {
  const { doc, collection, writeBatch, serverTimestamp, db } = fb;
  const convRef = doc(db, "conversations", form.dataset.group);
  const msgRef = doc(collection(convRef, "messages"));
  const addTurn = await takeTurn("message", msgRef.id);
  const batch = writeBatch(db);
  batch.set(msgRef, { senderId: me.id, body, createdAt: serverTimestamp(), ...attached });
  addTurn(batch);
  batch.update(convRef, { lastMessage: { body: body || wordless(attached), senderId: me.id, at: serverTimestamp() }, updatedAt: serverTimestamp(), [`readAt.${me.id}`]: serverTimestamp() });
  await batch.commit();
  announce({ kind: "message", cid: form.dataset.group, mid: msgRef.id });
});

const sendMessage = (form) => sendChat(form, async (body, attached) => {
  const { doc, collection, getDoc, writeBatch, serverTimestamp, db } = fb;
  const otherId = form.dataset.to;
  const cid = conversationId(me.id, otherId);
  const convRef = doc(db, "conversations", cid);
  const existed = (await getDoc(convRef)).exists();
  const msgRef = doc(collection(convRef, "messages"));
  const addTurn = await takeTurn("message", msgRef.id);
  const lastMessage = { body: body || wordless(attached), senderId: me.id, at: serverTimestamp() };
  // pending: a new conversation waits as a request unless they follow me or we're
  // friends, or if they've restricted me (which only the rules know, so try both).
  const write = async (pending) => {
    const batch = writeBatch(db);
    batch.set(msgRef, { senderId: me.id, body, createdAt: serverTimestamp(), ...attached });
    addTurn(batch);
    if (existed) batch.update(convRef, { lastMessage, updatedAt: serverTimestamp(), [`readAt.${me.id}`]: serverTimestamp() });
    else batch.set(convRef, { members: [me.id, otherId].sort(), createdAt: serverTimestamp(), updatedAt: serverTimestamp(), lastMessage, readAt: { [me.id]: serverTimestamp() }, ...(pending && { pending: otherId }) });
    await batch.commit();
  };
  if (existed) await write(false);
  else {
    const close = friends.has(otherId) || (await getDoc(doc(db, "follows", `${otherId}_${me.id}`))).exists();
    await write(!close).catch((e) => (close && e.code === "permission-denied" ? write(true) : Promise.reject(e)));
  }
  announce({ kind: "message", cid, mid: msgRef.id });
  if (!existed && form.isConnected) watchThread(cid, profiles.get(otherId), renderToken);
});

/* ─── Group conversations ─────────────────────────────────────────────── */
// Up to GROUP_MAX people. Whoever starts one is its owner, and nobody is put
// in a group without accepting an invitation first.
async function renderGroup(cid, listPane) {
  const shell = (inner) => `<div class="dm-layout thread-open">${listPane()}<section class="dm-pane">${inner}</section></div>`;
  const gone = shell(empty("This group isn't here", "It was closed, or you're not in it any more.", "", `<a class="outline-button" href="#/dms">All conversations</a>`));
  if (!SAFE_ID.test(cid)) return gone;
  const snap = await fb.getDoc(fb.doc(fb.db, "conversations", cid)).catch(() => null);
  if (!snap?.exists() || !isGroupChat(snap.data()) || !snap.data().members.includes(me.id)) return gone;
  const g = { id: cid, ...snap.data() };
  await loadProfiles(g.members);
  const others = g.members.filter((m) => m !== me.id).map((m) => profiles.get(m) || GONE);
  const names = others.length ? others.slice(0, 3).map((p) => p.displayName).join(", ") + (others.length > 3 ? ` and ${others.length - 3} more` : "") : "Just you so far";
  return {
    html: `<div class="dm-layout thread-open">${listPane()}
    <section class="dm-pane dm-thread" aria-label="${escapeHTML(g.name)}">
      <header class="dm-thread-head">
        <a class="dm-back" href="#/dms" aria-label="All conversations" title="All conversations">${icon("back")}</a>
        <button class="dm-thread-who as-button" data-group="people/${cid}" title="People in this group">${groupTile(g.name)}<span><strong>${escapeHTML(g.name)}</strong><small>${escapeHTML(names)}</small></span></button>
        <button class="icon-button" data-group="invite/${cid}" aria-label="Invite people" title="Invite people">${icon("plus")}</button>
        <button class="icon-button" data-menu="group/${cid}" aria-haspopup="menu" aria-label="More for this group" title="More">${icon("more")}</button>
      </header>
      <div class="dm-messages" id="dm-messages" aria-live="polite">${loading()}</div>
      ${chatBox(`Write to ${escapeHTML(g.name)}`, `data-group="${cid}" data-placeholder="Write to ${escapeHTML(g.name)}"`)}
    </section></div>`,
    after: (token) => {
      watchThread(cid, null, token, g);
      $("#chat-text")?.focus();
    }
  };
}
const groupNow = (cid) => conversations.find((c) => c.id === cid) || (openThread?.cid === cid ? { id: cid, ...openThread.group } : null);

function groupMenu(cid) {
  const g = groupNow(cid);
  if (!g) return [];
  return [
    { icon: "people", label: "People in this group", run: () => openGroupPeople(cid) },
    { icon: "plus", label: "Invite people", run: () => openGroupInvite(cid) },
    { icon: "pen", label: "Rename the group", run: () => openGroupRename(cid) },
    { icon: "door", label: "Leave the group", confirm: g.members.length === 1 ? "Leave and close it" : "Leave for good", danger: true, run: () => leaveGroup(cid) }
  ];
}
function groupAction(btn) {
  const [action, cid] = btn.dataset.group.split("/");
  if (action === "people") openGroupPeople(cid);
  else if (action === "invite") openGroupInvite(cid);
  else if (action === "remove") removeFromGroup(cid, btn.dataset.uid, btn);
  else if (action === "uninvite") fb.deleteDoc(fb.doc(fb.db, "groupInvites", `${cid}_${btn.dataset.uid}`)).then(() => { btn.closest("li")?.remove(); toast("Invitation taken back."); }, (e) => fail(e, "That didn't go through. Try again."));
}

function openNewGroup() {
  openSheet({
    title: "New group",
    intro: `A conversation for up to ${GROUP_MAX} people. You invite them next, and each one joins by accepting.`,
    fields: `<label for="group-name">Name</label><input id="group-name" name="name" maxlength="60" required placeholder="What it's for">`,
    submit: "Start it",
    run: async ({ name }) => {
      const { doc, collection, setDoc, serverTimestamp, db } = fb;
      name = name.trim();
      if (!name) throw new Notice("Give it a name.");
      checkMayAct();
      checkFilter(name);
      const ref = doc(collection(db, "conversations"));
      await setDoc(ref, { group: true, name, ownerId: me.id, members: [me.id], createdAt: serverTimestamp(), updatedAt: serverTimestamp(), readAt: { [me.id]: serverTimestamp() } });
      go(`/dms/+${ref.id}`);
      setTimeout(() => openGroupInvite(ref.id), 400);
    }
  });
}

function openGroupInvite(cid) {
  const g = groupNow(cid);
  if (!g) return;
  if (g.members.length >= GROUP_MAX) return toast(`The group is full: ${GROUP_MAX} people at most.`);
  openSheet({
    title: `Invite someone to ${escapeHTML(g.name)}`,
    intro: "They can be invited if they'd take a message from you: friends, people who follow you, and anyone who takes messages from everyone.",
    fields: `<label for="invite-name">Username</label><input id="invite-name" name="username" maxlength="31" required placeholder="@name" autocomplete="off">`,
    submit: "Invite",
    run: async ({ username }) => {
      const { doc, getDoc, setDoc, serverTimestamp, db } = fb;
      checkMayAct();
      const person = await profileByUsername(username.trim().replace(/^@/, "").toLowerCase());
      if (!person) throw new Notice(`There's nobody called @${escapeHTML(username.replace(/^@/, ""))}.`);
      if (person.id === me.id) throw new Notice("You're already in it.");
      if (g.members.includes(person.id)) throw new Notice(`@${escapeHTML(person.username)} is already in it.`);
      if (blocked.has(person.id)) throw new Notice(`You've blocked @${escapeHTML(person.username)}.`);
      const followsMe = (await getDoc(doc(db, "follows", `${person.id}_${me.id}`))).exists();
      if (!mayStartWith(person, followsMe)) throw new Notice(`@${escapeHTML(person.username)} doesn't take messages from you, so they can't be invited.`);
      try {
        await setDoc(doc(db, "groupInvites", `${cid}_${person.id}`), { cid, from: me.id, to: person.id, name: g.name, createdAt: serverTimestamp() });
        announce({ kind: "invite", id: `${cid}_${person.id}` });
      } catch (e) {
        if (e.code === "permission-denied") throw new Notice(`@${escapeHTML(person.username)} can't be invited to this group.`);
        throw e;
      }
      toast(`Invited @${person.username}. They'll join if they accept.`);
    }
  });
}

async function openGroupPeople(cid) {
  const g = groupNow(cid);
  if (!g) return;
  const { collection, query, where, getDocs, db } = fb;
  const invited = await getDocs(query(collection(db, "groupInvites"), where("cid", "==", cid))).then((s) => s.docs.map((d) => d.data()), (e) => { console.error(e); return []; });
  await loadProfiles([...g.members, ...invited.map((i) => i.to)]);
  const owner = g.ownerId === me.id;
  const row = (p, extra) => `<li class="person-row"><a href="#/u/${encodeURIComponent(p.username || "")}" class="person-link">${avatar(p)}<span><strong>${escapeHTML(p.displayName)}</strong><small>${p.username ? "@" + escapeHTML(p.username) : ""}</small></span></a><span class="person-actions">${extra}</span></li>`;
  openSheet({
    title: escapeHTML(g.name),
    intro: `${plural(g.members.length, "person", "people")}, of ${GROUP_MAX} at most.`,
    fields: `<ul class="group-people">${g.members.map((m) => {
      const p = profiles.get(m) || { ...GONE, id: m };
      const tag = m === g.ownerId ? `<span class="muted">Owner</span>` : "";
      return row(p, tag + (owner && m !== me.id ? `<button type="button" class="text-button danger" data-group="remove/${cid}" data-uid="${m}">Remove</button>` : ""));
    }).join("")}</ul>
    ${invited.length ? `<h3>Invited</h3><ul class="group-people">${invited.map((i) => row(profiles.get(i.to) || GONE, i.from === me.id || owner ? `<button type="button" class="text-button" data-group="uninvite/${cid}" data-uid="${i.to}">Take back</button>` : "")).join("")}</ul>` : ""}`,
    submit: "Done",
    run: async () => {}
  });
}

function openGroupRename(cid) {
  const g = groupNow(cid);
  if (!g) return;
  openSheet({
    title: "Rename the group",
    intro: "Everyone in it sees the new name.",
    fields: `<label for="group-rename">Name</label><input id="group-rename" name="name" maxlength="60" required value="${escapeHTML(g.name)}">`,
    submit: "Save",
    run: async ({ name }) => {
      name = name.trim();
      if (!name || name === g.name) return;
      checkMayAct();
      checkFilter(name);
      await fb.updateDoc(fb.doc(fb.db, "conversations", cid), { name });
      toast("Renamed");
      renderPage();
    }
  });
}

async function leaveGroup(cid) {
  const { doc, updateDoc, deleteDoc, arrayRemove, db } = fb;
  const g = groupNow(cid);
  if (!g) return;
  try {
    const ref = doc(db, "conversations", cid);
    const rest = g.members.filter((m) => m !== me.id);
    if (!rest.length) await deleteDoc(ref);
    else await updateDoc(ref, { members: arrayRemove(me.id), ...(g.ownerId === me.id && { ownerId: rest[0] }) });
    toast(`You've left ${g.name}.`);
    go("/dms");
  } catch (e) {
    fail(e, "You're still in the group. Try again.");
  }
}

async function removeFromGroup(cid, uid, btn) {
  if (!confirmed(btn, "Remove them?")) return;
  try {
    await fb.updateDoc(fb.doc(fb.db, "conversations", cid), { members: fb.arrayRemove(uid) });
    btn.closest("li")?.remove();
    toast(`Removed @${profiles.get(uid)?.username ?? ""}.`);
  } catch (e) {
    fail(e, "They're still in the group. Try again.");
  }
}

async function answerInvite(btn) {
  const { doc, writeBatch, deleteDoc, arrayUnion, serverTimestamp, db } = fb;
  const [action, id] = btn.dataset.groupInvite.split("/");
  const invite = groupInvites.find((i) => i.id === id);
  if (!invite) return;
  btn.disabled = true;
  try {
    if (action === "join") {
      const batch = writeBatch(db);
      batch.update(doc(db, "conversations", invite.cid), { members: arrayUnion(me.id), [`readAt.${me.id}`]: serverTimestamp() });
      batch.delete(doc(db, "groupInvites", id));
      await batch.commit();
      go(`/dms/+${invite.cid}`);
    } else {
      await deleteDoc(doc(db, "groupInvites", id));
      toast("Declined. They aren't told.");
    }
  } catch (e) {
    // The group may have filled up or closed since.
    if (action === "join") deleteDoc(doc(db, "groupInvites", id)).catch(() => {});
    fail(e, action === "join" ? "You couldn't join. The group may be full, or closed." : "That didn't go through. Try again.");
    btn.disabled = false;
  }
}

function dmMenu(mid) {
  const m = openThread?.msgs.get(mid);
  if (!m) return [];
  if (m.senderId === me.id) return [{ icon: "trash", label: "Delete message", confirm: "Delete it for good", danger: true, run: () => deleteDM(mid) }];
  return [{ icon: "flag", label: "Report this message", run: () => openReport("dm", mid) }];
}
async function deleteDM(mid) {
  const m = openThread.msgs.get(mid);
  try {
    await fb.deleteDoc(fb.doc(fb.db, "conversations", openThread.cid, "messages", mid));
    deleteMedia(validMedia(m));
    toast("Message deleted");
  } catch (e) {
    fail(e, "That message is still there. Try again.");
  }
}
async function answerRequest(btn) {
  const [what, id] = btn.dataset.dmRequest.split("/");
  if (what === "block") return setSafety("block", id, btn);
  btn.disabled = true;
  try {
    await fb.updateDoc(fb.doc(fb.db, "conversations", id), { pending: "" });
    toast("Accepted. You can write back now.");
    renderPage();
  } catch (e) {
    btn.disabled = false;
    fail(e);
  }
}

/* ─── Events (delegated once on the page container) ───────────────────── */
const page = $("#app"); // covers the page, the side rail and the dialogs

page.addEventListener("click", (e) => {
  const photo = e.target.closest("[data-photo]");
  if (photo && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
    const [postId, i] = photo.dataset.photo.split("/");
    if (openViewer(postId, Number(i))) e.preventDefault();
    return;
  }
  const file = e.target.closest("[data-save-file]");
  if (file && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); return saveFile(file); }
  const t = e.target.closest("button");
  if (!t || t.disabled) return;
  const d = t.dataset;
  if (hall?.onClick(t)) return;
  if ("historyBack" in d) history.length > 1 ? history.back() : go("/");
  else if (d.feed) { feedMode = d.feed; renderPage(); }
  else if (d.profileTab) { profileTab = d.profileTab; renderPage(); }
  else if ("compose" in d) {
    const { section, arg } = currentRoute();
    openComposer({ channelId: d.compose || (section === "c" && channels.some((c) => c.id === arg) ? arg : "") });
  }
  else if (d.quote) openComposer({ quoteId: d.quote, channelId: postCache.get(d.quote)?.channelId });
  else if ("removeQuote" in d) { pendingQuote = ""; renderComposerQuote(); }
  else if (d.save) toggleSave(t);
  else if (d.older) showOlder(t);
  else if ("refresh" in d) { renderPage(); window.scrollTo(0, 0); }
  else if (d.dropFollower) dropFollower(t);
  else if (d.replyTo) {
    const input = t.closest(".comment-area").querySelector(".comment-form input");
    if (!input) return;
    const at = `@${d.replyTo} `;
    if (!input.value.includes(at)) input.value = at + input.value;
    input.focus();
  }
  else if ("composeClip" in d) openComposer({ clipsOnly: true });
  else if ("closeDialog" in d) { if (!t.closest(".busy")) t.closest("dialog").close(); }
  else if (d.photoStep) { showPhoto(Number(d.photoStep)); $(`#viewer [data-photo-step="${d.photoStep}"]`).focus(); }
  else if (d.wall) { wallFilter = d.wall; $("#wall-box").innerHTML = wallHTML(); $(`[data-wall="${d.wall}"]`).focus(); }
  else if (d.copyLink) copyLink(d.copyLink);
  else if (d.vote) castVote(t);
  else if (d.release) releaseReply(t);
  else if ("pollToggle" in d) {
    const box = $("#composer-poll");
    if (box.hidden && pendingMedia.length) return composerError("A poll can't have photos or files as well.");
    box.hidden = !box.hidden;
    t.setAttribute("aria-pressed", String(!box.hidden));
    t.classList.toggle("active", !box.hidden);
    composerError();
    if (!box.hidden) box.querySelector("input").focus();
  }
  else if (d.friend) friendAction(t);
  else if ("updatesSeen" in d) { markUpdatesSeen(); if ("dismiss" in d) t.closest(".updates-note")?.remove(); return; }
  else if (d.extra) extraAction(t);
  else if (d.addSong) addSong(t);
  else if (d.preview) playPreview(t);
  else if (d.spotify) toggleSpotify(t);
  else if ("closeSpotify" in d) { const open = $("[data-spotify][aria-expanded=true]"); if (open) { toggleSpotify(open); open.focus(); } }
  else if (d.copyHandle) navigator.clipboard.writeText(d.copyHandle).then(() => toast(`Copied ${d.copyHandle}`), () => toast("Couldn't copy it."));
  else if (d.followAnswer) { t.disabled = true; answerFollow(...d.followAnswer.split("/")); }
  else if (d.privacyAll) setPostsPrivacy(t, d.privacyAll === "private");
  else if (d.dmRequest) answerRequest(t);
  else if ("newGroup" in d) openNewGroup();
  else if (d.groupInvite) answerInvite(t);
  else if (d.group) groupAction(t);
  else if (d.call) calls.startCall(d.call, d.callKind === "video");
  else if (d.admin) adminAction(t);
  else if (d.exportData !== undefined) exportData(t);
  else if (t.id === "settings-password") openChangePassword();
  else if (t.id === "settings-email") openChangeEmail();
  else if (t.id === "settings-appeal") openAppeal();
  else if (d.like) toggleLike(t);
  else if (d.join) toggleJoin(t);
  else if (d.follow) toggleFollow(t);
  else if (d.menu) openMenu(t);
  else if (d.menuItem) runMenuItem(t);
  else if (d.safety) setSafety(...d.safety.split("/"), t);
  else if (d.mod) moderate(t);
  else if (d.verify) {
    t.disabled = true;
    (d.verify === "send" ? sendVerification() : checkVerified()).finally(() => (t.disabled = false));
  }
  else if (d.removeChatFile) {
    letGo(chatFiles.splice(Number(d.removeChatFile), 1));
    renderChatFiles();
  }
  else if (d.removeMedia) {
    const [m] = pendingMedia.splice(Number(d.removeMedia), 1);
    if (m) letGo([m]);
    composerError();
    renderComposerMedia();
  }
  else if (d.expand) {
    const clamped = t.previousElementSibling.classList.toggle("clamped");
    t.textContent = clamped ? "Read the rest" : "Fold it up";
  } else if (d.commentToggle) {
    const area = $("#comments-" + d.commentToggle);
    if (area.classList.contains("hidden")) { openComments(d.commentToggle); area.querySelector("input")?.focus(); }
    else { area.classList.add("hidden"); t.setAttribute("aria-expanded", "false"); }
  } else if (t.id === "avatar-remove") {
    pendingAvatar = "";
    $("#avatar-preview").innerHTML = avatar({ displayName: $("#edit-name").value || me.displayName }, "lg");
    t.hidden = true;
  } else if (t.id === "settings-reset") {
    t.disabled = true;
    sendReset(me.email)
      .then(() => toast(`A link is on its way to ${me.email}`), (e) => fail(e, "The email didn't send. Try again."))
      .finally(() => (t.disabled = false));
  } else if (t.id === "settings-delete") {
    openDeleteAccount();
  } else if (t.id === "settings-logout") {
    t.disabled = true;
    logOut().catch((err) => { t.disabled = false; fail(err, "You're still logged in. Try again."); });
  }
});

page.addEventListener("change", async (e) => {
  if (e.target.id === "media-input") {
    const files = [...e.target.files];
    e.target.value = "";
    return addMedia(files);
  }
  if (e.target.id === "chat-input") {
    const files = [...e.target.files];
    e.target.value = "";
    return addChatFiles(files);
  }
  if (e.target.name === "theme") return setTheme(e.target.value);
  if (e.target.name === "font") return setType(e.target.value, typePref().size);
  if (e.target.name === "size") return setType(typePref().font, e.target.value);
  if (e.target.id === "post-channel") return keepDraft();
  if (e.target.id === "shortcuts-toggle") return setShortcuts(e.target.checked);
  if (e.target.id === "sounds-toggle") {
    try { e.target.checked ? localStorage.removeItem("rune-sounds") : localStorage.setItem("rune-sounds", "off"); } catch { /* private window */ }
    if (e.target.checked) chime("message", true);
    return;
  }
  if (e.target.id === "popups-toggle") return setPopupsOn(e.target.checked);
  if (e.target.id === "push-toggle") return setPush(e.target);
  if (e.target.dataset.pushType) return savePushChoice(e.target, { types: { [e.target.dataset.pushType]: e.target.checked } });
  if (e.target.id === "push-text") return savePushChoice(e.target, { showText: e.target.checked });
  if (e.target.id === "private-toggle") return setPrivate(e.target);
  if (e.target.id === "game-pick") {
    const other = e.target.value === "other";
    $("#game-name-field").hidden = !other;
    $("#game-handle-label").textContent = GAMES[e.target.value]?.[1] || "Name in the game";
    return;
  }
  if (e.target.id === "dm-setting") {
    const value = e.target.value, was = me.dms || "following";
    try {
      if (suspension) throw new Notice("A suspended account can't change its settings.");
      await fb.updateDoc(fb.doc(fb.db, "users", me.id), { dms: value });
      me.dms = value;
      toast("Saved");
    } catch (err) {
      e.target.value = was;
      fail(err, "That didn't save. Try again.");
    }
    return;
  }
  if (e.target.id !== "avatar-input") return;
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    pendingAvatar = await resizeAvatar(file);
    $("#avatar-preview").innerHTML = avatar({ displayName: me.displayName, avatar: pendingAvatar }, "lg");
    $("#avatar-remove").hidden = false;
    $("#profile-error").textContent = "";
  } catch (err) {
    console.error(err);
    $("#profile-error").textContent = /^(Pictures|That)/.test(err.message) ? err.message : "That picture won't open. Try another.";
  }
});

page.addEventListener("keydown", (e) => {
  if (e.target.id === "post-text" && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    $("#composer").requestSubmit();
  }
  // In messages, Enter sends and Shift + Enter adds a new line.
  if (e.target.id === "chat-text" && e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    e.target.form.requestSubmit();
  }
});

page.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector("[type=submit]");
  const { doc, collection, writeBatch, serverTimestamp, increment, db } = fb;

  if (f.id === "rail-search") {
    pendingSearch = f.querySelector("input").value.trim();
    return pendingSearch ? go("/explore") : undefined;
  }
  if (f.id === "profile-form") return saveProfile(f);
  if (f.id === "game-form") return addGame(f);
  if (f.id === "spotify-form") return addSpotify(f);
  const admin = { "admin-add-mod": addModerator, "admin-add-channel": addChannel, "admin-edit-channel": editChannel, "admin-filter": saveFilter }[f.id];
  if (admin) {
    btn.disabled = true;
    try { await admin(f); renderPage(); } catch (err) { fail(err); } finally { btn.disabled = false; }
    return;
  }
  if (f.id === "chat-form") return f.dataset.to ? sendMessage(f) : f.dataset.group ? sendGroupMessage(f) : hall.sendToRoom(f);

  if (f.id === "composer") {
    const text = $("#post-text");
    const body = text.value.trim();
    const items = [...pendingMedia];
    const clipsOnly = "clipsOnly" in f.dataset;
    if (clipsOnly && !items.length) return composerError("Choose a video first.");
    const pollOn = !$("#composer-poll")?.hidden;
    const choices = pollOn ? $$("[data-poll-choice]").map((i) => i.value.trim()).filter(Boolean) : [];
    if (pollOn && !body) { composerError("A poll needs a question. Write it in the box above."); return text.focus(); }
    if (pollOn && choices.length < 2) return composerError("A poll needs at least two choices.");
    if (pollOn && body.length > 500) return composerError("Keep a poll's question under 500 characters.");
    if (pollOn && items.length) return composerError("A poll can't have photos or files as well.");
    if (!body && !items.length) return text.focus();
    try { checkFilter(body); } catch (err) { return composerError(err.message); }
    composerError();
    btn.disabled = true;
    f.classList.add("busy");
    const uploaded = [];
    const ref = doc(collection(db, "posts"));
    try {
      checkMayAct();
      if (items.length) await takeTurn("post", ref.id, body); // find out before uploading anything
      await uploadAll(items, uploaded, (percent) => { btn.textContent = `Uploading ${percent}%`; });
      if (items.length) btn.textContent = "Publishing…";
      const post = {
        authorId: me.id, authorUsername: me.username, authorName: me.displayName,
        channelId: $("#post-channel").value, body,
        createdAt: serverTimestamp(), likeCount: 0, commentCount: 0,
        private: me.private === true, words: wordsIn(body, ...(pollOn ? choices : []))
      };
      if (uploaded.length) {
        post.media = uploaded;
        post.mediaIds = uploaded.map((m) => m.id); // lets the Worker check that a file is in use
        post.kind = { video: "clip", image: "photo", file: "files" }[uploaded[0].type];
      }
      if (pollOn) {
        post.kind = "poll";
        post.poll = { options: choices, counts: Object.fromEntries(choices.map((_, i) => [POLL_KEYS[i], 0])) };
      }
      const replies = $("#post-replies")?.value;
      if (replies && replies !== "all" && Object.hasOwn(REPLY_SETTINGS, replies)) post.replies = replies;
      const tags = tagsIn(body);
      if (tags.length) post.tags = tags;
      const quoteId = pendingQuote;
      if (quoteId) post.quoteId = quoteId;
      const addTurn = await takeTurn("post", ref.id, body);
      const batch = writeBatch(db);
      batch.set(ref, post);
      addTurn(batch);
      await batch.commit();
      const quotedAuthor = quoteId && quoted.get(quoteId)?.authorId;
      discardDraft();
      if (!clipsOnly) forgetDraft();
      tellPeople(body, { postId: ref.id, quotedAuthor });
      toast(post.kind === "clip" ? "Clip published" : post.kind === "poll" ? "Poll published" : "Post published");
      // Show it, unless that would interrupt something like a half-written message.
      if (["home", "explore", "c", "u", "clips"].includes(currentRoute().section)) { renderPage(); window.scrollTo(0, 0); }
    } catch (err) {
      deleteMedia(uploaded);
      if (err instanceof Error && !err.code) composerError(err.message);
      else {
        console.error(err);
        composerError(isNetworkError(err) ? OFFLINE_MSG : "RUNE didn't accept that post. Nothing is lost; try again in a moment.");
      }
      btn.disabled = false;
      btn.textContent = "Publish";
      f.classList.remove("busy");
    }
  } else if (f.dataset.comment) {
    const postId = f.dataset.comment;
    const input = f.querySelector("input");
    const body = input.value.trim();
    if (!body) return;
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      checkMayAct();
      checkFilter(body);
      const ref = doc(collection(db, "posts", postId, "comments"));
      const addTurn = await takeTurn("reply", ref.id, body);
      const postAuthor = f.closest(".post")?.dataset.author;
      // held: the post's author has restricted me. The rules insist the reply
      // says so; this browser can't read restrictions, so it finds out by trying.
      const write = async (held) => {
        const batch = writeBatch(db);
        batch.set(ref, { authorId: me.id, authorUsername: me.username, authorName: me.displayName, body, createdAt: serverTimestamp(), private: postCache.get(postId)?.private === true, ...(held && { held: true }) });
        batch.update(doc(db, "posts", postId), { commentCount: increment(1), lastCommentId: ref.id });
        addTurn(batch);
        const notify = !held && postAuthor && postAuthor !== me.id;
        if (notify) {
          batch.set(doc(db, "notifications", `comment_${ref.id}`), {
            type: "comment", actorId: me.id, recipientId: postAuthor, postId, commentId: ref.id, read: false, createdAt: serverTimestamp()
          });
        }
        await batch.commit();
        if (notify) announce({ kind: "notice", nid: `comment_${ref.id}` });
      };
      await write(false).catch(async (e) => {
        if (e.code !== "permission-denied" || !postAuthor || postAuthor === me.id) throw e;
        await write(true).catch((again) => {
          const p = postCache.get(postId);
          if (again.code === "permission-denied" && p && replySetting(p) !== "all") throw new Notice(replyLimitText(p));
          throw again;
        });
      });
      input.value = "";
      tellPeople(body, { postId, commentId: ref.id, told: [postAuthor] });
      bumpCommentCount(postId, 1);
      loadComments(postId);
    } catch (err) {
      fail(err, "That reply didn't go through.");
    } finally {
      btn.disabled = false;
    }
  }
});

let searchTimer;
page.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.alt) { pendingMedia[Number(t.dataset.alt)].alt = t.value; return; }
  if (t.id === "song-search") return searchSongs(t.value);
  if (t.id === "edit-status") { $("#status-count").textContent = `${t.value.length}/80`; return; }
  if (t.id === "post-text") {
    if (!("clipsOnly" in $("#composer").dataset)) keepDraft();
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, innerHeight * 0.5) + "px";
    const left = 5000 - t.value.length;
    const long = t.value.length > LONG_POST;
    $("#composer").classList.toggle("long", long);
    $("#char-count").textContent = left < 500 ? `${left} characters left` : long ? `Long post, ${readingTime(t.value)}` : "";
    $("#char-count").classList.toggle("warn", left < 500);
  } else if (t.id === "chat-text") {
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 200) + "px";
  } else if (t.id === "community-search") {
    hall.filterOpen(t.value);
  } else if (t.id === "edit-bio") {
    $("#bio-count").textContent = `${t.value.length}/280`;
  } else if (t.id === "channel-search") {
    const q = t.value.toLowerCase();
    const list = channels.filter((c) => (c.name + " " + c.description).toLowerCase().includes(q));
    $("#channel-list").innerHTML = list.length
      ? list.map(channelBlock).join("")
      : `<p class="no-results">No channel called “${escapeHTML(t.value)}”.</p>`;
  } else if (t.id === "explore-search") {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runExploreSearch(t.value.trim()), 250);
  }
});

/* ─── Actions ─────────────────────────────────────────────────────────── */
// The copies of a post kept for menus, redrawing and search. (Often the same object.)
const cachedPosts = (id) => new Set([postCache.get(id), exploreCache?.find((p) => p.id === id)].filter(Boolean));

// Tells the people named in a text, and the author of a quoted post. Sent after
// the post itself, so one that's refused (say, by a block) doesn't stop it.
async function tellPeople(body, { postId, commentId = "", quotedAuthor = "", told = [] }) {
  const { doc, setDoc, serverTimestamp, db } = fb;
  const done = new Set([me.id, ...told]);
  const send = (id, notice) => setDoc(doc(db, "notifications", id), { ...notice, actorId: me.id, postId, read: false, createdAt: serverTimestamp() }).then(() => announce({ kind: "notice", nid: id })).catch(() => {});
  if (quotedAuthor && !done.has(quotedAuthor)) {
    done.add(quotedAuthor);
    await send(`quote_${postId}`, { type: "quote", recipientId: quotedAuthor });
  }
  for (const name of namesIn(body)) {
    const person = await profileByUsername(name).catch(() => null);
    if (!person || done.has(person.id)) continue;
    done.add(person.id);
    await send(`mention_${commentId || postId}_${person.id}`, { type: "mention", recipientId: person.id, ...(commentId && { commentId }) });
  }
}

function openEditor(id) {
  const p = postCache.get(id);
  openSheet({
    title: "Edit post", submit: "Save changes",
    intro: "It will be marked as edited. Likes and replies stay.",
    fields: `<label for="edit-body" class="visually-hidden">Your post</label><textarea id="edit-body" name="body" rows="9" maxlength="5000">${escapeHTML(p.body)}</textarea>`,
    run: async (form) => {
      const body = form.body.replace(/\r\n/g, "\n").trim();
      if (!body && !p.kind) throw new Notice("A post needs some words. To take it down, delete it.");
      if (body === p.body) return;
      checkMayAct();
      const change = { body, tags: tagsIn(body), words: wordsIn(body, ...(p.poll?.options || [])) };
      await fb.updateDoc(fb.doc(fb.db, "posts", id), { ...change, editedAt: fb.serverTimestamp() });
      const now = new Date();
      cachedPosts(id).forEach((c) => Object.assign(c, change, { editedAt: { toDate: () => now } }));
      tellPeople(body, { postId: id });
      redrawPost(id);
      toast("Changes saved");
    }
  });
}

function bumpCommentCount(postId, by) {
  const btn = $(`[data-comment-toggle="${postId}"]`);
  if (btn) setCount(btn, Number(btn.dataset.count) + by, "reply");
  cachedPosts(postId).forEach((p) => (p.commentCount += by));
}

function openComments(postId) {
  const area = $("#comments-" + postId);
  if (!area) return;
  area.classList.remove("hidden");
  $(`[data-comment-toggle="${postId}"]`).setAttribute("aria-expanded", "true");
  loadComments(postId);
}

async function copyLink(postId) {
  const url = `${location.origin}${location.pathname}#/p/${postId}`;
  if (navigator.share && matchMedia("(pointer: coarse)").matches) return navigator.share({ url }).catch(() => {}); // closing the share sheet isn't an error
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied");
  } catch (e) {
    fail(e, "Your browser wouldn't copy the link.");
  }
}

// One at a time, like follows: each like counts on from the one before it.
let likeQueue = Promise.resolve();
function toggleLike(btn) {
  if (btn.dataset.busy) return;
  btn.dataset.busy = "1";
  likeQueue = likeQueue.then(() => me && changeLike(btn));
}
async function changeLike(btn) {
  if (!btn.classList.contains("liked")) {
    try { checkMayAct(); } catch (e) { delete btn.dataset.busy; return fail(e); }
  }
  const { doc, writeBatch, serverTimestamp, increment, db } = fb;
  const postId = btn.dataset.like;
  const wasLiked = btn.classList.contains("liked");
  const likeRef = doc(db, "likes", `${postId}_${me.id}`);
  const postAuthor = btn.closest(".post")?.dataset.author;
  const notifyRef = postAuthor && postAuthor !== me.id ? doc(db, "notifications", `like_${postId}_${me.id}`) : null;
  // Show the result straight away, and put it back if the write fails.
  const before = Number(btn.dataset.count);
  const show = (liked, count) => {
    btn.classList.toggle("liked", liked);
    btn.classList.toggle("just-liked", liked && !wasLiked);
    btn.setAttribute("aria-pressed", String(liked));
    setCount(btn, count, "like");
  };
  show(!wasLiked, before + (wasLiked ? -1 : 1));
  try {
    const addTurn = wasLiked ? null : await takeTurn("like", likeRef.id);
    // The like and the counter change are one write; the rules check they match.
    const write = async (withNotice) => {
      const batch = writeBatch(db);
      addTurn?.(batch);
      if (wasLiked) batch.delete(likeRef);
      else batch.set(likeRef, { postId, uid: me.id, createdAt: serverTimestamp() });
      batch.update(doc(db, "posts", postId), { likeCount: increment(wasLiked ? -1 : 1) });
      if (withNotice) batch.set(notifyRef, { type: "like", actorId: me.id, recipientId: postAuthor, postId, read: false, createdAt: serverTimestamp() });
      await batch.commit();
      if (withNotice) announce({ kind: "notice", nid: notifyRef.id });
    };
    if (wasLiked) {
      await write(false);
      if (notifyRef) fb.deleteDoc(notifyRef).catch(() => {}); // it may already be gone
    } else {
      // If an old notice for this like still exists, like without a new one.
      await write(!!notifyRef).catch((e) => (notifyRef && e.code === "permission-denied" ? write(false) : Promise.reject(e)));
    }
    cachedPosts(postId).forEach((p) => { p.liked = !wasLiked; p.likeCount += wasLiked ? -1 : 1; });
  } catch (err) {
    show(wasLiked, before);
    fail(err, "That didn't go through. Try again.");
  } finally {
    delete btn.dataset.busy;
  }
}

async function deletePost(postId) {
  try {
    await fb.deleteDoc(fb.doc(fb.db, "posts", postId));
    deleteMedia(validMedia(postCache.get(postId) || {}));
    dropPost(postId);
    quoted.set(postId, null);
    if (me.pinned === postId) fb.updateDoc(fb.doc(fb.db, "users", me.id), { pinned: "" }).then(() => (me.pinned = ""), console.error);
    toast("Post deleted");
  } catch (err) {
    fail(err, "That post is still there. Try again.");
  }
}

// Takes a post off the page once it's gone.
function dropPost(postId) {
  $$(`article[data-post="${postId}"]`).forEach((el) => {
    el.classList.add("removing");
    setTimeout(() => el.remove(), 180);
  });
  if (exploreCache) exploreCache = exploreCache.filter((p) => p.id !== postId);
  clipOrder = clipOrder.filter((id) => id !== postId);
  const { section, arg } = currentRoute();
  if (arg === postId) go(section === "clips" ? "/clips" : "/");
}

async function deleteComment(commentId) {
  const { postId } = commentCache.get(commentId);
  const { doc, writeBatch, increment, db } = fb;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "posts", postId, "comments", commentId));
    batch.update(doc(db, "posts", postId), { commentCount: increment(-1), lastRemovedCommentId: commentId });
    await batch.commit();
    const postAuthor = postCache.get(postId)?.authorId;
    if (postAuthor && postAuthor !== me.id) fb.deleteDoc(doc(db, "notifications", `comment_${commentId}`)).catch(() => {});
    dropComment(commentId);
    toast("Reply deleted");
  } catch (err) {
    fail(err, "That reply is still there. Try again.");
  }
}

function openReplyEditor(commentId) {
  const c = commentCache.get(commentId);
  openSheet({
    title: "Edit reply", submit: "Save changes", intro: "It will be marked as edited.",
    fields: `<label for="edit-reply" class="visually-hidden">Your reply</label><textarea id="edit-reply" name="body" rows="4" maxlength="1000">${escapeHTML(c.body)}</textarea>`,
    run: async (form) => {
      const body = form.body.replace(/\r\n/g, "\n").trim();
      if (!body) throw new Notice("A reply needs some words. To take it down, delete it.");
      if (body === c.body) return;
      checkMayAct();
      checkFilter(body);
      await fb.updateDoc(fb.doc(fb.db, "posts", c.postId, "comments", commentId), { body, editedAt: fb.serverTimestamp() });
      Object.assign(c, { body, editedAt: new Date() });
      loadComments(c.postId);
      toast("Changes saved");
    }
  });
}
// Lets a held reply through: everyone can see it now.
async function releaseReply(btn) {
  const [postId, commentId] = btn.dataset.release.split("/");
  btn.disabled = true;
  try {
    await fb.updateDoc(fb.doc(fb.db, "posts", postId, "comments", commentId), { held: false });
    toast("Everyone can see that reply now");
    loadComments(postId);
  } catch (e) {
    btn.disabled = false;
    fail(e);
  }
}

// A vote counts once, and can't be changed.
async function castVote(btn) {
  const [postId, choice] = btn.dataset.vote.split("/");
  const buttons = $$(`[data-vote^="${postId}/"]`);
  try {
    checkMayAct();
    const { doc, writeBatch, serverTimestamp, increment, db } = fb;
    buttons.forEach((b) => (b.disabled = true));
    const batch = writeBatch(db);
    batch.set(doc(db, "votes", `${postId}_${me.id}`), { postId, uid: me.id, choice, createdAt: serverTimestamp() });
    batch.update(doc(db, "posts", postId), { [`poll.counts.${choice}`]: increment(1) });
    await batch.commit();
    cachedPosts(postId).forEach((p) => { p.myVote = choice; p.poll.counts[choice] = (Number(p.poll.counts[choice]) || 0) + 1; });
    redrawPost(postId);
  } catch (e) {
    buttons.forEach((b) => (b.disabled = false));
    fail(e, "Your vote didn't count. Try again.");
  }
}

const NO_REPLIES = `<p class="muted">No replies yet.</p>`;
function dropComment(commentId) {
  const { postId } = commentCache.get(commentId);
  $(`[data-comment-id="${commentId}"]`)?.remove();
  bumpCommentCount(postId, -1);
  const list = $(`#comments-${postId} .comment-list`);
  if (list && !list.querySelector(".comment")) list.innerHTML = NO_REPLIES;
}

async function loadComments(postId) {
  const list = $(`#comments-${postId} .comment-list`);
  if (!list) return;
  list.innerHTML = loading();
  const { collection, query, orderBy, getDocs, db } = fb;
  try {
    const snap = await getDocs(query(collection(db, "posts", postId, "comments"), orderBy("createdAt")));
    const postAuthor = postCache.get(postId)?.authorId;
    // A held reply (from someone the post's author restricted) is only shown to the two of them.
    const comments = safeDocs(snap).map((d) => ({ id: d.id, postId, ...d.data() }))
      .filter((c) => !isHidden(c.authorId) && (!c.held || c.authorId === me.id || postAuthor === me.id));
    comments.forEach((c) => commentCache.set(c.id, c));
    await loadProfiles(comments.map((c) => c.authorId));
    list.innerHTML = comments.length
      ? comments.map((c) => {
          const a = profiles.get(c.authorId) || { displayName: c.authorName, username: c.authorUsername };
          const when = toDate(c.createdAt);
          const link = `#/u/${encodeURIComponent(a.username)}`;
          const heldForMe = c.held && postAuthor === me.id && c.authorId !== me.id;
          return `<div class="comment${heldForMe ? " held" : ""}" data-comment-id="${c.id}">
            <a href="${link}" tabindex="-1" aria-hidden="true">${avatar(a, "sm")}</a>
            <div class="comment-body">
              <div class="comment-meta"><a href="${link}" class="author-link"><strong>${escapeHTML(a.displayName)}</strong></a>
                <time datetime="${when.toISOString()}">${timeAgo(when)}</time>${c.editedAt ? `<span class="edited">edited</span>` : ""}
                <button class="comment-more" data-menu="comment/${c.id}" aria-haspopup="menu" aria-label="More for this reply" title="More">${icon("more")}</button>
              </div>
              ${heldForMe ? `<p class="held-note">${icon("restrict")}Held back. Only you and @${escapeHTML(a.username)} can see it. <button class="text-button" data-release="${postId}/${c.id}">Show it to everyone</button></p>` : ""}
              <p>${richText(c.body)}</p>
              ${c.authorId === me.id ? "" : `<button class="reply-back" data-reply-to="${escapeHTML(a.username)}">Reply</button>`}
            </div>
          </div>`;
        }).join("")
      : NO_REPLIES;
  } catch (err) {
    console.error(err);
    list.innerHTML = `<p class="muted">The replies didn't load.</p>`;
  }
}

async function toggleJoin(btn) {
  const { doc, setDoc, deleteDoc, serverTimestamp, db } = fb;
  const id = btn.dataset.join;
  const c = channels.find((x) => x.id === id);
  const wasJoined = joined.has(id);
  const ref = doc(db, "channelMembers", `${id}_${me.id}`);
  btn.disabled = true;
  try {
    if (wasJoined) await deleteDoc(ref);
    else await setDoc(ref, { channelId: id, uid: me.id, joinedAt: serverTimestamp() });
  } catch (err) {
    btn.disabled = false;
    return fail(err, "That didn't go through. Try again.");
  }
  if (wasJoined) { joined.delete(id); c.members = Math.max(0, c.members - 1); }
  else { joined.add(id); c.members++; }
  toast(wasJoined ? `You've left ${c.name}` : `You've joined ${c.name}`);
  $$(`.join-button[data-join="${id}"]`).forEach((b) => (b.outerHTML = joinButton(c)));
  $$(`.start-tile[data-join="${id}"]`).forEach((b) => { b.disabled = false; b.setAttribute("aria-pressed", String(!wasJoined)); });
  $$(`[data-members="${id}"]`).forEach((el) => (el.textContent = plural(c.members, "member")));
  renderSideChannels();
}

// One at a time: each follow has to count on from the one before it.
let followQueue = Promise.resolve();
function toggleFollow(btn) {
  btn.disabled = true;
  followQueue = followQueue.then(() => me && changeFollow(btn));
}
async function changeFollow(btn) {
  const { doc, writeBatch, deleteDoc, serverTimestamp, db } = fb;
  const uid = btn.dataset.follow;
  const was = following.has(uid);
  const ref = doc(db, "follows", `${me.id}_${uid}`);
  const notifyRef = doc(db, "notifications", `follow_${me.id}_${uid}`);
  const person = profiles.get(uid);
  btn.disabled = true;
  try {
    // A private account: ask, or take back the asking.
    if (!was && (person?.private || followAsked.has(uid))) {
      const askRef = doc(db, "followRequests", `${me.id}_${uid}`);
      const askNote = doc(db, "notifications", `followreq_${me.id}_${uid}`);
      const asked = followAsked.has(uid);
      if (asked) {
        await deleteDoc(askRef);
        deleteDoc(askNote).catch(() => {});
        followAsked.delete(uid);
      } else {
        checkMayAct();
        const addTurn = await takeTurn("follow", `ask_${uid}`);
        const batch = writeBatch(db);
        addTurn(batch);
        batch.set(askRef, { from: me.id, to: uid, createdAt: serverTimestamp() });
        batch.set(askNote, { type: "follow_request", actorId: me.id, recipientId: uid, read: false, createdAt: serverTimestamp() });
        await batch.commit();
        announce({ kind: "notice", nid: askNote.id });
        followAsked.add(uid);
      }
      $$(`[data-follow="${uid}"]`).forEach((b) => {
        b.textContent = followLabel(person || { id: uid, private: true });
        b.classList.toggle("is-joined", !asked);
        b.setAttribute("aria-pressed", String(!asked));
      });
      toast(asked ? "Request taken back." : `Asked. @${person?.username ?? ""} will decide.`);
      return;
    }
    if (was) {
      await deleteDoc(ref);
      deleteDoc(notifyRef).catch(() => {}); // it may already be gone
    } else {
      checkMayAct();
      const addTurn = await takeTurn("follow", uid);
      const write = async (withNotice) => {
        const batch = writeBatch(db);
        addTurn(batch);
        batch.set(ref, { followerId: me.id, followingId: uid, createdAt: serverTimestamp() });
        if (withNotice) batch.set(notifyRef, { type: "follow", actorId: me.id, recipientId: uid, read: false, createdAt: serverTimestamp() });
        await batch.commit();
        if (withNotice) announce({ kind: "notice", nid: notifyRef.id });
      };
      await write(true).catch((e) => (e.code === "permission-denied" ? write(false) : Promise.reject(e)));
    }
    if (was) following.delete(uid); else following.add(uid);
    $$(`[data-follow="${uid}"]`).forEach((b) => {
      b.textContent = was ? followLabel(person || { id: uid }) : "Following";
      b.classList.toggle("is-joined", !was);
      b.setAttribute("aria-pressed", String(!was));
    });
    const count = $("#follower-count");
    if (count && currentRoute().section === "u") {
      const n = Math.max(0, Number(count.dataset.count) + (was ? -1 : 1));
      count.dataset.count = n;
      count.textContent = n;
      count.nextSibling.textContent = n === 1 ? " follower" : " followers";
    }
    const who = profiles.get(uid);
    toast(was ? `You've stopped following @${who?.username ?? ""}` : `You're following @${who?.username ?? ""}`);
  } catch (err) {
    fail(err, "That didn't go through. Try again.");
  } finally {
    btn.disabled = false;
  }
}


/* ─── Private accounts ────────────────────────────────────────────────── */
// Posts and replies from before private accounts and search have neither field,
// so the feeds (which ask for private == false) leave them out. This adds them:
// my own, once per device, or everyone's from the admins' Upkeep tab.
async function upkeep(everyone = false, say = () => {}) {
  const { collection, collectionGroup, query, where, orderBy, startAfter, limit, getDocs, getDoc, writeBatch, doc, db } = fb;
  let done = 0;
  const pages = async function* (base) {
    let after = null;
    for (;;) {
      const snap = await getDocs(query(base, ...(everyone ? [] : [where("authorId", "==", me.id)]), orderBy("createdAt"), ...(after ? [startAfter(after)] : []), limit(100)));
      if (!snap.docs.length) return;
      yield snap.docs;
      after = snap.docs.at(-1);
    }
  };
  for await (const docs of pages(collection(db, "posts"))) {
    const old = docs.filter((d) => !("private" in d.data()));
    if (!old.length) continue;
    const batch = writeBatch(db);
    old.forEach((d) => batch.update(d.ref, { private: false, words: wordsIn(d.data().body || "", ...(d.data().poll?.options || [])) }));
    await batch.commit();
    done += old.length;
    say(`${done} so far…`);
  }
  const privacy = new Map(); // post id -> its privacy, or null if I can't see it
  for await (const docs of pages(collectionGroup(db, "comments"))) {
    const old = docs.filter((d) => !("private" in d.data()));
    for (const d of old) {
      const postId = d.ref.parent.parent.id;
      if (!privacy.has(postId)) privacy.set(postId, await getDoc(doc(db, "posts", postId)).then((p) => (p.exists() ? p.data().private === true : null), () => null));
    }
    const ready = old.filter((d) => privacy.get(d.ref.parent.parent.id) !== null);
    for (let i = 0; i < ready.length; i += 15) { // each one's check reads its post
      const batch = writeBatch(db);
      ready.slice(i, i + 15).forEach((d) => batch.update(d.ref, { private: privacy.get(d.ref.parent.parent.id) }));
      await batch.commit();
      done += Math.min(15, ready.length - i);
      say(`${done} so far…`);
    }
  }
  return done;
}
// Admins do everyone's, so older posts come back without anyone remembering the Upkeep tab.
function upkeepMine() {
  const key = `rune-upkeep-2-${me.id}`;
  try { if (localStorage.getItem(key)) return; } catch { return; }
  upkeep(isAdmin).then((n) => {
    try { localStorage.setItem(key, "1"); } catch { /* private window */ }
    if (n && isAdmin) toast(`Older posts are back in the feeds: ${plural(n, "post and reply", "posts and replies")} brought up to date.`);
    if (n && ["home", "explore"].includes(currentRoute().section)) renderPage(window.scrollY);
  }, console.error);
}

// People asking to follow me, with Approve and Decline. Shown in Settings and
// on the Notifications page while my account is private.
function followAsksHTML() {
  const asks = [...followAsks].map((id) => profiles.get(id)).filter(Boolean);
  if (!followAsks.size) return `<h3>Follow requests</h3><p class="muted">Nobody's waiting.</p>`;
  return `<h3>Follow requests</h3>${asks.map((p) => personRow(p, false,
    `<button class="outline-button" data-follow-answer="approve/${p.id}">Approve</button><button class="text-button" data-follow-answer="decline/${p.id}">Decline</button>`).replace(followButton(p), "")).join("")}`;
}
async function answerFollow(action, uid) {
  const { doc, writeBatch, deleteDoc, serverTimestamp, db } = fb;
  const askRef = doc(db, "followRequests", `${uid}_${me.id}`);
  const name = `@${profiles.get(uid)?.username ?? ""}`;
  try {
    if (action === "approve") {
      const batch = writeBatch(db);
      batch.set(doc(db, "follows", `${uid}_${me.id}`), { followerId: uid, followingId: me.id, createdAt: serverTimestamp() });
      batch.delete(askRef);
      batch.set(doc(db, "notifications", `followok_${me.id}_${uid}`), { type: "follow_ok", actorId: me.id, recipientId: uid, read: false, createdAt: serverTimestamp() });
      await batch.commit();
      announce({ kind: "notice", nid: `followok_${me.id}_${uid}` });
      toast(`${name} follows you now.`);
    } else {
      await deleteDoc(askRef);
      toast("Declined. They aren't told.");
    }
    deleteDoc(doc(db, "notifications", `followreq_${uid}_${me.id}`)).catch(() => {});
    followAsks.delete(uid);
    renderPage(window.scrollY);
  } catch (e) {
    fail(e, "That didn't go through. Try again.");
  }
}
async function setPrivate(box) {
  box.disabled = true;
  try {
    await fb.updateDoc(fb.doc(fb.db, "users", me.id), { private: box.checked });
    me.private = box.checked;
    profiles.set(me.id, me);
    toast(box.checked
      ? "Your account is private. New posts are for your followers. Earlier ones stay as they were until you change them below."
      : "Your account is public. New posts are for everyone.");
    renderPage(window.scrollY);
  } catch (e) {
    box.checked = !box.checked;
    fail(e, "That didn't save. Try again.");
  } finally {
    box.disabled = false;
  }
}
// Changes every post I've written, and the replies under them, to private or public.
// My replies on other people's posts follow those posts, not me.
async function setPostsPrivacy(btn, value) {
  const { collection, query, where, getDocs, writeBatch, db } = fb;
  const label = value ? "Make all my posts private" : "Make all my posts public";
  if (!confirmed(btn, value ? "Make every post private?" : "Make every post public?")) return;
  btn.disabled = true;
  btn.textContent = "Working on it…";
  try {
    const mine = await getDocs(query(collection(db, "posts"), where("authorId", "==", me.id)));
    const changing = mine.docs.filter((d) => d.data().private !== value);
    for (let i = 0; i < changing.length; i += 100) {
      const batch = writeBatch(db);
      changing.slice(i, i + 100).forEach((d) => batch.update(d.ref, { private: value }));
      await batch.commit();
    }
    // The replies under them (each checked against its post, so they go after the posts).
    for (const post of mine.docs.filter((d) => d.data().commentCount)) {
      const replies = (await getDocs(collection(db, "posts", post.id, "comments"))).docs.filter((d) => d.data().private !== value);
      for (let i = 0; i < replies.length; i += 15) { // each reply's check reads its post
        const batch = writeBatch(db);
        replies.slice(i, i + 15).forEach((d) => batch.update(d.ref, { private: value }));
        await batch.commit();
      }
    }
    toast(changing.length ? `${plural(changing.length, "post")} changed.` : "They already were.");
  } catch (e) {
    fail(e, "Some didn't change. Try again.");
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

/* ─── Friends ─────────────────────────────────────────────────────────── */
// Friendship goes both ways: one asks, the other accepts. Asking shares the
// "follow" limit, and waits in the same queue as follows.
function changeFriend(action, uid) {
  followQueue = followQueue.then(() => me && doFriend(action, uid));
  return followQueue;
}
async function doFriend(action, uid) {
  const { doc, writeBatch, deleteDoc, serverTimestamp, db } = fb;
  const name = `@${profiles.get(uid)?.username ?? ""}`;
  const request = (from, to) => doc(db, "friendRequests", `${from}_${to}`);
  const note = (id) => doc(db, "notifications", id);
  const forget = (id) => deleteDoc(note(id)).catch(() => {}); // it may already be gone
  // Writes with a notification, or without one if an old one is in the way.
  const commit = async (build, noticeId, notice) => {
    const write = async (withNotice) => {
      const batch = writeBatch(db);
      build(batch);
      if (withNotice) batch.set(note(noticeId), { ...notice, actorId: me.id, recipientId: uid, read: false, createdAt: serverTimestamp() });
      await batch.commit();
      if (withNotice) announce({ kind: "notice", nid: noticeId });
    };
    await write(true).catch((e) => (e.code === "permission-denied" ? write(false) : Promise.reject(e)));
  };
  try {
    if (action === "ask" && friendsIn.has(uid)) action = "accept"; // they asked first
    if (action === "ask") {
      checkMayAct();
      const addTurn = await takeTurn("follow", `friend_${uid}`);
      await commit((b) => { addTurn(b); b.set(request(me.id, uid), { from: me.id, to: uid, createdAt: serverTimestamp() }); }, `friendreq_${me.id}_${uid}`, { type: "friend_request" });
      friendsOut.add(uid);
      toast(`Friend request sent to ${name}`);
    } else if (action === "accept") {
      checkMayAct();
      await commit((b) => {
        b.delete(request(uid, me.id));
        if (friendsOut.has(uid)) b.delete(request(me.id, uid));
        b.set(doc(db, "friends", pairId(me.id, uid)), { members: [me.id, uid].sort(), createdAt: serverTimestamp() });
      }, `friend_${me.id}_${uid}`, { type: "friend" });
      friendsIn.delete(uid);
      friendsOut.delete(uid);
      friends.add(uid);
      forget(`friendreq_${uid}_${me.id}`);
      toast(`You and ${name} are friends`);
    } else if (action === "decline") {
      await deleteDoc(request(uid, me.id));
      friendsIn.delete(uid);
      forget(`friendreq_${uid}_${me.id}`);
      toast("Declined. They aren't told.");
    } else if (action === "cancel") {
      await deleteDoc(request(me.id, uid));
      friendsOut.delete(uid);
      forget(`friendreq_${me.id}_${uid}`);
      toast("Friend request taken back");
    } else if (action === "remove") {
      await deleteDoc(doc(db, "friends", pairId(me.id, uid)));
      friends.delete(uid);
      forget(`friend_${me.id}_${uid}`);
      forget(`friend_${uid}_${me.id}`);
      toast(`You and ${name} are no longer friends`);
    }
    setBadge("friends", friendsIn.size);
    if (["u", "friends", "notifications"].includes(currentRoute().section)) renderPage(window.scrollY);
  } catch (e) {
    fail(e, "That didn't go through. Try again.");
  }
}
function friendAction(btn) {
  const [action, uid] = btn.dataset.friend.split("/");
  if (action === "remove" && !confirmed(btn, "Unfriend?")) return;
  if (action === "cancel" && !confirmed(btn, "Take it back?")) return;
  btn.disabled = true;
  changeFriend(action, uid).finally(() => btn.isConnected && (btn.disabled = false));
}
function friendButton(person) {
  if (person.id === me.id || blocked.has(person.id)) return "";
  const [action, label] = friends.has(person.id) ? ["remove", "Friends"] : friendsIn.has(person.id) ? ["accept", "Accept request"]
    : friendsOut.has(person.id) ? ["cancel", "Requested"] : ["ask", "Add friend"];
  return `<button class="outline-button friend-button${action === "remove" ? " is-joined" : ""}" data-friend="${action}/${person.id}">${icon("friends")}<span>${label}</span></button>`;
}

async function renderFriends() {
  const incoming = [...friendsIn].filter((id) => !blocked.has(id));
  const outgoing = [...friendsOut];
  const mine = [...friends];
  await loadProfiles([...incoming, ...outgoing, ...mine]);
  const rows = (ids, actions) => ids.map((id) => profiles.get(id)).filter(Boolean)
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
    .map((p) => personRow(p, true, actions(p))).join("");
  return `${pageHead("Friends", "Friendship goes both ways: one of you asks, the other accepts. Friends can always message each other, and can reply where a post is for friends.")}
    <section class="friends-section"><h2 class="section-title">Asking to be your friend${incoming.length ? ` <span class="count">${incoming.length}</span>` : ""}</h2>
      ${incoming.length ? `<div class="people-list">${rows(incoming, (p) => `<button class="outline-button is-joined" data-friend="accept/${p.id}">Accept</button><button class="text-button" data-friend="decline/${p.id}">Decline</button>`)}</div>` : `<p class="muted">Nobody right now.</p>`}
    </section>
    <section class="friends-section"><h2 class="section-title">Your friends${mine.length ? ` <span class="count">${mine.length}</span>` : ""}</h2>
      ${mine.length ? `<div class="people-list">${rows(mine, (p) => `<a class="text-button" href="#/dms/${encodeURIComponent(p.username)}">Message</a>`)}</div>`
        : `<p class="muted">No friends yet. Open someone's profile and press Add friend.</p>`}
    </section>
    ${outgoing.length ? `<section class="friends-section"><h2 class="section-title">Waiting on them</h2><div class="people-list">${rows(outgoing, (p) => `<button class="text-button" data-friend="cancel/${p.id}">Take back</button>`)}</div></section>` : ""}`;
}

/* ─── Menus ───────────────────────────────────────────────────────────── */
// One shared menu. data-menu="post/<id>", "comment/<id>" or "person/<id>".
let menuItems = [];
function menuFor(kind, id) {
  if (Object.hasOwn(hall.MENUS, kind)) return hall.MENUS[kind](id).filter(Boolean);
  if (kind === "dm") return dmMenu(id);
  if (kind === "group") return groupMenu(id);
  const what = kind === "post" ? postCache.get(id) : kind === "comment" ? commentCache.get(id) : null;
  const person = kind === "person" ? profiles.get(id) : what && authorOf(what);
  if (!person) return [];
  const mine = person.id === me.id;
  const noun = { post: "post", comment: "reply", person: "account" }[kind];
  const at = `@${escapeHTML(person.username)}`;
  const items = [];
  if (kind === "post") items.push({ icon: "link", label: "Copy link", run: () => copyLink(id) });
  if (mine) {
    if (kind === "post") {
      const pinned = me.pinned === id;
      items.push(
        { icon: "pen", label: "Edit post", run: () => openEditor(id) },
        { icon: "pin", label: pinned ? "Unpin from profile" : "Pin to profile", run: () => setPinned(pinned ? "" : id) }
      );
    }
    if (kind === "comment") items.push({ icon: "pen", label: "Edit reply", run: () => openReplyEditor(id) });
    if (kind !== "person") items.push({ icon: "trash", label: `Delete ${noun}`, confirm: "Delete it for good", danger: true, run: () => (kind === "post" ? deletePost(id) : deleteComment(id)) });
    return items;
  }
  if (kind === "person" && !blocked.has(person.id)) {
    if (friends.has(person.id)) items.push({ icon: "friends", label: `Unfriend ${at}`, confirm: "Yes, unfriend", danger: true, run: () => changeFriend("remove", person.id) });
    else if (friendsIn.has(person.id)) items.push({ icon: "friends", label: `Accept ${at}'s friend request`, run: () => changeFriend("accept", person.id) });
    else if (friendsOut.has(person.id)) items.push({ icon: "friends", label: "Cancel friend request", run: () => changeFriend("cancel", person.id) });
    else items.push({ icon: "friends", label: `Add ${at} as a friend`, run: () => changeFriend("ask", person.id) });
  }
  items.push(
    { icon: "flag", label: kind === "person" ? `Report ${at}` : `Report this ${noun}`, run: () => openReport(kind, id) },
    muted.has(person.id) ? { icon: "unmute", label: `Unmute ${at}`, run: () => setSafety("unmute", person.id) } : { icon: "mute", label: `Mute ${at}`, run: () => setSafety("mute", person.id) },
    restricted.has(person.id) ? { icon: "restrict", label: `Unrestrict ${at}`, run: () => setSafety("unrestrict", person.id) } : { icon: "restrict", label: `Restrict ${at}`, run: () => setSafety("restrict", person.id) },
    blocked.has(person.id) ? { icon: "block", label: `Unblock ${at}`, run: () => setSafety("unblock", person.id) } : { icon: "block", label: `Block ${at}`, confirm: `Yes, block ${at}`, danger: true, run: () => setSafety("block", person.id) }
  );
  if (isModerator) {
    if (kind !== "person") items.push({ icon: "shield", label: `Remove this ${noun}`, danger: true, run: () => openRemoval(kind, id) });
    if (!ADMINS.includes(person.id)) items.push({ icon: "shield", label: `Suspend ${at}`, danger: true, run: () => openSuspension(person) });
  }
  return items;
}

function openMenu(btn) {
  const menu = $("#menu");
  if (menu.matches(":popover-open")) menu.hidePopover();
  const [kind, id] = btn.dataset.menu.split("/");
  menuItems = menuFor(kind, id);
  if (!menuItems.length) return;
  menu.innerHTML = menuItems.map((m, i) => `<button role="menuitem" class="${m.danger ? "danger" : ""}" data-menu-item="${i + 1}">${m.glyph ? `<span class="glyph" aria-hidden="true">${m.glyph}</span>` : icon(m.icon)}<span>${m.label}</span></button>`).join("");
  menu.opener = btn;
  menu.showPopover();
  placeMenu();
  menu.firstElementChild.focus({ preventScroll: true });
}
// Below the button, or above it if there's no room; never off the side. The
// menu stays with its button as the page moves, and closes once that's out of sight.
function placeMenu() {
  const menu = $("#menu");
  if (!menu.matches(":popover-open")) return;
  const b = menu.opener.getBoundingClientRect();
  if (!menu.opener.isConnected || b.bottom < 0 || b.top > innerHeight) return menu.hidePopover();
  const width = menu.offsetWidth, height = menu.offsetHeight;
  const above = b.bottom + height + 12 > innerHeight && b.top > height;
  menu.style.top = `${above ? b.top - height - 6 : b.bottom + 6}px`;
  menu.style.left = `${Math.max(8, Math.min(b.right - width, innerWidth - width - 8))}px`;
}
function runMenuItem(btn) {
  const item = menuItems[Number(btn.dataset.menuItem) - 1];
  if (item.confirm && !confirmed(btn, item.confirm)) return;
  $("#menu").hidePopover();
  item.run();
}
$("#menu").addEventListener("keydown", (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const items = $$("#menu button");
  items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
});
$("#menu").addEventListener("beforetoggle", (e) => {
  if (e.newState === "closed" && $("#menu").contains(document.activeElement)) e.target.opener?.focus({ preventScroll: true });
});
window.addEventListener("scroll", placeMenu, { passive: true, capture: true }); // capture: also panes that scroll by themselves
window.addEventListener("resize", placeMenu);

/* ─── Small forms in a dialog ─────────────────────────────────────────── */
let sheetAction = null;
function openSheet({ title, intro = "", fields, submit = "", run, danger = false }) {
  const dialog = $("#sheet-dialog");
  sheetAction = run;
  dialog.innerHTML = `<form id="sheet-form" class="sheet-form">
    <header class="composer-head"><h2 id="sheet-title">${title}</h2><button type="button" class="icon-button" data-close-sheet aria-label="Close" title="Close">${icon("close")}</button></header>
    <div class="sheet-body">${intro ? `<p class="muted">${intro}</p>` : ""}${fields}<p class="composer-error" id="sheet-error" role="alert"></p></div>
    <footer class="composer-footer"><button type="button" class="outline-button" data-close-sheet>${submit ? "Cancel" : "Close"}</button>${submit ? `<button class="primary${danger ? " danger" : ""}" type="submit">${submit}</button>` : ""}</footer>
  </form>`;
  dialog.showModal();
}
$("#sheet-dialog").addEventListener("click", (e) => {
  if (e.target.closest("[data-close-sheet]") || e.target.id === "sheet-dialog") $("#sheet-dialog").close();
});
$("#sheet-dialog").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target, btn = form.querySelector("[type=submit]");
  $("#sheet-error").textContent = "";
  btn.disabled = true;
  try {
    await sheetAction(Object.fromEntries(new FormData(form)));
    $("#sheet-dialog").close();
  } catch (err) {
    if (!(err instanceof Notice)) console.error(err);
    $("#sheet-error").textContent = err instanceof Notice ? err.message : isNetworkError(err) ? OFFLINE_MSG : "That didn't go through. Try again.";
  } finally {
    btn.disabled = false;
  }
});
const radios = (name, options) => `<fieldset class="radio-list"><legend class="visually-hidden">Reason</legend>${Object.entries(options).map(([v, label]) => `<label><input type="radio" name="${name}" value="${v}" required><span>${label}</span></label>`).join("")}</fieldset>`;

/* ─── Reporting, blocking, muting ─────────────────────────────────────── */
function openReport(kind, id) {
  const dm = kind === "dm" && openThread?.msgs.get(id);
  const what = kind === "post" ? postCache.get(id) : kind === "comment" ? commentCache.get(id) : kind === "person" ? null
    : dm ? { authorId: dm.senderId, body: dm.body || "", postId: openThread.cid } : hall.reported(kind, id);
  const targetUid = kind === "person" ? id : what.authorId;
  const person = profiles.get(targetUid) || authorOf(what);
  const noun = { post: "this post", comment: "this reply", message: "this message", dm: "this message", community: "this community", person: `@${escapeHTML(person.username)}` }[kind];
  openSheet({
    title: `Report ${noun}`,
    intro: kind === "dm" ? `One of RUNE's moderators will read this message, and only this one. @${escapeHTML(person.username)} won't be told who sent it.` : `One of RUNE's moderators will read it. @${escapeHTML(person.username)} won't be told who sent it.`,
    fields: `${radios("reason", REASONS)}<label for="report-details">Anything that would help <span class="muted">(optional)</span></label><textarea id="report-details" name="details" rows="3" maxlength="1000"></textarea>`,
    submit: "Send report",
    run: async ({ reason, details }) => {
      const { doc, getDoc, writeBatch, serverTimestamp, db } = fb;
      if (suspension) throw new Notice("Your account is suspended, so it can't send reports.");
      const targetType = kind === "person" ? "user" : kind;
      const ref = doc(db, "reports", `${me.id}_${targetType}_${id}`);
      // A post may have been edited since it was drawn; the report quotes it as it stands.
      const excerpt = kind === "post" ? (await getDoc(doc(db, "posts", id))).data()?.body : what?.body || "";
      if (excerpt === undefined) throw new Notice("That post is already gone.");
      // Reading a report that doesn't exist is refused, which here means "not sent yet".
      if (await getDoc(ref).then((d) => d.exists(), () => false)) throw new Notice("You've already reported this. Its progress is in Settings.");
      const addTurn = await takeTurn("report", ref.id);
      const batch = writeBatch(db);
      batch.set(ref, {
        reporterId: me.id, targetType, targetId: id, targetUid, postId: kind === "post" ? id : what?.postId || "",
        reason, details: details.trim(), excerpt, status: "open", createdAt: serverTimestamp()
      });
      addTurn(batch);
      await batch.commit();
      toast("Sent. Thank you for saying something.");
    }
  });
}

async function myReports() {
  const { collection, query, where, orderBy, limit, getDocs, db } = fb;
  const snap = await getDocs(query(collection(db, "reports"), where("reporterId", "==", me.id), orderBy("createdAt", "desc"), limit(20)));
  return snap.docs.map((d) => d.data());
}

const safetyList = (title, ids, action, label, none) => {
  const people = [...ids].map((id) => profiles.get(id)).filter(Boolean);
  return `<h3>${title}</h3>${people.length
    ? people.map((p) => `<div class="person-row"><a href="#/u/${encodeURIComponent(p.username)}" class="person-link">${avatar(p)}<span><strong>${escapeHTML(p.displayName)}</strong><small>@${escapeHTML(p.username)}</small></span></a><button class="outline-button" data-safety="${action}/${p.id}">${label}</button></div>`).join("")
    : `<p class="muted">${none}</p>`}`;
};

// what: "block", "unblock", "mute", "unmute", "restrict" or "unrestrict".
const SAFETY = {
  block: { col: "blocks", set: () => blocked, data: (uid) => ({ blockerId: me.id, blockedId: uid }) },
  mute: { col: "mutes", set: () => muted, data: (uid) => ({ muterId: me.id, mutedId: uid }) },
  restrict: { col: "restricts", set: () => restricted, data: (uid) => ({ restricterId: me.id, restrictedId: uid }) }
};
async function setSafety(what, uid, btn) {
  const { doc, getDoc, writeBatch, serverTimestamp, db } = fb;
  const on = !what.startsWith("un");
  const kind = what.replace(/^un/, "");
  const spec = SAFETY[kind];
  const name = `@${profiles.get(uid)?.username ?? ""}`;
  if (btn) btn.disabled = true;
  try {
    const batch = writeBatch(db);
    const ref = doc(db, spec.col, `${me.id}_${uid}`);
    if (!on) batch.delete(ref);
    else batch.set(ref, { ...spec.data(uid), createdAt: serverTimestamp() });
    if (on && kind === "block") { // a block ends any follow, friendship or friend request between the two
      const theirs = doc(db, "follows", `${uid}_${me.id}`);
      if (following.has(uid)) batch.delete(doc(db, "follows", `${me.id}_${uid}`));
      if ((await getDoc(theirs)).exists()) batch.delete(theirs);
      if (friends.has(uid)) batch.delete(doc(db, "friends", pairId(me.id, uid)));
      if (friendsOut.has(uid)) batch.delete(doc(db, "friendRequests", `${me.id}_${uid}`));
      if (friendsIn.has(uid)) batch.delete(doc(db, "friendRequests", `${uid}_${me.id}`));
    }
    await batch.commit();
    on ? spec.set().add(uid) : spec.set().delete(uid);
    if (kind !== "restrict") syncQuiet([...blocked, ...muted], true); // so they never push this person
    if (on && kind === "block") [following, friends, friendsOut, friendsIn].forEach((set) => set.delete(uid));
    setBadge("friends", friendsIn.size);
    exploreCache = null;
    updateMessageBadge();
    toast({
      block: `${name} is blocked`, unblock: `${name} is unblocked`, mute: `${name} is muted. They won't know.`, unmute: `${name} is back in your feed`,
      restrict: `${name} is restricted. They won't know.`, unrestrict: `${name} is no longer restricted`
    }[what]);
    renderPage(window.scrollY);
  } catch (e) {
    if (btn) btn.disabled = false;
    fail(e, "That didn't go through.");
  }
}

/* ─── Moderation ──────────────────────────────────────────────────────── */
// Every change here is one write with its entry in the log, or the rules refuse
// it. Posts and replies are moved aside, not destroyed, so each can be undone.
const ACTIONS = {
  remove_post: "Removed a post by", restore_post: "Put back a post by", remove_comment: "Removed a reply by", restore_comment: "Put back a reply by",
  remove_message: "Removed a message by", remove_community: "Took down a community run by",
  suspend: "Suspended", unsuspend: "Lifted the suspension of", dismiss_report: "Took no action on a report about", reopen_report: "Reopened a report about",
  close_appeal: "Answered an appeal from", add_mod: "Made a moderator:", remove_mod: "Stopped this person moderating:",
  add_channel: "Made a channel", remove_channel: "Deleted a channel", edit_channel: "Edited a channel", reset_channel: "Reset a channel", set_filter: "Changed the word filter"
};
function logAction(batch, action, { targetId, targetUid, postId = "", reportId = "", reason }) {
  const { doc, collection, serverTimestamp, db } = fb;
  if (!reason?.trim()) throw new Notice("Give a reason. It goes in the log.");
  const ref = doc(collection(db, "modActions"));
  batch.set(ref, { modId: me.id, action, targetId, targetUid, postId, reportId, reason: reason.trim(), at: serverTimestamp() });
  if (reportId) batch.update(doc(db, "reports", reportId), { status: action === "dismiss_report" ? "dismissed" : action === "reopen_report" ? "open" : "actioned", actionId: ref.id });
  return ref.id;
}

async function removeContent(kind, id, postId, reason, reportId = "") {
  const { doc, getDoc, writeBatch, increment, serverTimestamp, db } = fb;
  const isPost = kind === "post";
  const ref = isPost ? doc(db, "posts", id) : doc(db, "posts", postId, "comments", id);
  const data = (await getDoc(ref)).data();
  // A reply whose post has been deleted isn't shown anywhere, so it counts as gone.
  if (!data || (!isPost && !(await getDoc(doc(db, "posts", postId))).exists())) throw new Notice("It's already gone. Close the report without action instead.");
  const batch = writeBatch(db);
  const actionId = logAction(batch, isPost ? "remove_post" : "remove_comment", { targetId: id, targetUid: data.authorId, postId, reportId, reason });
  const copy = { authorId: data.authorId, status: "removed", actionId, at: serverTimestamp() };
  if (isPost) batch.set(doc(db, "removedPosts", id), { ...copy, post: data, mediaIds: data.mediaIds || [] });
  else {
    batch.set(doc(db, "removedComments", id), { ...copy, comment: data, postId });
    batch.update(doc(db, "posts", postId), { commentCount: increment(-1), lastRemovedCommentId: id });
  }
  batch.delete(ref);
  await batch.commit();
}

async function restoreContent(kind, id, reason) {
  const { doc, getDoc, writeBatch, increment, serverTimestamp, db } = fb;
  const isPost = kind === "post";
  const keptRef = doc(db, isPost ? "removedPosts" : "removedComments", id);
  const kept = (await getDoc(keptRef)).data();
  const batch = writeBatch(db);
  const postId = isPost ? id : kept.postId;
  if (!isPost && !(await getDoc(doc(db, "posts", postId))).exists()) throw new Notice("The post it replied to is gone, so it can't go back.");
  const actionId = logAction(batch, isPost ? "restore_post" : "restore_comment", { targetId: id, targetUid: kept.authorId, postId, reason });
  batch.update(keptRef, { status: "restored", actionId, at: serverTimestamp() });
  if (isPost) batch.set(doc(db, "posts", id), kept.post);
  else {
    batch.set(doc(db, "posts", postId, "comments", id), kept.comment);
    batch.update(doc(db, "posts", postId), { commentCount: increment(1), lastCommentId: id });
  }
  await batch.commit();
}

async function setSuspension(uid, days, reason, reportId = "") { // days: a number, "forever", or 0 to lift
  const { doc, writeBatch, serverTimestamp, db } = fb;
  const batch = writeBatch(db);
  const actionId = logAction(batch, days ? "suspend" : "unsuspend", { targetId: uid, targetUid: uid, reportId, reason });
  batch.set(doc(db, "suspensions", uid), { active: !!days, until: Number(days) ? new Date(Date.now() + days * 86400000) : null, reason: reason.trim(), actionId, at: serverTimestamp() });
  await batch.commit();
}

const reasonField = `<label for="mod-reason">Reason</label><textarea id="mod-reason" name="reason" rows="3" maxlength="500" required placeholder="Which guideline, and why"></textarea>`;
function openRemoval(kind, id, { postId = "", reportId = "" } = {}) {
  if (kind === "message" || kind === "community") return hall.openTakedown(kind, id, postId, reportId);
  const noun = kind === "post" ? "post" : "reply";
  openSheet({
    title: `Remove this ${noun}`, intro: "It disappears from RUNE, and a copy is kept so it can be put back.", fields: reasonField, submit: `Remove ${noun}`,
    run: async ({ reason }) => {
      await removeContent(kind, id, kind === "post" ? id : postId || commentCache.get(id).postId, reason, reportId);
      toast(`The ${noun} is off RUNE`);
      if (currentRoute().section === "moderation") renderPage();
      else kind === "post" ? dropPost(id) : dropComment(id);
    }
  });
}
function openSuspension(person, reportId = "") {
  openSheet({
    title: `Suspend @${escapeHTML(person.username)}`, intro: "They can still read, and will see your reason. You can lift this at any time.",
    fields: `<label for="mod-days">For how long</label><select id="mod-days" name="days"><option value="1">A day</option><option value="7" selected>A week</option><option value="30">30 days</option><option value="forever">Until it's lifted</option></select>${reasonField}`, submit: "Suspend",
    run: async ({ days, reason }) => {
      await setSuspension(person.id, days === "forever" ? days : Number(days), reason, reportId);
      toast(`@${person.username} is suspended`);
      if (currentRoute().section === "moderation") renderPage();
    }
  });
}

// Buttons on the moderation page: data-mod="<what>/<id>".
let modReports = new Map();
function moderate(btn) {
  const [what, id] = btn.dataset.mod.split("/");
  const rep = modReports.get(id);
  const ask = (title, submit, done, run) => openSheet({ title, fields: reasonField, submit, run: async ({ reason }) => { await run(reason); toast(done); renderPage(); } });
  const report = (action) => async (reason) => {
    const batch = fb.writeBatch(fb.db);
    logAction(batch, action, { targetId: rep.targetId, targetUid: rep.targetUid, postId: rep.postId, reportId: id, reason });
    await batch.commit();
  };
  if (what === "remove") openRemoval(rep.targetType, rep.targetId, { postId: rep.postId, reportId: id });
  else if (what === "suspend") openSuspension(profiles.get(rep.targetUid), id);
  else if (what === "dismiss") ask("Close without action", "Close report", "Report closed", report("dismiss_report"));
  else if (what === "reopen") ask("Reopen this report", "Reopen", "Back in the queue", report("reopen_report"));
  else if (what === "lift") ask("Lift this suspension", "Lift it", "Suspension lifted", (reason) => setSuspension(id, 0, reason));
  else if (what === "appealLift") ask("Lift the suspension", "Lift it", "Suspension lifted, appeal answered", (reason) => answerAppeal(id, reason, true));
  else if (what === "appealKeep") ask("Keep the suspension", "Send answer", "Appeal answered", (reason) => answerAppeal(id, reason, false));
  else ask("Put it back", "Put it back", "It's back, as it was", (reason) => restoreContent(what === "restorePost" ? "post" : "comment", id, reason));
}

// An appeal is answered with a reason they'll read; lifting also ends the suspension, in one write.
async function answerAppeal(uid, reason, lift) {
  const { doc, writeBatch, serverTimestamp, db } = fb;
  const batch = writeBatch(db);
  logAction(batch, "close_appeal", { targetId: uid, targetUid: uid, reason });
  if (lift) {
    const actionId = logAction(batch, "unsuspend", { targetId: uid, targetUid: uid, reason });
    batch.set(doc(db, "suspensions", uid), { active: false, until: null, reason: reason.trim(), actionId, at: serverTimestamp() });
  }
  batch.update(doc(db, "appeals", uid), { status: "closed", response: reason.trim(), handledBy: me.id, handledAt: serverTimestamp() });
  await batch.commit();
}

/* ─── Admin: the team, channels and the word filter ───────────────────── */
async function adminAction(btn) {
  const [what, id] = btn.dataset.admin.split("/");
  const { doc, writeBatch, db } = fb;
  if (what === "upkeep") {
    btn.disabled = true;
    try {
      const n = await upkeep(true, (text) => (btn.textContent = text));
      toast(n ? `Done: ${plural(n, "post and reply", "posts and replies")} brought up to date.` : "Done. Nothing needed it.");
    } catch (e) {
      fail(e, "Upkeep stopped part way. Run it again to carry on.");
    } finally {
      btn.disabled = false;
      btn.textContent = "Run upkeep";
    }
    return;
  }
  if (what === "editChannel" || what === "cancelEdit") {
    editingChannel = what === "editChannel" ? id : null;
    await renderPage();
    if (editingChannel) $("#ch-edit-name")?.focus();
    return;
  }
  if (what === "resetChannel") {
    if (!confirmed(btn, "Put it back as it was?")) return;
    btn.disabled = true;
    try {
      await resetChannel(id);
      renderPage();
    } catch (e) {
      btn.disabled = false;
      fail(e);
    }
    return;
  }
  if (!confirmed(btn, what === "removeMod" ? "Stop them moderating?" : "Delete it?")) return;
  btn.disabled = true;
  try {
    const batch = writeBatch(db);
    if (what === "removeMod") {
      logAction(batch, "remove_mod", { targetId: id, targetUid: id, reason: "Removed from the team by an admin" });
      batch.delete(doc(db, "moderators", id));
    } else if (what === "removeChannel") {
      logAction(batch, "remove_channel", { targetId: id, targetUid: "", reason: "Channel deleted by an admin" });
      batch.delete(doc(db, "channels", id));
    }
    await batch.commit();
    if (what === "removeChannel") await loadChannels();
    toast(what === "removeMod" ? "They're no longer a moderator" : "Channel deleted. Its posts stay, without a channel.");
    renderPage();
  } catch (e) {
    btn.disabled = false;
    fail(e);
  }
}
async function addModerator(form) {
  const name = form.elements.username.value.trim().replace(/^@/, "").toLowerCase();
  const person = await profileByUsername(name);
  if (!person) throw new Notice(`There's no @${name} on RUNE.`);
  if (ADMINS.includes(person.id)) throw new Notice("Admins moderate already.");
  const { doc, writeBatch, serverTimestamp, db } = fb;
  const batch = writeBatch(db);
  const actionId = logAction(batch, "add_mod", { targetId: person.id, targetUid: person.id, reason: form.elements.reason.value || "Added to the team" });
  batch.set(doc(db, "moderators", person.id), { addedBy: me.id, at: serverTimestamp(), actionId });
  await batch.commit();
  toast(`@${person.username} is a moderator. They'll see Moderation next time they load RUNE.`);
}
async function addChannel(form) {
  const f = form.elements;
  const id = f.address.value.trim().toLowerCase(), name = f.name.value.trim(); // not "id": a field called id hides the form's own id
  if (!CHANNEL_ID_RE.test(id)) throw new Notice("The address is 2 to 24 lowercase letters and numbers.");
  if (channels.some((c) => c.id === id)) throw new Notice("There's already a channel at that address.");
  if (!name) throw new Notice("Give it a name.");
  const { doc, writeBatch, serverTimestamp, db } = fb;
  const batch = writeBatch(db);
  logAction(batch, "add_channel", { targetId: id, targetUid: "", reason: `Made #/c/${id}` });
  batch.set(doc(db, "channels", id), { name, description: f.description.value.trim().slice(0, 200), dye: DYES.includes(f.dye.value) ? f.dye.value : "iron", createdBy: me.id, createdAt: serverTimestamp() });
  await batch.commit();
  await loadChannels();
  toast(`${name} is open`);
}
async function saveFilter(form) {
  const words = [...new Set(form.elements.words.value.split(/[\n,]+/).map((w) => w.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean))];
  const bad = words.find((w) => !FILTER_WORD_RE.test(w));
  if (bad) throw new Notice(`“${bad.slice(0, 40)}” can't go in the filter. Use letters, numbers, spaces, hyphens and apostrophes, up to 40 characters.`);
  if (words.length > 300) throw new Notice("The filter holds up to 300 words.");
  const { doc, writeBatch, serverTimestamp, db } = fb;
  const batch = writeBatch(db);
  logAction(batch, "set_filter", { targetId: "filter", targetUid: "", reason: words.length ? `${plural(words.length, "word")} filtered` : "Filter emptied" });
  if (words.length) batch.set(doc(db, "settings", "filter"), { re: filterPattern(words), words, updatedBy: me.id, at: serverTimestamp() });
  else batch.delete(doc(db, "settings", "filter"));
  await batch.commit();
  setFilter(words.length ? { words } : null);
  toast(words.length ? "Filter saved" : "Filter emptied");
}

let editingChannel = null; // the channel whose edit form is open in Moderation › Channels
function channelEditHTML(c) {
  return `<li class="mod-card"><form id="admin-edit-channel" class="admin-form" data-channel="${c.id}"><label for="ch-edit-name">Edit #/c/${c.id}</label>
      <input id="ch-edit-name" name="name" required maxlength="40" value="${escapeHTML(c.name)}">
      <input name="description" maxlength="200" value="${escapeHTML(c.description)}" placeholder="One line about it" aria-label="Description">
      <fieldset class="dye-pick"><legend>Colour</legend>${DYES.map((d) => `<label class="dye-${d}" title="${d}"><input type="radio" name="dye" value="${d}" ${c.dye === d ? "checked" : ""}><span class="visually-hidden">${d}</span></label>`).join("")}</fieldset>
      <div class="mod-actions"><button class="primary" type="submit">Save</button><button class="outline-button" type="button" data-admin="cancelEdit/${c.id}">Cancel</button></div></form></li>`;
}
// An admin's edit of any channel. A starting channel's first edit makes its
// document; resetting deletes it again.
async function editChannel(form) {
  const f = form.elements, id = form.dataset.channel;
  const c = channels.find((x) => x.id === id);
  if (!c) throw new Notice("That channel isn't there any more.");
  const name = f.name.value.trim(), description = f.description.value.trim();
  if (!name) throw new Notice("Give it a name.");
  if (name.length > 40) throw new Notice("Names are up to 40 characters.");
  if (description.length > 200) throw new Notice("The description is up to 200 characters.");
  if (!DYES.includes(f.dye.value)) throw new Notice("Pick one of the colours.");
  const dye = f.dye.value;
  if (name === c.name && description === c.description && dye === c.dye) throw new Notice("Nothing changed.");
  const { doc, writeBatch, serverTimestamp, db } = fb;
  const batch = writeBatch(db);
  logAction(batch, "edit_channel", { targetId: id, targetUid: "", reason: `Edited #/c/${id}` });
  const ref = doc(db, "channels", id);
  if (c.custom || c.edited) batch.update(ref, { name, description, dye });
  else batch.set(ref, { name, description, dye, createdBy: me.id, createdAt: serverTimestamp() });
  await batch.commit();
  editingChannel = null;
  await loadChannels();
  toast(`${name} saved`);
}
async function resetChannel(id) {
  const { doc, writeBatch, db } = fb;
  const batch = writeBatch(db);
  logAction(batch, "reset_channel", { targetId: id, targetUid: "", reason: `Reset #/c/${id}` });
  batch.delete(doc(db, "channels", id));
  await batch.commit();
  await loadChannels();
  toast("Back to how it was");
}

const MOD_TABS = { reports: "Reports", closed: "Closed", removed: "Removed", suspended: "Suspended", appeals: "Appeals", log: "Log" };
const ADMIN_TABS = { team: "Team", channels: "Channels", filter: "Word filter", upkeep: "Upkeep" };
async function renderModeration(tab = "reports") {
  if (!isModerator) return renderLost();
  if (!MOD_TABS[tab] && !(isAdmin && ADMIN_TABS[tab])) tab = "reports";
  const { collection, query, where, orderBy, limit, getDocs, db } = fb;
  const load = async (col, ...q) => (await getDocs(query(collection(db, col), ...q, limit(50)))).docs.map((d) => ({ id: d.id, ...d.data() }));
  const who = (uid) => { const p = profiles.get(uid); return p ? `<a class="text-button" href="#/u/${encodeURIComponent(p.username)}">@${escapeHTML(p.username)}</a>` : "someone"; };
  const when = (t) => `<time title="${toDate(t).toLocaleString()}">${timeAgo(toDate(t))}</time>`;
  const card = (head, quote, foot, actions) => `<li class="mod-card"><p class="mod-head">${head}</p>${quote ? `<blockquote>${escapeHTML(quote.length > 600 ? quote.slice(0, 600) + "…" : quote)}</blockquote>` : ""}${foot ? `<p class="mod-foot">${foot}</p>` : ""}${actions ? `<div class="mod-actions">${actions}</div>` : ""}</li>`;
  const button = (what, id, label) => `<button class="outline-button" data-mod="${what}/${id}">${label}</button>`;
  let items, none;

  if (tab === "reports" || tab === "closed") {
    const rows = tab === "reports" ? await load("reports", where("status", "==", "open"), orderBy("createdAt", "desc"))
      : await load("reports", where("status", "in", ["actioned", "dismissed"]), orderBy("createdAt", "desc"));
    await loadProfiles(rows.flatMap((x) => [x.reporterId, x.targetUid]));
    modReports = new Map(rows.map((x) => [x.id, x]));
    items = rows.map((x) => card(
      `<strong>${REASONS[x.reason]}</strong> ${{ user: "Account:", post: "Post by", comment: "Reply by", message: "Community message by", community: "Community run by", dm: "Direct message from" }[x.targetType] || ""} ${who(x.targetUid)}${x.postId && ["post", "comment"].includes(x.targetType) ? ` <a class="text-button" href="#/p/${encodeURIComponent(x.postId)}">Open post</a>` : ""}`,
      x.excerpt, `Reported by ${who(x.reporterId)} ${when(x.createdAt)}${x.details ? `: ${escapeHTML(x.details)}` : ""}`,
      tab === "closed" ? `<span class="muted">${x.status === "actioned" ? "Acted on" : "No action"}</span>${button("reopen", x.id, "Reopen")}`
        : `${["user", "dm"].includes(x.targetType) ? "" : button("remove", x.id, { post: "Remove post", comment: "Remove reply", message: "Remove message", community: "Take it down" }[x.targetType])}${button("suspend", x.id, "Suspend account")}${button("dismiss", x.id, "No action")}`));
    none = tab === "reports" ? ["Nothing waiting", "New reports land here."] : ["Nothing closed yet", "Reports that have been dealt with are kept here."];
  } else if (tab === "removed") {
    const [posts, replies] = await Promise.all([load("removedPosts", where("status", "==", "removed")), load("removedComments", where("status", "==", "removed"))]);
    const rows = [
      ...posts.map((x) => ({ ...x, what: "restorePost", noun: "Post", text: x.post.body || `(${wordless(x.post)})` })),
      ...replies.map((x) => ({ ...x, what: "restoreComment", noun: "Reply", text: x.comment.body }))
    ].sort((a, b) => toDate(b.at) - toDate(a.at));
    await loadProfiles(rows.map((x) => x.authorId));
    items = rows.map((x) => card(`<strong>${x.noun}</strong> by ${who(x.authorId)}, removed ${when(x.at)}`, x.text, "", button(x.what, x.id, "Put it back")));
    none = ["Nothing has been removed", "Anything taken down is kept here, ready to go back."];
  } else if (tab === "suspended") {
    const rows = (await load("suspensions", where("active", "==", true))).filter((x) => !x.until || toDate(x.until) > new Date());
    await loadProfiles(rows.map((x) => x.id));
    items = rows.map((x) => card(`${who(x.id)} ${x.until ? `until ${toDate(x.until).toLocaleDateString(undefined, { dateStyle: "medium" })}` : "until it's lifted"}`, x.reason, "", button("lift", x.id, "Lift")));
    none = ["Nobody is suspended", "Long may it last."];
  } else if (tab === "appeals") {
    const rows = (await load("appeals", where("status", "==", "open"))).sort((a, b) => toDate(a.at) - toDate(b.at));
    await loadProfiles(rows.map((x) => x.id));
    items = rows.map((x) => card(`Appeal from ${who(x.id)} ${when(x.at)}`, x.text, "", `${button("appealLift", x.id, "Lift the suspension")}${button("appealKeep", x.id, "Keep it")}`));
    none = ["No appeals waiting", "When a suspended person asks for another look, it's here."];
  } else if (tab === "team") {
    const rows = await load("moderators");
    await loadProfiles([...ADMINS, ...rows.map((x) => x.id)]);
    const admins = ADMINS.map((id) => card(`${who(id)} <span class="staff-badge">${icon("shield")}Admin</span>`, "", "Set in firestore.rules (adminIds) and ADMINS in app.js.", ""));
    items = [...admins, ...rows.filter((x) => !ADMINS.includes(x.id)).map((x) => card(`${who(x.id)} <span class="muted">moderator</span>`, "", x.at ? `Added ${when(x.at)}` : "Added in the console", `<button class="outline-button danger" data-admin="removeMod/${x.id}">Remove</button>`))];
    items.unshift(`<li class="mod-card"><form id="admin-add-mod" class="admin-form"><label for="add-mod-name">Make someone a moderator</label>
      <div class="handle-input"><span>@</span><input id="add-mod-name" name="username" required maxlength="20" spellcheck="false" autocapitalize="none" placeholder="username"></div>
      <input name="reason" maxlength="500" placeholder="Why (goes in the log)" aria-label="Why"><button class="primary" type="submit">Add to the team</button></form></li>`);
    none = ["", ""];
  } else if (tab === "channels") {
    items = [`<li class="mod-card"><form id="admin-add-channel" class="admin-form"><label for="ch-name">Open a channel</label>
      <input id="ch-name" name="name" required maxlength="40" placeholder="Name, e.g. Books">
      <div class="handle-input"><span>#/c/</span><input name="address" required maxlength="24" pattern="[a-z0-9]{2,24}" placeholder="books" aria-label="Address" spellcheck="false" autocapitalize="none"></div>
      <input name="description" maxlength="200" placeholder="One line about it" aria-label="Description">
      <fieldset class="dye-pick"><legend>Colour</legend>${DYES.map((d, i) => `<label class="dye-${d}" title="${d}"><input type="radio" name="dye" value="${d}" ${i === 1 ? "checked" : ""}><span class="visually-hidden">${d}</span></label>`).join("")}</fieldset>
      <button class="primary" type="submit">Open it</button></form></li>`,
      ...channels.map((c) => c.id === editingChannel ? channelEditHTML(c) : card(`${channelTile(c)} <a class="text-button" href="#/c/${c.id}">${escapeHTML(c.name)}</a> <span class="muted">${plural(c.members, "member")}${c.edited ? " · edited" : ""}</span>`, c.description, "",
        `<button class="outline-button" data-admin="editChannel/${c.id}">Edit</button>${c.edited ? `<button class="outline-button" data-admin="resetChannel/${c.id}">Reset</button>` : ""}${c.custom ? `<button class="outline-button danger" data-admin="removeChannel/${c.id}">Delete</button>` : ""}`))];
    none = ["", ""];
  } else if (tab === "upkeep") {
    items = [`<li class="mod-card"><p class="mod-head"><strong>Search and privacy for older posts</strong></p>
      <p>Posts and replies written before private accounts and word search need two fields added, or they stay out of feeds and search. People's own browsers add them to their posts when they next sign in; this does everyone's at once. It's safe to run more than once, and only touches posts that still need it.</p>
      <div class="mod-actions"><button class="outline-button" data-admin="upkeep/all">Run upkeep</button></div></li>`];
    none = ["", ""];
  } else if (tab === "filter") {
    items = [`<li class="mod-card"><form id="admin-filter" class="admin-form"><label for="filter-words">Filtered words</label>
      <p class="field-hint">One per line, or separated by commas. Posts, replies and edits that use one as a whole word are refused, for everyone. Letters, numbers, spaces, hyphens and apostrophes only. Empty it to switch the filter off.</p>
      <textarea id="filter-words" name="words" rows="10">${escapeHTML(filterWords.join("\n"))}</textarea>
      <button class="primary" type="submit">Save filter</button></form></li>`];
    none = ["", ""];
  } else {
    const rows = await load("modActions", orderBy("at", "desc"));
    await loadProfiles(rows.flatMap((x) => [x.modId, x.targetUid]));
    items = rows.map((x) => card(`<strong>${ACTIONS[x.action] || escapeHTML(x.action)}</strong> ${x.targetUid ? who(x.targetUid) : escapeHTML(x.targetId)}`, "", `${who(x.modId)} ${when(x.at)}: ${escapeHTML(x.reason)}`, ""));
    none = ["The log is empty", "Every decision is recorded here, with its reason."];
  }
  return `${pageHead("Moderation", "Read it twice, decide once. Everything here can be undone except the log.")}
    <nav class="feed-tabs" aria-label="Moderation">${Object.entries({ ...MOD_TABS, ...(isAdmin ? ADMIN_TABS : {}) }).map(([k, label]) => `<a class="feed-tab${k === tab ? " active" : ""}" href="#/moderation/${k}"${k === tab ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav>
    ${items.length ? `<ul class="mod-list">${items.join("")}</ul>` : empty(...none, "general")}`;
}

boot();

// For communities.js and mine.js. These are live: me, fb and the rest always have their current value there.
export {
  conversations, startRinging, stopRinging,
  $, $$, DYES, GONE, Notice, SOUNDS, avatar, blocked, chatBox, checkMayAct, clock, confirmed, currentRoute, dayHTML, deleteMedia, dropChatFiles, empty, escapeHTML,
  fail, fb, go, icon, isHidden, isNetworkError, isModerator, loadProfiles, loading, logAction, me, mediaHTML, muted, namesIn, openReport, openSheet, openSuspension, pageHead, pageUnsubs,
  patchList, plural, profileByUsername, profiles, reasonField, SAFE_ID, safeDocs, renderPage, renderSideChannels, renderToken, richText, sendChat, setBadge, setSafety, takeTurn, toDate, toast, validMedia, wordless
};
