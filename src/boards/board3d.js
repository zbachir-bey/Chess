import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { reconcile, parseFen } from './reconcile.js';

const sqPos = (sq) => new THREE.Vector3(sq.charCodeAt(0) - 97 - 3.5, 0, 3.5 - (Number(sq[1]) - 1));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const Y = new THREE.Vector3(0, 1, 0);

const MAT = {
  w: new THREE.MeshStandardMaterial({ color: 0xf3eee2, roughness: 0.42, metalness: 0.04 }),
  b: new THREE.MeshStandardMaterial({ color: 0x2c2c35, roughness: 0.36, metalness: 0.2 }),
};

const geoCache = {};
const G = (key, fn) => (geoCache[key] ??= fn());
const lathe = (pts) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 40);
function mesh(geo, mat) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function knightGeometry() {
  const s = new THREE.Shape();
  const pts = [
    [-0.22, 0],
    [0.24, 0],
    [0.22, 0.28],
    [0.1, 0.52],
    [0.14, 0.72],
    [0.04, 0.88],
    [-0.06, 0.74],
    [-0.3, 0.52],
    [-0.34, 0.42],
    [-0.2, 0.34],
    [-0.1, 0.4],
    [-0.18, 0.22],
  ];
  s.moveTo(...pts[0]);
  pts.slice(1).forEach((p) => s.lineTo(...p));
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.26,
    bevelEnabled: true,
    bevelSize: 0.03,
    bevelThickness: 0.03,
    bevelSegments: 3,
  });
  geo.translate(0, 0.2, -0.13);
  return geo;
}

function moonGeometry() {
  const s = new THREE.Shape();
  const [cx, cy, r] = [0, 0.2, 0.2]; // disque
  const [ix, iy, ir] = [0.08, 0.257, 0.156]; // creux, vers le haut à droite
  const d = Math.hypot(ix - cx, iy - cy);
  const dir = Math.atan2(iy - cy, ix - cx);
  const a = Math.acos((r * r + d * d - ir * ir) / (2 * r * d));
  const b = Math.acos((ir * ir + d * d - r * r) / (2 * ir * d));
  s.absarc(cx, cy, r, dir + a, dir - a + Math.PI * 2, false);
  s.absarc(ix, iy, ir, dir + Math.PI + b, dir + Math.PI - b, true);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 3, curveSegments: 24 });
  geo.translate(0, 0, -0.03);
  return geo;
}

