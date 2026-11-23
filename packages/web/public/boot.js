/*
 * Boot scripts for the PWA shell.
 *
 * These run as an external file (not inline) because the server's
 * Content-Security-Policy is `script-src 'self'`, which blocks inline
 * scripts entirely — an inline boot script silently never ran.
 *
 * NOTE: this file is referenced by a plain <script> tag and therefore has no
 * content hash. The build stamps its URL with a version (`/boot.js?v=…`) and
 * the server serves it with `no-cache`, otherwise every installed PWA would
 * keep the first copy it ever downloaded.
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

  /* 2. Track the visual viewport.
   *
   *    The app shell is a fixed surface that covers exactly the visible
   *    region, so two numbers matter:
   *
   *      --vhp     height of the visible region (the layout viewport minus
   *                the on-screen keyboard and the Safari toolbar)
   *      --vv-top  how far the visible region has been panned down inside
   *                the layout viewport. Safari pans it to reveal the caret
   *                when the keyboard opens; the shell has to pan with it or
   *                the whole page appears to jump upwards.
   *
   *    `dvh` reacts sluggishly to the toolbar animation on some WebKit
   *    builds, so the numbers are read from the Visual Viewport API.
   */
  function applyViewport() {
    var vv = window.visualViewport;
    if (!vv) {
      root.style.setProperty('--vhp', window.innerHeight + 'px');
      root.style.setProperty('--vv-top', '0px');
      return;
    }
    if (vv.scale > 1.01) {
      // Pinch-zoomed: the browser owns the viewport, the shell stays at the
      // layout size so zooming keeps zooming instead of cropping the app.
      root.style.setProperty('--vhp', window.innerHeight + 'px');
      root.style.setProperty('--vv-top', '0px');
      return;
    }
    root.style.setProperty('--vhp', vv.height + 'px');
    root.style.setProperty('--vv-top', vv.offsetTop + 'px');
    resetDocumentScroll();
  }

  /* 3. Keep the document itself unscrolled.
   *
   *    The app scrolls its own panes, never the document. Safari may still
   *    scroll the document to reveal the caret; that scroll would move the
   *    wallpaper but not the (fixed) shell, so it is put back to 0.
   */
  function resetDocumentScroll() {
    if (window.scrollY || window.scrollX) {
      window.scrollTo(0, 0);
    }
  }

  applyViewport();
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', applyViewport);
    window.visualViewport.addEventListener('scroll', applyViewport);
  }
  window.addEventListener('orientationchange', function () {
    setTimeout(applyViewport, 100);
  });
  window.addEventListener('resize', applyViewport);
  window.addEventListener('scroll', applyViewport);
  // Safari reveals the caret after the keyboard animation, so re-check once
  // the field has been focused for a moment.
  document.addEventListener('focusin', function () {
    setTimeout(applyViewport, 350);
    setTimeout(applyViewport, 900);
  });
  document.addEventListener('focusout', function () {
    setTimeout(applyViewport, 350);
  });
})();
