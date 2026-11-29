(function () {
  let layer = null;
  let shade = null;
  let probe = null;
  let video = null;
  let videoTimer = 0;

  function ensure() {
    if (layer) return;
    layer = document.createElement('div');
    layer.className = 'app-bg';
    shade = document.createElement('div');
    shade.className = 'app-bg-shade';
    document.body.append(layer, shade);
  }

  function blurOf(cfg) {
    return `blur(${Math.max(0, Math.min(30, Number(cfg.blur) || 0))}px)`;
  }

  function dimOf(cfg) {
    const dim = Math.max(0, Math.min(0.9, (Number(cfg.dim) || 0) / 100));
    shade.style.background = `rgba(4, 8, 14, ${dim})`;
    shade.style.opacity = '1';
  }

  function stopVideo() {
    if (videoTimer) {
      clearTimeout(videoTimer);
      videoTimer = 0;
    }
    if (!video) return;
    try {
      video.pause();
    } catch {}
    if (video.parentNode) video.parentNode.removeChild(video);
    video = null;
  }

  function clear() {
    if (!layer) return;
    stopVideo();
    layer.innerHTML = '';
    layer.style.backgroundImage = 'none';
    layer.style.filter = 'none';
    layer.style.opacity = '0';
    shade.style.opacity = '0';
    document.documentElement.classList.remove('has-bg');
  }

  function showImage(url, cfg) {
    stopVideo();
    layer.innerHTML = '';
    layer.style.backgroundImage = `url("${url}")`;
    layer.style.backgroundSize = cfg.fit === 'contain' ? 'contain' : cfg.fit === 'stretch' ? '100% 100%' : 'cover';
    layer.style.filter = blurOf(cfg);
    layer.style.opacity = '1';
    dimOf(cfg);
    document.documentElement.classList.add('has-bg');
  }

  function showVideo(url, cfg) {
    stopVideo();
    layer.innerHTML = '';
    layer.style.backgroundImage = 'none';
    layer.style.filter = blurOf(cfg);
    layer.style.opacity = '0';

    video = document.createElement('video');
    video.src = url;
    video.loop = true;
    video.muted = true;
    video.autoplay = true;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.style.width = '100%';
    video.style.height = '100%';
    video.style.display = 'block';
    video.style.objectFit = cfg.fit === 'contain' ? 'contain' : cfg.fit === 'stretch' ? 'fill' : 'cover';
    layer.append(video);

    // фон включаем только когда видео реально готово к показу
    const ready = () => {
      if (videoTimer) {
        clearTimeout(videoTimer);
        videoTimer = 0;
      }
      layer.style.opacity = '1';
      dimOf(cfg);
      document.documentElement.classList.add('has-bg');
    };
    const fail = () => clear();

    video.addEventListener('loadeddata', ready, { once: true });
    video.addEventListener('error', fail, { once: true });
    videoTimer = setTimeout(fail, 3500);

    const play = video.play();
    if (play && play.catch) play.catch(() => {});
  }

  function apply(bg) {
    const cfg = bg || {};
    ensure();

    const videoUrl = typeof cfg.video === 'string' ? cfg.video : '';
    const imageUrl = typeof cfg.image === 'string' ? cfg.image : '';
    const usable = (value) => /^(file:|data:|https?:|blob:)/.test(value);

    if (!cfg.on) {
      clear();
      return;
    }

    if (usable(videoUrl)) {
      showVideo(videoUrl, cfg);
      return;
    }

    if (!usable(imageUrl)) {
      clear();
      return;
    }

    if (probe) {
      probe.onload = null;
      probe.onerror = null;
    }
    probe = new Image();
    probe.onload = () => {
      if (probe.naturalWidth > 1 && probe.naturalHeight > 1) showImage(imageUrl, cfg);
      else clear();
    };
    probe.onerror = () => clear();
    probe.src = imageUrl;
  }

  window.AppBg = { apply, clear };
})();
