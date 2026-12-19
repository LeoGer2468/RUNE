// Set the theme before anything paints, so there's no flash. "system" follows the device.
// (A file rather than inline, so the Content-Security-Policy can refuse inline scripts.)
(function () {
  var pref = "system";
  try { pref = localStorage.getItem("rune-theme") || "system"; } catch (e) {}
  var dark = pref === "dark" || (pref !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#0a1814" : "#17362e";
})();
