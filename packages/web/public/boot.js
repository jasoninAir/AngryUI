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
    var vh = (vv && vv.height) || window.innerHeight;
    var top = (vv && vv.offsetTop) || 0;
    root.style.setProperty('--vhp', vh + 'px');
    root.style.setProperty('--vv-top', top + 'px');
    resetDocumentScroll();
    probe();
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

  /* TEMP DIAGNOSTIC — remove once the iOS keyboard layout is settled.
   * Prints the live viewport numbers in the corner so a phone screenshot
   * shows what the browser actually does when the keyboard opens. */
  var samples = [];
  function probe() {
    try {
      var vv = window.visualViewport;
      var ta = document.querySelector('textarea');
      var rect = ta ? ta.getBoundingClientRect() : null;
      var line =
        'h=' + Math.round(vv ? vv.height : window.innerHeight) +
        ' top=' + Math.round(vv ? vv.offsetTop : 0) +
        ' sy=' + Math.round(window.scrollY);
      var last = samples[samples.length - 1];
      if (last !== line) {
        samples.push(line);
        if (samples.length > 6) samples.shift();
      }
      var el = document.getElementById('vv-probe');
      if (!el) {
        el = document.createElement('pre');
        el.id = 'vv-probe';
        el.style.cssText =
          'position:fixed;left:0;top:0;z-index:2147483647;margin:0;padding:3px 5px;' +
          'background:rgba(0,0,0,.72);color:#7CFC7C;font:10px/1.3 ui-monospace,monospace;' +
          'pointer-events:none;border-bottom-right-radius:6px;white-space:pre';
        document.body.appendChild(el);
      }
      el.textContent =
        'inner=' + window.innerHeight + ' ' + line +
        (rect ? '\nta ' + Math.round(rect.top) + '→' + Math.round(rect.bottom) : '') +
        '\n' + samples.join('\n');
    } catch (e) {
      /* ignore */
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
