// Controles táctiles estilo juego móvil: joystick izquierdo para nadar,
// joystick derecho para mover la mirada y botones de acción a los costados.

export const TOUCH = matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && matchMedia('(hover: none)').matches);
if (TOUCH) document.body.classList.add('touch'); // antes de cargar, para que la portada ya muestre la ayuda táctil

// estado analógico de cada joystick: x = derecha, y = abajo, en [-1, 1]
export const stick = { x: 0, y: 0, mag: 0, active: false };    // nado
export const camStick = { x: 0, y: 0, mag: 0, active: false }; // mirada

const R = 56; // radio de recorrido de los joysticks (px)

// joystick que aparece donde se apoya el pulgar y vuelve a su sitio al soltar
function makeStick(base, state, sprintAt) {
  const knob = base.querySelector('i');
  let id = null, sx = 0, sy = 0;
  return {
    get id() { return id; },
    start(e) {
      id = e.pointerId; sx = e.clientX; sy = e.clientY;
      base.style.left = `${sx}px`; base.style.top = `${sy}px`; base.classList.add('on');
      state.active = true;
    },
    move(e) {
      let dx = e.clientX - sx, dy = e.clientY - sy;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx *= R / d; dy *= R / d; }
      state.x = dx / R; state.y = dy / R; state.mag = Math.min(1, d / R);
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      if (sprintAt) base.classList.toggle('sprint', state.mag > sprintAt);
    },
    rest() {
      id = null; state.x = state.y = state.mag = 0; state.active = false;
      base.classList.remove('on', 'sprint'); base.style.left = base.style.top = '';
      knob.style.transform = '';
    },
  };
}

export function initTouch({ keys, action, onTap }) {
  document.body.classList.add('touch');
  const root = document.getElementById('touch');
  const move = makeStick(root.querySelector('.stick.move'), stick, 0.92);
  const cam = makeStick(root.querySelector('.stick.cam'), camStick, 0);

  root.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    if (onTap && onTap()) return; // p. ej. saltar la entrada al agua
    if (!document.body.classList.contains('diving')) return;
    const s = e.clientX < innerWidth * 0.5 ? move : cam;
    if (s.id !== null) return;
    s.start(e);
    try { root.setPointerCapture(e.pointerId); } catch { /* algunos navegadores no capturan */ }
  }, { passive: false });

  root.addEventListener('pointermove', (e) => {
    if (e.pointerId === move.id) move.move(e);
    else if (e.pointerId === cam.id) cam.move(e);
  });

  const end = (e) => {
    if (e.pointerId === move.id) move.rest();
    if (e.pointerId === cam.id) cam.rest();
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

  return { reset() { move.rest(); cam.rest(); keys.clear(); } };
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
