/* Scene loader: still first, clip only when it can play and is worth the bytes.
 *
 * Markup (one per scene, written by tools/assets/snippet.py):
 *   <figure class="scene" data-scene="road" data-v="1" data-loop>
 *     <picture>
 *       <source media="(max-width: 699px)" type="image/avif" srcset="/media/road/road-phone-v1.avif">
 *       <source media="(max-width: 699px)" type="image/webp" srcset="/media/road/road-phone-v1.webp">
 *       <source media="(max-width: 699px)" srcset="/media/road/road-phone-v1.jpg">
 *       <source type="image/avif" srcset="/media/road/road-laptop-v1.avif">
 *       <source type="image/webp" srcset="/media/road/road-laptop-v1.webp">
 *       <img src="/media/road/road-laptop-v1.jpg" width="960" height="802" alt="..." decoding="async">
 *     </picture>
 *   </figure>
 *
 * The still is the finished state, so a visitor who never gets the clip loses nothing.
 * The clip is added only when: the scene is near the viewport, the visitor has not asked for
 * reduced motion, Save-Data is off, and the link is not 2G/slow-3G. It picks the phone or laptop
 * cut once, AV1 where the browser plays it, else H.264, and fades in over the still when it can
 * play through. Off screen it pauses; it never preloads.
 */
(() => {
  const css = document.createElement('style');
  css.textContent = 'figure.scene{position:relative;margin:0}figure.scene img{display:block;width:100%;height:auto}'
    + '.scene-clip{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .4s}'
    + '.is-playing .scene-clip{opacity:1}';
  document.head.append(css);

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const conn = navigator.connection || {};
  const slow = conn.saveData || /(^|-)2g$/.test(conn.effectiveType || '');
  if (reduce.matches || slow) return;

  const phone = matchMedia('(max-width: 699px)').matches;
  const probe = document.createElement('video');
  const av1 = probe.canPlayType('video/mp4; codecs="av01.0.05M.08"') === 'probably';

  const start = (fig) => {
    const { scene, v } = fig.dataset;
    const cut = phone && fig.dataset.phone !== 'none' ? 'phone' : 'laptop';
    const base = `/media/${scene}/${scene}-${cut}-v${v}`;
    const img = fig.querySelector('img');
    const vid = document.createElement('video');
    Object.assign(vid, { muted: true, playsInline: true, loop: 'loop' in fig.dataset, preload: 'none' });
    vid.setAttribute('aria-hidden', 'true');
    vid.className = 'scene-clip';
    vid.width = img.width;
    vid.height = img.height;
    if (av1 && fig.dataset.av1 !== 'none') vid.innerHTML = `<source src="${base}.av1.mp4" type='video/mp4; codecs="av01.0.05M.08"'>`;
    vid.innerHTML += `<source src="${base}.h264.mp4" type="video/mp4">`;
    vid.addEventListener('canplaythrough', () => fig.classList.add('is-playing'), { once: true });
    vid.addEventListener('ended', () => fig.dispatchEvent(new CustomEvent('scene:end')));
    fig.append(vid);
    vid.load();
    return vid;
  };

  const clips = new Map();
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const fig = e.target;
      let vid = clips.get(fig);
      if (e.isIntersecting) {
        if (!vid) clips.set(fig, (vid = start(fig)));
        vid.play().catch(() => {});
      } else if (vid) {
        vid.pause();
      }
    }
  }, { rootMargin: '200px 0px' });

  for (const fig of document.querySelectorAll('figure.scene[data-scene]')) seen.observe(fig);
  reduce.addEventListener('change', () => { for (const v of clips.values()) { v.pause(); v.remove(); } seen.disconnect(); });
})();
