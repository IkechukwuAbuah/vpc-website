/* Site measurement: a few named events, script errors, and (once switched on) Vercel Web Analytics and
 * Speed Insights. Nothing personal is ever sent: no names, numbers or message text, only which action
 * happened and where. Off until the two script paths below are filled in (Vercel project > Analytics /
 * Speed Insights > Enable shows them) and the page runs on vpc.com.ng. Until then events wait in window.vaq.
 *
 *   window.vphTrack('Quote sent', { via: 'whatsapp' })   // from any page script
 */
(() => {
  const ANALYTICS_SRC = '';      // e.g. '/<path from Vercel>/script.js'
  const SPEED_SRC = '';          // e.g. '/<path from Vercel>/script.js'
  const live = /(^|\.)vpc\.com\.ng$/.test(location.hostname);

  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
  window.si = window.si || function () { (window.siq = window.siq || []).push(arguments); };
  const load = (src) => { const s = document.createElement('script'); s.defer = true; s.src = src; document.head.appendChild(s); };
  if (live && ANALYTICS_SRC) load(ANALYTICS_SRC);
  if (live && SPEED_SRC) load(SPEED_SRC);

  const page = location.pathname.replace(/^\/|\.html$/g, '') || 'index';
  const track = (name, data = {}) => { try { window.va('event', { name, data: { page, ...data } }); } catch (e) { /* never break the page */ } };
  window.vphTrack = track;

  // Script errors, at most 5 per visit, trimmed (no stack, no user data).
  let errors = 0;
  addEventListener('error', (e) => {
    if (errors++ >= 5 || !e.message) return;
    track('Script error', { message: String(e.message).slice(0, 120), file: String(e.filename || '').split('/').pop().slice(0, 60), line: e.lineno || 0 });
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
    const v = e.target; if (played.has(v)) return; played.add(v);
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
