/* RUNE app. Auth and data live in Firebase (Auth + Firestore).
   Access rules are enforced on the server by firestore.rules, not here. */

const SDK = "https://www.gstatic.com/firebasejs/13.4.0";

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const FEED_LIMIT = 50;
const SEARCH_WINDOW = 100; // Explore search looks through this many recent posts
const LONG_POST = 600;     // characters before a post is shown as long-form
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
const AVATAR_PX = 256;
const AVATAR_MAX_CHARS = 150000; // must match validAvatar() in firestore.rules

// The starting channels. Must match channelIds() in firestore.rules.
const CHANNELS = [
  { id: "general", name: "The Commons", description: "A place to talk about whatever is on your mind." },
  { id: "photography", name: "Photography", description: "Photos, techniques, visual stories, and inspiration." },
  { id: "technology", name: "Technology", description: "Interesting tools, ideas, software, and the web." },
  { id: "programming", name: "Programming", description: "Code, projects, questions, and things you built." },
  { id: "gaming", name: "Gaming", description: "Games you're playing, making, and recommending." },
  { id: "art", name: "Art", description: "Drawing, painting, design, and making things by hand." },
  { id: "music", name: "Music", description: "What you're listening to, playing, or writing." },
  { id: "movies", name: "Movies", description: "Films worth watching and talking about." }
].sort((a, b) => a.name.localeCompare(b.name));

let fb = null;              // Firebase modules + instances
let me = null;              // the signed-in user's profile + email
let channels = [];          // CHANNELS plus live member counts
let joined = new Set();     // channel ids the user has joined
let following = new Set();  // user ids the user follows
const profiles = new Map(); // uid -> profile, a cache for authors and people
let creatingAccount = false;
let authMode = "signup";
let feedMode = "for-you";
let profileTab = "posts";
let renderToken = 0;

/* ─── Icons (24px line icons, drawn for RUNE) ─────────────────────────── */
const ICONS = {
  home: '<path d="M4 10.5 12 4l8 6.5V20h-5.5v-5.5h-5V20H4z"/>',
  explore: '<circle cx="12" cy="12" r="8"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  live: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
  clips: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="m10.5 9.5 4 2.5-4 2.5z"/>',
  channels: '<path d="M9.5 4 8 20M16 4l-1.5 16M4.5 9h15M4 15h15"/>',
  dms: '<path d="M4.5 5.5h15v10h-9l-4 3.5v-3.5h-2z"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5zM10 20.5h4"/>',
  settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  heart: '<path d="M12 19.5s-7-4.3-7-9.3A3.7 3.7 0 0 1 12 8a3.7 3.7 0 0 1 7 2.2c0 5-7 9.3-7 9.3z"/>',
  reply: '<path d="M4.5 5.5h15v10h-9l-4 3.5v-3.5h-2z"/>',
  trash: '<path d="M5 7h14M10 7V5h4v2M7 7l1 12.5h8L17 7"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l2.8-2.8a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-2.8 2.8a4 4 0 0 0 5.7 5.7l1-1"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14" rx="1.5"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>'
};
const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
$$("[data-icon]").forEach((el) => el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon)));

