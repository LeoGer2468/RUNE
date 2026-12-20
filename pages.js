/* RUNE's standing pages: about, help, contact and the legal drafts.
   app.js loads this file only when someone opens one of them, and they can be
   read without signing in. Each section is [id, title, html].

   Keep the Privacy and Cookie pages true to the code: if you change what is
   stored or which services are used, change them here too. */

const UPDATED = "2026-12-19";
const contact = () => {
  const email = window.RUNE_CONFIG?.contactEmail || "";
  return /^[^\s@<>"']+@[^\s@<>"']+$/.test(email) ? email : "";
};
const reach = () => (contact()
  ? `write to <a href="mailto:${contact()}">${contact()}</a>`
  : `use the address on the <a href="#/contact">Contact page</a> once it is published`);
// A point a lawyer has to settle before the page can be relied on.
const review = (text) => `<aside class="doc-review"><strong>For legal review</strong><p>${text}</p></aside>`;
const list = (...items) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;

// Whether photo and video uploads are switched on (config.js mediaUrl).
const uploadsOn = () => /^https:\/\//.test(window.RUNE_CONFIG?.mediaUrl || "");

// What changed, newest first: [id, date, title, html]. The first entry's id is
// what the "RUNE was updated" note on Home compares against, so add new ones at the top.
export const UPDATES = [
  ["2026-12-20-b", "2026-12-20", "Popups and phone notifications", () => `${list(
    "<strong>Popups.</strong> While RUNE is open, a new message, notification, message request or group invite slides in for 3 seconds. Hover over it or tab to it to keep it there. You can turn popups off in Settings.",
    "<strong>Phone notifications.</strong> Turn them on in Settings and RUNE can reach your phone while it's closed. On an iPhone, add RUNE to your Home Screen first (Share, then Add to Home Screen), then open it from there. They work at runeonline.web.app.",
    "<strong>Calls ring your phone.</strong> Someone calling you shows up even when RUNE is closed.",
    "<strong>You choose what comes through</strong>: messages, replies, requests, follows and likes. Likes are off until you turn them on. You can also hide the message text.",
    "<strong>Blocked and muted people never get through</strong>, as a popup or on your phone."
  )}`],
  ["2026-12-20-a", "2026-12-20", "A mine of your own", () => `${list(
    "<strong>A new page, Mine.</strong> It's in the menu. Your workers dig for shards, and you can watch the count go up.",
    "<strong>Eight kinds of shard</strong>, from common to void. The rarer ones are worth more, and you sell them for coins.",
    "<strong>Coins buy things.</strong> Hire more workers, buy a better pickaxe, lamp or cart, or open an egg to hatch a pet that helps you find rarer shards.",
    "<strong>It keeps mining while you're away.</strong> When you come back, the page tells you what was found. The cart sets how long it keeps going, from 8 hours up to 24.",
    "<strong>It's private.</strong> Nobody else can see your mine, and nothing from it shows on your profile or in the feeds."
  )}`],
  ["2026-12-19-c", "2026-12-19", "Fonts, text size and channel editing", () => `${list(
    "<strong>Pick a font.</strong> Settings › Appearance has seven: RUNE's own, your device's, a book face, Comic, Handwritten, Typewriter, and Easy reading (Atkinson Hyperlegible, made to be easier to read).",
    "<strong>Pick a text size</strong>: small, default, large or largest.",
    "<strong>They follow you.</strong> Your choice is kept with your account, so it's there on your other devices too. Only you see it.",
    "<strong>Admins can edit channels</strong>: the name, description and colour of any channel, the starting ones included, and put a starting channel back as it was.",
    "<strong>Opening a new channel works again.</strong> The form on the Moderation page wasn't being sent."
  )}`],
  ["2026-12-19-b", "2026-12-19", "Spotify songs, game logos, longer videos and this page", () => `${list(
    uploadsOn()
      ? "<strong>Videos can run to a minute and a half.</strong> Posts and Clips take one video up to 1:30 and 90 MB, as MP4, MOV or WebM."
      : "<strong>Videos will run to a minute and a half</strong> (up to 90 MB) once photo and video uploads open. Until then, the composer says they're off.",
    "<strong>Songs from Spotify.</strong> Paste a Spotify song link in Settings to add it to your profile with its cover. Visitors can play it in Spotify's own player. Apple Music search is still there as a second way.",
    "<strong>Game logos.</strong> Games in rotation show their logos, and Discord, Twitch, PUBG, Dota 2, Ubisoft and Rockstar can be added too.",
    "<strong>This Updates page</strong>, so changes are written down somewhere. Home mentions it once when something new arrives.",
    "<strong>Bigger targets on touch screens.</strong> Buttons, post times and names are at least 44 pixels to a fingertip.",
    "<strong>Less motion if you ask for it.</strong> If your device is set to reduce motion, RUNE stops its slides and fades.",
    "<strong>The phone menu keeps focus.</strong> With the menu open, a keyboard or screen reader stays inside it, and closing it goes back to the menu button.",
    "<strong>High-contrast modes</strong> keep the outlines of tiles and buttons that colour alone used to draw.",
    "<strong>Safer links.</strong> Sites you open from RUNE are no longer told which RUNE page you came from, and the browser is told to refuse more features RUNE never uses."
  )}`],
  ["2026-12-19-a", "2026-12-19", "Songs and games on profiles", () => `${list(
    "<strong>On repeat:</strong> up to five songs on your profile, with their covers, an Apple Music link and a 30-second preview that plays only when pressed.",
    "<strong>In rotation:</strong> up to eight games with the name you use in each, from Roblox and Minecraft to anything else by name, with a button to copy it.",
    "<strong>Pronouns and a status line</strong> under your name.",
    "<strong>Older posts are back in the feeds.</strong> Posts written before private accounts had gone missing from Home and Explore."
  )}<p>All of it is in Settings, under Songs and games.</p>`],
  ["2026-12-19", "2026-12-19", "Private accounts, group messages, calls and search", () => `${list(
    "<strong>Private accounts.</strong> Your posts are for approved followers only, and each new follower asks first.",
    "<strong>Group messages</strong> for up to 20 people, joined by invitation.",
    "<strong>Voice and video calls</strong> between two people who already have a conversation.",
    "<strong>Search by words</strong> in Explore finds posts, not only people and tags.",
    "<strong>Sounds</strong> for messages, notifications and calls, which can be turned off in Settings."
  )}`],
  ["2026-12-13-b", "2026-12-13", "Communities", () => `<p>Communities are rooms for talking, run by whoever started them, open to anyone or by invitation. Files can be attached to posts and messages once uploads are switched on.</p>`],
  ["2026-12-13", "2026-12-13", "A new look", () => `<p>RUNE was redrawn: one continuous feed under a strip of channel-coloured planks, new marks and type, in light and dark.</p>${list(
    "Edit, pin, quote and save posts.",
    "Tags, mentions, and drafts that survive a reload.",
    "Follower lists, a Replies tab, profile colours and photo descriptions.",
    "Keyboard shortcuts, and deleting your account from Settings.",
    "Moderation, posting limits, and the help and legal pages."
  )}`],
  ["2026-12-05-c", "2026-12-05", "Photos and clips", () => `<p>Posts can hold up to four photos, resized in your browser with location data removed. The Clips page lists the newest videos, and nothing plays until it's pressed.</p>`],
  ["2026-12-05-b", "2026-12-05", "Messages and notifications", () => `<p>Notifications for likes, replies and follows, pages for single posts, and one-to-one messages with people who follow you.</p>`],
  ["2026-12-05", "2026-12-05", "RUNE opens", () => `<p>Accounts, posts, channels and replies, then profiles, following and deleting the same day.</p>`]
];
const longDate = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

export const PAGES = {
  /* ─── RUNE ──────────────────────────────────────────────────────────── */
  updates: {
    title: "Updates", group: "rune",
    intro: "What has changed on RUNE, newest first.",
    sections: UPDATES.map(([id, date, title, html]) => [id, title, () => `<p class="update-date"><time datetime="${date}">${longDate(date)}</time></p>${html()}`])
  },
  about: {
    title: "About RUNE", group: "rune",
    intro: "The web used to be a place you went looking. RUNE is an attempt to go looking again.",
    sections: [
      ["what", "What it is", () => `<p>RUNE holds posts, photos and short clips, sorted into channels. A post can be six words or six pages. Long ones are set in a book face, because they deserve to be read properly.</p>
        <p>There are eight channels, and everything is posted to one of them. Join the ones you care about, follow the people you like, and both gather in your Following feed.</p>
        <p>Communities are separate: rooms for talking, run by whoever started them.</p>`],
      ["how", "How it behaves", () => `<p>A few decisions shape the rest:</p>${list(
        "<strong>Newest first.</strong> Feeds run in the order things were posted. Nothing is ranked and nobody can pay to be higher.",
        "<strong>Feeds end.</strong> You reach the bottom, and RUNE tells you so.",
        "<strong>Clips wait for you.</strong> In a feed, nothing plays until you press play. When a clip finishes, it stops.",
        "<strong>Messages need an invitation.</strong> You can write first only to someone who follows you."
      )}`],
      ["name", "The marks", () => `<p>Runes were cut into wood, so their strokes run upright or at a slant, never along the grain. Every channel mark on RUNE follows that rule. They are new drawings, not historical letters.</p>`],
      ["who", "Who runs it", () => `<p>RUNE is a product of <a href="#/shards">SHaRDS</a>. It has its own name, its own look and its own rules.</p>`]
    ]
  },
  help: {
    title: "Help", group: "rune",
    intro: "Short answers about how RUNE works, including the parts that aren't finished.",
    sections: [
      ["start", "Getting in", () => `<h3>I can't post, reply or follow</h3><p>Confirm your email address first. The link is in the message RUNE sent when you joined; you can send another from the bar at the top of the page or from <a href="#/settings">Settings</a>. Look in your spam folder too.</p>
        <h3>I've forgotten my password</h3><p>On the log in screen, enter your email and choose “Forgotten your password?”. A link to set a new one will arrive by email.</p>
        <h3>Why was my post refused?</h3><p>RUNE limits how quickly anyone can post, and refuses the same text twice in a row. Accounts less than a day old have lower limits.</p>`],
      ["posting", "Posting", () => `${list(
        "Text: up to 5,000 characters. Past 600, a post gets the reading layout. Make the first line short and it becomes the title.",
        "Photos: up to four, as JPEG, PNG or WebP. They are resized before they leave your device.",
        "Videos: one to a post, up to 1 minute 30 seconds and 90 MB, as MP4, MOV or WebM. New clips can take a moment to get ready.",
        "Files: up to four, 10 MB each: documents, spreadsheets, zips and sound files among them. RUNE doesn't scan files for viruses, so only open ones from people you trust.",
        "Tags: put a # in front of a word. Up to five count, and each one leads to a page of posts that share it.",
        "Names: write someone's @username and they're told, unless one of you has blocked the other.",
        "Quotes: the quotation marks under a post put it inside one of yours.",
        "Drafts: closing the composer or reloading keeps your words, though not your photos. Publishing or logging out clears them."
      )}<h3>Can I edit a post?</h3><p>Yes. Open its menu and choose <strong>Edit post</strong>. You can change the words but not the photos or the channel, and it will say “edited” afterwards. Replies can't be edited.</p>
        <h3>Can I keep a post for later?</h3><p>Press the bookmark under it. It goes to <a href="#/saved">Saved</a>, which only you can see. To put one of your own posts at the top of your profile, choose <strong>Pin to profile</strong> from its menu.</p>`],
      ["communities", "Communities", () => `<p><a href="#/communities">Communities</a> are places members run themselves. Each has rooms, and messages in them arrive as they're written. You can reply, react, and attach photos, videos and files.</p>${list(
        "<strong>Open or private.</strong> Anyone on RUNE can find, read and join an open one. A private one needs an invite link, and only its members can read it.",
        "<strong>Owner.</strong> Whoever starts it. They change its settings, choose moderators, and can hand it over or delete it.",
        "<strong>Moderators.</strong> They add and change rooms, delete messages, and remove or ban people from that community. They have no powers elsewhere on RUNE.",
        "<strong>Announcements.</strong> A room can be set so that only the owner and moderators write in it.",
        "<strong>Your own messages</strong> can be edited, which marks them as edited, or deleted."
      )}<p>If the people running a community are the problem, report it, or any message in it, to RUNE's moderators from its menu.</p>`],
      ["keys", "Keyboard shortcuts", () => `<p>Press <strong>?</strong> on any page to see them all. The useful ones: <strong>n</strong> writes a post, <strong>/</strong> searches, <strong>j</strong> and <strong>k</strong> move through a feed. You can turn them off in <a href="#/settings">Settings</a>.</p>`],
      ["people", "When someone is a problem", () => `<p>Open the menu (three dots) on a post, a reply, a community message or a profile.</p>${list(
        "<strong>Mute</strong> hides what they post from you. They aren't told, and they can still reach you.",
        "<strong>Block</strong> stops them replying to you, liking your posts, following you or messaging you. It also ends any follow between you. They aren't told, though they may work it out. They can still see what you post, because posts are open to every member. In a community you're both in, their messages are hidden from you and yours aren't hidden from them.",
        "<strong>Report</strong> sends it to RUNE's moderators. The person isn't told who reported them."
      )}<p>You can undo blocks and mutes, and see what became of your reports, in <a href="#/settings">Settings</a>.</p>`],
      ["removed", "If something of yours was removed", () => `<p>A moderator can remove a post or reply that breaks the <a href="#/guidelines">Community Guidelines</a>, and can put it back if that was a mistake. A suspended account can still read RUNE and can see the reason in Settings. To ask for another look, see <a href="#/contact">Contact</a>.</p>`],
      ["leaving", "Deleting your account", () => `<p>It's at the bottom of <a href="#/settings">Settings</a>, and needs your password. The <a href="#/privacy/deletion">Privacy Policy</a> lists what goes and what stays.</p>`],
      ["missing", "What RUNE can't do yet", () => list("Live broadcasts.", "Change your email address or username.", "Edit a reply.", "Delete or report a direct message.", "Voice or video calls in communities.", "Search the words of every post. Search looks through the newest 100; tags reach all of them.")]
    ]
  },
  contact: {
    title: "Contact", group: "rune",
    intro: () => (contact() ? "One address, read by people." : "How to reach RUNE, and what to use until there's an address."),
    sections: [
      ["reach", "Write to us", () => (contact()
        ? `<p><a href="mailto:${contact()}">${contact()}</a> is the address for questions, privacy requests, copyright complaints and appeals.</p>`
        : `<p>RUNE doesn't have a published contact address yet. It will appear here, and throughout these pages, as soon as there is one.</p>`)],
      ["now", "Faster routes", () => list(
        "Something on RUNE breaks the rules: open its menu and choose <strong>Report</strong>.",
        "Someone won't leave you alone: <strong>Block</strong> them from the same menu.",
        "Can't get in, or can't post: see <a href=\"#/help\">Help</a>.",
        "You're in danger, or someone else is: contact your local emergency services. RUNE isn't watched around the clock."
      )],
      ["officer", "Grievance officer", () => `<p>No grievance officer has been named yet.</p>${review("India's intermediary rules call for a named grievance officer with published contact details, and set time limits for acknowledging and resolving complaints. Those limits have been amended recently, so confirm the current text before publishing them.")}`]
    ]
  },

  /* ─── SHaRDS ────────────────────────────────────────────────────────── */
  shards: {
    title: "About SHaRDS", group: "shards",
    intro: "SHaRDS is the organization behind RUNE.",
    sections: [
      ["role", "What SHaRDS does here", () => `<p>SHaRDS owns and operates RUNE. It is responsible for running the service, for the rules people agree to, and for what happens to their data.</p>`],
      ["apart", "Why the two are kept apart", () => `<p>RUNE is a place with its own character, and it should feel that way to the people who use it. SHaRDS stays in the background: you'll find its name in the footer and in the legal pages, and nowhere in your feed.</p><p class="shards-line">RUNE is a product of SHaRDS.</p>`],
      ["details", "Details still to come", () => `<p>Registration details and a contact address for SHaRDS will be added when they can be published accurately.</p>${review("The Terms need the full legal name, form and registered address of whoever operates RUNE. None of these have been supplied.")}`]
    ]
  },

  /* ─── Legal drafts ──────────────────────────────────────────────────── */
  terms: {
    title: "Terms of Service", group: "legal",
    intro: "The agreement between you and the people who run RUNE, in ordinary language.",
    sections: [
      ["agreement", "This agreement", () => `<p>These terms cover your use of RUNE. “We” and “us” mean SHaRDS, which owns and operates it. “You” means the person using it. The <a href="#/guidelines">Community Guidelines</a> and <a href="#/copyright">Copyright Policy</a> are part of these terms; the <a href="#/privacy">Privacy Policy</a> explains what happens to your data.</p>${review("Insert the operator's full legal name, form and registered address. Decide how people accept the terms and how that is recorded; today the sign-up page links to them but doesn't store an acceptance.")}`],
      ["eligibility", "Who can use RUNE", () => `<p>You must be legally able to enter into this agreement where you live. You can't use RUNE if we have suspended you from it, or if the law forbids you to.</p>${review("Set a minimum age. India's Digital Personal Data Protection Act, 2023 treats anyone under 18 as a child and requires verifiable consent from a parent. RUNE doesn't ask for age and has no way to collect that consent.")}`],
      ["account", "Your account", () => `<p>Give an email address you control, and confirm it before you post. Keep your password to yourself: you're responsible for what happens under your account. Tell us if you think someone else has got in.</p><p>Don't make accounts in bulk, trade them, or use another one to get round a suspension or a block.</p>`],
      ["conduct", "What you're responsible for", () => `<p>You're responsible for what you post, send and upload, and for having the right to share it. Follow the <a href="#/guidelines">Community Guidelines</a> and the law.</p><p>In particular, don't:</p>${list(
        "harass, threaten or abuse anyone, or encourage others to;",
        "post anything illegal, or anything sexual involving a minor;",
        "pretend to be someone you aren't;",
        "send spam, or run bots or scripts that post, follow, like or message;",
        "buy, sell or fake followers, likes or any other sign of interest;",
        "spread malware or links meant to deceive;",
        "break into, overload or probe RUNE, or get round its limits;",
        "collect other people's information in bulk."
      )}`],
      ["content", "What you post stays yours", () => `<p>You own what you post. To run RUNE we need your permission to handle it, so you give us a worldwide, non-exclusive, royalty-free licence to store, copy, resize, convert and display it, for the purpose of operating RUNE and showing it to the people who use it. That includes letting the companies that host it for us do the same on our behalf.</p><p>The licence ends when you delete the post, except for copies that take time to clear, copies we must keep by law, and posts kept because a moderator removed them.</p>${review("Check the licence wording, how long it lasts after deletion, and whether moral rights need separate treatment.")}`],
      ["ip", "Other people's work, and ours", () => `<p>Don't post work you have no right to share. The <a href="#/copyright">Copyright Policy</a> says how to complain, and how to answer a complaint. The RUNE and SHaRDS names, wordmarks and channel marks belong to their owner; using RUNE doesn't give you rights in them.</p>`],
      ["moderation", "Removal and suspension", () => `<p>We can remove posts and replies, and suspend accounts, that break these terms or the law. Removals and suspensions are made by people and recorded with a reason. You can see the reason for a suspension in Settings, and ask us to look again.</p><p>A suspended account can read RUNE but can't post, reply, message, like or follow.</p>${review("Confirm notice, appeal and time limits against India's intermediary rules.")}`],
      ["ending", "Leaving", () => `<p>You can stop using RUNE whenever you like, and delete your account yourself at the bottom of <a href="#/settings">Settings</a>.</p><p>We may close an account for a serious or repeated breach, or stop running RUNE. If we stop, we'll try to give reasonable notice.</p>`],
      ["service", "The service as it is", () => `<p>RUNE is a small service under active development. Things will change, and sometimes break. We don't promise it will always be available, or that what people post is accurate. Keep your own copy of anything you'd hate to lose.</p>`],
      ["liability", "Limits on liability", () => `<p>As far as the law allows, RUNE is provided as it is, and we aren't liable for indirect losses, or for what other people post or do on it. Nothing here limits liability that can't be limited by law, or takes away rights you have as a consumer.</p>${review("Liability, indemnity and any financial cap need drafting by a qualified lawyer. Consumer protection law restricts what can be excluded.")}`],
      ["changes", "Changes to these terms", () => `<p>If these terms change in a way that matters, we'll say so on RUNE before the change takes effect. The date at the top shows the latest version.</p>`],
      ["law", "Law and disputes", () => `<p>If something goes wrong, tell us first and we'll try to put it right.</p>${review("Choose the governing law, the courts and any dispute process. This draft was prepared with Indian law in mind, but that choice hasn't been made.")}`]
    ]
  },
  privacy: {
    title: "Privacy Policy", group: "legal",
    intro: "What RUNE keeps, who else handles it, and what you can do about it.",
    sections: [
      ["short", "The short version", () => `${list(
        "We keep what you give us and what you do on RUNE, so that RUNE works.",
        "There are no adverts and no analytics in RUNE, and we don't sell data.",
        "Posts and open communities are visible to every signed-in member. Photos, clips and files can be opened by anyone who has their address.",
        "Direct messages can be read by the two people in them, and private communities by their members. Neither is end-to-end encrypted."
      )}${review("State the legal basis for each use, and the notice and consent wording, under the Digital Personal Data Protection Act, 2023 and its 2025 Rules, which come into force in stages. If RUNE is offered in other countries, check their laws as well.")}`],
      ["account", "Your account", () => `<p>Signing up stores your email address and a protected form of your password with Firebase Authentication, a Google service. We can't see your password. Google also records technical details such as when you signed in.</p><p>Your display name, username, bio, website, picture and joining date form your profile, which every signed-in member can see. Your email address isn't part of it. Anyone, signed in or not, can check whether a username is taken.</p>`],
      ["activity", "What you post and do", () => `<p>These are stored in Cloud Firestore, Google's database:</p>${list(
        "posts and replies, with the name you used at the time, the channel, the date, any tags, and when a post was last edited. Earlier wording isn't kept;",
        "descriptions you write for photos, which any member's screen reader can read out;",
        "likes, follows and the channels you've joined, which other members can see;",
        "communities you've joined, your part in them, when you last read each room, and any you've been banned from. Every signed-in member can see who is in an open community, and only its members can see who is in a private one;",
        "posts you've saved, which only you can read;",
        "notifications, which only you can read. Naming someone or quoting them sends them one;",
        "people you've blocked or muted, which only you can read;",
        "if you turn on phone notifications, RUNE's notification service keeps your device's push address and your notification choices, including who you've blocked or muted so they never reach you. They're removed when you turn it off, log out on that device, or delete your account. Message text travels to your phone through your browser maker's push service, encrypted;",
        "the font and text size you picked, which only you can read. It's deleted with your account;",
        "your mine in the Mine game (shards, coins, workers, gear and pets), which only you can read. It's deleted with your account;",
        "a running count of your recent posts, replies, messages, follows and reports, with a fingerprint of your last few texts. It's used to slow down spam."
      )}`],
      ["messages", "Messages", () => `<p>What you write in a community is stored in Cloud Firestore with your reactions and the time of any edit. In an open community every signed-in member can read it, joined or not. In a private one only its members can, including anyone who joins later. RUNE's moderators can't look inside a private community, but if someone reports a message from it, the report holds its words.</p><p>Direct messages are stored in Cloud Firestore. The security rules let only the two people in a conversation read it; moderators can't. The people who administer RUNE's database can technically reach everything stored in it, messages included. You can't delete a sent message yet.</p>`],
      ["media", "Photos, clips and files", () => `<p>Files go through our upload service, which runs on Cloudflare Workers. It checks that you're signed in and that the file is allowed, then passes it to Cloudinary, which stores it, makes smaller or converted versions, and delivers it.</p>${list(
        "<strong>Photos</strong> are redrawn on your device before they're sent, which removes hidden details such as location.",
        "<strong>Videos</strong> are sent as they are. If your camera recorded a location in the file, it's still there. Remove it first if that matters.",
        "<strong>Other files</strong> are sent as they are, with their names. Documents often record who wrote them. We don't scan files for viruses.",
        "Everything gets a long random address. Anyone who has the address can open it, even without an account, and even if it was sent in a private message or community."
      )}`],
      ["music", "Songs on profiles", () => `<p>Songs you add to your profile are found through Apple or Spotify, and only their title, artist, cover address and link are stored on your profile.</p>${list(
        "<strong>Searching Apple Music</strong> sends what you type to Apple, from your browser.",
        "<strong>Pasting a Spotify link</strong> sends that link to Spotify, which tells RUNE the song's title and cover.",
        "<strong>Covers</strong> are loaded from Apple's or Spotify's servers whenever someone views your profile, so those companies see the viewer's IP address.",
        "<strong>Spotify's player</strong> only loads when someone presses play on a Spotify song. It's Spotify's own page inside RUNE, and Spotify's terms and cookies apply to it."
      )}`],
      ["reports", "Reports and moderation", () => `<p>A report holds who sent it, who and what it's about, the text concerned, the reason and anything you add. You and RUNE's moderators can read it. The person you report can't.</p><p>When a moderator removes a post or reply, a full copy is kept so that it can be put back. Its author and the moderators can read the copy. Every moderator action is logged with a reason. If an account is suspended, the reason and end date are kept, and its owner can read them.</p>`],
      ["device", "On your device", () => `<p>RUNE stores a few things in your browser: your theme, font and text size, whether shortcuts are off, the post you're part way through writing, the time of the last upload clean-up, and Firebase's sign-in details. The <a href="#/cookies">Cookie Policy</a> lists them.</p>`],
      ["others", "Companies that handle data for us", () => `<table><thead><tr><th>Company</th><th>What for</th></tr></thead><tbody>
        <tr><td>Google (Firebase)</td><td>Sign-in, the database, hosting this website, and sending account emails</td></tr>
        <tr><td>Google (Fonts)</td><td>Delivering the typefaces, including the font you pick in Settings; your browser asks Google for them directly</td></tr>
        <tr><td>Cloudflare</td><td>Running the upload service</td></tr>
        <tr><td>Cloudinary</td><td>Storing, converting and delivering photos, clips and files</td></tr>
        <tr><td>Apple</td><td>Song search, covers and 30-second previews for profile songs</td></tr>
        <tr><td>Spotify</td><td>Song titles and covers from pasted links, and its player for profile songs</td></tr></tbody></table>
        <p>Each receives your IP address when your browser contacts it, and has its own privacy terms. They may process data outside your country.</p>${review("Confirm data-processing agreements, storage locations and the rules for sending data abroad.")}`],
      ["keeping", "How long things are kept", () => `${list(
        "Your account, posts, replies and messages stay until they're deleted. Nothing expires by itself.",
        "Deleting a post or a community message deletes it and what you attached. Copies on Cloudinary's delivery network can take a little longer to go. Replies other people wrote under it are no longer shown, but stay in the database.",
        "An uploaded file that isn't in anything is deleted after a day, the next time you sign in.",
        "When an owner deletes a community, its messages go with it. If RUNE's moderators take one down, nobody can open it, but its messages stay in the database until someone who administers it clears them.",
        "Reports, removed posts and the moderation log have no set end date yet."
      )}${review("Set retention periods, including for reports, moderation records and inactive accounts.")}`],
      ["rights", "Your choices and rights", () => `<p>You can edit your profile and posts, delete your own posts, replies, likes and follows, and delete your account, at any time. Depending on where you live, you may also have the right to see your data, correct it, have it erased, withdraw consent, or complain to a regulator.</p><p>To ask for any of this, ${reach()}.</p>`],
      ["deletion", "Deleting your account", () => `<p>You can do it yourself at the bottom of <a href="#/settings">Settings</a>. It happens straight away and can't be undone.</p><p>It deletes your sign-in, profile, posts and their files, replies, likes, follows, saved posts, channels, community memberships and what you wrote in them, blocks, mutes and the notifications sent to you. Your username becomes free.</p><p>These stay:</p>${list(
        "direct messages you've sent, which the other person can still read, without your name on them;",
        "your username where other people have written it, and notices already sent about a mention or a quote;",
        "reports, posts a moderator removed, suspensions and the moderation log."
      )}${review("Decide whether messages and moderation records may be kept after someone asks for erasure, and for how long.")}`],
      ["children", "Children", () => `<p>RUNE isn't aimed at children. If you think a child has an account, tell us.</p>`],
      ["security", "Keeping it safe", () => `<p>Connections are encrypted, and access rules are checked on the server for every request. No service is perfectly secure. If a breach affects you, we'll tell you as the law requires.</p>`],
      ["changes", "Changes", () => `<p>If what we collect or share changes, this page will change first, and we'll say so on RUNE.</p>`]
    ]
  },
  guidelines: {
    title: "Community Guidelines", group: "legal",
    intro: "Argue with ideas. Leave people in one piece.",
    sections: [
      ["spirit", "The idea", () => `<p>Disagreement is welcome, and so are bad puns and unfashionable opinions. What isn't welcome is making RUNE worse for somebody on purpose. When a case isn't covered here, that's the test we'll use.</p>`],
      ["harassment", "Harassment", () => `<p>Don't threaten people, pile on, stalk them from post to post, or publish their private details. If someone blocks you, that's the end of it: don't come back on another account.</p>`],
      ["hate", "Hate and discrimination", () => `<p>Don't attack people, or call for harm to them, over caste, race, ethnicity, religion, nationality, sex, gender, sexuality, disability or illness. That covers slurs, symbols and “just joking”.</p>`],
      ["communities", "Running a community", () => `<p>Your community can have its own rules on top of these, never instead of them. If you run one, deal with what breaks these rules or report it. A community built around breaking them will be taken down.</p>`],
      ["spam", "Spam", () => `<p>Don't post the same thing over and over, advertise in replies, or post by script. Sharing your own work is fine. Doing nothing else isn't.</p>`],
      ["impersonation", "Impersonation", () => `<p>Don't pass yourself off as another person, or as someone who works for RUNE or SHaRDS. Parody is fine if nobody could mistake it. If a picture, voice or video of a real person was made or altered with AI, say so.</p>`],
      ["scams", "Scams", () => `<p>No phishing, fake giveaways, invented investments or requests for passwords. RUNE will never ask for your password in a message.</p>`],
      ["illegal", "Illegal content", () => `<p>Don't post anything illegal, or sell anything that is. Sexual content involving minors is never allowed in any form, and will be reported to the authorities. Neither are intimate images shared without consent, or incitement to violence.</p>${review("Confirm the reporting process and current time limits for removing unlawful content.")}`],
      ["copyright", "Other people's work", () => `<p>Post what you made, or what you have permission to share, and credit it. The <a href="#/copyright">Copyright Policy</a> covers complaints.</p>`],
      ["links", "Malicious links", () => `<p>Don't link to malware or fake login pages, or upload files that aren't what they say they are.</p>`],
      ["fake", "Faked interest", () => `<p>Don't buy, sell or trade likes and follows, or use several accounts to make something look popular.</p>`],
      ["manipulation", "Gaming the platform", () => `<p>Don't try to get round limits, blocks or suspensions, or organise false reports to silence someone.</p>`],
      ["enforcement", "What happens next", () => `<p>Reports are read by people. Depending on how serious it is, a moderator may do nothing, remove the post or reply, or suspend the account for a time or until further notice. Each decision is logged with a reason and can be reversed. Suspicion that an account is automated isn't enough on its own.</p>`]
    ]
  },
  cookies: {
    title: "Cookie Policy", group: "legal",
    intro: "RUNE's own code sets no cookies. It does keep a few small things in your browser.",
    sections: [
      ["cookies", "Cookies", () => `<p>We don't set cookies for advertising, analytics or anything else. The services that deliver sign-in, fonts and media could set their own when your browser contacts them; their policies cover those. Spotify's player, which loads only when someone presses play on a profile song, may set Spotify's own.</p>${review("Check what Google, Cloudinary and Spotify set in the live site, in each country where RUNE is offered, and whether any of it needs consent.")}`],
      ["storage", "What is stored in your browser", () => `<table><thead><tr><th>Name</th><th>Where</th><th>What it's for</th></tr></thead><tbody>
        <tr><td><code>rune-theme</code></td><td>Local storage</td><td>Remembers light, dark or match device</td></tr>
        <tr><td><code>rune-font</code>, <code>rune-size</code></td><td>Local storage</td><td>Remember your font and text size, so they show before the page appears</td></tr>
        <tr><td><code>rune-type-unsaved</code></td><td>Local storage</td><td>Holds a font or text size that hasn't reached your account yet (offline, say), so it isn't lost and is sent again</td></tr>
        <tr><td><code>rune-shortcuts</code></td><td>Local storage</td><td>Remembers that you turned keyboard shortcuts off</td></tr>
        <tr><td><code>rune-draft</code></td><td>Local storage</td><td>The words of a post you haven't published. Publishing or logging out removes it</td></tr>
        <tr><td><code>rune-cleanup-…</code></td><td>Local storage</td><td>When your unused uploads were last tidied, so it happens once a day</td></tr>
        <tr><td><code>firebaseLocalStorageDb</code></td><td>IndexedDB</td><td>Keeps you signed in (Firebase Authentication)</td></tr></tbody></table>
        <p>Firebase may keep other small technical records of its own. None of this is used to follow you around the web.</p>`],
      ["control", "Clearing it", () => `<p>Logging out removes your sign-in and any unpublished post. Clearing site data in your browser removes everything above. RUNE will still work, but you'll have to log in and choose your theme again. Your font and text size come back when you log in.</p>`]
    ]
  },
  copyright: {
    title: "Copyright Policy", group: "legal",
    intro: "Whoever made it decides. How to tell us when that hasn't happened.",
    sections: [
      ["ownership", "Who owns what", () => `<p>People own what they make and post. Posting something on RUNE doesn't transfer it to us; the <a href="#/terms/content">Terms</a> explain the limited permission we need to show it.</p>`],
      ["report", "Reporting an infringement", () => `<p>The quickest way is the <strong>Report</strong> option on the post, with “Uses someone's work without permission” as the reason. If you don't have an account, ${reach()}.</p><p>Include:</p>${list(
        "your name, and how to contact you;",
        "the work you own, or are authorised to act for;",
        "the link to the post on RUNE (use its link button);",
        "why the use isn't permitted;",
        "a statement that what you've said is true and made in good faith."
      )}${review("Confirm what a valid complaint must contain under the Copyright Act, 1957 and its Rules, and under any other law that applies.")}`],
      ["process", "What we do with it", () => `<p>A person reads the complaint. If it's complete and looks valid, the post is removed and its author can see that it was. If something's missing, we'll ask. Removal isn't a ruling on who is right.</p>${review("Set response times, and say how long content stays down while a dispute is open.")}`],
      ["counter", "If your post was removed", () => `<p>If you had the right to post it, through permission, ownership or an exception such as fair dealing, tell us: ${reach()}. Say which post it was, why you could use the work, and how to contact you. We may pass that on to the person who complained. If the answer holds up, the post can be put back as it was.</p>${review("Confirm the counter-notice procedure, and what may be shared between the parties.")}`],
      ["repeat", "Repeat infringement", () => `<p>Accounts that keep posting other people's work without permission can be suspended. So can accounts that keep making false complaints.</p>`]
    ]
  }
};

export const LEGAL = ["terms", "privacy", "guidelines", "cookies", "copyright"];

const SHARDS_MARK = `<svg class="shards-mark" viewBox="0 0 120 120" aria-hidden="true"><path d="M58 6L22 62l30 8z"/><path d="M64 6l-5 60 38-20z"/><path d="M20 69l10 41 24-33z"/><path d="M60 74l-22 40 44-12z"/><path d="M66 70l22 28 12-46z"/></svg>`;

// The whole page. arg is a section id, for links such as #/terms/liability.
export function pageHTML(slug) {
  const p = PAGES[slug];
  const isLegal = p.group === "legal";
  const intro = typeof p.intro === "function" ? p.intro() : p.intro;
  const date = new Date(UPDATED + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const siblings = isLegal ? LEGAL : ["about", "updates", "help", "contact", "shards"];
  return `<article class="doc${slug === "shards" ? " doc-shards" : ""}">
    <header class="doc-head">
      ${slug === "shards" ? SHARDS_MARK : ""}
      <h1>${slug === "shards" ? `<span class="visually-hidden">About </span><span class="shards-name">SHaRDS</span>` : p.title}</h1>
      <p class="doc-intro">${intro}</p>
      ${isLegal ? `<p class="doc-draft"><strong>Draft, pending legal review.</strong> This page isn't final and hasn't been checked by a lawyer. Last updated <time datetime="${UPDATED}">${date}</time>.</p>` : ""}
    </header>
    <div class="doc-columns">
      ${p.sections.length > 3 && slug !== "updates" ? `<nav class="doc-toc" aria-label="On this page"><h2>On this page</h2><ol>${p.sections.map(([id, title]) => `<li><a href="#/${slug}/${id}">${title}</a></li>`).join("")}</ol></nav>` : ""}
      <div class="doc-body">${p.sections.map(([id, title, html]) => `<section id="doc-${id}"><h2 tabindex="-1">${title}</h2>${html()}</section>`).join("")}</div>
    </div>
    <nav class="doc-siblings" aria-label="${isLegal ? "Legal pages" : "More about RUNE"}">${siblings.map((s) => `<a href="#/${s}"${s === slug ? ' aria-current="page"' : ""}>${PAGES[s].title}</a>`).join("")}</nav>
  </article>`;
}
