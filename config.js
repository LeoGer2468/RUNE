/* RUNE configuration.
   Firebase web app config: Firebase console -> Project settings -> General -> Your apps.
   These values are meant to be public; firestore.rules is what protects the data. */
window.RUNE_CONFIG = {
  firebase: {
    apiKey: "AIzaSyBvqS5qL3B-2RyF0Hr8I9VPi0wD4JU3HXc",
    authDomain: "rune-a1cac.firebaseapp.com",
    projectId: "rune-a1cac",
    storageBucket: "rune-a1cac.firebasestorage.app",
    messagingSenderId: "458262364939",
    appId: "1:458262364939:web:feb6bb17116cc8df98180e"
  },
  // true = use the local Firebase Emulator Suite instead of the real project
  // (only takes effect on localhost). See README.
  useEmulators: false,
  // Photos, clips and files: the URL of the media Worker in worker/, which stores them
  // in Cloudinary, e.g. "https://rune-media.<your-subdomain>.workers.dev".
  // Leave "" to turn uploads off. Never put Cloudinary keys here:
  // everyone can read this file.
  mediaUrl: "https://rune-media.runeonline.workers.dev",
  // Shown on the Contact page and in the legal pages. Leave "" until there is an
  // address that someone reads.
  contactEmail: "",
  // App Check: a reCAPTCHA v3 site key (it's public). Firebase console ->
  // App Check -> Apps -> register with reCAPTCHA v3. Leave "" to skip it. See README.
  appCheckKey: "",
  // Phone notifications (Web Push): the worker's public VAPID key (it's public;
  // the private half lives only in the worker's secrets). Leave "" to keep them
  // off. See README.
  vapidPublicKey: "BKx2I-gjMR_kR6Oge2YP6NXXQZkG8YoSuehT268o6y4iYCsT1M_tV_ZYZZJhVp3DYt1CjgFVPholi_JjNPMnwEc",
  // The one address phone notifications work at. Other addresses say so instead.
  pushOrigin: "https://runeonline.web.app"
};
