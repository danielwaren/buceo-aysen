// Vista en primer plano del organismo observado: un segundo renderer en la ficha,
// con el modelo girando y luz de estroboscopio (colores reales, como en una foto científica).
import * as THREE from 'three';
import { U } from './shared.js';

export function createSpecimenViewer(canvas, sources) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 2, 0.05, 50);
  scene.add(new THREE.HemisphereLight(0xcff3ee, 0x1a2a2c, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(1.5, 2.5, 2); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9fe8ff, 1.6); rim.position.set(-2, 1, -2); scene.add(rim);

  // Se ubica a poca profundidad para que la absorción del agua no apague los colores
  const BASE_Y = -1.2;
  const pivot = new THREE.Group(); pivot.position.y = BASE_Y; scene.add(pivot);
  let current = null, active = false, spin = 0, sizeKey = '';

  const ownMat = (mat, sway) => {
    if (sway === undefined) return mat;
    const m = mat.clone();
    for (const k of Object.keys(U)) m.uniforms[k] = U[k]; // conserva el tiempo y la luz compartidos
    m.uniforms.uSway.value = sway;
    return m;
  };

  function build(species) {
    const src = sources(species);
    if (!src) return null;
    let obj;
    if (src.obj) obj = src.obj;
    else {
      const m = new THREE.InstancedMesh(src.geo, ownMat(src.mat, src.sway), 1);
      m.setMatrixAt(0, new THREE.Matrix4());
      m.frustumCulled = false;
      obj = m;
    }
    // normaliza tamaño y centra
    const box = new THREE.Box3();
    if (obj.isInstancedMesh) { obj.geometry.computeBoundingBox(); box.copy(obj.geometry.boundingBox); }
    else box.setFromObject(obj);
    const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
    const s = 1.6 / Math.max(size.x, size.y, size.z);
    const holder = new THREE.Group();
    obj.scale.multiplyScalar(s);
    obj.position.sub(center.multiplyScalar(s));
    holder.add(obj);
    // las algas y la centolla se ven mejor desde un poco más arriba
    holder.userData.tilt = src.kind === 'fish' ? 0.05 : 0.35;
    holder.userData.tick = src.tick;
    return holder;
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const k = `${w}x${h}`;
    if (k === sizeKey || !w || !h) return;
    sizeKey = k; renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }

  return {
    show(species) {
      if (current) pivot.remove(current);
      current = build(species);
      if (current) pivot.add(current);
      active = !!current; spin = -0.6;
      canvas.parentElement.classList.toggle('hidden', !active);
    },
    hide() { active = false; },
    render(dt) {
      if (!active || !current) return;
      resize();
      spin += dt * 0.45;
      current.userData.tick?.(dt);
      pivot.rotation.y = spin;
      pivot.position.y = BASE_Y + Math.sin(spin * 2.2) * 0.03;
      const tilt = current.userData.tilt;
      camera.position.set(0, BASE_Y + 0.15 + tilt, 2.45);
      camera.lookAt(0, BASE_Y, 0);
      // la luz y la cámara compartidas de los shaders apuntan al primer plano mientras se dibuja
      const save = [U.uCamPos.value.clone(), U.uTorchPos.value.clone(), U.uTorchDir.value.clone(), U.uTorchOn.value];
      U.uCamPos.value.copy(camera.position);
      U.uTorchPos.value.copy(camera.position).add(new THREE.Vector3(0.6, 0.8, 0));
      U.uTorchDir.value.set(0, BASE_Y, 0).sub(U.uTorchPos.value).normalize();
      U.uTorchOn.value = 1;
      renderer.render(scene, camera);
      U.uCamPos.value.copy(save[0]); U.uTorchPos.value.copy(save[1]); U.uTorchDir.value.copy(save[2]); U.uTorchOn.value = save[3];
    },
  };
}
