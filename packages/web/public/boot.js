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
   * Reports what the browser actually does when the keyboard opens: the
   * live numbers go to the screen (top-left corner) and to the server
   * (`POST /api/debug`), so a phone screenshot or the server log tells us
   * whether Safari pans the visual viewport, scrolls the document, or
   * neither. */
  var seq = 0;
  var lastSent = 0;
  function probe(ev) {
    try {
      var vv = window.visualViewport;
      var shell = document.querySelector('.app-shell');
      var ta = document.querySelector('textarea');
      var s = shell ? shell.getBoundingClientRect() : null;
      var t = ta ? ta.getBoundingClientRect() : null;
      var sample = {
        ev: ev,
        seq: seq++,
        innerH: Math.round(window.innerHeight),
        vvH: vv ? Math.round(vv.height) : null,
        vvTop: vv ? Math.round(vv.offsetTop) : null,
        vvLeft: vv ? Math.round(vv.offsetLeft) : null,
        vvScale: vv ? Math.round(vv.scale * 100) / 100 : null,
        pageTop: vv ? Math.round(vv.pageTop) : null,
        scrollY: Math.round(window.scrollY),
        scrollX: Math.round(window.scrollX),
        vhp: getComputedStyle(root).getPropertyValue('--vhp').trim(),
        varTop: getComputedStyle(root).getPropertyValue('--vv-top').trim(),
        shell: s ? Math.round(s.top) + '→' + Math.round(s.bottom) : null,
        ta: t ? Math.round(t.top) + '→' + Math.round(t.bottom) : null,
      };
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
        'h=' + sample.vvH + ' top=' + sample.vvTop + ' sy=' + sample.scrollY +
        ' shell=' + sample.shell + ' ta=' + sample.ta;
      var now = Date.now();
      if (now - lastSent > 40) {
        lastSent = now;
        try {
          fetch('/api/debug', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(sample),
            keepalive: true,
          }).catch(function () {});
        } catch (e) {
          /* ignore */
        }
      }
    } catch (e) {
      /* ignore */
    }
  }

  var pollTimer = null;
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      probe('poll');
    }, 200);
  }
  function stopPolling() {
    if (!pollTimer) return;
    clearInterval(pollTimer);
    pollTimer = null;
  }

  applyViewport();
  function probeWhenReady() {
    probe('init');
    setTimeout(function () {
      probe('init+300');
    }, 300);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', probeWhenReady);
  } else {
    probeWhenReady();
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', function () {
      applyViewport();
      probe('vvresize');
    });
    window.visualViewport.addEventListener('scroll', function () {
      applyViewport();
      probe('vvscroll');
    });
  }
  window.addEventListener('orientationchange', function () {
    setTimeout(applyViewport, 100);
  });
  window.addEventListener('resize', function () {
    applyViewport();
    probe('resize');
  });
  window.addEventListener('scroll', function () {
    applyViewport();
    probe('scroll');
  });
  // Safari reveals the caret after the keyboard animation, so re-check once
  // the field has been focused for a moment.
  document.addEventListener('focusin', function () {
    probe('focusin');
    startPolling();
    setTimeout(function () {
      applyViewport();
      probe('focusin+350');
    }, 350);
    setTimeout(function () {
      applyViewport();
      probe('focusin+900');
    }, 900);
  });
  document.addEventListener('focusout', function () {
    probe('focusout');
    setTimeout(function () {
      applyViewport();
      probe('focusout+350');
    }, 350);
    setTimeout(stopPolling, 1200);
  });
})();
