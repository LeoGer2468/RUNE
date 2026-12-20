/* Communities: places people start themselves, with rooms, live messages,
   moderators and invites. app.js loads this after signing in and hands over the
   pages under #/communities and #/join. As everywhere, firestore.rules decide
   what's allowed; this file only decides what's shown. */

import {
  $, $$, DYES, GONE, Notice, avatar, chatBox, checkMayAct, clock, currentRoute, dayHTML, deleteMedia, empty, escapeHTML,
  fail, fb, go, icon, isHidden, isModerator, loadProfiles, loading, logAction, me, mediaHTML, muted, blocked, namesIn, openReport, openSheet, pageHead, pageUnsubs,
  patchList, plural, profileByUsername, profiles, reasonField, SAFE_ID, safeDocs, renderPage, renderSideChannels, renderToken, richText, sendChat, setBadge, setSafety, takeTurn, toDate, toast, validMedia, wordless
} from "./app.js";
import { announce } from "./push-client.js";

const PAGE_SIZE = 50;     // messages shown at first, and added by "Earlier messages"
const PEOPLE_SHOWN = 200; // members listed beside a room
const ROOMS_MAX = 50;
const phone = matchMedia("(max-width: 760px)");
const touch = matchMedia("(hover: none)");
// Ids must match reacted() in firestore.rules. One each per message.
const REACTIONS = { like: ["👍", "Like"], love: ["❤️", "Love"], laugh: ["😂", "Laugh"], wow: ["😮", "Wow"], sad: ["😢", "Sad"], fire: ["🔥", "Fire"] };

const mine = new Map();   // community id -> { seen, mod, joinedAt, data, stop }, kept live
let stopMine = null;
let openList = [];        // open communities on the list page
let here = null;          // the community on screen: { id, data, mod, member, rooms, roomId, people, ... }
let showPeople = true;

const ref = (...path) => fb.doc(fb.db, ...path);
const col = (...path) => fb.collection(fb.db, ...path);
const memberRef = (cid, uid = me.id) => ref("communityMembers", `${cid}_${uid}`);
const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase();
const tile = (c) => `<span class="tile initials dye-${DYES.includes(c.dye) ? c.dye : "iron"}" aria-hidden="true">${escapeHTML(initials(c.name))}</span>`;
const newCode = () => {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  return [...crypto.getRandomValues(new Uint32Array(12))].map((n) => letters[n % letters.length]).join("");
};

/* ─── Membership, kept live ───────────────────────────────────────────── */
export function start() {
  stop();
  stopMine = fb.onSnapshot(fb.query(col("communityMembers"), fb.where("uid", "==", me.id)), (snap) => {
    const now = new Set();
    snap.docs.forEach((d) => {
      const m = d.data({ serverTimestamps: "estimate" });
      const id = m.communityId;
      if (typeof id !== "string" || !SAFE_ID.test(id)) return; // ids go into the page
      now.add(id);
      const known = mine.get(id);
      const entry = Object.assign(known || { data: null }, { seen: m.seen || {}, mod: m.mod, joinedAt: m.joinedAt });
      if (known) return;
      mine.set(id, entry);
      entry.stop = fb.onSnapshot(ref("communities", id), (c) => {
        if (!c.exists()) return fb.deleteDoc(memberRef(id)).catch(() => {}); // it was deleted, so tidy up after it
        entry.data = c.data({ serverTimestamps: "estimate" });
        if (here?.id === id) {
          const was = here.data, ran = runs();
          here.data = entry.data;
          if (ran !== runs()) redraw();
          if (was.members !== entry.data.members || was.ownerId !== entry.data.ownerId) here.refreshPeople?.();
        }
        changed();
      }, (e) => e.code === "permission-denied" || console.error(e)); // removed from a private one
    });
    [...mine.keys()].filter((id) => !now.has(id)).forEach((id) => {
      mine.get(id).stop?.();
      mine.delete(id);
      if (here?.id === id && here.member && currentRoute().arg === id) {
        toast("You're no longer in this community");
        go("/communities");
      }
    });
    const entry = here && mine.get(here.id);
    if (entry && here.mod !== entry.mod) {
      here.mod = entry.mod;
      redraw();
    }
    changed();
  }, console.error);
}
export function stop() {
  stopMine?.();
  mine.forEach((m) => m.stop?.());
  mine.clear();
  stopMine = here = null;
  openList = [];
  setBadge("communities", 0);
}

const at = (ts) => (ts ? toDate(ts).getTime() : 0);
const seenAt = (entry, rid) => Math.max(at(entry.seen[rid]), at(entry.joinedAt));
const isNew = (entry, rid) => at(entry.data?.last?.[rid]) > seenAt(entry, rid);
const hasNew = (entry) => Object.keys(entry.data?.last || {}).some((rid) => isNew(entry, rid));
const runs = () => !!here?.member && (here.mod || here.data.ownerId === me.id);

// What you can do here changed. Never at the cost of something half written.
const redraw = () => { if (currentRoute().arg === here.id && !$("#chat-text")?.value && !$("dialog[open]")) renderPage(); };

// Something arrived, or was read: redraw the places that show it.
function changed() {
  if (!me) return;
  setBadge("communities", [...mine.values()].filter(hasNew).length);
  renderSideChannels();
  if (here && $("#room-list")) $("#room-list").innerHTML = roomsHTML();
  markSeen();
}
let seenTimer;
function markSeen() {
  clearTimeout(seenTimer);
  seenTimer = setTimeout(() => {
    const entry = here && mine.get(here.id);
    const rid = here?.roomId;
    if (!entry || !rid || document.visibilityState !== "visible" || !$("#hall-messages") || !isNew(entry, rid)) return;
    fb.updateDoc(memberRef(here.id), { [`seen.${rid}`]: fb.serverTimestamp() }).catch(console.error);
  }, 600);
}
document.addEventListener("visibilitychange", markSeen);