/* ─── Helpers ─────────────────────────────────────────────────────────── */
function escapeHTML(s = "") {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const toDate = (ts) => (ts?.toDate ? ts.toDate() : new Date());
const safeAvatar = (a) => typeof a === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(a);

// size: "" (36px), "sm" (28px), "lg" (76px), "xl" (104px)
function avatar(person, size = "") {
  const name = person?.displayName || "?";
  const cls = `avatar${size ? " avatar-" + size : ""}`;
  if (safeAvatar(person?.avatar)) return `<img class="${cls}" src="${person.avatar}" alt="" loading="lazy">`;
  return `<span class="${cls}" aria-hidden="true">${escapeHTML(name.trim().charAt(0).toUpperCase() || "?")}</span>`;
}

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function timeAgo(date) {
  const s = Math.floor((Date.now() - date) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 604800) return `${Math.floor(s / 86400)}d`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const OFFLINE_MSG = "Can't reach the RUNE server. Check your connection and try again.";
const isNetworkError = (e) => !!e && /network|unavailable|deadline|offline|fetch/i.test(`${e.code} ${e.message}`);

function fail(error, msg = "Something went wrong. Please try again.") {
  console.error(error);
  toast(isNetworkError(error) ? OFFLINE_MSG : msg);
}

// Two-step confirm for destructive buttons, without a popup.
function confirmed(btn, label = "Confirm delete") {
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

/* ─── Boot ────────────────────────────────────────────────────────────── */
async function boot() {
  const cfg = window.RUNE_CONFIG || {};
  const fbConfig = cfg.firebase || {};
  if (!fbConfig.apiKey || !fbConfig.projectId) {
    $("#setup-notice").classList.remove("hidden");
    $("#auth-form").classList.add("hidden");
    $(".auth-switch").classList.add("hidden");
    showAuth();
    return;
  }
  try {
    const [app, auth, store] = await Promise.all([
      import(`${SDK}/firebase-app.js`),
      import(`${SDK}/firebase-auth.js`),
      import(`${SDK}/firebase-firestore.js`)
    ]);
    const instance = app.initializeApp(fbConfig);
    fb = { ...auth, ...store, auth: auth.getAuth(instance), db: store.getFirestore(instance) };
    // Local development against the Firebase Emulator Suite (see README).
    if (cfg.useEmulators && ["localhost", "127.0.0.1"].includes(location.hostname)) {
      fb.connectAuthEmulator(fb.auth, "http://127.0.0.1:9099", { disableWarnings: true });
      fb.connectFirestoreEmulator(fb.db, "127.0.0.1", 8080);
    }
  } catch (e) {
    console.error(e);
    $("#boot").textContent = "Couldn't load RUNE. Check your connection and reload.";
    return;
  }

  fb.onAuthStateChanged(fb.auth, (user) => {
    if (!user) {
      // After a real log out, start the next session at Home. (On first load a
      // signed-out visitor keeps their link, e.g. #/u/alice, for after login.)
      if (me) history.replaceState(null, "", location.pathname + location.search);
      me = null;
      feedMode = "for-you";
      profiles.clear();
      $("#auth-password").value = "";
      $("#page-content").innerHTML = "";
      showAuth();
    } else if (!creatingAccount && me?.id !== user.uid) {
      enterApp(user);
    }
  });
}

async function enterApp(user) {
  try {
    const snap = await fb.getDoc(fb.doc(fb.db, "users", user.uid));
    if (!snap.exists()) throw new Error("profile missing");
    me = { id: user.uid, email: user.email, ...snap.data() };
    profiles.set(me.id, me);
    await Promise.all([loadChannels(), loadFollowing()]);
    showApp();
  } catch (e) {
    fail(e, "Your profile couldn't be loaded.");
    await fb.signOut(fb.auth);
  }
}

async function loadChannels() {
  const { collection, query, where, getDocs, getCountFromServer, db } = fb;
  const members = collection(db, "channelMembers");
  const [mine, ...counts] = await Promise.all([
    getDocs(query(members, where("uid", "==", me.id))),
    ...CHANNELS.map((c) => getCountFromServer(query(members, where("channelId", "==", c.id))))
  ]);
  channels = CHANNELS.map((c, i) => ({ ...c, members: counts[i].data().count }));
  joined = new Set(mine.docs.map((d) => d.data().channelId));
}

async function loadFollowing() {
  const { collection, query, where, getDocs, db } = fb;
  const snap = await getDocs(query(collection(db, "follows"), where("followerId", "==", me.id)));
  following = new Set(snap.docs.map((d) => d.data().followingId));
}

// Load any profiles not already cached. Firestore "in" takes up to 30 ids.
async function loadProfiles(ids) {
  const { collection, query, where, getDocs, documentId, db } = fb;
  const missing = [...new Set(ids)].filter((id) => id && !profiles.has(id));
  for (let i = 0; i < missing.length; i += 30) {
    const snap = await getDocs(query(collection(db, "users"), where(documentId(), "in", missing.slice(i, i + 30))));
    snap.forEach((d) => profiles.set(d.id, { id: d.id, ...d.data() }));
  }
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
  $("#app").classList.add("hidden");
  $("#auth-screen").classList.remove("hidden");
  renderAuth();
}

function renderAuth() {
  const signup = authMode === "signup";
  $("#signup-fields").classList.toggle("hidden", !signup);
  $("#auth-submit").textContent = signup ? "Create account" : "Log in";
  $("#auth-switch-text").textContent = signup ? "Already have an account?" : "New to RUNE?";
  $("#auth-switch").textContent = signup ? "Log in" : "Create account";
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
  "auth/email-already-in-use": "An account with this email already exists.",
  "auth/invalid-email": "Enter a valid email address.",
  "auth/weak-password": "Choose a stronger password.",
  "auth/invalid-credential": "Email or password is incorrect.",
  "auth/wrong-password": "Email or password is incorrect.",
  "auth/user-not-found": "Email or password is incorrect.",
  "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
  "auth/operation-not-allowed": "Email sign-in isn't enabled for this Firebase project yet."
};
const authMessage = (e) => (isNetworkError(e) ? OFFLINE_MSG : AUTH_ERRORS[e.code] || "Something went wrong. Please try again.");

$("#auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = (m) => ($("#auth-error").textContent = m);
  err("");
  $("#auth-info").textContent = "";

  const email = $("#auth-email").value.trim().toLowerCase();
  const password = $("#auth-password").value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err("Enter a valid email address.");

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
  if (!displayName) return err("Enter a display name.");
  if (!USERNAME_RE.test(username)) return err("Usernames are 3–20 lowercase letters, numbers, or underscores.");
  if (password.length < 8) return err("Use at least 8 characters for your password.");

  const { doc, getDoc, writeBatch, serverTimestamp, db } = fb;
  if ((await getDoc(doc(db, "usernames", username))).exists()) return err("That username is taken.");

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
    if (e.code === "permission-denied") return err("That username was just taken. Try another.");
    throw e;
  }
  creatingAccount = false;
  await enterApp(cred.user);
}

/* ─── App shell & routing ─────────────────────────────────────────────── */
// Routes live in the URL hash so Back works and pages can be linked:
// #/  #/explore  #/channels  #/c/<id>  #/u/<username>  #/settings  ...
function currentRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const [section = "home", arg] = parts;
  return { section, arg };
}

function go(path) {
  const target = "#" + path;
  if (location.hash === target) renderPage();
  else location.hash = target;
}

window.addEventListener("hashchange", () => {
  if (!me) return;
  profileTab = "posts";
  renderPage();
  window.scrollTo(0, 0);
});

function updateMeBits() {
  $("#side-name").textContent = me.displayName;
  $("#side-handle").textContent = "@" + me.username;
  $("#side-avatar").outerHTML = avatar(me, "sm").replace(/^<(img|span) class="/, '<$1 id="side-avatar" class="');
  $("#top-avatar").innerHTML = avatar(me, "sm");
}

function showApp() {
  $("#boot").classList.add("hidden");
  $("#auth-screen").classList.add("hidden");
  $("#app").classList.remove("hidden");
  updateMeBits();
  renderPage();
}

const NAV_PATHS = { home: "/", explore: "/explore", live: "/live", clips: "/clips", channels: "/channels", dms: "/dms", notifications: "/notifications", settings: "/settings" };

$$("#app [data-page]").forEach((btn) =>
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    const pageName = btn.dataset.page;
    go(pageName === "profile" ? `/u/${me.username}` : NAV_PATHS[pageName] || "/");
  })
);

