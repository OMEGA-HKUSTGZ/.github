// Shared OMEGA project-page behaviour: reduced-motion handling for the lead video, the lab
// menu on narrow screens, the colour scheme chosen on the lab site, the BibTeX copy button and
// a full-screen viewer for figures. This file comes from the project-page template in
// OMEGA-HKUSTGZ/.github and is the same in every page repository; page-specific scripts go in
// their own file. assets/js/omega-head.js, loaded in <head>, sets data-js and data-theme
// before the first paint.
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// A lead video may autoplay muted; respect reduced-motion preferences.
document.querySelectorAll('video[autoplay]').forEach((video) => {
  if (!reducedMotion) return;
  video.removeAttribute('autoplay');
  video.pause();
});

// A scrollable table is reachable from the keyboard only if it can take focus.
document.querySelectorAll('.table-wrap').forEach((wrap) => {
  if (wrap.scrollWidth <= wrap.clientWidth) return;
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  const caption = wrap.previousElementSibling;
  if (caption?.classList.contains('table-caption')) wrap.setAttribute('aria-label', caption.textContent.trim());
});

// A light or dark choice made on the lab site in another tab applies here as well.
window.addEventListener('storage', (event) => {
  if (event.key !== 'omega-theme') return;
  const root = document.documentElement;
  if (event.newValue === 'light' || event.newValue === 'dark') root.dataset.theme = event.newValue;
  else delete root.dataset.theme;
});

// The lab's links below 760px: the same menu button as the lab site's header. Without
// scripting the button stays hidden and the links wrap under the wordmark instead.
(() => {
  const toggle = document.querySelector('.menu-toggle');
  const nav = document.getElementById(toggle?.getAttribute('aria-controls') ?? '');
  if (!toggle || !nav) return;
  const set = (open) => {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    nav.classList.toggle('is-open', open);
  };
  toggle.addEventListener('click', () => set(toggle.getAttribute('aria-expanded') !== 'true'));
  nav.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => set(false)));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      set(false);
      toggle.focus();
    }
  });
  const closeOutside = (e) => {
    if (!nav.classList.contains('is-open')) return;
    if (!nav.contains(e.target) && !toggle.contains(e.target)) set(false);
  };
  document.addEventListener('click', closeOutside);
  document.addEventListener('focusin', closeOutside);
  window.matchMedia('(max-width: 760px)').addEventListener('change', () => set(false));
})();

// Copy BibTeX.
document.querySelectorAll('[data-copy]').forEach((button) => {
  button.addEventListener('click', async () => {
    const text = document.querySelector(button.dataset.copy).textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Select and copy';
    }
    setTimeout(() => (button.textContent = 'Copy'), 1800);
  });
});


