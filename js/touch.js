// Controles táctiles estilo juego móvil: joystick a la izquierda para nadar,
// deslizar a la derecha para mirar y botones de acción como en un mando.

export const TOUCH = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && matchMedia('(hover: none)').matches);
if (TOUCH) document.body.classList.add('touch'); // antes de cargar, para que la portada ya muestre la ayuda táctil

// estado analógico del joystick: x = derecha, y = abajo (atrás), en [-1, 1]
export const stick = { x: 0, y: 0, mag: 0, active: false };

const R = 56; // radio de recorrido del joystick (px)

export function initTouch({ keys, look, action, onTap }) {
  document.body.classList.add('touch');
  const root = document.getElementById('touch');
  const base = root.querySelector('.stick'), knob = base.querySelector('i');
  let stickId = null, lookId = null, sx = 0, sy = 0, lx = 0, ly = 0;

  const restStick = () => {
    stickId = null; stick.x = stick.y = stick.mag = 0; stick.active = false;
    base.classList.remove('on', 'sprint'); base.style.left = base.style.top = '';
    knob.style.transform = '';
  };

  root.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    if (onTap && onTap()) return; // p. ej. saltar la entrada al agua
    if (!document.body.classList.contains('diving')) return;
    if (e.clientX < innerWidth * 0.45 && stickId === null) {
      stickId = e.pointerId; sx = e.clientX; sy = e.clientY;
      base.style.left = `${sx}px`; base.style.top = `${sy}px`; base.classList.add('on');
      stick.active = true;
    } else if (lookId === null) {
      lookId = e.pointerId; lx = e.clientX; ly = e.clientY;
    } else return;
    try { root.setPointerCapture(e.pointerId); } catch { /* algunos navegadores no capturan */ }
  }, { passive: false });

  root.addEventListener('pointermove', (e) => {
    if (e.pointerId === stickId) {
      let dx = e.clientX - sx, dy = e.clientY - sy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      stick.x = dx / R; stick.y = dy / R; stick.mag = Math.min(1, d / R);
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      base.classList.toggle('sprint', stick.mag > 0.92);
    } else if (e.pointerId === lookId) {
      // media pantalla de recorrido ≈ 100° de giro, independiente del tamaño del teléfono
      const k = 3.6 / innerWidth / 0.0022;
      look((e.clientX - lx) * k, (e.clientY - ly) * k * 0.8);
      lx = e.clientX; ly = e.clientY;
    }
  });

  const end = (e) => {
    if (e.pointerId === stickId) restStick();
    if (e.pointerId === lookId) lookId = null;
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
  root.addEventListener('lostpointercapture', end);

  // botones: los de mantener (subir/bajar) se comportan como teclas apretadas
  for (const b of root.querySelectorAll('button[data-key]')) {
    const code = b.dataset.key;
    if (b.hasAttribute('data-hold')) {
      const up = () => { keys.delete(code); b.classList.remove('down'); };
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); keys.add(code); b.classList.add('down'); try { b.setPointerCapture(e.pointerId); } catch { /* */ } });
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    } else {
      // el brillo dura un instante: si el botón abre un panel encima, no llega el pointerup
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.classList.add('down'); setTimeout(() => b.classList.remove('down'), 160); action(code); });
    }
  }

  return { reset() { restStick(); lookId = null; keys.clear(); } };
}

// pantalla completa y orientación horizontal (Android/Chrome; en iPhone se pide girar el teléfono)
export function goLandscape() {
  const el = document.documentElement;
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  try {
    const p = req?.call(el, { navigationUI: 'hide' });
    Promise.resolve(p).then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  } catch { /* sin pantalla completa */ }
}
