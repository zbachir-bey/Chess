import { reconcile, parseFen } from './reconcile.js';
import { pieceUrl, onThemeChange } from '../themes.js';

// Glyphes pleins pour les deux couleurs (le sélecteur ︎ évite le rendu emoji du pion).
const GLYPH = {
  k: '♚︎',
  q: '♛︎',
  r: '♜︎',
  b: '♝︎',
  n: '♞︎',
  p: '♟︎',
};
const SVGNS = 'http://www.w3.org/2000/svg';

export class Board2D {
  constructor(host) {
    this.host = host;
    host.classList.add('b2d');
    host.innerHTML =
      '<div class="sq-layer"></div><div class="hl-layer"></div><div class="piece-layer"></div>' +
      '<div class="hint-layer"></div><svg class="arrows" viewBox="0 0 800 800"></svg><div class="badge2d" hidden></div><div class="callout" hidden></div>';
    this.sqLayer = host.querySelector('.sq-layer');
    this.hlLayer = host.querySelector('.hl-layer');
    this.pieceLayer = host.querySelector('.piece-layer');
    this.hintLayer = host.querySelector('.hint-layer');
    this.circles = [];
    this.svg = host.querySelector('svg');
    this.badgeEl = host.querySelector('.badge2d');
    this.calloutEl = host.querySelector('.callout');
    this.callout = null;
    onThemeChange(() => this.refreshPieces());

    this.flipped = false;
    this.animate = false;
    this.map = new Map();
    this.arrows = [];
    this.badge = null;
    this.last = null;
    this.sq = 60;

    this.hl = [0, 1].map(() => {
      const d = document.createElement('div');
      d.className = 'hl';
      d.hidden = true;
      this.hlLayer.append(d);
      return d;
    });

    this.hooks = {
      create: (sq, code) => {
        const el = document.createElement('div');
        el.className = 'piece ' + code[0];
        el.style.backgroundImage = `url(${pieceUrl(code)})`;
        this.setT(el, sq);
        if (this.animate) el.style.opacity = '0';
        this.pieceLayer.append(el);
        if (this.animate) requestAnimationFrame(() => requestAnimationFrame(() => (el.style.opacity = '1')));
        return { code, obj: el };
      },
      place: (e, sq) => this.setT(e.obj, sq),
      remove: (e) => {
        if (this.animate) {
          e.obj.style.opacity = '0';
          setTimeout(() => e.obj.remove(), 260);
        } else e.obj.remove();
      },
      setCode: (e, code) => {
        e.obj.className = 'piece ' + code[0];
        e.obj.style.backgroundImage = `url(${pieceUrl(code)})`;
      },
    };

    this.renderSquares();
    this.ro = new ResizeObserver(() => {
      this.sq = host.clientWidth / 8;
      host.style.setProperty('--sq', this.sq + 'px');
      this.renderBadge();
    });
    this.ro.observe(host);
  }

  pos(sq) {
    const file = sq.charCodeAt(0) - 97;
    const rank = Number(sq[1]) - 1;
    return this.flipped ? { x: 7 - file, y: rank } : { x: file, y: 7 - rank };
  }