const pageHead = (title, desc, action = "") =>
  `<div class="page-heading"><div><h1>${title}</h1>${desc ? `<p>${desc}</p>` : ""}</div>${action}</div>`;
const empty = (title, desc) => `<div class="empty-state"><h2>${title}</h2><p>${desc}</p></div>`;
const loading = () => `<p class="loading">Loading…</p>`;

async function renderPage() {
  const token = ++renderToken;
  const { section, arg } = currentRoute();
  const ownProfile = section === "u" && arg === me.username;
  const navKey = section === "c" ? "channels" : section === "u" ? (ownProfile ? "profile" : "") : section;
  $$(".nav-item[data-page]").forEach((b) => b.classList.toggle("active", b.dataset.page === navKey));
  const titles = { home: "Home", explore: "Explore", live: "Live", clips: "Clips", channels: "Channels", c: "Channels", dms: "DMs", notifications: "Notifications", u: "Profile", settings: "Settings" };
  $("#topbar-context").textContent = titles[section] || "";

  // Show a loading line only if the page takes a moment.
  const slow = setTimeout(() => { if (token === renderToken) $("#page-content").innerHTML = loading(); }, 200);
  const pages = {
    home: renderHome, explore: renderExplore, channels: renderChannels, c: () => renderChannel(arg),
    u: () => renderProfile(arg), live: renderLive, clips: renderClips, dms: renderDMs,
    notifications: renderNotifications, settings: renderSettings
  };
  let html;
  try {
    html = await (pages[section] || renderHome)();
  } catch (e) {
    console.error(e);
    html = empty("Something went wrong", isNetworkError(e) ? OFFLINE_MSG : "This page couldn't be loaded. Try again.");
  }
  clearTimeout(slow);
  if (token !== renderToken) return; // a newer render started while this one was loading
  $("#page-content").innerHTML = html;
}

/* ─── Posts ───────────────────────────────────────────────────────────── */
async function queryPosts(filters = [], max = FEED_LIMIT) {
  const { collection, query, orderBy, limit, getDocs, db } = fb;
  const snap = await getDocs(query(collection(db, "posts"), ...filters, orderBy("createdAt", "desc"), limit(max)));
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), created: toDate(d.data().createdAt) }));
}

// Adds "liked by me" and loads author profiles (for current names and pictures).
async function decoratePosts(posts) {
  const { collection, query, where, getDocs, documentId, db } = fb;
  const liked = new Set();
  for (let i = 0; i < posts.length; i += 30) {
    const ids = posts.slice(i, i + 30).map((p) => `${p.id}_${me.id}`);
    const likes = await getDocs(query(collection(db, "likes"), where(documentId(), "in", ids)));
    likes.forEach((l) => liked.add(l.data().postId));
  }
  await loadProfiles(posts.map((p) => p.authorId));
  return posts.map((p) => ({ ...p, liked: liked.has(p.id) }));
}

// Runs one or more post queries, merges them newest first, returns null on failure.
async function fetchPosts(filterSets = [[]], max = FEED_LIMIT) {
  try {
    const results = await Promise.all(filterSets.map((f) => queryPosts(f, max)));
    const byId = new Map();
    results.flat().forEach((p) => byId.set(p.id, p));
    const posts = [...byId.values()].sort((a, b) => b.created - a.created).slice(0, max);
    return await decoratePosts(posts);
  } catch (e) {
    fail(e, "Posts couldn't be loaded.");
    return null;
  }
}

function authorOf(p) {
  return profiles.get(p.authorId) || { id: p.authorId, displayName: p.authorName, username: p.authorUsername };
}

function postHTML(p) {
  const long = p.body.length > LONG_POST;
  const channel = channels.find((c) => c.id === p.channelId);
  const a = authorOf(p);
  const profileLink = `#/u/${encodeURIComponent(a.username)}`;
  return `<article class="post${long ? " post-long" : ""}" data-post="${p.id}">
    <a href="${profileLink}" class="avatar-link" tabindex="-1" aria-hidden="true">${avatar(a)}</a>
    <div class="post-main">
      <div class="post-meta">
        <a href="${profileLink}" class="author-link"><strong>${escapeHTML(a.displayName)}</strong> <span>@${escapeHTML(a.username)}</span></a>
        <span class="sep">·</span>
        <a class="channel-link" href="#/c/${escapeHTML(p.channelId)}"># ${escapeHTML(channel?.name || p.channelId)}</a>
        <span class="sep">·</span>
        <time datetime="${p.created.toISOString()}" title="${p.created.toLocaleString()}">${timeAgo(p.created)}</time>
      </div>
      <div class="post-content${long ? " clamped" : ""}">${escapeHTML(p.body)}</div>
      ${long ? `<button class="text-button read-more" data-expand="${p.id}">Continue reading</button>` : ""}
      <div class="post-actions">
        <button class="post-action ${p.liked ? "liked" : ""}" data-like="${p.id}" aria-pressed="${p.liked}">${icon("heart")}<span>${plural(p.likeCount, "like")}</span></button>
        <button class="post-action" data-comment-toggle="${p.id}" aria-expanded="false">${icon("reply")}<span>${plural(p.commentCount, "comment")}</span></button>
        ${p.authorId === me.id ? `<button class="post-action post-delete" data-delete-post="${p.id}" aria-label="Delete post">${icon("trash")}<span>Delete</span></button>` : ""}
      </div>
      <div class="comment-area hidden" id="comments-${p.id}">
        <div class="comment-list"></div>
        <form class="comment-form" data-comment="${p.id}">
          ${avatar(me, "sm")}
          <input placeholder="Write a reply…" maxlength="1000" required aria-label="Write a reply">
          <button class="subtle-button" type="submit">Reply</button>
        </form>
      </div>
    </div>
  </article>`;
}

