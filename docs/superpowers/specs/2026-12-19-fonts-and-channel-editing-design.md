# Font choices and channel editing

Date: 2026-12-19. Status: approved by the owner in conversation.

## Why

- **Fonts:** people want RUNE to feel like theirs on their own screen, including playful fonts such as Comic Sans, and some need text that is easier to read or larger.
- **Channels:** admins can create and remove channels (Moderation › Channels) but can't change one afterwards, and the 8 starting channels are fixed in code. Admins should be able to fix a name, description or colour without a code change.

## Goals

- Settings › Appearance gets a **Font** choice and a **Text size** choice.
- Fonts: RUNE (Commissioner, today's), System (the device's own), Book (Piazzolla, already loaded), Comic (Comic Sans MS, with Comic Neue where the device has no Comic Sans), Handwritten (Patrick Hand), Typewriter (Courier Prime), Easy reading (Atkinson Hyperlegible).
- Text size: Small, Default, Large, Largest.
- The choice applies to the whole interface on that person's screen only. Other people never see it.
- It follows the person to their other devices, and it applies before the first paint, so the page doesn't flash in the old font.
- Moderation › Channels lists every channel, starting ones included, each with **Edit** (name, description, colour). Custom channels keep **Remove**. Starting channels get **Reset** (back to the original) instead, once edited.
- Every edit and reset is written to the moderation log.

## Non-goals

- No redesign or new layout (the owner dropped the revamp).
- No per-profile fonts that visitors see.
- Starting channels can't be removed (posts point at them), and a channel's address can't change.

## Anti-goals

- A font choice that loads fonts nobody picked: the extra fonts load only for the person who chose them.
- A setting that claims to sync when it didn't: if saving to the account fails, the device still keeps the choice and says so.

## Approaches

1. **Device only (localStorage), like the theme.** Simplest, but doesn't follow the person to other devices, which the owner asked for. Rejected.
2. **Stored on the profile document (`users/{uid}`).** Syncs, but every signed-in member can read profile documents, so people's reading preferences would be public. Rejected.
3. **Chosen: a private `prefs/{uid}` document plus localStorage.** Only its owner can read or write it. localStorage keeps it for the first paint (read by `theme.js`); on sign-in the account copy wins and is written back to localStorage.

For channels:

1. **Move the starting channels into Firestore.** Needs a migration and changes `channelOk()` everywhere. Rejected as more than the change needs.
2. **Chosen: override documents.** `channels/{id}` may now also hold a starting channel's id; when it does, its name, description and colour replace the defaults from `CHANNELS` in `app.js`. Deleting that document resets it.

## Decided

- Fonts and size are set as `data-font` and `data-size` on `<html>`; CSS swaps `--sans` (and `--read` for Book), and sets the root font size (Small 93.75%, Default 100%, Large 112.5%, Largest 125%).
- Extra web fonts load from Google Fonts (already allowed by the Content-Security-Policy) by adding one stylesheet link only when that font is chosen.
- Rules: `prefs/{uid}` allows only `font` and `size` from fixed lists, read and written only by its owner, and is deleted with the account.
- Rules: `channels/{id}` allows create, update and delete by admins for starting ids too (delete of a starting id is the reset). Mod log gains `edit_channel` and `reset_channel`, admin-only.

## Left to the builder

- Exact wording of labels and hints, the edit form's layout (reuse the existing sheet/dialog and dye picker), and the order of fonts in the list.
- Update the Updates page entry, the Privacy and Cookie pages (the new `prefs` document and localStorage keys), and the README.
