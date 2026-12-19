// Set the theme, font and text size before anything paints, so there's no flash.
// "system" follows the device. (A file rather than inline, so the
// Content-Security-Policy can refuse inline scripts.)
(function () {
  var pref = "system";
  try { pref = localStorage.getItem("rune-theme") || "system"; } catch (e) {}
  var dark = pref === "dark" || (pref !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#0a1814" : "#17362e";

  // Font and text size: how RUNE looks on this person's screen only.
  // [id, label, CSS stack, Google Fonts family query or ""]. Must match
  // styles.css (data-font) and prefs in firestore.rules.
  var FONTS = [
    ["rune", "RUNE", "", ""],
    ["system", "System", 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', ""],
    ["book", "Book", '"Piazzolla", Georgia, serif', ""],
    ["comic", "Comic", '"Comic Sans MS", "Comic Neue", cursive', "Comic+Neue:wght@400;700"],
    ["hand", "Handwritten", '"Patrick Hand", "Segoe Print", cursive', "Patrick+Hand"],
    ["typewriter", "Typewriter", '"Courier Prime", "Courier New", monospace', "Courier+Prime:wght@400;700"],
    ["easy", "Easy reading", '"Atkinson Hyperlegible", system-ui, sans-serif', "Atkinson+Hyperlegible:wght@400;700"]
  ];
  var SIZES = [["small", "Small"], ["default", "Default"], ["large", "Large"], ["largest", "Largest"]];
  window.RUNE_TYPE = { fonts: FONTS, sizes: SIZES };

  window.runeApplyType = function (font, size) {
    var f = null, i;
    for (i = 0; i < FONTS.length; i++) if (FONTS[i][0] === font) f = FONTS[i];
    if (!f) f = FONTS[0];
    var s = "default";
    for (i = 0; i < SIZES.length; i++) if (SIZES[i][0] === size) s = size;
    var root = document.documentElement;
    root.dataset.font = f[0];
    root.dataset.size = s;
    // The web font loads only for someone who picked it.
    var old = document.getElementById("rune-font-css");
    var href = f[3] ? "https://fonts.googleapis.com/css2?family=" + f[3] + "&display=swap" : "";
    if (old && old.getAttribute("href") !== href) old.remove();
    if (href && !document.getElementById("rune-font-css")) {
      var link = document.createElement("link");
      link.id = "rune-font-css";
      link.rel = "stylesheet";
      link.href = href;
      document.head.appendChild(link);
    }
    return { font: f[0], size: s };
  };

  var font = "rune", size = "default";
  try { font = localStorage.getItem("rune-font") || "rune"; size = localStorage.getItem("rune-size") || "default"; } catch (e) {}
  window.runeApplyType(font, size);
})();