function postList(posts, emptyTitle, emptyDesc, max = FEED_LIMIT) {
  if (posts === null) return empty("Couldn't load posts", "Check your connection and try again.");
  if (!posts.length) return empty(emptyTitle, emptyDesc);
  const end = posts.length === max
    ? `You've reached the end of the ${max} most recent posts.`
    : "That's everything for now.";
  return `<div class="post-list">${posts.map(postHTML).join("")}</div><p class="feed-end">${end}</p>`;
}

function composerHTML(fixedChannel = null) {
  const picker = fixedChannel
    ? `<input type="hidden" id="post-channel" value="${escapeHTML(fixedChannel.id)}"><span class="channel-pick">Posting in <strong># ${escapeHTML(fixedChannel.name)}</strong></span>`
    : `<label class="channel-pick">Post in <select id="post-channel">${channels
        .map((c) => `<option value="${escapeHTML(c.id)}" ${c.id === "general" ? "selected" : ""}># ${escapeHTML(c.name)}</option>`)
        .join("")}</select></label>`;
  return `<form class="composer" id="composer">
    ${avatar(me)}
    <div class="composer-body">
      <textarea id="post-text" placeholder="${fixedChannel ? "Start a conversation…" : "What's worth sharing?"}" maxlength="5000" rows="2" aria-label="Write a post"></textarea>
      <div class="composer-footer">
        ${picker}
        <span class="composer-hint" id="char-count">Ctrl + Enter to publish</span>
        <button class="primary" type="submit">Publish</button>
      </div>
    </div>
  </form>`;
}

/* ─── Home ────────────────────────────────────────────────────────────── */
async function renderHome() {
  const isFollowing = feedMode === "following";
  let posts = [];
  const nothingFollowed = !following.size && !joined.size;
  if (!isFollowing) posts = await fetchPosts();
  else if (!nothingFollowed) {
    const sets = [];
    const people = [...following];
    for (let i = 0; i < people.length; i += 30) sets.push([fb.where("authorId", "in", people.slice(i, i + 30))]);
    if (joined.size) sets.push([fb.where("channelId", "in", [...joined])]);
    posts = await fetchPosts(sets);
  }

  return `${pageHead("Home", "")}
  ${composerHTML()}
  <div class="feed-tabs" role="tablist">
    <button class="feed-tab ${!isFollowing ? "active" : ""}" data-feed="for-you" role="tab" aria-selected="${!isFollowing}">For You</button>
    <button class="feed-tab ${isFollowing ? "active" : ""}" data-feed="following" role="tab" aria-selected="${isFollowing}">Following</button>
  </div>
  ${isFollowing ? `<p class="feed-note">Posts from people you follow and channels you've joined.</p>` : ""}
  ${isFollowing && nothingFollowed
    ? empty("Nothing to follow yet", `Follow people or join channels and their posts will show up here.<br><a class="text-button" href="#/explore">Find people</a> · <a class="text-button" href="#/channels">Browse channels</a>`)
    : postList(posts, "Nothing here yet", isFollowing ? "The people and channels you follow haven't posted yet." : "Be the first to post something.")}`;
}

/* ─── Explore ─────────────────────────────────────────────────────────── */
let exploreCache = null; // recent posts that Explore search filters through

async function renderExplore() {
  const { collection, query, orderBy, limit, getDocs, db } = fb;
  const [posts, newest] = await Promise.all([
    fetchPosts([[]], SEARCH_WINDOW),
    getDocs(query(collection(db, "users"), orderBy("createdAt", "desc"), limit(9)))
  ]);
  exploreCache = posts;
  const people = newest.docs.map((d) => ({ id: d.id, ...d.data() })).filter((p) => p.id !== me.id).slice(0, 8);
  people.forEach((p) => profiles.set(p.id, p));

  return `${pageHead("Explore", "Follow a curiosity. Find a new corner.")}
  <input class="search-input" id="explore-search" type="search" placeholder="Search people, channels, and recent posts…" aria-label="Search people, channels, and recent posts">
  <section class="explore-section">
    <h2 class="section-title" id="people-title">New on RUNE</h2>
    <div class="people-grid" id="explore-people">${people.length ? people.map(personCard).join("") : `<p class="no-results">No one else has joined yet.</p>`}</div>
  </section>
  <section class="explore-section">
    <h2 class="section-title">Channels</h2>
    <div class="channel-grid" id="explore-channels">${channels.map(channelCard).join("")}</div>
  </section>
  <section class="explore-section">
    <h2 class="section-title">Recent posts</h2>
    <div id="explore-posts">${postList(posts?.slice(0, FEED_LIMIT) ?? null, "No posts yet", "Nothing has been posted on RUNE yet.")}</div>
  </section>`;
}

function followButton(person) {
  if (person.id === me.id) return "";
  const on = following.has(person.id);
  return `<button class="outline-button follow-button ${on ? "is-joined" : ""}" data-follow="${person.id}" aria-pressed="${on}">${on ? "Following" : "Follow"}</button>`;
}

function personCard(p) {
  return `<article class="person-card">
    <a href="#/u/${encodeURIComponent(p.username)}" class="person-link">
      ${avatar(p, "lg")}
      <strong>${escapeHTML(p.displayName)}</strong>
      <span>@${escapeHTML(p.username)}</span>
    </a>
    ${p.bio ? `<p>${escapeHTML(p.bio.length > 90 ? p.bio.slice(0, 90) + "…" : p.bio)}</p>` : ""}
    ${followButton(p)}
  </article>`;
}

function channelCard(c) {
  const isJoined = joined.has(c.id);
  return `<article class="channel-card">
    <a class="channel-name" href="#/c/${escapeHTML(c.id)}"><span class="hash">#</span>${escapeHTML(c.name)}</a>
    <p>${escapeHTML(c.description)}</p>
    <div class="channel-bottom"><span>${plural(c.members, "member")}</span>
      <button class="outline-button ${isJoined ? "is-joined" : ""}" data-join="${escapeHTML(c.id)}">${isJoined ? "Joined" : "Join"}</button></div>
  </article>`;
}

let peopleSearchToken = 0;
async function runExploreSearch(q) {
  const target = $("#explore-posts");
  if (!target || exploreCache === null) return;
  const ql = q.toLowerCase();

  const chans = channels.filter((c) => (c.name + " " + c.description).toLowerCase().includes(ql));
  $("#explore-channels").innerHTML = chans.length ? chans.map(channelCard).join("") : `<p class="no-results">No channels match.</p>`;

  if (!q) target.innerHTML = postList(exploreCache.slice(0, FEED_LIMIT), "No posts yet", "Nothing has been posted on RUNE yet.");
  else {
    const hits = exploreCache.filter((p) => {
      const a = authorOf(p);
      return (p.body + " " + a.displayName + " " + a.username).toLowerCase().includes(ql);
    });
    target.innerHTML = hits.length
      ? `<p class="feed-note">Searching the ${SEARCH_WINDOW} most recent posts.</p><div class="post-list">${hits.map(postHTML).join("")}</div>`
      : empty("No posts found", `Nothing in the ${SEARCH_WINDOW} most recent posts matches “${escapeHTML(q)}”.`);
  }

  // People: usernames starting with the search text.
  const token = ++peopleSearchToken;
  const handle = ql.replace(/^@/, "").replace(/[^a-z0-9_]/g, "");
  if (!q) return renderPage(); // back to "New on RUNE"
  $("#people-title").textContent = "People";
  if (!handle) {
    $("#explore-people").innerHTML = `<p class="no-results">Search people by username.</p>`;
    return;
  }
  try {
    const { collection, query, orderBy, startAt, endAt, limit, getDocs, db } = fb;
    const snap = await getDocs(query(collection(db, "users"), orderBy("username"), startAt(handle), endAt(handle + ""), limit(8)));
    if (token !== peopleSearchToken) return;
    const people = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    people.forEach((p) => profiles.set(p.id, p));
    $("#explore-people").innerHTML = people.length ? people.map(personCard).join("") : `<p class="no-results">No usernames start with “${escapeHTML(handle)}”.</p>`;
  } catch (e) {
    console.error(e);
  }
}

/* ─── Channels ────────────────────────────────────────────────────────── */
function channelRow(c) {
  const isJoined = joined.has(c.id);
  return `<li class="channel-row">
    <a class="channel-name" href="#/c/${escapeHTML(c.id)}"><span class="hash">#</span>${escapeHTML(c.name)}</a>
    <p>${escapeHTML(c.description)}</p>
    <span class="channel-count">${plural(c.members, "member")}</span>
    <button class="outline-button ${isJoined ? "is-joined" : ""}" data-join="${escapeHTML(c.id)}">${isJoined ? "Joined" : "Join"}</button>
  </li>`;
}

async function renderChannels() {
  return `${pageHead("Channels", "Communities built around the things people care about.")}
  <input class="search-input" id="channel-search" type="search" placeholder="Find a channel…" aria-label="Find a channel">
  <ul class="channel-list" id="channel-list">${channels.map(channelRow).join("")}</ul>`;
}

async function renderChannel(id) {
  const c = channels.find((x) => x.id === id);
  if (!c) return empty("Channel not found", `<a class="text-button" href="#/channels">See all channels</a>`);
  const posts = await fetchPosts([[fb.where("channelId", "==", c.id)]]);
  const isJoined = joined.has(c.id);
  return `<a class="back-link" href="#/channels">← All channels</a>
  <header class="channel-header">
    <h1><span class="hash">#</span>${escapeHTML(c.name)}</h1>
    <p>${escapeHTML(c.description)}</p>
    <div class="channel-header-meta"><span>${plural(c.members, "member")}</span>
      <button class="outline-button ${isJoined ? "is-joined" : ""}" data-join="${escapeHTML(c.id)}">${isJoined ? "Leave channel" : "Join channel"}</button></div>
  </header>
  ${composerHTML(c)}
  ${postList(posts, "No posts yet", "Start the first conversation in this channel.")}`;
}

/* ─── Profiles ────────────────────────────────────────────────────────── */
async function renderProfile(username) {
  const person = username === me.username ? me : await profileByUsername(username);
  if (!person) return empty("No one here", `There's no one on RUNE called @${escapeHTML(username || "")}.`);
  const { collection, query, where, getDocs, getCountFromServer, db } = fb;
  const follows = collection(db, "follows");
  const [followers, followingCount, memberships] = await Promise.all([
    getCountFromServer(query(follows, where("followingId", "==", person.id))),
    getCountFromServer(query(follows, where("followerId", "==", person.id))),
    getDocs(query(collection(db, "channelMembers"), where("uid", "==", person.id)))
  ]);
  const self = person.id === me.id;
  const joinedHere = memberships.docs.map((d) => channels.find((c) => c.id === d.data().channelId)).filter(Boolean);
  const since = person.createdAt ? toDate(person.createdAt).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "";

  let body;
  if (profileTab === "channels") {
    body = joinedHere.length
      ? `<ul class="channel-list">${joinedHere.map(channelRow).join("")}</ul>`
      : empty("No channels yet", self ? "Channels you join will show up here." : `@${escapeHTML(person.username)} hasn't joined any channels.`);
  } else {
    const posts = await fetchPosts([[where("authorId", "==", person.id)]]);
    body = postList(posts, "No posts yet", self ? "When you publish something, it will appear here." : `@${escapeHTML(person.username)} hasn't posted yet.`);
  }

  const website = person.website ? `<a class="profile-fact" href="${escapeHTML(person.website)}" target="_blank" rel="noopener nofollow ugc">${icon("link")}${escapeHTML(person.website.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>` : "";
  return `<header class="profile-header">
    ${avatar(person, "xl")}
    <div class="profile-info">
      <h1>${escapeHTML(person.displayName)}</h1>
      <p class="handle">@${escapeHTML(person.username)}</p>
      ${person.bio ? `<p class="bio">${escapeHTML(person.bio)}</p>` : self ? `<p class="bio muted">No bio yet. <a class="text-button" href="#/settings">Add one</a></p>` : ""}
      <div class="profile-facts">
        ${website}
        ${since ? `<span class="profile-fact">${icon("calendar")}Joined ${since}</span>` : ""}
      </div>
      <p class="profile-counts"><strong id="follower-count" data-count="${followers.data().count}">${followers.data().count}</strong> ${followers.data().count === 1 ? "follower" : "followers"} <span class="sep">·</span> <strong>${followingCount.data().count}</strong> following</p>
    </div>
    <div class="profile-actions">${self ? `<a class="outline-button" href="#/settings">Edit profile</a>` : followButton(person)}</div>
  </header>
  <div class="feed-tabs profile-tabs" role="tablist">
    <button class="feed-tab ${profileTab === "posts" ? "active" : ""}" data-profile-tab="posts" role="tab" aria-selected="${profileTab === "posts"}">Posts</button>
    <button class="feed-tab ${profileTab === "channels" ? "active" : ""}" data-profile-tab="channels" role="tab" aria-selected="${profileTab === "channels"}">Channels</button>
  </div>
  ${body}`;
}