const sorted = () => [...mine].filter(([, m]) => m.data).sort((a, b) => a[1].data.name.localeCompare(b[1].data.name));
export function sideHTML() {
  const list = sorted();
  if (!list.length) return "";
  const { section, arg } = currentRoute();
  return `<h2>Your communities</h2>${list.map(([id, m]) => {
    const on = section === "communities" && arg === id;
    const fresh = hasNew(m);
    return `<a class="side-channel${on ? " active" : ""}${fresh ? " fresh" : ""}" href="#/communities/${id}" title="${escapeHTML(m.data.name)}"${on ? ' aria-current="page"' : ""}>${tile(m.data)}<span class="nav-text">${escapeHTML(m.data.name)}</span>${fresh ? `<span class="fresh-mark"><span class="visually-hidden">New messages</span></span>` : ""}</a>`;
  }).join("")}`;
}
export const nameOf = (id) => mine.get(id)?.data?.name || "";
export const owned = () => sorted().filter(([, m]) => m.data.ownerId === me.id).map(([, m]) => m.data.name);

/* ─── The list ────────────────────────────────────────────────────────── */
export async function renderCommunities(id, rid) {
  here = null;
  if (id) return renderCommunity(id, rid);
  const snap = await fb.getDocs(fb.query(col("communities"), fb.where("open", "==", true), fb.orderBy("members", "desc"), fb.limit(50)));
  openList = safeDocs(snap).map((d) => ({ id: d.id, ...d.data() })).filter((c) => !blocked.has(c.ownerId));
  const list = sorted();
  return `${pageHead("Communities", "Rooms people run themselves. Join one, or start your own.", `<button class="primary" data-hall="create">${icon("plus")}Start a community</button>`)}
    ${list.length ? `<h2 class="section-title">Yours</h2><div class="hall-list">${list.map(([cid, m]) => rowHTML({ id: cid, ...m.data }, true)).join("")}</div>` : ""}
    <h2 class="section-title">Open to everyone</h2>
    ${openList.length > 8 ? `<label class="search-field">${icon("search")}<input id="community-search" type="search" placeholder="Find a community" aria-label="Find a community"></label>` : ""}
    <div class="hall-list" id="open-list">${openHTML()}</div>`;
}
function openHTML(words = "") {
  const q = words.trim().toLowerCase();
  const found = openList.filter((c) => !mine.has(c.id) && `${c.name} ${c.about}`.toLowerCase().includes(q));
  if (found.length) return found.map((c) => rowHTML(c)).join("");
  return `<p class="no-results">${q ? `No open community matches “${escapeHTML(words)}”.` : openList.length ? "You're in all of them." : "Nobody has opened one yet. Yours could be the first."}</p>`;
}
export const filterOpen = (words) => { $("#open-list").innerHTML = openHTML(words); };
const rowHTML = (c, inside = false) => `<article class="hall-row">
    ${tile(c)}
    <div><h3><a href="#/communities/${c.id}">${escapeHTML(c.name)}</a></h3>${c.about ? `<p>${escapeHTML(c.about)}</p>` : ""}<small>${plural(c.members, "member")}${c.open ? "" : ", private"}</small></div>
    ${inside ? "" : `<button class="outline-button" data-hall="join/${c.id}" aria-label="Join ${escapeHTML(c.name)}">Join</button>`}
  </article>`;

/* ─── Starting one, and changing it ───────────────────────────────────── */
const detailFields = (c = { name: "", about: "", dye: DYES[Math.floor(Math.random() * DYES.length)], open: true }) => `
  <label for="hall-name">Name</label><input id="hall-name" name="name" maxlength="40" required value="${escapeHTML(c.name)}" placeholder="What people will call it">
  <label for="hall-about">What it's for <span class="muted">(optional)</span></label><textarea id="hall-about" name="about" rows="2" maxlength="200">${escapeHTML(c.about)}</textarea>
  <fieldset class="dye-pick"><legend>Colour</legend>${DYES.map((d) => `<label class="dye-${d}" title="${d[0].toUpperCase() + d.slice(1)}"><input type="radio" name="dye" value="${d}" aria-label="${d[0].toUpperCase() + d.slice(1)}"${d === c.dye ? " checked" : ""}></label>`).join("")}</fieldset>
  <fieldset class="radio-list"><legend>Who can come in</legend>
    <label><input type="radio" name="open" value="yes"${c.open ? " checked" : ""}><span>Anyone on RUNE can find it, read it and join</span></label>
    <label><input type="radio" name="open" value=""${c.open ? "" : " checked"}><span>Only people with an invite link</span></label></fieldset>`;
function readDetails({ name, about, dye, open }) {
  if (!name.trim()) throw new Notice("It needs a name.");
  return { name: name.trim(), about: about.trim(), dye, open: !!open };
}
function openCreate() {
  openSheet({
    title: "Start a community", submit: "Start it", fields: detailFields(),
    run: async (form) => {
      const details = readDetails(form);
      checkMayAct();
      const c = fb.doc(col("communities"));
      const addTurn = await takeTurn("community", c.id);
      const batch = fb.writeBatch(fb.db);
      batch.set(c, { ...details, ownerId: me.id, createdAt: fb.serverTimestamp(), members: 1, last: {} });
      batch.set(memberRef(c.id), { communityId: c.id, uid: me.id, mod: false, joinedAt: fb.serverTimestamp(), seen: {} });
      batch.set(fb.doc(fb.collection(c, "rooms")), { name: "general", about: "", order: 0, modsOnly: false });
      addTurn(batch);
      await batch.commit();
      toast(`${details.name} is open`);
      go(`/communities/${c.id}`);
    }
  });
}
function openDetails() {
  openSheet({
    title: "Community settings", submit: "Save changes", fields: detailFields(here.data),
    run: async (form) => {
      const details = readDetails(form);
      await fb.updateDoc(ref("communities", here.id), details);
      toast("Changes saved");
      renderPage();
    }
  });
}