// ========================================
// Image lightbox
//
// Figures need to remain readable on narrow screens without forcing horizontal
// page scroll. The inline images stay scaled to their frames; tapping one opens
// a fixed full-screen viewer with wheel, button, double-tap, drag, and pinch
// zoom. Add data-no-zoom to a figure to leave its image alone.
// ========================================
function initImageLightbox() {
    const images = Array.from(document.querySelectorAll(
        'figure.media-frame:not([data-no-zoom]) img'
    ));
    if (!images.length) return;

    const lightbox = document.createElement('div');
    lightbox.className = 'image-lightbox';
    lightbox.hidden = true;
    lightbox.setAttribute('role', 'dialog');
    lightbox.setAttribute('aria-modal', 'true');
    lightbox.setAttribute('aria-label', 'Image viewer');
    lightbox.innerHTML = `
        <div class="image-lightbox-viewport" data-lightbox-close>
            <img class="image-lightbox-img" alt="">
        </div>
        <button type="button" class="image-lightbox-close" aria-label="Close image viewer">&times;</button>
        <div class="image-lightbox-toolbar" aria-label="Image zoom controls">
            <button type="button" class="image-lightbox-control" data-zoom="out" aria-label="Zoom out">−</button>
            <button type="button" class="image-lightbox-control" data-zoom="reset" aria-label="Reset zoom">1×</button>
            <button type="button" class="image-lightbox-control" data-zoom="in" aria-label="Zoom in">+</button>
        </div>
    `;
    document.body.appendChild(lightbox);

    const viewport = lightbox.querySelector('.image-lightbox-viewport');
    const lightboxImg = lightbox.querySelector('.image-lightbox-img');
    const closeBtn = lightbox.querySelector('.image-lightbox-close');
    const controls = lightbox.querySelectorAll('.image-lightbox-control');
    const maxScale = 8;
    let scale = 1;
    let panX = 0;
    let panY = 0;
    let activePointers = new Map();
    let dragLast = null;
    let pinchStart = null;
    let opener = null;
    let inerted = [];
    let enteredFullscreen = false;
    let moved = false;

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const pointerList = () => Array.from(activePointers.values());
    const pointerDistance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const pointerCenter = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

    const setScale = (nextScale) => {
        scale = clamp(nextScale, 1, maxScale);
        if (scale === 1) {
            panX = 0;
            panY = 0;
        }
        applyTransform();
    };

    const applyTransform = () => {
        lightboxImg.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${scale})`;
        lightboxImg.classList.toggle('is-zoomed', scale > 1);
    };

    const resetView = () => {
        scale = 1;
        panX = 0;
        panY = 0;
        moved = false;
        activePointers.clear();
        dragLast = null;
        pinchStart = null;
        lightboxImg.classList.remove('is-dragging');
        applyTransform();
    };

    const zoomBy = (factor) => {
        setScale(scale * factor);
    };

    const isOpen = () => !lightbox.hidden;
    // The dialog is modal: the rest of the page is inert while it is open, and Tab cycles
    // through the dialog's own buttons.
    const focusables = () => [closeBtn, ...controls];

    const openLightbox = (sourceImg) => {
        if (isOpen()) return;
        // Focus returns to the figure that opened the viewer, however it was opened.
        opener = sourceImg;
        resetView();
        lightboxImg.src = sourceImg.currentSrc || sourceImg.src;
        lightboxImg.alt = sourceImg.alt || 'Expanded image';
        lightbox.hidden = false;
        inerted = Array.from(document.body.children).filter((el) => el !== lightbox && !el.inert);
        inerted.forEach((el) => {
            el.inert = true;
        });
        document.addEventListener('keydown', onKeydown);
        requestAnimationFrame(() => {
            lightbox.classList.add('open');
            document.body.classList.add('lightbox-open');
            closeBtn.focus({ preventScroll: true });
            if (typeof lightbox.requestFullscreen === 'function' && matchMedia('(max-width: 800px), (pointer: coarse)').matches) {
                lightbox.requestFullscreen().then(() => {
                    enteredFullscreen = true;
                }, () => {});
            }
        });
    };

    const closeLightbox = () => {
        if (!isOpen()) return;
        document.removeEventListener('keydown', onKeydown);
        lightbox.classList.remove('open');
        document.body.classList.remove('lightbox-open');
        resetView();
        enteredFullscreen = false;
        lightbox.hidden = true;
        lightboxImg.removeAttribute('src');
        inerted.forEach((el) => {
            el.inert = false;
        });
        inerted = [];
        const back = opener;
        opener = null;
        const refocus = () => {
            if (!isOpen() && back?.isConnected) back.focus({ preventScroll: true });
        };
        refocus();
        // Leaving full screen moves focus again once it settles, so focus the figure after it.
        if (document.fullscreenElement === lightbox && typeof document.exitFullscreen === 'function') {
            document.exitFullscreen().then(refocus, refocus);
        } else {
            requestAnimationFrame(refocus);
        }
    };

    // Keys work wherever focus is while the viewer is open (also after a click on the image).
    function onKeydown(e) {
        if (e.key === 'Escape') {
            e.preventDefault();
            closeLightbox();
        } else if (e.key === 'Tab') {
            const items = focusables();
            const index = items.indexOf(document.activeElement);
            const next = e.shiftKey
                ? (index <= 0 ? items.length - 1 : index - 1)
                : (index === -1 || index === items.length - 1 ? 0 : index + 1);
            e.preventDefault();
            items[next].focus();
        } else if (e.key === '+' || e.key === '=') zoomBy(1.35);
        else if (e.key === '-') zoomBy(1 / 1.35);
        else if (e.key === '0') resetView();
    }

    // Leaving full screen (Escape, or the back gesture on a phone) closes the viewer too.
    document.addEventListener('fullscreenchange', () => {
        if (enteredFullscreen && document.fullscreenElement !== lightbox) closeLightbox();
    });

    images.forEach((img) => {
        img.classList.add('zoomable-image');
        img.tabIndex = 0;
        img.setAttribute('role', 'button');
        img.setAttribute('aria-label', 'Open image full screen');
        img.addEventListener('click', () => openLightbox(img));
        img.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            openLightbox(img);
        });
    });

    closeBtn.addEventListener('click', closeLightbox);
    viewport.addEventListener('click', (e) => {
        if (!moved && e.target === viewport) closeLightbox();
    });
    lightboxImg.addEventListener('click', (e) => {
        e.stopPropagation();
    });
    controls.forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const action = btn.dataset.zoom;
            if (action === 'in') zoomBy(1.35);
            if (action === 'out') zoomBy(1 / 1.35);
            if (action === 'reset') resetView();
        });
    });

    lightboxImg.addEventListener('wheel', (e) => {
        e.preventDefault();
        zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });

    lightboxImg.addEventListener('dblclick', (e) => {
        e.preventDefault();
        setScale(scale > 1 ? 1 : 2.5);
    });

    lightboxImg.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        moved = false;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        lightboxImg.setPointerCapture?.(e.pointerId);
        if (activePointers.size === 1) {
            dragLast = { x: e.clientX, y: e.clientY };
            lightboxImg.classList.toggle('is-dragging', scale > 1);
        } else if (activePointers.size === 2) {
            const [a, b] = pointerList();
            pinchStart = {
                distance: pointerDistance(a, b) || 1,
                center: pointerCenter(a, b),
                scale,
                panX,
                panY
            };
        }
    });

    lightboxImg.addEventListener('pointermove', (e) => {
        if (!activePointers.has(e.pointerId)) return;
        const previous = activePointers.get(e.pointerId);
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (Math.abs(e.clientX - previous.x) > 2 || Math.abs(e.clientY - previous.y) > 2) {
            moved = true;
        }

        if (activePointers.size >= 2 && pinchStart) {
            const [a, b] = pointerList();
            const currentDistance = pointerDistance(a, b) || pinchStart.distance;
            const currentCenter = pointerCenter(a, b);
            scale = clamp(pinchStart.scale * currentDistance / pinchStart.distance, 1, maxScale);
            panX = scale === 1 ? 0 : pinchStart.panX + currentCenter.x - pinchStart.center.x;
            panY = scale === 1 ? 0 : pinchStart.panY + currentCenter.y - pinchStart.center.y;
            applyTransform();
            return;
        }

        if (scale > 1 && dragLast) {
            panX += e.clientX - dragLast.x;
            panY += e.clientY - dragLast.y;
            dragLast = { x: e.clientX, y: e.clientY };
            applyTransform();
        }
    });

    const endPointer = (e) => {
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) pinchStart = null;
        if (activePointers.size === 1) {
            const [remaining] = pointerList();
            dragLast = remaining;
        } else {
            dragLast = null;
            lightboxImg.classList.remove('is-dragging');
        }
    };

    lightboxImg.addEventListener('pointerup', endPointer);
    lightboxImg.addEventListener('pointercancel', endPointer);
}

initImageLightbox();