/* ─── Settings ────────────────────────────────────────────────────────── */
let pendingAvatar = null; // undefined = unchanged, "" = removed, data URL = new picture

async function renderSettings() {
  pendingAvatar = undefined;
  return `${pageHead("Settings", "")}
  <section class="settings-section">
    <h2>Profile</h2>
    <form id="profile-form" class="profile-form" novalidate>
      <div class="avatar-edit">
        <span id="avatar-preview">${avatar(me, "lg")}</span>
        <div>
          <label class="outline-button file-button">Change picture<input type="file" id="avatar-input" accept="image/png,image/jpeg,image/webp" hidden></label>
          <button type="button" class="text-button" id="avatar-remove" ${me.avatar ? "" : "hidden"}>Remove</button>
          <p class="field-hint">JPG, PNG or WebP. It's cropped to a square.</p>
        </div>
      </div>
      <label for="edit-name">Display name</label>
      <input id="edit-name" maxlength="40" value="${escapeHTML(me.displayName)}" required>
      <label for="edit-bio">Bio <span class="field-count" id="bio-count">${(me.bio || "").length}/280</span></label>
      <textarea id="edit-bio" maxlength="280" rows="3" placeholder="A line or two about you">${escapeHTML(me.bio || "")}</textarea>
      <label for="edit-website">Website</label>
      <input id="edit-website" maxlength="200" inputmode="url" placeholder="yoursite.com" value="${escapeHTML(me.website || "")}">
      <p class="error" id="profile-error" role="alert"></p>
      <button class="primary" type="submit">Save profile</button>
    </form>
  </section>
  <section class="settings-section">
    <h2>Account</h2>
    <dl class="settings-list">
      <dt>Email</dt><dd>${escapeHTML(me.email)}</dd>
      <dt>Username</dt><dd>@${escapeHTML(me.username)} <span class="muted">· can't be changed</span></dd>
    </dl>
    <button class="outline-button" id="settings-logout">Log out</button>
  </section>`;
}

