# RUNE

A social platform for exploring the internet again. Plain HTML, CSS and JavaScript, with [Firebase](https://firebase.google.com) (Authentication + Cloud Firestore) for accounts and data. No build step.

Live at **https://runeonline.web.app** (Firebase Hosting). To publish changes:

```bash
firebase deploy --only hosting
```

Only the site files (`index.html`, `app.js`, `styles.css`, `config.js`) are published; `firebase.json` lists what's excluded.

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

   This uploads [`firestore.rules`](firestore.rules) and [`firestore.indexes.json`](firestore.indexes.json). Indexes take a few minutes to build; the Following tab, channel pages and profiles show an error until they're ready.

6. **Run it** from this folder:

   ```bash
   python -m http.server 8000
   ```

   Then visit http://localhost:8000. The app has to run from a local server: opening `index.html` directly from disk won't work, because browsers block JavaScript modules on `file://` pages.

## Photos and clips (Cloudflare R2)

Photos and videos are stored in Cloudflare R2, behind a small Cloudflare Worker in [`worker/`](worker/). The Worker checks each upload's Firebase sign-in, only accepts JPEG photos and MP4/MOV/WebM videos (checking the file contents, not just the name), limits videos to 50 MB and each person to 300 MB in total, and lets people delete only their own files. Photos are resized in the browser to at most 2048 px, which also strips their location data.

R2's free tier covers 10 GB of storage, and serving files to viewers is free. Until `mediaUrl` is set in `config.js`, photo and video posts are switched off and the Clips page says so.

1. Create a Cloudflare account at https://dash.cloudflare.com/sign-up.
2. In the dashboard, open **R2 Object Storage** and subscribe to R2 (it asks for a card; the free tier isn't charged).
3. From the `worker` folder, log in and create the bucket:

   ```bash
   cd worker
   npm install
   npx wrangler login
   npx wrangler r2 bucket create rune-media
   ```

4. Deploy the Worker:

   ```bash
   npx wrangler deploy
   ```

   It prints a URL like `https://rune-media.<your-subdomain>.workers.dev`. Put it in `config.js` as `mediaUrl`, then deploy the site and rules (`firebase deploy --only firestore,hosting`).

`worker/wrangler.toml` lists the Firebase project id and which sites may upload (`ALLOWED_ORIGINS`). To test locally, `npx wrangler dev` runs the Worker with a simulated bucket and accepts Firebase emulator sign-ins (settings in `worker/.dev.vars`, which is never deployed).

## Testing locally without touching real data

The Firebase Emulator Suite runs Authentication and Firestore on your computer, with the real security rules. It needs Java.

```bash
firebase emulators:start --only auth,firestore --project demo-rune
```

Then set `useEmulators: true` in `config.js` (and put `demo-rune` as the `projectId` and any text as the `apiKey`). Data in the emulator disappears when you stop it.

## What works

- Sign up (display name, unique username, email, password), login, logout, and sessions that stay signed in
- Sidebar navigation: Home, Explore, Live, Clips, Channels, DMs, plus Notifications, Profile and Settings
- Linkable pages with working Back button (`#/u/<username>`, `#/c/<channel>`, `#/explore`, …)
- Home feed with **For You** (all recent posts) and **Following** (people you follow + channels you've joined)
- Writing posts (Ctrl + Enter publishes), likes, comments, and deleting your own posts and comments
- Profiles for everyone: picture, display name, bio, website, join date, follower/following counts, posts and channels
- Following and unfollowing people
- Profile editing in Settings; pictures are cropped and shrunk in the browser and stored with the profile (no Firebase Storage needed)
- Joining and leaving channels, channel pages with their own composer, real member counts, and channel search
- Explore: new members, people search by username, channels, and a search through the 100 most recent posts
- **Notifications** when someone likes or replies to your post or follows you, with an unread count in the sidebar and a dot on the bell; undoing a like, reply or follow removes its notification
- A page for each post (`#/p/<id>`) that notifications link to
- **Photo posts** (up to 4 photos) and **Clips** (videos up to 60 seconds, 50 MB). The Clips page lists the 30 newest clips and ends there; videos never autoplay or loop, and only one plays at a time. Deleting a post deletes its files
- **DMs**: one-to-one conversations that update live, with unread markers. You can start a conversation with someone who follows you; once it exists, both people can reply. A Message button appears on profiles when that's possible

## Not built yet

Live has a page that says so plainly. Group DMs, creating new channels, and full search across all posts come in later phases.

The starting channels are listed in `app.js` (`CHANNELS`) and `firestore.rules` (`channelIds()`); the two lists must match.

## Security

Passwords are handled by Firebase Authentication and never stored by this app. The Firebase config in `config.js` is public by design; the security rules are what protect the data:

- Only signed-in users can read profiles, posts, comments, likes, follows and memberships.
- People can only create posts, comments, likes, follows and memberships as themselves, only delete their own, and only edit their own profile.
- Profile pictures must be small image data (JPEG/PNG/WebP, under ~150 KB); websites must be http(s) links.
- Usernames are claimed in a separate collection so no two people can have the same one.
- Like and comment counts can only change by one, in the same write as the like or comment itself.
- Notifications can only be read by the person they're for, and can only be created in the same write as the real like, reply or follow they describe.
- A post can only point at photos and videos its own author uploaded.
- Conversations and their messages can only be read by the two people in them. A new conversation needs the other person to follow you, and no one can send a message as someone else.
