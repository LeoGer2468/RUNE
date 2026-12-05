/* RUNE app. Auth and data live in Firebase (Auth + Firestore).
   Access rules are enforced on the server by firestore.rules, not here. */

const SDK = "https://www.gstatic.com/firebasejs/13.4.0";

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const FEED_LIMIT = 50;
const SEARCH_WINDOW = 100; // Explore search looks through this many recent posts
const LONG_POST = 600;     // characters before a post is shown as long-form
const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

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

let fb = null;          // Firebase modules + instances
let me = null;          // { id, email, username, displayName, bio }
let channels = [];      // CHANNELS plus live member counts
let joined = new Set(); // channel ids the user has joined
let creatingAccount = false;
let authMode = "signup";
let activePage = "home";
let feedMode = "for-you";
let activeChannel = null;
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
  reply: '<path d="M4.5 5.5h15v10h-9l-4 3.5v-3.5h-2z"/>'
};
const icon = (name) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
$$("[data-icon]").forEach((el) => el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon)));

/* ─── Helpers ─────────────────────────────────────────────────────────── */
function escapeHTML(s = "") {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const initials = (s = "") => escapeHTML(s.trim().charAt(0).toUpperCase() || "?");
const avatar = (name) => `<span class="avatar">${initials(name)}</span>`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const toDate = (ts) => (ts?.toDate ? ts.toDate() : new Date());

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
      me = null;
      activePage = "home";
      feedMode = "for-you";
      activeChannel = null;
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
    await loadChannels();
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

/* ─── App shell ───────────────────────────────────────────────────────── */
function showApp() {
  $("#boot").classList.add("hidden");
  $("#auth-screen").classList.add("hidden");
  $("#app").classList.remove("hidden");
  $("#side-name").textContent = me.displayName;
  $("#side-handle").textContent = "@" + me.username;
  $("#side-avatar").textContent = me.displayName.charAt(0).toUpperCase();
  $("#top-avatar").textContent = me.displayName.charAt(0).toUpperCase();
  $$(".nav-item[data-page]").forEach((b) => b.classList.toggle("active", b.dataset.page === activePage));
  renderPage();
}

$$("#app [data-page]").forEach((btn) =>
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    navigate(btn.dataset.page);
  })
);

function navigate(page) {
  activePage = page;
  activeChannel = null;
  $$(".nav-item[data-page]").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
  renderPage();
  window.scrollTo(0, 0);
}

const pageHead = (title, desc, action = "") =>
  `<div class="page-heading"><div><h1>${title}</h1>${desc ? `<p>${desc}</p>` : ""}</div>${action}</div>`;
const empty = (title, desc) => `<div class="empty-state"><h2>${title}</h2><p>${desc}</p></div>`;
const loading = () => `<p class="loading">Loading…</p>`;

async function renderPage() {
  const token = ++renderToken;
  const titles = { home: "Home", explore: "Explore", live: "Live", clips: "Clips", channels: "Channels", dms: "DMs", notifications: "Notifications", profile: "Profile", settings: "Settings" };
  $("#topbar-context").textContent = titles[activePage] || "";
  const pages = { home: renderHome, explore: renderExplore, channels: renderChannels, live: renderLive, clips: renderClips, dms: renderDMs, notifications: renderNotifications, profile: renderProfile, settings: renderSettings };
  const html = await (pages[activePage] || renderHome)();
  if (token !== renderToken) return; // a newer render started while this one was loading
  $("#page-content").innerHTML = html;
}

/* ─── Posts ───────────────────────────────────────────────────────────── */
// filters: extra Firestore constraints, e.g. [where("channelId", "==", id)]
async function fetchPosts(filters = [], max = FEED_LIMIT) {
  const { collection, query, where, orderBy, limit, getDocs, documentId, db } = fb;
  try {
    const snap = await getDocs(query(collection(db, "posts"), ...filters, orderBy("createdAt", "desc"), limit(max)));
    const posts = snap.docs.map((d) => ({ id: d.id, ...d.data(), created: toDate(d.data().createdAt) }));
    // Which of these posts has the current user liked? (Firestore "in" takes up to 30 values.)
    const liked = new Set();
    for (let i = 0; i < posts.length; i += 30) {
      const ids = posts.slice(i, i + 30).map((p) => `${p.id}_${me.id}`);
      const likes = await getDocs(query(collection(db, "likes"), where(documentId(), "in", ids)));
      likes.forEach((l) => liked.add(l.data().postId));
    }
    return posts.map((p) => ({ ...p, liked: liked.has(p.id) }));
  } catch (e) {
    fail(e, "Posts couldn't be loaded.");
    return null;
  }
}

