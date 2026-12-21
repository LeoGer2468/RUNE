/* Calls: one-to-one voice and video, straight from one browser to the other
   (WebRTC). The call's document in Firestore carries the two browsers' offer
   and answer, and calls/<id>/candidates their network addresses; the sound and
   picture never pass through RUNE. There's no relay (TURN) server, so two
   people on strict networks may not connect, and the call says so when that
   happens. app.js loads this after signing in. */

import {
  $, Notice, avatar, blocked, checkMayAct, conversations, escapeHTML, fail, fb, icon, loadProfiles, me, profiles,
  startRinging, stopRinging, takeTurn, toDate, toast
} from "./app.js";
import { announce } from "./push-client.js";

// Public STUN servers only tell each browser its own public address.
const ICE = { iceServers: [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }] };
const RING_MS = 45000;      // unanswered for this long, a call is missed
const CONNECT_MS = 20000;   // answered but not connected after this long, it gives up

export const supported = !!(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia);

let call = null;            // the call in progress: { id, ref, pc, stream, video, otherId, role, ... }
const ringing = new Map();  // calls ringing for me: id -> data
let stopListening = null;
let shown = "";             // which incoming call the panel shows

const panel = () => $("#call-panel");
const nameOf = (uid) => escapeHTML(profiles.get(uid)?.displayName || "Someone");

/* ─── Incoming ────────────────────────────────────────────────────────── */
export function start() {
  stop();
  if (!supported) return;
  const { collection, query, where, onSnapshot, db } = fb;
  stopListening = onSnapshot(
    query(collection(db, "calls"), where("callee", "==", me.id), where("status", "==", "ringing")),
    async (snap) => {
      ringing.clear();
      snap.docs.forEach((d) => {
        const c = d.data({ serverTimestamps: "estimate" });
        // A call left ringing by a closed tab is ignored once it's too old.
        if (Date.now() - toDate(c.createdAt) < RING_MS && !blocked.has(c.caller)) ringing.set(d.id, c);
      });
      await loadProfiles([...ringing.values()].map((c) => c.caller)).catch(console.error);
      showIncoming();
    },
    (e) => console.error(e)
  );
}

export function stop() {
  stopListening?.();
  stopListening = null;
  ringing.clear();
  if (call) hangUp();
  hidePanel();
}

function showIncoming() {
  if (call) return; // busy: the other person hears it ring until it's missed
  const [id, c] = [...ringing][0] || [];
  if (!id) {
    if (shown) {
      stopRinging();
      hidePanel();
      shown = "";
    }
    return;
  }
  if (shown === id) return;
  shown = id;
  const who = profiles.get(c.caller) || { displayName: "Someone" };
  const box = panel();
  box.className = "call-panel incoming";
  box.innerHTML = `<div class="call-who">${avatar(who)}<span><strong>${nameOf(c.caller)}</strong><small>${c.video ? "Video call" : "Voice call"}</small></span></div>
    <div class="call-controls">
      <button class="call-button accept" data-call-act="accept" aria-label="Answer">${icon(c.video ? "video" : "phone")}<span>Answer</span></button>
      <button class="call-button end" data-call-act="decline" aria-label="Decline">${icon("close")}<span>Decline</span></button>
    </div>`;
  box.hidden = false;
  startRinging();
  setTimeout(() => box.querySelector(".accept")?.focus(), 50);
}

/* ─── Placing and answering ───────────────────────────────────────────── */
async function getMedia(video) {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false });
  } catch (e) {
    console.error(e);
    throw new Notice(e.name === "NotAllowedError"
      ? `RUNE isn't allowed to use your ${video ? "camera and microphone" : "microphone"}. Allow it in your browser's settings for this site, then try again.`
      : `Your ${video ? "camera or microphone" : "microphone"} couldn't be started. Check that it's plugged in and not in use by another app.`);
  }
}

function connection(role) {
  const pc = new RTCPeerConnection(ICE);
  const pending = [];  // my addresses, held until the call's document exists
  const early = [];    // theirs, held until their description has arrived
  call.flush = () => {
    call.ready = true;
    pending.splice(0).forEach(sendCandidate);
  };
  call.addRemote = (c) => (pc.remoteDescription ? pc.addIceCandidate(c).catch(console.error) : early.push(c));
  call.remoteReady = () => early.splice(0).forEach((c) => pc.addIceCandidate(c).catch(console.error));
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    const c = e.candidate.toJSON();
    call.ready ? sendCandidate(c) : pending.push(c);
  };
  pc.ontrack = (e) => {
    const v = $("#call-remote");
    if (v && v.srcObject !== e.streams[0]) v.srcObject = e.streams[0];
  };
  pc.onconnectionstatechange = () => {
    if (!call || call.pc !== pc) return;
    const state = pc.connectionState;
    if (state === "connected") {
      clearTimeout(call.giveUp);
      call.connectedAt ||= Date.now();
      setStatus("");
      tick();
    } else if (state === "disconnected") setStatus("Reconnecting…");
    else if (state === "failed") {
      hangUp("The call couldn't connect. Some networks don't allow a direct connection between two browsers, and RUNE has no relay server for those. Trying another network (or mobile data) often helps.");
    }
  };
  call.stream.getTracks().forEach((t) => pc.addTrack(t, call.stream));
  call.pc = pc;
  call.role = role;
}