// Pièces "maquette" : formes simples et propres, assemblées à partir de volumes de révolution.
export function buildPiece(type, color) {
  const mat = MAT[color];
  const g = new THREE.Group();
  switch (type) {
    case 'p': {
      g.add(mesh(G('p', () => lathe([[0, 0], [0.33, 0], [0.35, 0.05], [0.31, 0.1], [0.22, 0.17], [0.14, 0.28], [0.12, 0.4], [0.2, 0.45], [0.2, 0.5], [0.12, 0.54], [0, 0.54]])), mat));
      const h = mesh(G('ph', () => new THREE.SphereGeometry(0.17, 28, 18)), mat);
      h.position.y = 0.68;
      g.add(h);
      break;
    }
    case 'r': {
      g.add(mesh(G('r', () => lathe([[0, 0], [0.35, 0], [0.35, 0.08], [0.27, 0.16], [0.22, 0.5], [0.2, 0.64], [0.3, 0.7], [0.3, 0.88], [0, 0.88]])), mat));
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        const b = mesh(G('rc', () => new THREE.BoxGeometry(0.15, 0.16, 0.15)), mat);
        b.position.set(Math.cos(a) * 0.22, 0.94, Math.sin(a) * 0.22);
        b.rotation.y = -a;
        g.add(b);
      }
      break;
    }
    case 'n': {
      g.add(mesh(G('nb', () => lathe([[0, 0], [0.34, 0], [0.36, 0.06], [0.3, 0.14], [0.25, 0.22], [0, 0.22]])), mat));
      g.add(mesh(G('nh', knightGeometry), mat));
      // Cavalier de trois quarts pour qu'on voie son profil depuis la caméra.
      g.rotation.y = (color === 'w' ? -Math.PI / 2 : Math.PI / 2) + (color === 'w' ? 0.75 : -0.75);
      break;
    }
    case 'b': {
      g.add(mesh(G('b', () => lathe([[0, 0], [0.34, 0], [0.36, 0.07], [0.27, 0.15], [0.14, 0.35], [0.12, 0.5], [0.23, 0.55], [0.23, 0.6], [0.12, 0.64], [0, 0.64]])), mat));
      const h = mesh(G('bh', () => new THREE.SphereGeometry(0.17, 28, 18)), mat);
      h.scale.set(1, 1.45, 1);
      h.position.y = 0.86;
      g.add(h);
      const t = mesh(G('bt', () => new THREE.SphereGeometry(0.055, 16, 12)), mat);
      t.position.y = 1.13;
      g.add(t);
      break;
    }
    case 'q': {
      g.add(mesh(G('q', () => lathe([[0, 0], [0.36, 0], [0.38, 0.06], [0.28, 0.15], [0.16, 0.45], [0.13, 0.75], [0.26, 0.93], [0.22, 1.02], [0, 1.02]])), mat));
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI * 2) / 8;
        const s = mesh(G('qc', () => new THREE.SphereGeometry(0.06, 14, 10)), mat);
        s.position.set(Math.cos(a) * 0.2, 1.05, Math.sin(a) * 0.2);
        g.add(s);
      }
      const top = mesh(G('qt', () => new THREE.SphereGeometry(0.1, 20, 14)), mat);
      top.position.y = 1.16;
      g.add(top);
      break;
    }
    case 'k': {
      g.add(mesh(G('k', () => lathe([[0, 0], [0.37, 0], [0.39, 0.06], [0.29, 0.16], [0.17, 0.5], [0.14, 0.85], [0.26, 1.02], [0.22, 1.1], [0, 1.1]])), mat));
      // Croissant de lune, comme sur l'échiquier 2D.
      const m = mesh(G('km', moonGeometry), mat);
      m.position.y = 1.1;
      g.add(m);
      break;
    }
  }
  return g;
}

export class Board3D {
  constructor(host) {
    this.host = host;
    host.classList.add('b3d');
    this.map = new Map();
    this.anims = [];
    this.flipped = false;
    this.active = false;
    this.animate = false;
    this.flipTween = null;
    this.badgeCache = {};

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    this.camera.position.set(0, 10.8, 11.4);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.enablePan = false;
    this.controls.minDistance = 7;
    this.controls.maxDistance = 22;
    this.controls.maxPolarAngle = 1.38;
    this.controls.target.set(0, 0, 0);
    // Le clic droit est réservé au dessin des flèches (voir main.js).
    this.controls.mouseButtons.RIGHT = null;
    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

    this.buildScene();

    this.hooks = {
      create: (sq, code) => {
        const obj = buildPiece(code[1], code[0]);
        obj.position.copy(sqPos(sq));
        this.scene.add(obj);
        if (this.animate) {
          obj.scale.setScalar(0.01);
          this.tween(obj, { scaleTo: 1, dur: 0.3, delay: 0.25 });
        }
        return { code, obj };
      },
      place: (e, sq) => {
        const to = sqPos(sq);
        // Déjà sur place (pièce posée à la main) : pas de saut inutile.
        if (this.animate && e.obj.position.distanceTo(to) > 0.01) this.tween(e.obj, { to, dur: 0.45, arc: e.code[1] === 'n' ? 0.6 : 0.28 });
        else {
          this.cancelTween(e.obj);
          e.obj.position.copy(to);
        }
      },
      remove: (e) => {
        if (this.animate) this.tween(e.obj, { scaleTo: 0.01, dur: 0.22, delay: 0.28, remove: true });
        else {
          this.cancelTween(e.obj);
          this.scene.remove(e.obj);
        }
      },
      setCode: (e, code) => {
        const pos = e.obj.position.clone();
        this.cancelTween(e.obj);
        this.scene.remove(e.obj);
        e.obj = buildPiece(code[1], code[0]);
        e.obj.position.copy(pos);
        this.scene.add(e.obj);
      },
    };

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
  }