  setT(el, sq) {
    const { x, y } = this.pos(sq);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  renderSquares() {
    this.sqLayer.innerHTML = '';
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const file = this.flipped ? 7 - c : c;
        const rank = this.flipped ? r : 7 - r;
        const d = document.createElement('div');
        d.className = 'sq ' + ((file + rank) % 2 === 0 ? 'd' : 'l');
        if (c === 0) d.insertAdjacentHTML('beforeend', `<span class="coord rank">${rank + 1}</span>`);
        if (r === 7) d.insertAdjacentHTML('beforeend', `<span class="coord file">${'abcdefgh'[file]}</span>`);
        this.sqLayer.append(d);
      }
    }
  }

  setPosition(fen, move, animate) {
    this.dragEnd();
    this.animate = animate;
    if (!animate) this.pieceLayer.classList.add('noanim');
    reconcile(this.map, parseFen(fen), move, this.hooks);
    if (!animate) {
      void this.pieceLayer.offsetWidth;
      this.pieceLayer.classList.remove('noanim');
    }
  }

  setFlipped(f) {
    this.flipped = f;
    this.renderSquares();
    for (const [sq, e] of this.map) this.setT(e.obj, sq);
    this.renderHighlight();
    this.renderArrows();
    this.renderBadge();
    this.renderCallout();
  }

  setHighlight(move) {
    this.last = move;
    this.renderHighlight();
  }

  renderHighlight() {
    const sqs = this.last ? [this.last.from, this.last.to] : [];
    this.hl.forEach((d, i) => {
      if (!sqs[i]) {
        d.hidden = true;
        return;
      }
      d.hidden = false;
      this.setT(d, sqs[i]);
    });
  }

  setArrows(list, circles = []) {
    this.arrows = list;
    this.circles = circles;
    this.renderArrows();
  }

  // Case sous le pointeur ("e4") ou null.
  squareFromEvent(ev) {
    const r = this.host.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * 8;
    const y = ((ev.clientY - r.top) / r.height) * 8;
    if (x < 0 || x >= 8 || y < 0 || y >= 8) return null;
    const col = Math.floor(x);
    const row = Math.floor(y);
    const file = this.flipped ? 7 - col : col;
    const rank = this.flipped ? row + 1 : 8 - row;
    return 'abcdefgh'[file] + rank;
  }

  // selected : case de la pièce choisie ; targets : [{sq, capture}] coups légaux.
  setHints(selected, targets = []) {
    this.hints = { selected, targets };
    this.hintLayer.innerHTML = '';
    const add = (sq, cls) => {
      const d = document.createElement('div');
      d.className = 'hint ' + cls;
      this.setT(d, sq);
      this.hintLayer.append(d);
    };
    if (selected) add(selected, 'sel');
    for (const t of targets) add(t.sq, t.capture ? 'cap' : 'dot');
  }

  renderArrows() {
    this.svg.innerHTML = '';
    if (this.hints) this.setHints(this.hints.selected, this.hints.targets);
    for (const c of this.circles) {
      const p = this.pos(c.sq);
      const el = document.createElementNS(SVGNS, 'circle');
      el.setAttribute('cx', (p.x + 0.5) * 100);
      el.setAttribute('cy', (p.y + 0.5) * 100);
      el.setAttribute('r', 43);
      el.setAttribute('fill', 'none');
      el.setAttribute('stroke', c.color || '#e0a030');
      el.setAttribute('stroke-width', 8);
      el.setAttribute('opacity', '0.85');
      this.svg.append(el);
    }
    for (const a of this.arrows) {
      const p1 = this.pos(a.from);
      const p2 = this.pos(a.to);
      const x1 = (p1.x + 0.5) * 100;
      const y1 = (p1.y + 0.5) * 100;
      const x2 = (p2.x + 0.5) * 100;
      const y2 = (p2.y + 0.5) * 100;
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (!len) continue;
      const ux = (x2 - x1) / len;
      const uy = (y2 - y1) / len;
      const nx = -uy;
      const ny = ux;
      const head = 42;
      const hw = 50;
      const w = 17;
      const sx = x1 + ux * 8;
      const sy = y1 + uy * 8;
      const tx = x2 - ux * 6;
      const ty = y2 - uy * 6;
      const bx = tx - ux * head;
      const by = ty - uy * head;
      const pts = [
        [sx + nx * (w / 2), sy + ny * (w / 2)],
        [bx + nx * (w / 2), by + ny * (w / 2)],
        [bx + nx * (hw / 2), by + ny * (hw / 2)],
        [tx, ty],
        [bx - nx * (hw / 2), by - ny * (hw / 2)],
        [bx - nx * (w / 2), by - ny * (w / 2)],
        [sx - nx * (w / 2), sy - ny * (w / 2)],
      ];
      const poly = document.createElementNS(SVGNS, 'polygon');
      poly.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
      poly.setAttribute('fill', a.color || '#7fb069');
      poly.setAttribute('opacity', '0.82');
      this.svg.append(poly);
    }
    if (this.callout) this.renderCallout();
  }

  setBadge(b) {
    this.badge = b;
    this.renderBadge();
  }

  renderBadge() {
    if (!this.badge) {
      this.badgeEl.hidden = true;
      return;
    }
    const { x, y } = this.pos(this.badge.square);
    const size = this.sq * 0.42;
    const el = this.badgeEl;
    el.hidden = false;
    el.textContent = this.badge.sym;
    el.style.background = this.badge.color;
    el.style.width = el.style.height = size + 'px';
    el.style.fontSize = size * 0.52 + 'px';
    // Au bord de l'échiquier, la pastille reste entière.
    el.style.left = Math.min((x + 1) * this.sq - size * 0.72, 8 * this.sq - size) + 'px';
    el.style.top = Math.max(0, y * this.sq - size * 0.28) + 'px';
  }

  refreshPieces() {
    for (const e of this.map.values()) e.obj.style.backgroundImage = `url(${pieceUrl(e.code)})`;
  }

  // Légende reliée à une case par un trait : { sq, title, text, color } ou null.
  setCallout(c) {
    this.callout = c;
    this.renderCallout();
  }

  renderCallout() {
    const el = this.calloutEl;
    const old = this.svg.querySelector('.callout-line');
    if (old) old.remove();
    const c = this.callout;
    if (!c) {
      el.hidden = true;
      return;
    }
    const p = this.pos(c.sq);
    const cx = (p.x + 0.5) * 100;
    const cy = (p.y + 0.5) * 100;
    // La bulle se place sur la moitié opposée, dans la bande haute ou basse de l'échiquier.
    const top = cy > 400;
    const left = cx > 400;
    el.hidden = false;
    el.style.setProperty('--c', c.color);
    el.innerHTML = `<b>${c.title}</b><span>${c.text}</span>`;
    el.style.left = left ? '3%' : 'auto';
    el.style.right = left ? 'auto' : '3%';
    el.style.top = top ? '3%' : 'auto';
    el.style.bottom = top ? 'auto' : '3%';
    const bx = left ? 0.03 * 800 + 90 : 800 - 0.03 * 800 - 90;
    const by = top ? 0.03 * 800 + (el.offsetHeight / this.host.clientHeight) * 800 : 800 - 0.03 * 800 - (el.offsetHeight / this.host.clientHeight) * 800;
    const g = document.createElementNS(SVGNS, 'g');
    g.setAttribute('class', 'callout-line');
    const ln = document.createElementNS(SVGNS, 'line');
    ln.setAttribute('x1', bx);
    ln.setAttribute('y1', by);
    ln.setAttribute('x2', cx);
    ln.setAttribute('y2', cy);
    ln.setAttribute('stroke', c.color);
    ln.setAttribute('stroke-width', 3);
    ln.setAttribute('stroke-dasharray', '2 7');
    ln.setAttribute('stroke-linecap', 'round');
    const dot = document.createElementNS(SVGNS, 'circle');
    dot.setAttribute('cx', cx);
    dot.setAttribute('cy', cy);
    dot.setAttribute('r', 9);
    dot.setAttribute('fill', c.color);
    dot.setAttribute('stroke', '#fff');
    dot.setAttribute('stroke-width', 3);
    g.append(ln, dot);
    this.svg.append(g);
  }

  /* Glisser-déposer (voir board-input.js) */
  dragStart(sq, ev, touch) {
    const entry = this.map.get(sq);
    if (!entry) return false;
    this.drag = { entry, touch };
    entry.obj.classList.add('drag');
    this.host.classList.add('dragging');
    return true;
  }

  isDragging() {
    return !!this.drag;
  }

  dragSquare(ev) {
    return this.squareFromEvent(ev);
  }

  dragMove(ev) {
    if (!this.drag) return;
    const r = this.host.getBoundingClientRect();
    const { entry, touch } = this.drag;
    // Au doigt, la pièce est agrandie et décalée vers le haut pour rester visible.
    const x = ev.clientX - r.left - this.sq / 2;
    const y = ev.clientY - r.top - this.sq * (touch ? 1.1 : 0.5);
    entry.obj.style.transform = `translate(${x}px, ${y}px) scale(${touch ? 1.6 : 1.08})`;
    this.setOver(this.squareFromEvent(ev));
  }

  // Pose la pièce sur la case d'arrivée, en attendant que le coup soit joué ou refusé.
  dragHold(sq) {
    if (!this.drag) return;
    this.setOver(null);
    this.setT(this.drag.entry.obj, sq);
    void this.pieceLayer.offsetWidth; // sans cela, la pièce glisserait depuis le pointeur
  }

  // Fin du geste : la pièce rejoint la case où elle se trouve réellement.
  dragEnd() {
    if (!this.drag) return;
    const { entry } = this.drag;
    this.drag = null;
    this.setOver(null);
    this.host.classList.remove('dragging');
    entry.obj.classList.remove('drag');
    for (const [sq, e] of this.map) if (e === entry) this.setT(entry.obj, sq);
  }

  setOver(sq) {
    if (!this.overEl) {
      this.overEl = document.createElement('div');
      this.overEl.className = 'over';
      this.hlLayer.append(this.overEl);
    }
    this.overEl.hidden = !sq;
    if (sq) this.setT(this.overEl, sq);
  }

  setActive() {}
}
