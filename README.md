# RUNE

An independent place to post, read and wander. RUNE is a product of SHaRDS. Plain HTML, CSS and JavaScript, with [Firebase](https://firebase.google.com) (Authentication + Cloud Firestore) for accounts and data. No build step.

Live at **https://runeonline.web.app** (Firebase Hosting). To publish changes:

```bash
firebase deploy --only firestore,hosting
```

Always publish the rules and the site together. Posting, replying, messaging, following and reporting each write a rate-limit record that the rules insist on, so an old site with new rules (or the reverse) can't post.

Only the site files (`index.html`, `app.js`, `communities.js`, `calls.js`, `game-icons.js`, `pages.js`, `theme.js`, `styles.css`, `config.js`, `icon.svg`, `manifest.webmanifest`) are published; `firebase.json` lists what's excluded.

## Setup

1. **Create a Firebase project** at https://console.firebase.google.com (the free Spark plan is fine; Google Analytics is not needed).
2. **Turn on email sign-in.** In the project, open **Build → Authentication → Get started → Sign-in method**, choose **Email/Password**, enable the first switch, and save.
3. **Create the database.** Open **Build → Firestore Database → Create database**. Pick a location close to your users (this can't be changed later) and start in **production mode**.
4. **Register the web app.** Open **Project settings** (gear icon) → **General** → **Your apps** → the **</>** (Web) button. Give it a name; you don't need Firebase Hosting yet. Copy the values from the `firebaseConfig` object into [`config.js`](config.js).
5. **Deploy the security rules and indexes.** From this folder, run:

   ```bash
   firebase login
   firebase use --add        # pick your project
   firebase deploy --only firestore
   ```

   This uploads [`firestore.rules`](firestore.rules) and [`firestore.indexes.json`](firestore.indexes.json). Indexes take a few minutes to build; the Following tab, channel pages, tag pages, search and profiles show an error until they're ready.

   **Upgrading from before private accounts and search?** Posts written earlier lack two fields (`private` and `words`), and feeds leave them out until they have them. This now happens by itself: the first time an admin signs in after deploying, their browser brings everyone's posts up to date, and each person's browser does their own when they next sign in. **Moderation > Upkeep** runs it again by hand.

6. **Run it** from this folder:

   ```bash
   python -m http.server 8000
   ```

   Then visit http://localhost:8000. The app has to run from a local server: opening `index.html` directly from disk won't work, because browsers block JavaScript modules on `file://` pages.

## Before inviting people

1. **Email templates.** New accounts have to confirm their email before they can post, reply, message, like or follow. Existing accounts do too. Check how the messages read in the Firebase console under Authentication > Templates.
2. **A contact address.** Set `contactEmail` in `config.js` to an address someone reads. It appears on the Contact page and throughout the legal pages, which say plainly that there isn't one until then.
3. **Legal review.** The Terms, Privacy Policy, Community Guidelines, Cookie Policy and Copyright Policy in `pages.js` are drafts. Points for a lawyer are marked "For legal review" on the pages themselves. Don't rely on them before that review.
4. **A moderator** (see below).
5. **Sign-up abuse.** Turn on email enumeration protection under Authentication > Settings, and set up App Check:
   1. Make a reCAPTCHA v3 key at google.com/recaptcha/admin, with your site's domains (`runeonline.web.app` and any custom one).
   2. In the Firebase console, App Check > Apps, register the web app with that key's secret.
   3. Put the site key (the public one) in `config.js` as `appCheckKey`, and deploy.
   4. Watch App Check > APIs for a day or two. Once nearly every request is verified, press **Enforce** for Firestore and Authentication. Before that, nothing is refused.

## Admins and moderation

**Admins** are listed by user id in two places that must match: `adminIds()` in `firestore.rules` and `ADMINS` in `app.js` (plus `ADMIN_UIDS` in `worker/wrangler.toml`, so they can take down files). It's @leo to begin with. An id, not a username, so nobody gets in by claiming a freed name. Admins can do everything moderators can, and on the Moderation page they also have:

- **Team**: add and remove moderators, by username. Each change goes in the log.
- **Channels**: open new channels (and close ones they opened), and edit any channel's name, description and colour. The starting channels in `CHANNELS` can't be closed; an edit of one is a `channels/{id}` document with its id, and **Reset** deletes that document to put the original back. Edits and resets go in the log.
- **Filter**: a list of words or phrases that posts and replies may not contain. Whole words only, case ignored. The rules enforce it, so it can't be got round by a script.

Admins can't be suspended, only admins can suspend a moderator, and only admins may use names like "Admin", "Support" or "Official" as a display name. Profiles of admins carry an Admin badge.

**Moderators** can be added from the Team tab, or by hand in the console (a document in `moderators` whose id is the user id). They'll see **Moderation** in the sidebar the next time they load the page.

- **Reports** wait in a queue, with a copy of what was said when it was reported. A moderator can remove the post or reply, suspend the account, or close the report.
- **Removing** moves the original to `removedPosts` or `removedComments`, so it can be put back exactly. Its photos and clips are kept too.
- **Suspending** stops someone posting, replying, messaging, liking, following and editing their profile, for a set time or until it's lifted. They can read, and see the reason.
- **The log** (`modActions`) gets an entry, with a reason, in the same write as every action. Nobody can edit or delete entries through RUNE.

Community messages and whole communities can be reported too. Taking one of those down can't be undone, since no copy of people's messages is kept. A community that's taken down can no longer be opened, but its rooms and messages stay in the database until you delete them in the console (`firebase firestore:delete communities/<id> --recursive`).

- **Appeals**: a suspended person can write one appeal from Settings. Moderators see it under Appeals, and can lift the suspension or keep it, with a reply the person sees. They can appeal again after an answer.
- **Direct messages** can be reported by the person who received them. The report carries a copy of that one message; moderators still can't read conversations, and there's nothing to remove, but they can suspend.

There are no automatic bans. Moderators can't read private communities.

### Limits on posting

| | Between two | Per hour | Per hour, first day |
|---|---|---|---|
| Posts | 15 s | 20 | 5 |
| Replies | 3 s | 100 | 20 |
| Messages | | 300 | 300 |
| Follows and friend requests | | 60 | 20 |
| Likes | | 500 | 150 |
| Reports | 3 s | 20 | 20 |
| New communities | 5 s | 5 | 2 |
| Calls | 10 s | 30 | 10 |

Messages covers direct messages (one to one and groups) and communities together. Follows, friend requests and follow requests share one limit.

The same post text, or a reply of 20 characters or more, is refused if it matches one of that person's last five. The numbers are in `limitsFor()` in `firestore.rules` (which enforces them) and `LIMITS` in `app.js` (which explains them); keep the two the same.

## Communities

Anyone with a confirmed email can start one. `communities.js` has the pages; `firestore.rules` has who can do what.

- `communities/<id>` holds the name, the owner (`ownerId`) and the time of the latest message in each room, which is how unread marks work without reading any messages. Rooms and messages sit under it.
- `communityMembers/<community>_<user>` is a membership. `mod: true` makes someone a moderator there. The member count only moves in the same write as a membership.
- `communityInvites/<code>` lets people join a private community. Making a new link deletes the old one.
- `communityBans/<community>_<user>` stops someone rejoining.
- `goneCommunities/<id>` marks a deleted one, so nobody can reuse its id to read what it held.

Owners have to hand a community over, or delete it, before they can leave or close their account. Someone banned from an *open* community can still read it, as any member of RUNE can.

## Photos, clips and files (Cloudinary)

Photos, videos and other files are stored in [Cloudinary](https://cloudinary.com), behind a small Cloudflare Worker in [`worker/`](worker/). The browser sends each file to the Worker, which checks the person's Firebase sign-in (with a confirmed email) and the file's type and size (8 MB photos; videos up to 90 MB and 1 minute 30 seconds; 10 MB for anything else; 300 MB per person), signs the upload and passes it to Cloudinary. Viewers load files straight from Cloudinary's CDN. The API secret only exists in the Worker.

JPEG, PNG and WebP photos keep their format. MP4 and WebM clips play as uploaded; MOV clips, and MP4s in a format many browsers can't play (HEVC), are shown as a converted MP4. A new clip can take a moment to convert, and the player waits for it.

Other files can be attached to posts, direct messages and community messages: PDF, text, Office, OpenDocument, EPUB, ZIP and sound files. Nothing a browser would run as a page is accepted (no HTML or SVG). The list is in three places that have to match: `FILES` in `app.js`, `FILES` in `worker/src/index.js` and `fileOk()` in `firestore.rules`. Files aren't scanned for viruses.

Until `mediaUrl` is set in `config.js`, all uploads are switched off and the Clips page says so.

### Set it up

1. Create a free account at https://cloudinary.com (no card needed). Don't add a payment method, and don't create any *unsigned* upload presets: those let people upload without going through the Worker.
2. In Cloudinary's console, open **Settings > Security** and turn on **Allow delivery of PDF and ZIP files**. Free accounts block both until you do. Do it before anyone uploads one, because a blocked address can stay blocked in caches for a while.
3. Put your cloud name (it's public) in **two** places: `CLOUDINARY_CLOUD_NAME` in `worker/wrangler.toml`, and `cloudName()` in `firestore.rules`.
4. Put your Firebase user id in `ADMIN_UIDS` in `worker/wrangler.toml` to see credit usage and warnings. It's in the Firebase console under Authentication > Users.
5. From the `worker` folder, store the keys as encrypted Worker secrets. Each command asks for the value, so it never lands in a file:
   ```
   npm install
   npx wrangler login
   npx wrangler secret put CLOUDINARY_API_KEY
   npx wrangler secret put CLOUDINARY_API_SECRET
   ```
6. Deploy the Worker with `npx wrangler deploy`, and the rules with `firebase deploy --only firestore:rules`.
7. Set `mediaUrl` in `config.js` to the URL the Worker deploy prints, then publish the site.

Never put the API key or secret in `config.js`, `wrangler.toml` or a commit. For local work they go in `worker/.dev.vars`, which Git ignores.

### The monthly allowance

The free plan has 25 credits for a rolling 30 days, shared by storage (1 GB = 1 credit), views (1 GB = 1 credit) and conversions. The Worker reads the total at most every 10 minutes:

- At **75%**, admins see a warning across the top of RUNE. Settings > Media storage always shows them the breakdown.
- At **90%**, new uploads pause for everyone. Writing, viewing and deleting carry on.
- If the total can't be read, uploads stop until it can.

Change the percentages in `worker/wrangler.toml`. Nothing in RUNE can change your plan or buy credits. Pausing uploads doesn't stop *views* from using credits, so going over is still possible if clips get very popular.

### Abandoned uploads

Once a day, after someone signs in, the Worker looks through that person's own files and deletes any that are over a day old and not in a post or message. Files in a post that a moderator removed are kept, in case it's put back. It asks Firestore which files are in use (each post and message lists them in `mediaIds`), and deletes nothing if it can't get a clear answer. People who never sign in again aren't cleaned up.

## Phone notifications

When RUNE is closed, new messages, replies, requests, group invitations and calls can arrive as phone (or computer) notifications, using Web Push. The same Worker sends them. After saving a message, notice, invitation or call, the sender's browser calls `POST /push`, and the Worker reads it back from Firestore with the sender's own sign-in to check it's real, theirs, and under 2 minutes old (45 seconds for a call). Each one is sent once. Devices and choices are kept in Workers KV, one record per person (`push:<uid>`), with at most 5 devices each.

Push works only on **https://runeonline.web.app**: a subscription belongs to one address, and the other hosting addresses say so in Settings.

### Set it up

From the `worker` folder:

1. Create the KV namespace, and put the id it prints in `worker/wrangler.toml` (the `PUSH` binding):
   ```
   npx wrangler kv namespace create PUSH
   ```
2. Make a VAPID key pair (P-256) with Node's WebCrypto. In Git Bash or another POSIX shell, this prints only the public key and pipes the private key straight into the Worker's secret store, so it never appears on screen or in a file:
   ```bash
   node -e "crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign']).then(async(k)=>{const raw=new Uint8Array(await crypto.subtle.exportKey('raw',k.publicKey));console.error('Public key: '+Buffer.from(raw).toString('base64url'));process.stdout.write((await crypto.subtle.exportKey('jwk',k.privateKey)).d)})" | npx wrangler secret put VAPID_PRIVATE
   ```
3. Put the public key in **two** places: `VAPID_PUBLIC` in `worker/wrangler.toml` and `vapidPublicKey` in `config.js`. It's public. `VAPID_SUBJECT` in `wrangler.toml` stays `https://runeonline.web.app`.
4. Deploy in this order: the Worker (`npx wrangler deploy`), then the rules (`firebase deploy --only firestore:rules`), then the site (`firebase deploy --only hosting`).

Never print, log or commit the private key. If it leaks, make a new pair: everyone then turns phone notifications on again. Until `PUSH` and `VAPID_PRIVATE` exist, the Worker answers the push routes with "Phone notifications aren't set up yet." and uploads carry on as before.

After deploying, check the CPU time of a message to a big group with `npx wrangler tail`, and lower `MAX_SENDS` in `worker/src/push.js` if it goes over the free plan's 10 ms.

KV is written only when someone adds or removes a device, changes a choice or their blocked and muted list, or a device turns out to be gone. Never once per notification, because the free plan allows 1,000 KV writes a day.

## Testing locally without touching real data

The Firebase Emulator Suite runs Authentication and Firestore on your computer, with the real security rules. It needs Java.

```bash
firebase emulators:start --only auth,firestore --project demo-rune
```

Then set `useEmulators: true` in `config.js` (and put `demo-rune` as the `projectId` and any text as the `apiKey`). Data in the emulator disappears when you stop it. No emails are sent: the links to confirm an address or reset a password are printed where the emulator is running.

The game's maths has its own tests, which need only Node: run `npm test` (it runs `node --test tests/`).

## What works

- Sign up (display name, unique username, email, password), email confirmation, password reset, login, logout, and sessions that stay signed in
- Reporting posts, replies and people; blocking and muting; and a moderation page with a log
- About, help, contact, SHaRDS and legal pages, readable without an account, linked from the footer
- Sidebar navigation: Home, Explore, Channels, Communities, Clips (once media is set up), Notifications, Messages and Saved, plus your joined channels and communities, Profile and Settings. On phones it's a bottom bar with a slide-in menu
- Light and dark themes: follows the device by default, or pick one in Settings (remembered per device)
- **Font and text size** (Settings > Appearance): RUNE, System, Book, Comic, Handwritten, Typewriter or Easy reading (Atkinson Hyperlegible), at four sizes. Only the person who picks one sees it. `theme.js` applies it before the first paint from local storage, and it's kept in a private `prefs/{uid}` document so it follows them to other devices. Web fonts load from Google Fonts only for someone who picked them. The list lives in `theme.js`, `styles.css` (`data-font`) and the `prefs` rules; keep them in step
- **Mine** (`#/mine`, in the menu): a private idle game. Workers dig shards in eight rarities, coins buy more workers, gear (pickaxe, lamp, cart) and pet eggs, and it keeps mining while the person is away, up to 8 to 24 hours depending on the cart. The page is `mine.js`, loaded only when it opens; the rules of the game are in `mine-math.js`, which has no imports and is tested with `npm test`. Each person's game is one document in the `mines` collection (`mines/{uid}`), readable and writable only by its owner and deleted with the account. Time away is the difference between two server times, so a device clock can't earn extra. Nothing from it shows anywhere else on RUNE
- Linkable pages with working Back button (`#/u/<username>`, `#/c/<channel>`, `#/explore`, …)
- Home feed with **For You** (all recent posts) and **Following** (people you follow + channels you've joined)
- Writing posts from anywhere (Ctrl + Enter publishes; the words of a draft survive a reload), copying or sharing a link to a post, likes, replies, and deleting your own
- Editing a post's words, which marks it as edited, and pinning one post to your profile
- **Quoting** a post inside one of yours, **@names** that tell the person, and **#tags** with their own pages (`#/t/<tag>`)
- **Saved** posts, which only you can see (`#/saved`)
- A button on Home when there are new posts, and one for older posts at the end of a feed
- Photo descriptions for people who can't see them
- **Communities** with rooms, live messages, replies, reactions, unread marks, moderators, bans and invite links (`#/communities`)
- **Files** on posts and in messages, with a player for sound files (once media is set up)
- Keyboard shortcuts (press `?`), which can be turned off in Settings
- Profiles for everyone: picture, display name, bio, website, join date, follower/following lists, posts, replies, channels, and a colour of your choosing
- Following and unfollowing people, and removing someone who follows you
- Deleting your account, from Settings. It runs in the browser under the same rules as any other delete, and can be repeated if it stops part way. Direct messages stay with the other person
- Installing RUNE to a home screen (`manifest.webmanifest`). There's no offline mode
- Profile editing in Settings; pictures are cropped and shrunk in the browser and stored with the profile (no Firebase Storage needed)
- Joining and leaving channels, channel pages with their own composer, real member counts, and channel search
- Explore: a wall of recent photos, clips and writing you can filter, new members, channels, and **search** across usernames, channels and the words of every public post. Each post keeps a list of its words (`words`, at most 60), so Firestore can find posts by one word; the other words are checked in the browser. It matches whole words, not parts of them or misspellings
- Long posts (over 600 characters) get a reading layout; if the first line is short it becomes the title
- **Notifications** when someone likes, quotes or replies to your post, names you or follows you, with an unread count in the sidebar and tab bar. Likes on one post are grouped; undoing a like, reply or follow removes its notification
- A page for each post (`#/p/<id>`) that notifications link to
- **Photo posts** (up to 4 photos) and **Clips** (videos up to 1 minute 30 seconds, 90 MB). The Clips page lists the 30 newest clips and ends there. Opening a clip plays it once; nothing loops, plays by itself in a feed, or plays at the same time as another video. Arrow keys move between clips, and photos open in a full-screen viewer. Deleting a post deletes its files
- **DMs**: one-to-one conversations that update live, with unread markers. Settings > Messages picks who can start one with you: everyone, people you follow (the default), friends, or nobody. Friends can always write to each other. People outside that choice, or whom you've restricted, arrive as **message requests**, which you can accept or block; they don't see whether you've read them. You can delete your own messages and report the other person's
- **Friends** (`#/friends`): one person asks, the other accepts. Friends are separate from following, are shown on profiles, and can message each other and reply to friends-only posts
- **Restrict**, alongside block and mute: a restricted person's replies to your posts are held where only they and you can see them, until you let one through; their messages become requests; they can't name or quote you in a notification. They aren't told
- **Polls** of two to four choices, one vote each, with results after you vote
- **Who can reply**: everyone, people you follow, friends, or nobody, chosen per post
- **Editing replies**, which marks them as edited
- Changing your email (with confirmation sent to the new address) and password, and **downloading your data** as a file, from Settings
- **Profile extras** (Settings > Songs and games): pronouns, a status line, up to five songs "on repeat" and up to eight games "in rotation" with the name used in each (Roblox, Minecraft, Fortnite, Valorant and others, or any game by name). Songs come from a pasted Spotify link (Spotify's oEmbed gives the title and cover; the artist is typed, optionally; visitors can open Spotify's own player) or from Apple's public song search (cover, Apple Music link and a 30-second preview). Both work from the browser with no keys. Nothing is copied: covers load from Apple's or Spotify's servers, and the rules only accept addresses there. Games show their logos, from [Simple Icons](https://simpleicons.org) (CC0) in `game-icons.js`; Minecraft, Xbox and Nintendo Switch have none there, because their owners asked for removal, so they get a plain block or their initials. The logos are their owners' trademarks, shown only to say which service a username belongs to.
- **Private accounts** (Settings > Privacy): new posts, and the replies under them, are for followers only, and each new follower asks first. Requests come with Approve and Decline on the Notifications page and in Settings. People already following stay. Posts keep the privacy they were written with; Settings has buttons to make all of them private or public. A private post can't be quoted. Replies someone wrote on other people's public posts stay public
- **Group conversations**: up to 20 people, with a name. Whoever starts one owns it and can remove people. Anyone in it can invite, but only people who would take a message from them, and each person joins by accepting. Leaving hands ownership to someone else; the last one out closes it. Messages from people you've blocked or muted are hidden there
- **Voice and video calls**, one to one, between people with an accepted conversation (the buttons are at the top of it). Sound and picture go straight between the two browsers (WebRTC); Firestore only carries the setup. There's no relay (TURN) server, so people on some strict office, school or mobile networks can't connect, and the call says so. Unanswered calls stop ringing after 45 seconds
- **Sounds** for new messages, notifications, friend and follow requests and group invitations, and a ring for calls. They're made in the browser (no sound files) and can be turned off in Settings > Appearance, per device. Nothing plays for a conversation you're looking at

## Updates page

`#/updates` lists what changed, newest first. The entries are `UPDATES` in `pages.js`. When you add one, put it at the top and copy its id, date and title into `LATEST_UPDATE` in `app.js`: Home shows a note about it once, to anyone who joined before that date, until they open the page or dismiss the note.

## Accessibility

- Everything works from a keyboard, with a visible focus ring. The skip link jumps to the page.
- With the phone menu open, the page behind it is inert, so focus and screen readers stay in the menu; Escape or the shade closes it and puts focus back on the menu button.
- On touch screens, everything that can be tapped is at least 44 pixels.
- With reduce motion turned on in the device's settings, RUNE turns off its slides and fades. High-contrast (forced colours) modes keep the outlines of tiles and buttons.
- Photos can be described when posted, and the description is read out in their place.

## Not built yet

Live has a page (`#/live`) that says so plainly, and isn't in the sidebar. Not built: group calls, and search that finds parts of words or misspellings (that needs a search service). Push notifications, link previews, an offline mode and two-step sign-in need a server or a paid Firebase plan.

The starting channels are listed in `app.js` (`CHANNELS`) and `firestore.rules` (`channelIds()`); the two lists must match. Admins can open more from the Moderation page; those live in the `channels` collection, which also holds admins' edits of the starting channels.

## Design

Everything visual is in `styles.css`, which starts with the tokens (colours for both themes, type sizes, the cut corner).

- **The tally:** the left edge of every feed is a strip of dyed planks (`.stave`), one per post, in its channel's colour and with its mark. It's the one loud thing on the page, so keep what's around it quiet. The log in screen, channel pages and Explore use the same planks.

- **Colour** comes from dyes. Yellow (`--weld`) is for actions and unread markers, red (`--madder`) for likes and deleting, blue (`--link`) for links. Channels and people without a picture use the `.dye-*` classes.
- **Channel marks** (`MARKS` in `app.js`) use only vertical and diagonal strokes, the way runes are cut. They're original drawings; keep real historical runes out, since some are used as hate symbols.
- **Icons** (`ICONS` in `app.js`) are drawn for RUNE on a 24-pixel grid, with straight strokes and square ends to match the marks. Icon-only buttons need an `aria-label` and a `title`.
- **Shape:** content sits on one white sheet, not in cards, framed by spruce green (`--field`). People are round. Everything else has cut corners (`corner-shape: bevel`, which is rounded in browsers that don't have it yet). No gradients as decoration.
- **SHaRDS** appears in the footer, the log in screen and its own page, in black and white. Keep it out of the feed.
- **Type:** Commissioner for the interface, with its flare axis turned up for headings so that strokes end as if cut with a chisel. Piazzolla for long posts and page introductions.
- A new channel needs an entry in `CHANNELS` (with a `dye`), a mark in `MARKS`, and its id in `firestore.rules`.

## Voice

RUNE sounds like a person with taste: dry, calm and brief. Plain verbs, sentence case, no exclamation marks.

- Say what happened and what to do next. "That video is over 90 MB. Trim it, or export it at 1080p or lower."
- Empty pages can have some character ("Nothing has surfaced here yet"). Buttons and errors stay literal ("Delete post", "Log in").
- Use the same word for the same thing: post, reply, channel, clip, follow, join.
- "Community" means one of the places under Communities, and nothing vaguer.
- Avoid "discover", "unleash", "journey", "amazing" and "oops".

## Security

Passwords are handled by Firebase Authentication and never stored by this app. The Firebase config in `config.js` is public by design; the security rules are what protect the data:

- Only signed-in users can read profiles, posts, comments, likes, follows and memberships.
- People can only create posts, comments, likes, follows and memberships as themselves, only delete their own, and only edit their own profile. (You can also remove someone who follows you.)
- Posting, replying, messaging, liking and following need a confirmed email and an account that isn't suspended, and stay within the limits above.
- When either person has blocked the other, neither can reply to, like, follow or message the other. Blocks and mutes are private to whoever made them. **Blocking doesn't hide your posts:** every signed-in member can read them, and RUNE only leaves blocked and muted people out of *your* pages.
- A report can be read by the person who sent it and by moderators, and its quote has to match the original.
- Profile pictures must be small image data (JPEG/PNG/WebP, under ~150 KB); websites must be http(s) links.
- Usernames are claimed in a separate collection so no two people can have the same one.
- Like and comment counts can only change by one, in the same write as the like or comment itself.
- Notifications can only be read by the person they're for, and can only be created in the same write as the real like, reply or follow they describe. The exceptions are mentions and quotes, sent just after the post: the rules check that the post or reply really names or quotes that person.
- Authors can edit only the words and tags of a post, and an edit always sets `editedAt`.
- Saved posts (`bookmarks`) can only be read by whoever saved them.
- A post or message can only point at files its own author uploaded.
- People can only delete their own files, and only once nothing they've posted uses them. The media Worker checks the sign-in, the owner, the posts and the messages each time.
- Private communities, their rooms, messages and member lists can only be read by their members, and joining takes a working invite. Nobody can add anyone but themselves, and a ban holds even with an invite.
- File addresses are long and random but not secret: anyone who has one can open the file, wherever it was posted.
- Conversations and their messages can only be read by the two people in them. A new conversation follows the other person's message setting (or arrives as a request), and no one can send a message as someone else. A conversation's preview can only change alongside a real message.
- Nobody can ask whether two other people have a conversation, or whether someone else belongs to a private community.
- Posts, replies, messages and communities must have Firestore's own kind of id, and the app ignores anything else, so no id can carry code into the page.
- A poll's counts start at zero and change only with a vote, one per person. A friendship needs a request from the other person, deleted in the same write.
- The site sends a Content-Security-Policy and other security headers (`firebase.json`). If you add a script, font or media host, add it there too. Inline scripts are refused, which is why the theme script is `theme.js`. Other sites are told only `runeonline.web.app`, never which page someone came from (`Referrer-Policy: strict-origin`, and `noreferrer` on links people post), and the browser refuses features RUNE never uses (location, payments, motion sensors, screen capture, USB and the rest). Camera and microphone are for calls only.
- Profile songs can only point at Apple's or Spotify's servers (covers, links, previews), and games only at the ids in `gameOk()`.
- The policy's `connect-src` names the media Worker's own address. If the Worker moves, change it there as well as in `config.js`.

**Deploy the rules and the site together** (`firebase deploy --only firestore,hosting`): the new app needs the new rules, and the new rules refuse some writes the old app made.
