// Placeholder: replaced at build time by companion/dist/companion.js when it exists.
(function () {
  console.log('companion loaded');
  window.__companionPlaceholder = true;
  function badge() {
    var b = document.createElement('div');
    b.textContent = 'Nadia+ companion';
    b.style.cssText = 'position:fixed;top:8px;right:8px;z-index:99999;padding:4px 10px;' +
      'background:rgba(14,74,79,.9);color:#E8B931;font:bold 12px sans-serif;border-radius:10px;pointer-events:none';
    document.body.appendChild(b);
    setTimeout(function () { b.remove(); }, 3000);
  }
  if (document.body) badge(); else window.addEventListener('DOMContentLoaded', badge);
})();
