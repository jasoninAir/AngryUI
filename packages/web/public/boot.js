/*
 * Boot scripts for the PWA shell.
 *
 * These run as an external file (not inline) because the server's
 * Content-Security-Policy is `script-src 'self'`, which blocks inline
 * scripts entirely — an inline boot script silently never ran.
 */
(function () {
  var root = document.documentElement;

  /* 1. Apply the saved theme before first paint to avoid a flash of the
   *    wrong colours. */
  try {
    var mode = localStorage.getItem('agy_acp_theme') || 'system';
    var light =
      mode === 'light' ||
      (mode !== 'dark' && window.matchMedia('(prefers-color-scheme: light)').matches);
    root.classList.toggle('light', light);
    root.style.colorScheme = light ? 'light' : 'dark';
  } catch (e) {
    /* ignore */
  }

  /* 2. Track the real visual viewport height.
   *
   *    On iPad / iPhone Safari the address bar collapses when you scroll
   *    down, growing the visible area by ~60–80px. The CSS `dvh` unit was
   *    designed for the on-screen keyboard and reacts sluggishly to the
   *    toolbar animation on some WebKit builds, so we read the visual
   *    viewport directly and publish it as `--vhp`.
   *
   *    `--vhp` is also what keeps the composer above the keyboard: the shell
   *    is exactly one visual viewport tall, so its bottom edge sits on the
   *    keyboard's top edge.
   */
  function applyHeight() {
    var vh =
      (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    root.style.setProperty('--vhp', String(vh) + 'px');
    resetDocumentScroll();
  }

  /* 3. Keep the document itself unscrolled.
   *
   *    The app scrolls its own panes, never the document. But Safari scrolls
   *    the document to reveal the caret when the keyboard opens, and that
   *    scroll shifts the whole shell: the composer ends up in the middle of
   *    the screen (or clipped away). Any document scroll is therefore a
   *    leftover of that reveal, and putting it back to 0 restores the
   *    layout the app draws.
   */
  function resetDocumentScroll() {
    if (window.scrollY || window.scrollX) {
      window.scrollTo(0, 0);
    }
  }

  applyHeight();
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', applyHeight);
    window.visualViewport.addEventListener('scroll', applyHeight);
  }
  window.addEventListener('orientationchange', function () {
    setTimeout(applyHeight, 100);
  });
  window.addEventListener('resize', applyHeight);
  // Safari reveals the caret after the keyboard animation, so reset again
  // once the field has been focused for a moment.
  document.addEventListener('focusin', function () {
    setTimeout(resetDocumentScroll, 350);
  });
})();