// Center-crop and shrink an image file to a small square JPEG data URL.
async function resizeAvatar(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Choose a JPG, PNG or WebP image.");
  if (file.size > 15 * 1024 * 1024) throw new Error("That image is too large. Pick one under 15 MB.");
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
  throw new Error("That image couldn't be made small enough. Try another.");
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
  if (!displayName) return err("Enter a display name.");
  if (bio.length > 280) return err("Keep your bio under 280 characters.");
  if (website === null) return err("That website address doesn't look right.");

  const update = { displayName, bio, website };
  if (pendingAvatar !== undefined) update.avatar = pendingAvatar;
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
    fail(e, "Your profile couldn't be saved.");
  } finally {
    btn.disabled = false;
  }
}

/* ─── Sections that aren't built yet ──────────────────────────────────── */
const notYet = (title, desc) => `${pageHead(title, "")}<div class="not-yet"><p class="eyebrow">NOT BUILT YET</p><p>${desc}</p></div>`;
const renderLive = async () => notYet("Live", "Livestreams and live chat will live here. This needs streaming infrastructure and is planned for a later phase.");
const renderClips = async () => notYet("Clips", "Short videos, watched in sessions that end — no endless autoplay. Planned for a later phase.");
const renderDMs = async () => notYet("DMs", "Private one-to-one conversations with people you follow. Planned for the next phase.");
const renderNotifications = async () => notYet("Notifications", "Replies, likes, and new followers will show up here once notifications are built.");

