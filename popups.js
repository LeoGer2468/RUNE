/* Popups: new messages, notifications and requests, shown for a few seconds
   while RUNE is open. app.js decides what pops up; this file only shows it. */

const LIFE = 3000; // how long a card stays, and what the timer restarts at
const MAX = 3;     // cards on screen at once; a fourth replaces the oldest
const KEY = "rune-popups"; // "off" turns them off on this device

export const popupsOn = () => { try { return localStorage.getItem(KEY) !== "off"; } catch { return true; } };
export function setPopupsOn(on) {
  try { on ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, "off"); } catch { /* private window */ }
}

const CLOSE_ICON = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-miterlimit="10" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg>`;
const box = () => document.getElementById("popups");
const live = () => document.getElementById("popups-said");
const cards = () => [...box().querySelectorAll(".popup:not(.leaving)")];
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// Everything outside a modal dialog is inert, so a card over one couldn't be used,
// and a click on it would land on the dialog's backdrop and close the dialog.
const modalOpen = () => { try { return !!document.querySelector("dialog:modal"); } catch { return !!document.querySelector("dialog[open]"); } };

// Each card's timer: paused while the pointer is over it or it holds focus,
// and back to the full 3 seconds once neither is true.
const timers = new WeakMap();
function arm(card) {
  clearTimeout(timers.get(card));
  if (card.matches(":hover") || card.contains(document.activeElement)) return;
  timers.set(card, setTimeout(() => close(card), LIFE));
}
function close(card) {
  if (!card.isConnected || card.classList.contains("leaving")) return;
  clearTimeout(timers.get(card));
  card.classList.add("leaving");
  const done = () => {
    card.remove();
    if (!box().querySelector(".popup") && box().matches(":popover-open")) box().hidePopover();
  };
  if (still()) return done();
  card.addEventListener("animationend", done, { once: true });
  setTimeout(done, 160); // just past the 140 ms slide, in case the animation never runs (a background tab)
}

// Says it to screen readers. Each popup adds a line, so a quick run of them is
// all read out (and the same words twice are read twice); old lines are dropped.
function announce(label) {
  const el = live();
  if (!el) return;
  const line = document.createElement("p");
  line.textContent = label;
  el.append(line);
  while (el.children.length > MAX) el.firstElementChild.remove();
}

function fill(card, { face, name, text, href }) {
  card.querySelector(".popup-link").href = href;
  card.querySelector(".popup-face").innerHTML = face;
  card.querySelector(".popup-name").textContent = name;
  card.querySelector(".popup-text").textContent = text;
}

// Takes every card away at once, and what was said with them: when a modal
// dialog opens, and when the person signs out.
export function clearPopups() {
  const root = box();
  if (!root) return;
  root.querySelectorAll(".popup").forEach((card) => { clearTimeout(timers.get(card)); card.remove(); });
  if (root.matches(":popover-open")) root.hidePopover();
  live()?.replaceChildren();
}
// A dialog opening (showModal sets its open attribute) clears the cards.
new MutationObserver(() => { if (modalOpen()) clearPopups(); })
  .observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });

// face is trusted HTML (from avatar()); name, text and label are plain text,
// always set with textContent, so nothing in them is read as HTML.
export function showPopup({ key, face, name, text, href, label }) {
  const root = box();
  if (!root || modalOpen()) return;
  let card = cards().find((c) => c.dataset.key === key);
  if (card) {
    fill(card, { face, name, text, href });
  } else {
    while (cards().length >= MAX) close(cards()[0]);
    card = document.createElement("div");
    card.className = "popup";
    card.dataset.key = key;
    card.innerHTML = `<a class="popup-link"><span class="popup-face"></span><span class="popup-words"><strong class="popup-name"></strong><span class="popup-text"></span></span></a><button type="button" class="popup-close" aria-label="Close" title="Close">${CLOSE_ICON}</button>`;
    fill(card, { face, name, text, href });
    card.addEventListener("pointerenter", () => clearTimeout(timers.get(card)));
    card.addEventListener("focusin", () => clearTimeout(timers.get(card)));
    // pointerleave fires before :hover clears, and focusout before focus moves on.
    card.addEventListener("pointerleave", () => setTimeout(() => arm(card)));
    card.addEventListener("focusout", () => setTimeout(() => arm(card)));
    card.querySelector(".popup-link").addEventListener("click", () => close(card)); // the link still opens its page
    card.querySelector(".popup-close").addEventListener("click", () => close(card));
    // Once in, the card doesn't slide in again when the popover is re-shown.
    card.addEventListener("animationend", () => card.classList.add("in"), { once: true });
    root.append(card);
  }
  // Re-opening the popover keeps the cards above any open dialog, as the toast does,
  // unless someone is on a card with the keyboard: hiding it would drop their focus.
  if (!root.contains(document.activeElement)) {
    if (root.matches(":popover-open")) root.hidePopover();
    root.showPopover();
  }
  arm(card);
  announce(label);
}