function sendCandidate(candidate) {
  if (!call) return;
  const { collection, addDoc, serverTimestamp } = fb;
  addDoc(collection(call.ref, "candidates"), { from: me.id, candidate, createdAt: serverTimestamp() }).catch(console.error);
}

// Their addresses, and changes to the call (answered, declined, ended).
function listen() {
  const { collection, onSnapshot } = fb;
  const mine = call;
  call.unsubs.push(onSnapshot(collection(call.ref, "candidates"), (snap) => {
    snap.docChanges().forEach((ch) => {
      const d = ch.doc.data();
      if (ch.type === "added" && d.from !== me.id && call === mine) call.addRemote(d.candidate);
    });
  }, (e) => console.error(e)));
  call.unsubs.push(onSnapshot(call.ref, async (snap) => {
    if (call !== mine) return;
    const c = snap.data();
    if (!c) return hangUp("The call ended.");
    if (c.status === "active" && call.role === "caller" && c.answer && !call.pc.remoteDescription) {
      clearTimeout(call.missTimer);
      setStatus("Connecting…");
      call.giveUp = setTimeout(() => call === mine && call.pc.connectionState !== "connected" && hangUp("The call couldn't connect. Some networks don't allow a direct connection between two browsers, and RUNE has no relay server for those."), CONNECT_MS);
      try {
        await call.pc.setRemoteDescription(c.answer);
        call.remoteReady();
      } catch (e) {
        console.error(e);
        hangUp("The call couldn't connect.");
      }
    }
    if (["declined", "missed", "ended"].includes(c.status) && c.endedBy !== me.id) {
      hangUp(c.status === "declined" ? `${nameOf(call.otherId)} didn't take the call.` : c.status === "missed" ? "Nobody answered." : "The call ended.", false);
    }
  }, (e) => console.error(e)));
}

export async function startCall(otherId, video) {
  if (call) return toast("You're already in a call.");
  const c = conversations.find((x) => !x.group && x.members.includes(otherId));
  if (!c || c.pending) return toast("You can call someone once you have a conversation going with them.");
  try {
    checkMayAct();
    const { doc, collection, writeBatch, serverTimestamp, db } = fb;
    const ref = doc(collection(db, "calls"));
    const addTurn = await takeTurn("call", ref.id); // before asking for the microphone
    const stream = await getMedia(video);
    call = { id: ref.id, ref, stream, video, otherId, unsubs: [], status: "ringing" };
    connection("caller");
    showCall(`Calling ${nameOf(otherId)}…`);
    const offer = await call.pc.createOffer();
    await call.pc.setLocalDescription(offer);
    const batch = writeBatch(db);
    batch.set(ref, { members: [me.id, otherId], caller: me.id, callee: otherId, video, status: "ringing", offer: { type: offer.type, sdp: offer.sdp }, createdAt: serverTimestamp() });
    addTurn(batch);
    await batch.commit();
    announce({ kind: "call", id: ref.id });
    call.flush();
    listen();
    const mine = call;
    call.missTimer = setTimeout(() => call === mine && !call.pc.remoteDescription && endAs("missed", "Nobody answered."), RING_MS);
  } catch (e) {
    cleanUp();
    fail(e, "The call didn't start. Try again.");
  }
}

async function accept(id) {
  const c = ringing.get(id);
  if (!c || call) return;
  stopRinging();
  shown = "";
  const { doc, updateDoc, serverTimestamp, db } = fb;
  try {
    const stream = await getMedia(c.video);
    call = { id, ref: doc(db, "calls", id), stream, video: c.video, otherId: c.caller, unsubs: [], status: "active" };
    connection("callee");
    showCall("Connecting…");
    await call.pc.setRemoteDescription(c.offer);
    call.remoteReady();
    const answer = await call.pc.createAnswer();
    await call.pc.setLocalDescription(answer);
    await updateDoc(call.ref, { status: "active", answer: { type: answer.type, sdp: answer.sdp }, answeredAt: serverTimestamp() });
    call.flush();
    listen();
    const mine = call;
    call.giveUp = setTimeout(() => call === mine && call.pc.connectionState !== "connected" && hangUp("The call couldn't connect. Some networks don't allow a direct connection between two browsers, and RUNE has no relay server for those."), CONNECT_MS);
  } catch (e) {
    // Hung up on before answering, or the microphone wasn't allowed.
    if (call) cleanUp();
    else decline(id);
    fail(e, "The call couldn't be answered.");
    showIncoming();
  }
}