/* ─── Events (delegated once on the page container) ───────────────────── */
const page = $("#page-content");

page.addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t || t.disabled) return;
  const d = t.dataset;
  if (d.feed) { feedMode = d.feed; renderPage(); }
  else if (d.profileTab) { profileTab = d.profileTab; renderPage(); }
  else if (d.like) toggleLike(t);
  else if (d.join) toggleJoin(t);
  else if (d.follow) toggleFollow(t);
  else if (d.deletePost) { if (confirmed(t)) deletePost(t); }
  else if (d.deleteComment) { if (confirmed(t, "Delete?")) deleteComment(t); }
  else if (d.expand) {
    const clamped = t.previousElementSibling.classList.toggle("clamped");
    t.textContent = clamped ? "Continue reading" : "Show less";
  } else if (d.commentToggle) {
    const area = $("#comments-" + d.commentToggle);
    const open = !area.classList.toggle("hidden");
    t.setAttribute("aria-expanded", String(open));
    if (open) { loadComments(d.commentToggle); area.querySelector("input").focus(); }
  } else if (t.id === "avatar-remove") {
    pendingAvatar = "";
    $("#avatar-preview").innerHTML = avatar({ displayName: $("#edit-name").value || me.displayName }, "lg");
    t.hidden = true;
  } else if (t.id === "settings-logout") {
    fb.signOut(fb.auth).catch((err) => fail(err, "Couldn't log out. Try again."));
  }
});

page.addEventListener("change", async (e) => {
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
    $("#profile-error").textContent = err.message || "That image couldn't be used.";
  }
});

page.addEventListener("keydown", (e) => {
  if (e.target.id === "post-text" && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    $("#composer").requestSubmit();
  }
});

page.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector("[type=submit]");
  const { doc, collection, addDoc, writeBatch, serverTimestamp, increment, db } = fb;

  if (f.id === "profile-form") return saveProfile(f);

  if (f.id === "composer") {
    const text = $("#post-text");
    const body = text.value.trim();
    if (!body) return text.focus();
    btn.disabled = true;
    try {
      await addDoc(collection(db, "posts"), {
        authorId: me.id, authorUsername: me.username, authorName: me.displayName,
        channelId: $("#post-channel").value, body,
        createdAt: serverTimestamp(), likeCount: 0, commentCount: 0
      });
      toast("Post published");
      renderPage();
    } catch (err) {
      fail(err, "Your post couldn't be published.");
      btn.disabled = false;
    }
  } else if (f.dataset.comment) {
    const postId = f.dataset.comment;
    const input = f.querySelector("input");
    const body = input.value.trim();
    if (!body) return;
    btn.disabled = true;
    try {
      const ref = doc(collection(db, "posts", postId, "comments"));
      const batch = writeBatch(db);
      batch.set(ref, { authorId: me.id, authorUsername: me.username, authorName: me.displayName, body, createdAt: serverTimestamp() });
      batch.update(doc(db, "posts", postId), { commentCount: increment(1), lastCommentId: ref.id });
      await batch.commit();
      input.value = "";
      bumpCommentCount(postId, 1);
      loadComments(postId);
    } catch (err) {
      fail(err, "Your reply couldn't be posted.");
    } finally {
      btn.disabled = false;
    }
  }
});

let searchTimer;
page.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "post-text") {
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 480) + "px";
    const left = 5000 - t.value.length;
    $("#char-count").textContent = left < 500 ? `${left} characters left` : "Ctrl + Enter to publish";
    $("#char-count").classList.toggle("warn", left < 500);
  } else if (t.id === "edit-bio") {
    $("#bio-count").textContent = `${t.value.length}/280`;
  } else if (t.id === "channel-search") {
    const q = t.value.toLowerCase();
    const list = channels.filter((c) => (c.name + " " + c.description).toLowerCase().includes(q));
    $("#channel-list").innerHTML = list.length
      ? list.map(channelRow).join("")
      : `<li class="no-results">No channels match “${escapeHTML(t.value)}”.</li>`;
  } else if (t.id === "explore-search") {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runExploreSearch(t.value.trim()), 250);
  }
});

/* ─── Actions ─────────────────────────────────────────────────────────── */
function bumpCommentCount(postId, by) {
  const label = $(`[data-comment-toggle="${postId}"] span`);
  if (label) label.textContent = plural(Math.max(0, parseInt(label.textContent, 10) + by), "comment");
  const cached = exploreCache?.find((p) => p.id === postId);
  if (cached) cached.commentCount += by;
}

