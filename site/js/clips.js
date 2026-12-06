/* Scene clips: the still (poster) shows first; the clip loads only when it can play and is worth the bytes.
 *
 *   <video data-clip data-src="media/road/road-laptop-v1.h264.mp4" data-av1="media/road/road-laptop-v1.av1.mp4"
 *          data-poster="media/road/road-laptop-v1.webp" muted loop playsinline preload="none" width="960" height="802"></video>
 *
 * The still (data-poster) loads when the cut is shown by the layout and within a screen and a half of view,
 * for every visitor. Preload the hero's still in <head> with a media query so it arrives with the page.
 * A clip loads when it comes near the screen (a cut hidden by the layout never does), AV1 where the browser
 * plays it, else H.264. Off screen it pauses. Nothing loads for reduced motion, Save-Data or a 2G link:
 * those visitors keep the still. Pages whose clips drive a status panel run their own loop and use
 * window.vphClips for the same decisions.
 */
(() => {
  const conn = navigator.connection || {};
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const quiet = () => motion.matches
    || !!conn.saveData || /(^|-)2g$/.test(conn.effectiveType || '');
  // AV1 only where the device decodes it smoothly in hardware; a phone that can only decode it in software
  // (many mid-range Androids) gets H.264, which it plays without stutter. Until the answer is in: H.264.
  let av1 = false;
  if (navigator.mediaCapabilities) {
    navigator.mediaCapabilities.decodingInfo({ type: 'file', video: { contentType: 'video/mp4; codecs="av01.0.05M.10"',
      width: 1280, height: 800, bitrate: 1000000, framerate: 25 } })
      .then((r) => { av1 = r.supported && r.smooth && r.powerEfficient; }).catch(() => {});
  }
  const pick = (v) => (av1 && v.dataset.av1) || v.dataset.src;
  const onPreferenceChange = (listener) => {
    motion.addEventListener('change', listener);
    conn.addEventListener?.('change', listener);
  };
  window.vphClips = { quiet, pick, onPreferenceChange };

  const stills = new IntersectionObserver((entries) => {
    for (const { target: v, isIntersecting } of entries) {
      if (isIntersecting) { v.poster = v.dataset.poster; stills.unobserve(v); }
    }
  }, { rootMargin: '50% 0px' });
  const watchStills = () => document.querySelectorAll('video[data-poster]').forEach((v) => stills.observe(v));
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', watchStills, { once: true }); else watchStills();
  const seen = new IntersectionObserver((entries) => {
    if (quiet()) return;
    for (const { target: v, isIntersecting } of entries) {
      if (isIntersecting) {
        if (!v.getAttribute('src')) { v.src = pick(v); v.load(); }
        v.play().catch(() => {});
      } else if (v.getAttribute('src')) {
        v.pause();
      }
    }
  }, { rootMargin: '150px 0px' });
  const start = () => {
    const clips = document.querySelectorAll('video[data-clip]');
    const sync = () => {
      if (!quiet()) {
        clips.forEach((v) => seen.observe(v));
        return;
      }
      seen.disconnect();
      clips.forEach((v) => {
        if (!v.hasAttribute('src')) return;
        v.pause();
        v.removeAttribute('src');
        v.load();
      });
    };
    onPreferenceChange(sync);
    sync();
  };
  if (document.readyState === 'complete') start(); else addEventListener('load', start, { once: true });
})();