function postHTML(p) {
  const long = p.body.length > LONG_POST;
  const channel = channels.find((c) => c.id === p.channelId);
  return `<article class="post${long ? " post-long" : ""}" data-post="${p.id}">
    ${avatar(p.authorName)}
    <div class="post-main">
      <div class="post-meta">
        <strong>${escapeHTML(p.authorName)}</strong>
        <span>@${escapeHTML(p.authorUsername)}</span>
        <span class="sep">·</span>
        <button class="channel-link" data-channel-open="${escapeHTML(p.channelId)}"># ${escapeHTML(channel?.name || p.channelId)}</button>
        <span class="sep">·</span>
        <time datetime="${p.created.toISOString()}" title="${p.created.toLocaleString()}">${timeAgo(p.created)}</time>
      </div>
      <div class="post-content${long ? " clamped" : ""}">${escapeHTML(p.body)}</div>
      ${long ? `<button class="text-button read-more" data-expand="${p.id}">Continue reading</button>` : ""}
      <div class="post-actions">
        <button class="post-action ${p.liked ? "liked" : ""}" data-like="${p.id}" aria-pressed="${p.liked}">${icon("heart")}<span>${plural(p.likeCount, "like")}</span></button>
        <button class="post-action" data-comment-toggle="${p.id}">${icon("reply")}<span>${plural(p.commentCount, "comment")}</span></button>
      </div>
      <div class="comment-area hidden" id="comments-${p.id}">
        <div class="comment-list"></div>
        <form class="comment-form" data-comment="${p.id}">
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

/* ─── Home ────────────────────────────────────────────────────────────── */
async function renderHome() {
  const following = feedMode === "following";
  let posts = [];
  if (!following) posts = await fetchPosts();
  else if (joined.size) posts = await fetchPosts([fb.where("channelId", "in", [...joined])]);

  const options = channels
    .map((c) => `<option value="${escapeHTML(c.id)}" ${c.id === "general" ? "selected" : ""}># ${escapeHTML(c.name)}</option>`)
    .join("");

  return `${pageHead("Home", "")}
  <form class="composer" id="composer">
    ${avatar(me.displayName)}
    <div class="composer-body">
      <textarea id="post-text" placeholder="What's worth sharing?" maxlength="5000" rows="3" aria-label="Write a post"></textarea>
      <div class="composer-footer">
        <label class="channel-pick">Post in <select id="post-channel">${options}</select></label>
        <span class="char-count" id="char-count"></span>
        <button class="primary" type="submit">Publish</button>
      </div>
    </div>
  </form>
  <div class="feed-tabs" role="tablist">
    <button class="feed-tab ${!following ? "active" : ""}" data-feed="for-you" role="tab" aria-selected="${!following}">For You</button>
    <button class="feed-tab ${following ? "active" : ""}" data-feed="following" role="tab" aria-selected="${following}">Following</button>
  </div>
  ${following ? `<p class="feed-note">Posts from channels you've joined. Following individual people comes with profiles in the next phase.</p>` : ""}
  ${following && !joined.size
    ? empty("You haven't joined any channels", `Join a channel and its posts will show up here. <button class="text-button" data-goto="channels">Browse channels</button>`)
    : postList(posts, "Nothing here yet", following ? "None of your channels have posts yet." : "Be the first to post something.")}`;
}

/* ─── Explore ─────────────────────────────────────────────────────────── */
let exploreCache = null; // recent posts that Explore search filters through

async function renderExplore() {
  exploreCache = await fetchPosts([], SEARCH_WINDOW);
  return `${pageHead("Explore", "Follow a curiosity. Find a new corner.")}
  <input class="search-input" id="explore-search" type="search" placeholder="Search channels and recent posts…" aria-label="Search channels and recent posts">
  <h2 class="section-title">Channels</h2>
  <div class="channel-grid" id="explore-channels">${channels.map(channelCard).join("")}</div>
  <h2 class="section-title">Recent posts</h2>
  <div id="explore-posts">${postList(exploreCache?.slice(0, FEED_LIMIT) ?? null, "No posts yet", "Nothing has been posted on RUNE yet.")}</div>`;
}

function channelCard(c) {
  const isJoined = joined.has(c.id);
  return `<article class="channel-card">
    <button class="channel-name" data-channel-open="${escapeHTML(c.id)}"><span class="hash">#</span>${escapeHTML(c.name)}</button>
    <p>${escapeHTML(c.description)}</p>
    <div class="channel-bottom"><span>${plural(c.members, "member")}</span>
      <button class="outline-button ${isJoined ? "is-joined" : ""}" data-join="${escapeHTML(c.id)}">${isJoined ? "Joined" : "Join"}</button></div>
  </article>`;
}

function runExploreSearch(q) {
  const target = $("#explore-posts");
  if (!target || exploreCache === null) return;
  const ql = q.toLowerCase();
  const chans = channels.filter((c) => (c.name + " " + c.description).toLowerCase().includes(ql));
  $("#explore-channels").innerHTML = chans.length ? chans.map(channelCard).join("") : `<p class="no-results">No channels match.</p>`;
  if (!q) {
    target.innerHTML = postList(exploreCache.slice(0, FEED_LIMIT), "No posts yet", "Nothing has been posted on RUNE yet.");
    return;
  }
  const hits = exploreCache.filter((p) => (p.body + " " + p.authorName + " " + p.authorUsername).toLowerCase().includes(ql));
  target.innerHTML = hits.length
    ? `<p class="feed-note">Searching the ${SEARCH_WINDOW} most recent posts.</p><div class="post-list">${hits.map(postHTML).join("")}</div>`
    : empty("No posts found", `Nothing in the ${SEARCH_WINDOW} most recent posts matches “${escapeHTML(q)}”.`);
}

/* ─── Channels ────────────────────────────────────────────────────────── */
function channelRow(c) {
  const isJoined = joined.has(c.id);
  return `<li class="channel-row">
    <button class="channel-name" data-channel-open="${escapeHTML(c.id)}"><span class="hash">#</span>${escapeHTML(c.name)}</button>
    <p>${escapeHTML(c.description)}</p>
    <span class="channel-count">${plural(c.members, "member")}</span>
    <button class="outline-button ${isJoined ? "is-joined" : ""}" data-join="${escapeHTML(c.id)}">${isJoined ? "Joined" : "Join"}</button>
  </li>`;
}

async function renderChannels() {
  if (activeChannel) {
    const c = channels.find((x) => x.id === activeChannel);
    if (!c) return empty("Channel not found", "It may have been removed.");
    const posts = await fetchPosts([fb.where("channelId", "==", c.id)]);
    const isJoined = joined.has(c.id);
    return `<button class="back-link" data-back-channels>← All channels</button>
    <header class="channel-header">
      <h1><span class="hash">#</span>${escapeHTML(c.name)}</h1>
      <p>${escapeHTML(c.description)}</p>
      <div class="channel-header-meta"><span>${plural(c.members, "member")}</span>
        <button class="outline-button ${isJoined ? "is-joined" : ""}" data-join="${escapeHTML(c.id)}">${isJoined ? "Leave channel" : "Join channel"}</button></div>
    </header>
    ${postList(posts, "No posts yet", "Start the conversation in this channel from Home.")}`;
  }
  return `${pageHead("Channels", "Communities built around the things people care about.")}
  <input class="search-input" id="channel-search" type="search" placeholder="Find a channel…" aria-label="Find a channel">
  <ul class="channel-list" id="channel-list">${channels.map(channelRow).join("")}</ul>`;
}

/* ─── Profile & settings ──────────────────────────────────────────────── */
async function renderProfile() {
  const posts = await fetchPosts([fb.where("authorId", "==", me.id)]);
  return `<header class="profile-header">
    <span class="avatar avatar-lg">${initials(me.displayName)}</span>
    <div><h1>${escapeHTML(me.displayName)}</h1><p class="handle">@${escapeHTML(me.username)}</p>
    ${me.bio ? `<p class="bio">${escapeHTML(me.bio)}</p>` : ""}</div>
    <button class="outline-button profile-settings" data-goto="settings">Settings</button>
  </header>
  <h2 class="section-title">Posts</h2>
  ${postList(posts, "No posts yet", "When you publish something, it will appear here.")}`;
}

async function renderSettings() {
  return `${pageHead("Settings", "")}
  <section class="settings-section">
    <h2>Account</h2>
    <dl class="settings-list">
      <dt>Email</dt><dd>${escapeHTML(me.email)}</dd>
      <dt>Username</dt><dd>@${escapeHTML(me.username)}</dd>
    </dl>
    <button class="outline-button" id="settings-logout">Log out</button>
  </section>`;
}

/* ─── Sections that aren't built yet ──────────────────────────────────── */
const notYet = (title, desc) => `${pageHead(title, "")}<div class="not-yet"><p class="eyebrow">NOT BUILT YET</p><p>${desc}</p></div>`;
const renderLive = async () => notYet("Live", "Livestreams and live chat will live here. This needs streaming infrastructure and is planned for a later phase.");
const renderClips = async () => notYet("Clips", "Short videos, watched in sessions that end — no endless autoplay. Planned for a later phase.");
const renderDMs = async () => notYet("DMs", "Private one-to-one conversations. Planned after profiles and following are in place.");
const renderNotifications = async () => notYet("Notifications", "Replies, likes, and new followers will show up here once notifications are built.");

/* ─── Events (delegated once on the page container) ───────────────────── */
const page = $("#page-content");

function openChannel(id) {
  activePage = "channels";
  activeChannel = id;
  $$(".nav-item[data-page]").forEach((n) => n.classList.toggle("active", n.dataset.page === "channels"));
  renderPage();
  window.scrollTo(0, 0);
}

page.addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t || t.disabled) return;
  const d = t.dataset;
  if (d.feed) { feedMode = d.feed; renderPage(); }
  else if (d.goto) navigate(d.goto);
  else if (d.like) toggleLike(t);
  else if (d.join) toggleJoin(t);
  else if (d.channelOpen) openChannel(d.channelOpen);
  else if ("backChannels" in d) { activeChannel = null; renderPage(); }
  else if (d.expand) {
    const clamped = t.previousElementSibling.classList.toggle("clamped");
    t.textContent = clamped ? "Continue reading" : "Show less";
  } else if (d.commentToggle) {
    const area = $("#comments-" + d.commentToggle);
    if (!area.classList.toggle("hidden")) loadComments(d.commentToggle);
  } else if (t.id === "settings-logout") {
    fb.signOut(fb.auth).catch((err) => fail(err, "Couldn't log out. Try again."));
  }
});

page.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector("[type=submit]");
  const { doc, collection, addDoc, writeBatch, serverTimestamp, increment, db } = fb;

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
    } finally {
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
      const label = $(`[data-comment-toggle="${postId}"] span`);
      label.textContent = plural(parseInt(label.textContent, 10) + 1, "comment");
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
    const left = 5000 - t.value.length;
    $("#char-count").textContent = left < 500 ? `${left} left` : "";
  } else if (t.id === "channel-search") {
    const q = t.value.toLowerCase();
    const list = channels.filter((c) => (c.name + " " + c.description).toLowerCase().includes(q));
    $("#channel-list").innerHTML = list.length
      ? list.map(channelRow).join("")
      : `<li class="no-results">No channels match “${escapeHTML(t.value)}”.</li>`;
  } else if (t.id === "explore-search") {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runExploreSearch(t.value.trim()), 150);
  }
});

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

async function loadComments(postId) {
  const list = $(`#comments-${postId} .comment-list`);
  if (!list) return;
  list.innerHTML = loading();
  const { collection, query, orderBy, getDocs, db } = fb;
  try {
    const snap = await getDocs(query(collection(db, "posts", postId, "comments"), orderBy("createdAt")));
    list.innerHTML = snap.empty
      ? `<p class="muted">No replies yet.</p>`
      : snap.docs.map((d) => {
          const c = d.data();
          const when = toDate(c.createdAt);
          return `<div class="comment"><strong>${escapeHTML(c.authorName)}</strong> <time datetime="${when.toISOString()}">${timeAgo(when)}</time><p>${escapeHTML(c.body)}</p></div>`;
        }).join("");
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

boot();
