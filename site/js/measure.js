/* Site measurement loads Vercel Web Analytics and Speed Insights on vpc.com.ng.
 * Events carry at most two properties. Locally and on previews they stay in window.vaq.
 *
 *   window.vphTrack('Quote sent', { via: 'whatsapp' })   // from any page script
 */
(() => {
  const live = /(^|\.)vpc\.com\.ng$/.test(location.hostname);

  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
  window.si = window.si || function () { (window.siq = window.siq || []).push(arguments); };

  if (live) {
    // The tracking page accepts shipment references in its URL.
    const redactUrl = (event) => ({ ...event, url: event.url.split(/[?#]/, 1)[0] });
    window.va('beforeSend', redactUrl);
    window.si('beforeSend', redactUrl);

    for (const src of ['/_vercel/insights/script.js', '/_vercel/speed-insights/script.js']) {
      const script = document.createElement('script');
      script.defer = true;
      script.referrerPolicy = 'strict-origin';
      script.src = src;
      document.head.appendChild(script);
    }
  }

  const track = (name, data = {}) => { try { window.va('event', { name, data }); } catch (e) { /* never break the page */ } };
  window.vphTrack = track;

  // Count up to five script errors per visit without collecting diagnostic text.
  let errors = 0;
  addEventListener('error', (e) => {
    if (!e.message || errors >= 5) return;
    errors++;
    track('Script error');
  });

  // Contact taps: WhatsApp, phone, email links anywhere on the page.
  // On window, in the capture phase: runs before page handlers that stop the event.
  addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a) {
      const h = a.getAttribute('href');
      const via = /^tel:/.test(h) ? 'phone' : /^mailto:/.test(h) ? 'email' : /wa\.me\//.test(h) ? 'whatsapp' : '';
      if (via) track('Contact tap', { via, where: a.closest('footer') ? 'footer' : a.closest('header') ? 'header' : 'page' });
    }
    const q = e.target.closest && e.target.closest('[data-msend],[data-mshare]');
    if (q) track('Quote send tapped', { via: q.dataset.mshare === 'em' ? 'email' : 'whatsapp' });
  }, true);

  // Forms: track box searches and the WhatsApp request forms (early access, carriers, contact).
  addEventListener('submit', (e) => {
    const f = e.target;
    if (f.id === 'tf' || f.classList.contains('job')) track('Track searched');
    else if (f.dataset.wa) track('Request started', { form: f.dataset.wa.slice(0, 60) });
  }, true);

  // Clips: which codec plays, and how many visitors keep the still (reduced motion, Save-Data, 2G).
  const played = new WeakSet();
  document.addEventListener('playing', (e) => {
    const v = e.target; if (!v.matches?.('video[data-src]') || played.has(v)) return; played.add(v);
    const src = v.currentSrc || '';
    track('Clip played', { scene: (src.match(/media\/([^/]+)\//) || [])[1] || '', codec: /\.av1\./.test(src) ? 'av1' : 'h264' });
  }, true);

  addEventListener('DOMContentLoaded', () => {
    // WhatsApp hand-offs: every page sends requests through window.vxWA.
    if (typeof window.vxWA === 'function') {
      const send = window.vxWA;
      window.vxWA = (text) => { track('WhatsApp hand-off'); return send(text); };
    }
    if (document.querySelector('video[data-src]') && window.vphClips && window.vphClips.quiet()) {
      const c = navigator.connection || {};
      const why = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced-motion' : c.saveData ? 'save-data' : 'slow-network';
      track('Clips off', { why });
    }
  }, { once: true });
})();