function decline(id) {
  const { doc, updateDoc, serverTimestamp, db } = fb;
  stopRinging();
  shown = "";
  ringing.delete(id);
  hidePanel();
  updateDoc(doc(db, "calls", id), { status: "declined", endedAt: serverTimestamp(), endedBy: me.id }).catch(console.error);
  showIncoming();
}

/* ─── Ending ──────────────────────────────────────────────────────────── */
function endAs(status, message) {
  if (!call) return;
  const { updateDoc, serverTimestamp } = fb;
  updateDoc(call.ref, { status, endedAt: serverTimestamp(), endedBy: me.id }).catch(console.error);
  cleanUp(message);
}
// tell: whether to mark it ended for the other person too.
function hangUp(message = "", tell = true) {
  if (!call) return;
  if (tell) endAs("ended", message);
  else cleanUp(message);
}
function cleanUp(message = "") {
  if (!call) return;
  clearTimeout(call.missTimer);
  clearTimeout(call.giveUp);
  clearInterval(call.clock);
  call.unsubs.forEach((u) => u());
  call.stream?.getTracks().forEach((t) => t.stop());
  call.pc?.close();
  call = null;
  hidePanel();
  if (message) toast(message);
  showIncoming();
}
window.addEventListener("pagehide", () => call && hangUp());

/* ─── The panel ───────────────────────────────────────────────────────── */
function showCall(status) {
  const who = profiles.get(call.otherId) || { displayName: "Someone" };
  const box = panel();
  box.className = `call-panel${call.video ? " video" : ""}`;
  box.innerHTML = `${call.video ? `<video id="call-remote" class="call-remote" autoplay playsinline></video><video id="call-local" class="call-local" autoplay playsinline muted></video>` : `<audio id="call-remote" autoplay></audio>`}
    <div class="call-who">${avatar(who)}<span><strong>${nameOf(call.otherId)}</strong><small id="call-status" aria-live="polite">${status}</small></span></div>
    <div class="call-controls">
      <button class="call-button" data-call-act="mute" aria-pressed="false" aria-label="Mute">${icon("mic")}<span>Mute</span></button>
      ${call.video ? `<button class="call-button" data-call-act="camera" aria-pressed="false" aria-label="Turn camera off">${icon("video")}<span>Camera</span></button>` : ""}
      <button class="call-button end" data-call-act="hangup" aria-label="Hang up">${icon("phone")}<span>Hang up</span></button>
    </div>`;
  if (call.video) $("#call-local").srcObject = call.stream;
  box.hidden = false;
}
function setStatus(text) {
  const el = $("#call-status");
  if (el) el.textContent = text;
}
function tick() {
  clearInterval(call.clock);
  const mine = call;
  const show = () => {
    if (call !== mine) return;
    const s = Math.floor((Date.now() - call.connectedAt) / 1000);
    setStatus(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);
  };
  show();
  call.clock = setInterval(show, 1000);
}
function hidePanel() {
  const box = panel();
  if (!box) return;
  box.hidden = true;
  box.innerHTML = "";
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest("#call-panel [data-call-act]");
  if (!btn) return;
  const act = btn.dataset.callAct;
  if (act === "accept") accept(shown);
  else if (act === "decline") decline(shown);
  else if (act === "hangup") hangUp();
  else if (act === "mute" && call) {
    const off = btn.getAttribute("aria-pressed") !== "true";
    call.stream.getAudioTracks().forEach((t) => (t.enabled = !off));
    btn.setAttribute("aria-pressed", String(off));
    btn.setAttribute("aria-label", off ? "Unmute" : "Mute");
    btn.innerHTML = `${icon(off ? "micoff" : "mic")}<span>${off ? "Unmute" : "Mute"}</span>`;
  } else if (act === "camera" && call) {
    const off = btn.getAttribute("aria-pressed") !== "true";
    call.stream.getVideoTracks().forEach((t) => (t.enabled = !off));
    btn.setAttribute("aria-pressed", String(off));
    btn.setAttribute("aria-label", off ? "Turn camera on" : "Turn camera off");
    btn.innerHTML = `${icon(off ? "videooff" : "video")}<span>Camera</span>`;
  }
});