/* ─── Coming and going ────────────────────────────────────────────────── */
async function join(cid, code = "") {
  checkMayAct();
  const batch = fb.writeBatch(fb.db);
  batch.set(memberRef(cid), { communityId: cid, uid: me.id, mod: false, joinedAt: fb.serverTimestamp(), seen: {}, ...(code && { invite: code }) });
  batch.update(ref("communities", cid), { members: fb.increment(1), change: me.id });
  try {
    await batch.commit();
  } catch (e) {
    throw e.code === "permission-denied" ? new Notice("You can't join this one.") : e;
  }
  toast("You're in");
  currentRoute().section === "communities" && currentRoute().arg === cid ? renderPage() : go(`/communities/${cid}`);
}
// Takes someone out: yourself, or a member if you run the place.
async function remove(cid, uid = me.id, ban = false) {
  const batch = fb.writeBatch(fb.db);
  batch.delete(memberRef(cid, uid));
  batch.update(ref("communities", cid), { members: fb.increment(-1), change: uid });
  if (ban) batch.set(ref("communityBans", `${cid}_${uid}`), { communityId: cid, uid, by: me.id, createdAt: fb.serverTimestamp() });
  await batch.commit();
}
// Part of closing an account. What you wrote goes too; what others wrote stays.
export async function leaveEverything() {
  const uid = me.id;
  const said = await fb.getDocs(fb.query(fb.collectionGroup(fb.db, "messages"), fb.where("authorId", "==", uid), fb.orderBy("createdAt", "desc")));
  for (const d of said.docs) {
    await fb.deleteDoc(d.ref);
    await deleteMedia(validMedia(d.data()));
  }
  const places = await fb.getDocs(fb.query(col("communityMembers"), fb.where("uid", "==", uid)));
  for (const d of places.docs) {
    const cid = d.data().communityId;
    if ((await fb.getDoc(ref("communities", cid))).exists()) await remove(cid);
    else await fb.deleteDoc(d.ref);
  }
}

// #/join/<code>
export async function renderJoin(code) {
  const invite = /^[A-Za-z0-9]{12}$/.test(code || "") && (await fb.getDoc(ref("communityInvites", code))).data();
  if (!invite) return empty("This invite doesn't work any more", "Ask whoever sent it for a new one.", "", `<a class="outline-button" href="#/communities">See open communities</a>`);
  const inside = (await fb.getDoc(memberRef(invite.communityId))).exists();
  return `<section class="invite">${tile(invite)}<h1>${escapeHTML(invite.name)}</h1>
    <p>${inside ? "You're already in this community." : "You've been invited to this community."}</p>
    ${inside ? `<a class="primary" href="#/communities/${invite.communityId}">Go there</a>` : `<button class="primary" data-hall="join/${invite.communityId}/${code}">Join</button>`}</section>`;
}

const linkTo = (path) => `${location.origin}${location.pathname}#${path}`;
async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast("Your browser didn't allow copying. Select the link instead.");
  }
}
// An open community's address is enough. A private one has a single link at a time.
async function openInvites() {
  const { id, data } = here;
  let link = linkTo(`/communities/${id}`), codes = [];
  const load = () => fb.getDocs(fb.query(col("communityInvites"), fb.where("communityId", "==", id)));
  const make = async () => {
    const code = newCode();
    await fb.setDoc(ref("communityInvites", code), { communityId: id, name: data.name, dye: data.dye, createdBy: me.id, createdAt: fb.serverTimestamp() });
    return code;
  };
  try {
    if (!data.open) {
      checkMayAct();
      codes = (await load()).docs.map((d) => d.id);
      if (!codes.length) codes = [await make()];
      link = linkTo(`/join/${codes[0]}`);
    }
  } catch (e) {
    return fail(e, "The invite link didn't load. Try again.");
  }
  openSheet({
    title: "Invite people",
    intro: data.open ? "Anyone on RUNE can join with this." : "Anyone on RUNE who has this link can join. Make a new one to stop the old one working.",
    fields: `<label for="hall-link">Link</label><input id="hall-link" readonly value="${escapeHTML(link)}">
      <p class="sheet-buttons"><button type="button" class="outline-button" data-hall="copy">${icon("link")}Copy link</button>${data.open ? "" : `<button type="button" class="text-button" data-hall="newlink">Make a new link</button>`}</p>`
  });
  here.newLink = async () => {
    await Promise.all((await load()).docs.map((d) => fb.deleteDoc(d.ref)));
    $("#hall-link").value = linkTo(`/join/${await make()}`);
    toast("New link ready. The old one has stopped working.");
  };
}

async function openBans() {
  const { id } = here;
  let uids;
  try {
    uids = (await fb.getDocs(fb.query(col("communityBans"), fb.where("communityId", "==", id)))).docs.map((d) => d.data().uid);
    await loadProfiles(uids);
  } catch (e) {
    return fail(e, "The list didn't load. Try again.");
  }
  openSheet({
    title: "Banned from here", intro: uids.length ? "They can't join again unless you lift it." : "Nobody is.",
    fields: uids.map((uid) => {
      const p = profiles.get(uid) || GONE;
      return `<div class="person-row"><span class="person-link">${avatar(p)}<span><strong>${escapeHTML(p.displayName)}</strong><small>@${escapeHTML(p.username)}</small></span></span><button type="button" class="outline-button" data-hall="unban/${uid}">Lift</button></div>`;
    }).join("")
  });
}

