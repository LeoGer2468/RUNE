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
  useEmulators: false
};