async function toggleLike(btn) {
  const { doc, writeBatch, serverTimestamp, increment, db } = fb;
  const postId = btn.dataset.like;
  const wasLiked = btn.classList.contains("liked");
  const likeRef = doc(db, "likes", `${postId}_${me.id}`);
  btn.disabled = true;
  try {
    // The like and the counter change are one write; the rules check they match.
    const batch = writeBatch(db);
    if (wasLiked) batch.delete(likeRef);
    else batch.set(likeRef, { postId, uid: me.id, createdAt: serverTimestamp() });
    batch.update(doc(db, "posts", postId), { likeCount: increment(wasLiked ? -1 : 1) });
    await batch.commit();
    const label = btn.querySelector("span");
    label.textContent = plural(parseInt(label.textContent, 10) + (wasLiked ? -1 : 1), "like");
    btn.classList.toggle("liked", !wasLiked);
    btn.setAttribute("aria-pressed", String(!wasLiked));
    const cached = exploreCache?.find((p) => p.id === postId);
    if (cached) { cached.liked = !wasLiked; cached.likeCount += wasLiked ? -1 : 1; }
  } catch (err) {
    fail(err, "That didn't go through. Try again.");
  } finally {
    btn.disabled = false;
  }
}

async function deletePost(btn) {
  const postId = btn.dataset.deletePost;
  btn.disabled = true;
  try {
    await fb.deleteDoc(fb.doc(fb.db, "posts", postId));
    const article = btn.closest(".post");
    article.classList.add("removing");
    setTimeout(() => article.remove(), 180);
    if (exploreCache) exploreCache = exploreCache.filter((p) => p.id !== postId);
    toast("Post deleted");
  } catch (err) {
    btn.disabled = false;
    fail(err, "That post couldn't be deleted.");
  }
}

async function deleteComment(btn) {
  const [postId, commentId] = btn.dataset.deleteComment.split("/");
  const { doc, writeBatch, increment, db } = fb;
  btn.disabled = true;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, "posts", postId, "comments", commentId));
    batch.update(doc(db, "posts", postId), { commentCount: increment(-1), lastRemovedCommentId: commentId });
    await batch.commit();
    btn.closest(".comment").remove();
    bumpCommentCount(postId, -1);
    const list = $(`#comments-${postId} .comment-list`);
    if (list && !list.querySelector(".comment")) list.innerHTML = `<p class="muted">No replies yet.</p>`;
  } catch (err) {
    btn.disabled = false;
    fail(err, "That reply couldn't be deleted.");
  }
}

async function loadComments(postId) {
  const list = $(`#comments-${postId} .comment-list`);
  if (!list) return;
  list.innerHTML = loading();
  const { collection, query, orderBy, getDocs, db } = fb;
  try {
    const snap = await getDocs(query(collection(db, "posts", postId, "comments"), orderBy("createdAt")));
    const comments = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    await loadProfiles(comments.map((c) => c.authorId));
    list.innerHTML = comments.length
      ? comments.map((c) => {
          const a = profiles.get(c.authorId) || { displayName: c.authorName, username: c.authorUsername };
          const when = toDate(c.createdAt);
          const link = `#/u/${encodeURIComponent(a.username)}`;
          return `<div class="comment">
            <a href="${link}" tabindex="-1" aria-hidden="true">${avatar(a, "sm")}</a>
            <div class="comment-body">
              <div class="comment-meta"><a href="${link}" class="author-link"><strong>${escapeHTML(a.displayName)}</strong></a>
                <time datetime="${when.toISOString()}">${timeAgo(when)}</time>
                ${c.authorId === me.id ? `<button class="comment-delete" data-delete-comment="${postId}/${c.id}" aria-label="Delete reply">${icon("trash")}</button>` : ""}
              </div>
              <p>${escapeHTML(c.body)}</p>
            </div>
          </div>`;
        }).join("")
      : `<p class="muted">No replies yet.</p>`;
  } catch (err) {
    console.error(err);
    list.innerHTML = `<p class="muted">Replies couldn't be loaded.</p>`;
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
  toast(wasJoined ? `Left #${c.name}` : `Joined #${c.name}`);
  renderPage();
}

async function toggleFollow(btn) {
  const { doc, setDoc, deleteDoc, serverTimestamp, db } = fb;
  const uid = btn.dataset.follow;
  const was = following.has(uid);
  const ref = doc(db, "follows", `${me.id}_${uid}`);
  btn.disabled = true;
  try {
    if (was) await deleteDoc(ref);
    else await setDoc(ref, { followerId: me.id, followingId: uid, createdAt: serverTimestamp() });
    if (was) following.delete(uid); else following.add(uid);
    $$(`[data-follow="${uid}"]`).forEach((b) => {
      b.textContent = was ? "Follow" : "Following";
      b.classList.toggle("is-joined", !was);
      b.setAttribute("aria-pressed", String(!was));
    });
    const count = $("#follower-count");
    if (count && currentRoute().section === "u") {
      const n = Math.max(0, Number(count.dataset.count) + (was ? -1 : 1));
      count.dataset.count = n;
      count.textContent = n;
      count.nextSibling.textContent = n === 1 ? " follower " : " followers ";
    }
    const who = profiles.get(uid);
    toast(was ? `Unfollowed @${who?.username ?? ""}` : `Following @${who?.username ?? ""}`);
  } catch (err) {
    fail(err, "That didn't go through. Try again.");
  } finally {
    btn.disabled = false;
  }
}

boot();