/* ─── Rooms ───────────────────────────────────────────────────────────── */
function openRoom(room) {
  openSheet({
    title: room ? "Room settings" : "New room", submit: room ? "Save changes" : "Add room",
    fields: `<label for="room-name">Name</label><input id="room-name" name="name" maxlength="30" required value="${escapeHTML(room?.name || "")}">
      <label for="room-about">What it's for <span class="muted">(optional)</span></label><input id="room-about" name="about" maxlength="120" value="${escapeHTML(room?.about || "")}">
      <label class="check-row"><input type="checkbox" name="modsOnly"${room?.modsOnly ? " checked" : ""}><span><strong>Announcements</strong><small>Only the owner and moderators can write here.</small></span></label>`,
    run: async ({ name, about, modsOnly }) => {
      if (!name.trim()) throw new Notice("It needs a name.");
      if (!room && here.rooms.length >= ROOMS_MAX) throw new Notice(`${ROOMS_MAX} rooms is the most a community can have.`);
      const r = room ? ref("communities", here.id, "rooms", room.id) : fb.doc(col("communities", here.id, "rooms"));
      await fb.setDoc(r, { name: name.trim(), about: about.trim(), modsOnly: !!modsOnly, order: room ? room.order : Math.max(-1, ...here.rooms.map((x) => x.order)) + 1 });
      if (!room) go(`/communities/${here.id}/${r.id}`);
      else toast("Changes saved");
    }
  });
}
// Firestore has no "delete everything inside", so the messages go first.
async function emptyRoom(cid, rid) {
  const messages = col("communities", cid, "rooms", rid, "messages");
  for (;;) {
    const snap = await fb.getDocs(fb.query(messages, fb.limit(200)));
    if (snap.empty) return;
    const batch = fb.writeBatch(fb.db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    deleteMedia(snap.docs.filter((d) => d.data().authorId === me.id).flatMap((d) => validMedia(d.data())));
  }
}
async function deleteRoom(rid) {
  const { id } = here;
  if (here.rooms.length < 2) return toast("A community needs at least one room.");
  try {
    await emptyRoom(id, rid);
    const batch = fb.writeBatch(fb.db);
    batch.delete(ref("communities", id, "rooms", rid));
    if (here.data.last?.[rid]) batch.update(ref("communities", id), { [`last.${rid}`]: fb.deleteField(), lastRoom: rid });
    await batch.commit();
    toast("Room deleted");
    if (here?.roomId === rid) go(`/communities/${id}`);
  } catch (e) {
    fail(e, "That room is still there. Try again.");
  }
}
async function moveRoomUp(rid) {
  const { id, rooms } = here;
  const order = rooms.map((r) => r.id), i = order.indexOf(rid);
  [order[i - 1], order[i]] = [order[i], order[i - 1]];
  const batch = fb.writeBatch(fb.db);
  order.forEach((x, n) => batch.update(ref("communities", id, "rooms", x), { order: n }));
  await batch.commit().catch((e) => fail(e, "It didn't move. Try again."));
}
async function deleteCommunity() {
  const { id, rooms, data } = here;
  toast(`Deleting ${data.name}…`);
  try {
    for (const r of rooms) {
      await emptyRoom(id, r.id);
      await fb.deleteDoc(ref("communities", id, "rooms", r.id));
    }
    for (const name of ["communityInvites", "communityBans"]) {
      for (const d of (await fb.getDocs(fb.query(col(name), fb.where("communityId", "==", id)))).docs) await fb.deleteDoc(d.ref);
    }
    here = null; // so losing the membership isn't announced as being removed
    const batch = fb.writeBatch(fb.db);
    batch.set(ref("goneCommunities", id), { at: fb.serverTimestamp() });
    batch.delete(ref("communities", id));
    batch.delete(memberRef(id));
    await batch.commit();
    toast(`${data.name} is gone`);
    go("/communities");
  } catch (e) {
    fail(e, "That stopped part way. Delete it again to finish.");
    renderPage();
  }
}

const roomsHTML = () => {
  const entry = mine.get(here.id);
  return here.rooms.map((r) => {
    const fresh = entry && r.id !== here.roomId && isNew(entry, r.id);
    return `<div class="room${r.id === here.roomId ? " active" : ""}${fresh ? " fresh" : ""}"><a href="#/communities/${here.id}/${r.id}"${r.id === here.roomId ? ' aria-current="page"' : ""}>${icon(r.modsOnly ? "flag" : "room")}<span>${escapeHTML(r.name)}</span>${fresh ? `<span class="fresh-mark"><span class="visually-hidden">New messages</span></span>` : ""}</a>${runs() ? `<button class="icon-button" data-menu="room/${r.id}" aria-haspopup="menu" aria-label="Change ${escapeHTML(r.name)}" title="Room options">${icon("more")}</button>` : ""}</div>`;
  }).join("");
};

/* ─── A community ─────────────────────────────────────────────────────── */
async function renderCommunity(id, rid) {
  const gone = () => empty("You can't see this community", "It's private, or it has been deleted. An invite link from someone who runs it will let you in.", "", `<a class="outline-button" href="#/communities">See open communities</a>`);
  if (!SAFE_ID.test(id) || (rid && !SAFE_ID.test(rid))) return `<div class="hall-none">${gone()}</div>`;
  const [snap, member] = await Promise.all([fb.getDoc(ref("communities", id)), fb.getDoc(memberRef(id))]).catch((e) => {
    if (e.code !== "permission-denied") throw e;
    return [];
  });
  if (!snap?.exists()) return `<div class="hall-none">${gone()}</div>`;
  const data = snap.data();
  const readRooms = (s) => safeDocs(s).map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const rooms = readRooms(await fb.getDocs(col("communities", id, "rooms")));
  // On a phone the rooms are a page of their own. With more space, open the first.
  const room = rooms.find((r) => r.id === rid) || (phone.matches ? null : rooms[0]);
  here = { id, data, rooms, member: member.exists(), mod: !!member.data()?.mod, roomId: room?.id || "", people: null, messages: [], count: PAGE_SIZE, replyTo: null };
  const mineNow = mine.get(id);
  here.readTo = mineNow && room ? seenAt(mineNow, room.id) : 0;
  const c = here;
  document.title = `${room ? `${room.name} in ` : ""}${data.name} on RUNE`;

  return {
    html: `<div class="dm-layout hall dye-${DYES.includes(data.dye) ? data.dye : "iron"}${room && rid ? " thread-open" : ""}${showPeople ? " with-people" : ""}">
      <aside class="dm-sidebar hall-side">
        <header class="hall-head"><h1>${escapeHTML(data.name)}</h1><button class="icon-button" data-menu="community/${id}" aria-haspopup="menu" aria-label="Community options" title="Community options">${icon("more")}</button>
          ${data.about ? `<p>${escapeHTML(data.about)}</p>` : ""}</header>
        <nav class="room-list" id="room-list" aria-label="Rooms">${roomsHTML()}</nav>
        ${runs() ? `<button class="text-button room-add" data-hall="room">${icon("plus")}New room</button>` : ""}
      </aside>
      <section class="dm-pane hall-pane" aria-label="${room ? escapeHTML(room.name) : "Room"}">${room ? `
        <header class="dm-thread-head">
          <a class="dm-back" href="#/communities/${id}" aria-label="All rooms" title="All rooms">${icon("back")}</a>
          <div class="room-title"><h2>${escapeHTML(room.name)}</h2>${room.about ? `<p>${escapeHTML(room.about)}</p>` : ""}</div>
          <button class="icon-button" data-hall="people" aria-expanded="${showPeople}" aria-controls="hall-people" aria-label="People" title="People">${icon("people")}</button>
        </header>
        <div class="dm-messages hall-messages" id="hall-messages" role="log" aria-label="Messages" tabindex="0">${loading()}</div>
        <div id="hall-write">${writeHTML(room)}</div>` : ""}
      </section>
      <aside class="hall-people" id="hall-people" aria-label="People">${loading()}</aside>
    </div>`,
    after: (token) => {
      const still = () => token === renderToken && here === c;
      pageUnsubs.push(fb.onSnapshot(col("communities", id, "rooms"), (s) => {
        if (!still()) return;
        const before = c.rooms.find((r) => r.id === c.roomId);
        c.rooms = readRooms(s);
        $("#room-list").innerHTML = roomsHTML();
        const now = c.rooms.find((r) => r.id === c.roomId);
        if (before && JSON.stringify(before) !== JSON.stringify(now)) redraw();
      }, console.error));
      if (room) watchRoom(still);
      c.refreshPeople = () => loadPeople(still);
      c.refreshPeople();
      if (!phone.matches) $("#chat-text")?.focus();
    }
  };
}
function writeHTML(room) {
  if (!here.member) return `<div class="dm-locked"><button class="primary" data-hall="join/${here.id}">Join to take part</button></div>`;
  if (room.modsOnly && !runs()) return `<p class="dm-locked">Only the people running this community can write here.</p>`;
  const hint = escapeHTML(`Write in ${room.name}`);
  return chatBox(hint, `data-room="${room.id}" data-placeholder="${hint}"`);
}

async function loadPeople(still) {
  try {
    const snap = await fb.getDocs(fb.query(col("communityMembers"), fb.where("communityId", "==", here.id), fb.limit(PEOPLE_SHOWN)));
    if (!still()) return;
    const people = snap.docs.map((d) => d.data());
    await loadProfiles(people.map((p) => p.uid));
    if (!still()) return;
    here.people = new Map(people.map((p) => [p.uid, p]));
    drawPeople();
    drawMessages(); // now that roles are known
  } catch (e) {
    console.error(e);
    if (still()) $("#hall-people").innerHTML = `<p class="muted">The list didn't load.</p>`;
  }
}
const roleOf = (uid) => (uid === here.data.ownerId ? "Owner" : here.people?.get(uid)?.mod ? "Moderator" : "");
function drawPeople() {
  const all = [...here.people.keys()].filter((uid) => profiles.has(uid)).sort((a, b) => profiles.get(a).displayName.localeCompare(profiles.get(b).displayName));
  const group = (title, uids) => (uids.length ? `<h2>${title}</h2><ul>${uids.map((uid) => {
    const p = profiles.get(uid);
    return `<li><button data-menu="member/${uid}" aria-haspopup="menu">${avatar(p, "sm")}<span>${escapeHTML(p.displayName)}</span></button></li>`;
  }).join("")}</ul>` : "");
  const extra = here.data.members - here.people.size;
  $("#hall-people").innerHTML = `${group("Owner", all.filter((u) => roleOf(u) === "Owner"))}${group("Moderators", all.filter((u) => roleOf(u) === "Moderator"))}${group("Members", all.filter((u) => !roleOf(u)))}${extra > 0 ? `<p class="muted">And ${extra} more.</p>` : ""}`;
}

/* ─── Messages ────────────────────────────────────────────────────────── */
const messagePath = (mid) => ["communities", here.id, "rooms", here.roomId, "messages", mid];
let stopMessages = null;
function watchRoom(still) {
  stopMessages?.();
  stopMessages = fb.onSnapshot(
    fb.query(col("communities", here.id, "rooms", here.roomId, "messages"), fb.orderBy("createdAt"), fb.limitToLast(here.count)),
    async (snap) => {
      if (!still()) return;
      here.messages = safeDocs(snap).map((d) => ({ id: d.id, ...d.data({ serverTimestamps: "estimate" }) }));
      here.more = snap.size === here.count;
      await loadProfiles(here.messages.flatMap((m) => [m.authorId, ...Object.keys(m.reactions || {})])).catch(console.error);
      await loadAnswered();
      if (!still()) return;
      drawMessages();
      markSeen();
    },
    (e) => {
      console.error(e);
      if (still() && $("#hall-messages")) $("#hall-messages").innerHTML = `<p class="dm-hello">The messages didn't load. Reload to try again.</p>`;
    }
  );
  pageUnsubs.push(() => stopMessages?.());
}
// Messages being answered that are further back than what's on the page.
async function loadAnswered() {
  here.answered ??= new Map();
  const known = new Set(here.messages.map((m) => m.id));
  const missing = [...new Set(here.messages.map((m) => m.replyTo).filter((id) => id && !known.has(id) && !here.answered.has(id)))];
  await Promise.all(missing.map(async (id) => {
    const d = await fb.getDoc(ref(...messagePath(id))).catch(() => null);
    here.answered.set(id, d?.exists() ? { id, ...d.data() } : null);
  }));
  await loadProfiles([...here.answered.values()].filter(Boolean).map((m) => m.authorId)).catch(console.error);
}
const messageById = (id) => here.messages.find((m) => m.id === id) || here.answered?.get(id) || null;
const who = (uid) => profiles.get(uid) || GONE;

function answeredHTML(id) {
  if (!id) return "";
  const m = messageById(id);
  if (!m) return `<p class="msg-answers">That message is gone</p>`;
  if (isHidden(m.authorId)) return `<p class="msg-answers">Someone you've hidden</p>`;
  return `<button class="msg-answers" data-hall="jump/${id}">${avatar(who(m.authorId), "sm")}<strong>${escapeHTML(who(m.authorId).displayName)}</strong><span>${escapeHTML((m.body || wordless(m)).slice(0, 140))}</span></button>`;
}
function reactionsHTML(m) {
  const by = {};
  Object.entries(m.reactions || {}).forEach(([uid, key]) => REACTIONS[key] && (by[key] ??= []).push(uid));
  const chips = Object.keys(REACTIONS).filter((k) => by[k]).map((k) => {
    const on = by[k].includes(me.id);
    const names = by[k].slice(0, 12).map((u) => who(u).displayName).join(", ");
    return `<button class="chip reaction${on ? " active" : ""}" data-hall="react/${m.id}/${k}" aria-pressed="${on}" aria-label="${REACTIONS[k][1]}, ${by[k].length}" title="${escapeHTML(names)}"${here.member ? "" : " disabled"}><span aria-hidden="true">${REACTIONS[k][0]}</span>${by[k].length}</button>`;
  }).join("");
  return chips && `<div class="msg-reactions">${chips}</div>`;
}
function messageHTML(m, grouped) {
  const a = who(m.authorId), when = toDate(m.createdAt), role = roleOf(m.authorId);
  const link = a.username ? `#/u/${encodeURIComponent(a.username)}` : "";
  const name = `<strong>${escapeHTML(a.displayName)}</strong>`;
  return `<article class="msg${grouped ? " grouped" : ""}${m.replyTo ? " answers" : ""}" id="msg-${m.id}" tabindex="-1" aria-label="${escapeHTML(a.displayName)}, ${clock(when)}">
    ${answeredHTML(m.replyTo)}
    ${grouped ? `<time class="msg-side" datetime="${when.toISOString()}" title="${when.toLocaleString()}">${clock(when)}</time>` : avatar(a)}
    <div class="msg-main">
      ${grouped ? "" : `<header>${link ? `<a href="${link}">${name}</a>` : name}${role ? `<span class="role">${icon(role === "Owner" ? "crown" : "shield")}${role}</span>` : ""}<time datetime="${when.toISOString()}" title="${when.toLocaleString()}">${clock(when)}</time></header>`}
      ${m.body ? `<p>${richText(m.body)}${m.editedAt ? ` <span class="edited">edited</span>` : ""}</p>` : ""}
      ${mediaHTML(m)}${reactionsHTML(m)}
    </div>
    <div class="msg-tools">${here.member ? `<button class="icon-button" data-menu="react/${m.id}" aria-haspopup="menu" aria-label="React" title="React">${icon("react")}</button><button class="icon-button" data-hall="answer/${m.id}" aria-label="Reply" title="Reply">${icon("reply")}</button>` : ""}<button class="icon-button" data-menu="message/${m.id}" aria-haspopup="menu" aria-label="More for this message" title="More">${icon("more")}</button></div>
  </article>`;
}
function drawMessages() {
  const box = $("#hall-messages");
  if (!box) return;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
  const fromEnd = box.scrollHeight - box.scrollTop;
  const entries = here.more ? [["more", `<button class="outline-button earlier" data-hall="earlier">Earlier messages</button>`]] : [];
  let prev = null, marked = false;
  here.messages.filter((m) => !isHidden(m.authorId)).forEach((m) => {
    const when = toDate(m.createdAt);
    const day = !prev || toDate(prev.createdAt).toDateString() !== when.toDateString();
    if (day) entries.push([`day-${m.id}`, dayHTML(when)]);
    const fresh = !marked && here.readTo && m.authorId !== me.id && when.getTime() > here.readTo;
    if (fresh) entries.push(["new", `<p class="msg-new"><span>New</span></p>`]);
    marked ||= fresh;
    const grouped = !day && !fresh && !m.replyTo && prev.authorId === m.authorId && when - toDate(prev.createdAt) < 5 * 60 * 1000;
    entries.push([m.id, messageHTML(m, grouped)]);
    prev = m;
  });
  if (!here.messages.length) entries.push(["hello", `<p class="dm-hello">Nothing said here yet.</p>`]);
  patchList(box, entries);
  if (!here.drawn) ($(".msg-new", box) || box.lastElementChild).scrollIntoView({ block: $(".msg-new", box) ? "center" : "end" });
  else if (here.loadingMore) box.scrollTop = box.scrollHeight - fromEnd;
  else if (atBottom || here.messages.at(-1)?.id === here.sent) box.scrollTop = box.scrollHeight;
  if (here.sent === here.messages.at(-1)?.id) here.sent = "";
  here.drawn = true;
  here.loadingMore = false;
}

export const sendToRoom = (form) => {
  const c = here, rid = form.dataset.room, answering = c.replyTo;
  return sendChat(form, async (body, attached) => {
    const m = fb.doc(col("communities", c.id, "rooms", rid, "messages"));
    const addTurn = await takeTurn("message", m.id);
    const batch = fb.writeBatch(fb.db);
    batch.set(m, { authorId: me.id, body, createdAt: fb.serverTimestamp(), ...(answering && { replyTo: answering.id }), ...attached });
    batch.update(ref("communities", c.id), { [`last.${rid}`]: fb.serverTimestamp(), lastRoom: rid, lastId: m.id });
    batch.update(memberRef(c.id), { [`seen.${rid}`]: fb.serverTimestamp() });
    addTurn(batch);
    c.sent = m.id;
    c.readTo = 0; // you've caught up
    await batch.commit();
    tellRoom(body, answering?.authorId, { communityId: c.id, roomId: rid, messageId: m.id });
    if (here === c) answer(null);
  });
};
// Lets people know they were named or answered. Sent after the message, so one
// that's refused (say, to someone who isn't a member) doesn't stop it.
async function tellRoom(body, answered, place) {
  const named = await Promise.all(namesIn(body).map((n) => profileByUsername(n).catch(() => null)));
  for (const uid of new Set([answered, ...named.map((p) => p?.id)])) {
    if (!uid || uid === me.id) continue;
    await fb.setDoc(ref("notifications", `room_${place.messageId}_${uid}`), { type: "room", actorId: me.id, recipientId: uid, ...place, read: false, createdAt: fb.serverTimestamp() }).then(() => announce({ kind: "notice", nid: `room_${place.messageId}_${uid}` })).catch(() => {});
  }
}
function answer(m) {
  here.replyTo = m;
  const box = $("#chat-context");
  if (!box) return;
  box.hidden = !m;
  box.innerHTML = m ? `<span>Replying to <strong>${escapeHTML(who(m.authorId).displayName)}</strong></span><button type="button" class="icon-button" data-hall="answer/" aria-label="Don't reply" title="Cancel">${icon("close")}</button>` : "";
  if (m) $("#chat-text").focus();
}
async function react(mid, key) {
  const on = messageById(mid)?.reactions?.[me.id] === key;
  try {
    checkMayAct();
    await fb.updateDoc(ref(...messagePath(mid)), { [`reactions.${me.id}`]: on ? fb.deleteField() : key });
  } catch (e) {
    fail(e, "That didn't go through. Try again.");
  }
}
function editMessage(m) {
  const path = messagePath(m.id);
  openSheet({
    title: "Edit message", submit: "Save changes", intro: "It will be marked as edited.",
    fields: `<label for="edit-body" class="visually-hidden">Your message</label><textarea id="edit-body" name="body" rows="5" maxlength="2000">${escapeHTML(m.body)}</textarea>`,
    run: async (form) => {
      const body = form.body.replace(/\r\n/g, "\n").trim();
      if (!body && !m.media) throw new Notice("A message needs some words. To take it back, delete it.");
      if (body === m.body) return;
      checkMayAct();
      await fb.updateDoc(ref(...path), { body, editedAt: fb.serverTimestamp() });
    }
  });
}
async function deleteMessage(m) {
  try {
    await fb.deleteDoc(ref(...messagePath(m.id)));
    if (m.authorId === me.id) deleteMedia(validMedia(m)); // someone else's files are tidied up when they next sign in
    toast("Message deleted");
  } catch (e) {
    fail(e, "That message is still there. Try again.");
  }
}
function jump(mid) {
  const el = document.getElementById(`msg-${mid}`);
  if (!el) return toast("That one is further back. Load earlier messages to see it.");
  el.scrollIntoView({ block: "center" });
  el.focus({ preventScroll: true });
}

/* ─── Menus (see menuFor in app.js) ───────────────────────────────────── */
const safetyItems = (p) => {
  const name = `@${escapeHTML(p.username)}`;
  return [
    muted.has(p.id) ? { icon: "unmute", label: `Unmute ${name}`, run: () => setSafety("unmute", p.id) } : { icon: "mute", label: `Mute ${name}`, run: () => setSafety("mute", p.id) },
    blocked.has(p.id) ? { icon: "block", label: `Unblock ${name}`, run: () => setSafety("unblock", p.id) } : { icon: "block", label: `Block ${name}`, confirm: `Yes, block ${name}`, danger: true, run: () => setSafety("block", p.id) }
  ];
};
const act = (work, done, failed) => async () => {
  try {
    await work();
    toast(done);
    renderPage();
  } catch (e) {
    fail(e, failed || "That didn't go through. Try again.");
  }
};
export const MENUS = {
  community() {
    const { id, data, member } = here, owner = data.ownerId === me.id;
    return [
      (data.open || runs()) && { icon: "people", label: "Invite people", run: openInvites },
      owner && { icon: "settings", label: "Community settings", run: openDetails },
      runs() && { icon: "block", label: "Banned people", run: openBans },
      member && !owner && { icon: "door", label: "Leave", confirm: "Yes, leave", run: async () => {
        here = null;
        try {
          await remove(id);
          toast(`You've left ${data.name}`);
          go("/communities");
        } catch (e) { fail(e, "You're still in. Try again."); renderPage(); }
      } },
      !owner && { icon: "flag", label: "Report this community", run: async () => { await loadProfiles([data.ownerId]).catch(console.error); openReport("community", id); } },
      owner && { icon: "trash", label: "Delete community", confirm: "Delete it and everything in it", danger: true, run: deleteCommunity },
      isModerator && !owner && { icon: "shield", label: "Take it down", danger: true, run: () => openTakedown("community", id, id) }
    ];
  },
  room(rid) {
    const i = here.rooms.findIndex((r) => r.id === rid);
    return [
      { icon: "settings", label: "Room settings", run: () => openRoom(here.rooms[i]) },
      i > 0 && { icon: "prev", label: "Move up", run: () => moveRoomUp(rid) },
      { icon: "trash", label: "Delete room", confirm: "Delete it and its messages", danger: true, run: () => deleteRoom(rid) }
    ];
  },
  react: (mid) => Object.entries(REACTIONS).map(([key, [glyph, label]]) => ({ glyph, label, run: () => react(mid, key) })),
  message(mid) {
    const m = messageById(mid);
    if (!m) return [];
    const own = m.authorId === me.id, p = profiles.get(m.authorId);
    return [
      ...(here.member && touch.matches ? MENUS.react(mid) : []), // with a mouse, reactions have their own button
      here.member && { icon: "reply", label: "Reply", run: () => answer(m) },
      m.body && { icon: "link", label: "Copy text", run: () => copy(m.body, "Copied") },
      own && here.member && { icon: "pen", label: "Edit", run: () => editMessage(m) },
      (own || runs()) && { icon: "trash", label: "Delete", confirm: "Delete it for good", danger: true, run: () => deleteMessage(m) },
      !own && p && { icon: "flag", label: "Report this message", run: () => openReport("message", mid) },
      ...(own || !p ? [] : safetyItems(p)),
      isModerator && !own && { icon: "shield", label: "Remove from RUNE", danger: true, run: () => openTakedown("message", mid, `${here.id}/${here.roomId}`) }
    ];
  },
  member(uid) {
    const { id, data, people } = here, p = profiles.get(uid), isMod = people?.get(uid)?.mod;
    const owner = data.ownerId === me.id, name = `@${escapeHTML(p.username)}`;
    const removable = uid !== me.id && uid !== data.ownerId && runs() && (owner || !isMod);
    return [
      { icon: "user", label: "See profile", run: () => go(`/u/${encodeURIComponent(p.username)}`) },
      owner && uid !== me.id && { icon: "shield", label: isMod ? "Stop being a moderator" : "Make a moderator", run: act(() => fb.updateDoc(memberRef(id, uid), { mod: !isMod }), isMod ? `${p.displayName} is a member again` : `${p.displayName} is a moderator here`) },
      owner && uid !== me.id && { icon: "crown", label: `Hand over to ${name}`, confirm: `Yes, ${name} will own it`, danger: true, run: act(() => fb.updateDoc(ref("communities", id), { ownerId: uid }), `${p.displayName} owns this now`) },
      removable && { icon: "door", label: "Remove from here", confirm: "Yes, remove them", danger: true, run: act(() => remove(id, uid), `${p.displayName} has been removed`) },
      removable && { icon: "block", label: "Ban from here", confirm: "Yes, and don't let them back", danger: true, run: act(() => remove(id, uid, true), `${p.displayName} is banned from here`) }
    ];
  }
};

/* ─── For RUNE's own moderators ───────────────────────────────────────── */
// What a report is about, in the shape openReport() expects.
export function reported(kind, id) {
  if (kind === "community") return { authorId: here.data.ownerId, body: here.data.name, postId: id };
  const m = messageById(id);
  return { authorId: m.authorId, body: m.body, postId: `${here.id}/${here.roomId}` };
}
// Unlike posts, these can't be put back, because a copy of people's messages isn't kept.
export function openTakedown(kind, id, place, reportId = "") {
  const isMessage = kind === "message";
  openSheet({
    title: isMessage ? "Remove this message" : "Take this community down", danger: true, submit: isMessage ? "Remove message" : "Take it down",
    intro: isMessage ? "It can't be put back. A report keeps the words." : "Nobody will be able to open it again, and it can't be put back.", fields: reasonField,
    run: async ({ reason }) => {
      const batch = fb.writeBatch(fb.db);
      const [cid, rid] = place.split("/");
      const targetUid = isMessage ? here?.messages.find((m) => m.id === id)?.authorId : here?.data.ownerId;
      const owner = targetUid || (await fb.getDoc(ref("reports", reportId))).data().targetUid;
      const actionId = logAction(batch, isMessage ? "remove_message" : "remove_community", { targetId: id, targetUid: owner, postId: place, reportId, reason });
      batch.set(ref(isMessage ? "removedMessages" : "goneCommunities", id), { at: fb.serverTimestamp(), actionId });
      batch.delete(isMessage ? ref("communities", cid, "rooms", rid, "messages", id) : ref("communities", id));
      await batch.commit();
      toast(isMessage ? "The message is off RUNE" : "The community is off RUNE");
      if (currentRoute().section === "moderation") renderPage();
      else if (!isMessage) go("/communities");
    }
  });
}

/* ─── Clicks: data-hall="<what>/<id>/…" ───────────────────────────────── */
export function onClick(btn) {
  if (!btn.dataset.hall) return false;
  const [what, id, extra] = btn.dataset.hall.split("/");
  const busy = (work, failed) => {
    btn.disabled = true;
    work().catch((e) => fail(e, failed)).finally(() => (btn.disabled = false));
  };
  if (what === "create") openCreate();
  else if (what === "join") busy(() => join(id, extra), "You're not in yet. Try again.");
  else if (what === "room") openRoom();
  else if (what === "copy") copy($("#hall-link").value, "Link copied");
  else if (what === "newlink") busy(here.newLink, "The link didn't change. Try again.");
  else if (what === "unban") busy(async () => {
    await fb.deleteDoc(ref("communityBans", `${here.id}_${id}`));
    btn.closest(".person-row").remove();
    toast("They can join again");
  }, "That didn't go through. Try again.");
  else if (what === "react") react(id, extra);
  else if (what === "answer") answer(id ? messageById(id) : null);
  else if (what === "jump") jump(id);
  else if (what === "earlier") {
    const c = here, token = renderToken;
    c.count += PAGE_SIZE;
    c.loadingMore = true;
    btn.disabled = true;
    watchRoom(() => token === renderToken && here === c);
  } else if (what === "people") {
    // On narrow screens the list starts closed and opens over the messages.
    const hall = $(".hall");
    const open = $("#hall-people").checkVisibility();
    showPeople = !open;
    hall.classList.toggle("with-people", !open);
    hall.classList.toggle("people-open", !open);
    btn.setAttribute("aria-expanded", String(!open));
  }
  return true;
}
