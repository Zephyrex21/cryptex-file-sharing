// Applies the saved theme before first paint, so a returning dark-mode user never
// sees a flash of the wrong one. Loaded as a blocking script in <head>.
//
// This used to be an inline <script> in each page. It lives in its own file so the
// Content-Security-Policy can say script-src 'self' (no inline scripts at all).
// A page opts in to the "js" class (used by home.css to gate its reveal animations)
// with  data-js-class  on the script tag.
(function () {
  var self = document.currentScript;
  if (self && self.hasAttribute('data-js-class')) document.documentElement.classList.add('js');
  try {
    var s = localStorage.getItem('cv-theme');
    if (s) document.documentElement.setAttribute('data-theme', s);
  } catch (e) { /* storage blocked — default theme */ }
})();