  buildScene() {
    const { scene } = this;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x4a5568, 0.9));
    const sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
    sun.position.set(6, 12, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -7;
    sc.right = 7;
    sc.top = 7;
    sc.bottom = -7;
    sc.near = 1;
    sc.far = 40;
    sun.shadow.bias = -0.0004;
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0xbcd0ff, 0.6);
    fill.position.set(-6, 6, -4);
    scene.add(fill);

    const light = new THREE.MeshStandardMaterial({ color: 0xead9b8, roughness: 0.6 });
    const dark = new THREE.MeshStandardMaterial({ color: 0xa5724c, roughness: 0.6 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x4a3426, roughness: 0.7 });
    const sqGeo = new THREE.BoxGeometry(1, 0.12, 1);
    for (let f = 0; f < 8; f++) {
      for (let r = 0; r < 8; r++) {
        const m = new THREE.Mesh(sqGeo, (f + r) % 2 === 0 ? dark : light);
        m.position.set(f - 3.5, -0.06, 3.5 - r);
        m.receiveShadow = true;
        scene.add(m);
      }
    }
    const slab = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.4, 9.6), wood);
    slab.position.y = -0.32;
    slab.receiveShadow = true;
    slab.castShadow = true;
    scene.add(slab);
    const rimGeoH = new THREE.BoxGeometry(9.2, 0.16, 0.6);
    const rimGeoV = new THREE.BoxGeometry(0.6, 0.16, 8);
    [[rimGeoH, 0, 4.3], [rimGeoH, 0, -4.3], [rimGeoV, 4.3, 0], [rimGeoV, -4.3, 0]].forEach(([g, x, z]) => {
      const m = new THREE.Mesh(g, wood);
      m.position.set(x, -0.04, z);
      m.receiveShadow = true;
      scene.add(m);
    });

    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 48), new THREE.ShadowMaterial({ opacity: 0.32 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.53;
    floor.receiveShadow = true;
    scene.add(floor);

    this.hlMat = new THREE.MeshBasicMaterial({ color: 0xf5d24b, transparent: true, opacity: 0.5, depthWrite: false });
    this.hl = [0, 1].map(() => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.hlMat);
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.004;
      m.visible = false;
      scene.add(m);
      return m;
    });
    this.arrowGroup = new THREE.Group();
    scene.add(this.arrowGroup);
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
    this.sprite.scale.set(0.62, 0.62, 1);
    this.sprite.renderOrder = 20;
    this.sprite.visible = false;
    scene.add(this.sprite);
  }

  resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  cancelTween(obj) {
    this.anims = this.anims.filter((a) => a.obj !== obj);
  }

  tween(obj, o) {
    this.cancelTween(obj);
    this.anims.push({
      obj,
      from: obj.position.clone(),
      to: o.to || null,
      arc: o.arc || 0,
      scaleFrom: obj.scale.x,
      scaleTo: o.scaleTo,
      remove: !!o.remove,
      t0: performance.now() + (o.delay || 0) * 1000,
      dur: o.dur * 1000,
    });
  }

  update(now) {
    this.anims = this.anims.filter((a) => {
      const u = Math.min(1, Math.max(0, (now - a.t0) / a.dur));
      if (now < a.t0) return true;
      const e = ease(u);
      if (a.to) {
        a.obj.position.lerpVectors(a.from, a.to, e);
        a.obj.position.y += a.arc * Math.sin(Math.PI * e);
      }
      if (a.scaleTo !== undefined) a.obj.scale.setScalar(a.scaleFrom + (a.scaleTo - a.scaleFrom) * e);
      if (u >= 1) {
        if (a.to) a.obj.position.copy(a.to);
        if (a.remove) this.scene.remove(a.obj);
        return false;
      }
      return true;
    });
    if (this.flipTween) {
      const t = Math.min(1, (now - this.flipTween.t0) / this.flipTween.dur);
      const e = ease(t);
      this.camera.position.applyAxisAngle(Y, Math.PI * (e - this.flipTween.prev));
      this.flipTween.prev = e;
      if (t >= 1) this.flipTween = null;
    }
  }

  setPosition(fen, move, animate) {
    this.dragEnd();
    this.animate = animate;
    reconcile(this.map, parseFen(fen), move, this.hooks);
  }

  setFlipped(f) {
    if (f === this.flipped) return;
    this.flipped = f;
    this.flipTween = { t0: performance.now(), dur: 700, prev: 0 };
  }

  setHighlight(move) {
    const sqs = move ? [move.from, move.to] : [];
    this.hl.forEach((m, i) => {
      m.visible = !!sqs[i];
      if (sqs[i]) {
        const p = sqPos(sqs[i]);
        m.position.set(p.x, 0.004, p.z);
      }
    });
  }

  setArrows(list, circles = []) {
    this.arrowGroup.clear();
    for (const c of circles) {
      const p = sqPos(c.sq);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.36, 0.46, 40),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(c.color || '#e0a030'), transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(p.x, 0.03, p.z);
      this.arrowGroup.add(ring);
    }
    for (const a of list) {
      const p1 = sqPos(a.from);
      const p2 = sqPos(a.to);
      const dx = p2.x - p1.x;
      const dz = p2.z - p1.z;
      const len = Math.hypot(dx, dz);
      if (!len) continue;
      const head = 0.42;
      const w = 0.14;
      const hw = 0.42;
      const L = len - 0.06;
      const s = new THREE.Shape();
      s.moveTo(0.08, -w / 2);
      s.lineTo(L - head, -w / 2);
      s.lineTo(L - head, -hw / 2);
      s.lineTo(L, 0);
      s.lineTo(L - head, hw / 2);
      s.lineTo(L - head, w / 2);
      s.lineTo(0.08, w / 2);
      s.closePath();
      const m = new THREE.Mesh(
        new THREE.ShapeGeometry(s),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(a.color || '#7fb069'), transparent: true, opacity: 0.88, side: THREE.DoubleSide, depthWrite: false }),
      );
      m.rotation.x = -Math.PI / 2;
      const grp = new THREE.Group();
      grp.position.set(p1.x, 0.03, p1.z);
      grp.rotation.y = Math.atan2(-dz, dx);
      grp.add(m);
      this.arrowGroup.add(grp);
    }
  }

  // Case sous le pointeur ("e4") ou null : on vise d'abord une pièce, puis le plan du plateau.
  squareFromEvent(ev) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects([...this.map.values()].map((e) => e.obj), true)[0];
    if (hit) {
      for (const [sq, e] of this.map) {
        for (let o = hit.object; o; o = o.parent) if (o === e.obj) return sq;
      }
    }
    const p = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.groundPlane, p)) return null;
    const f = Math.round(p.x + 3.5);
    const rk = Math.round(4.5 - p.z);
    if (f < 0 || f > 7 || rk < 1 || rk > 8) return null;
    return 'abcdefgh'[f] + rk;
  }

  /* Glisser-déposer (voir board-input.js) */
  lockCamera(on) {
    this.controls.enabled = !on;
  }

  groundPoint(ev) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.intersectPlane(this.groundPlane, new THREE.Vector3());
  }

  dragStart(sq, ev) {
    const entry = this.map.get(sq);
    const p = entry && this.groundPoint(ev);
    if (!p) return false;
    this.cancelTween(entry.obj);
    // Écart entre le point saisi (parfois le haut de la pièce) et le pied de la pièce.
    this.drag = { entry, offset: sqPos(sq).sub(p) };
    return true;
  }

  isDragging() {
    return !!this.drag;
  }

  dragPoint(ev) {
    const p = this.groundPoint(ev);
    return p && p.add(this.drag.offset);
  }

  dragSquare(ev) {
    const p = this.dragPoint(ev);
    if (!p) return null;
    const f = Math.round(p.x + 3.5);
    const rk = Math.round(4.5 - p.z);
    return f < 0 || f > 7 || rk < 1 || rk > 8 ? null : 'abcdefgh'[f] + rk;
  }

  dragMove(ev) {
    const p = this.drag && this.dragPoint(ev);
    if (!p) return;
    const lim = (v) => Math.max(-5, Math.min(5, v));
    this.drag.entry.obj.position.set(lim(p.x), 0.3, lim(p.z));
    this.setOver(this.dragSquare(ev));
  }

  dragHold(sq) {
    if (!this.drag) return;
    this.setOver(null);
    this.drag.entry.obj.position.copy(sqPos(sq));
  }

  dragEnd() {
    if (!this.drag) return;
    const { entry } = this.drag;
    this.drag = null;
    this.setOver(null);
    for (const [sq, e] of this.map) {
      if (e === entry && entry.obj.position.distanceTo(sqPos(sq)) > 0.01) this.tween(entry.obj, { to: sqPos(sq), dur: 0.25 });
    }
  }

  setOver(sq) {
    if (!this.over) {
      this.over = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }));
      this.over.rotation.x = -Math.PI / 2;
      this.scene.add(this.over);
    }
    this.over.visible = !!sq;
    if (sq) {
      const p = sqPos(sq);
      this.over.position.set(p.x, 0.016, p.z);
    }
  }

  setHints(selected, targets = []) {
    if (!this.hintGroup) {
      this.hintGroup = new THREE.Group();
      this.scene.add(this.hintGroup);
      this.hintSel = new THREE.MeshBasicMaterial({ color: 0x6ec1ff, transparent: true, opacity: 0.45, depthWrite: false });
      this.hintDot = new THREE.MeshBasicMaterial({ color: 0x17391a, transparent: true, opacity: 0.55, depthWrite: false });
    }
    this.hintGroup.clear();
    const flat = (geo, mat, sq) => {
      const m = new THREE.Mesh(geo, mat);
      const p = sqPos(sq);
      m.rotation.x = -Math.PI / 2;
      m.position.set(p.x, 0.012, p.z);
      this.hintGroup.add(m);
    };
    if (selected) flat(new THREE.PlaneGeometry(1, 1), this.hintSel, selected);
    for (const t of targets) {
      flat(t.capture ? new THREE.RingGeometry(0.34, 0.47, 36) : new THREE.CircleGeometry(0.17, 28), this.hintDot, t.sq);
    }
  }

  setBadge(b) {
    if (!b) {
      this.sprite.visible = false;
      return;
    }
    const key = b.sym + b.color;
    if (!this.badgeCache[key]) {
      const c = document.createElement('canvas');
      c.width = c.height = 128;
      const x = c.getContext('2d');
      x.fillStyle = b.color;
      x.beginPath();
      x.arc(64, 64, 58, 0, Math.PI * 2);
      x.fill();
      x.lineWidth = 6;
      x.strokeStyle = 'rgba(255,255,255,.9)';
      x.stroke();
      x.fillStyle = '#fff';
      x.font = 'bold 64px system-ui, sans-serif';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillText(b.sym, 64, 68);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.badgeCache[key] = tex;
    }
    this.sprite.material.map = this.badgeCache[key];
    this.sprite.material.needsUpdate = true;
    const p = sqPos(b.square);
    this.sprite.position.set(p.x, 2.0, p.z);
    this.sprite.visible = true;
  }

  setActive(a) {
    if (a === this.active) return;
    this.active = a;
    if (a) {
      this.resize();
      const loop = (t) => {
        if (!this.active) return;
        this.raf = requestAnimationFrame(loop);
        this.update(performance.now());
        this.controls.update();
        this.renderer.render(this.scene, this.camera);
      };
      this.raf = requestAnimationFrame(loop);
    } else {
      cancelAnimationFrame(this.raf);
    }
  }
}
