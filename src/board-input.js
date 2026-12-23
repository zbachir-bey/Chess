// Saisie sur un échiquier (2D ou 3D), à la souris comme au doigt : clic, glisser-déposer, dessin.

export const MARK_COLORS = { orange: '#e0a030', red: '#d9534f', blue: '#4a90d9' };
const SLOP = 7; // en pixels : en dessous, le geste est un clic

// Fonctions attendues dans `on` (toutes facultatives sauf onClick) :
//   canDrag(sq)            la pièce de cette case peut-elle être déplacée ?
//   onDragStart(sq)        le glisser commence
//   onDrop(from, to)       pièce lâchée sur une autre case. Peut renvoyer une promesse : la pièce reste
//                          sur la case d'arrivée en attendant, puis revient si le coup n'a pas été joué
//   onClick(sq)            clic ou appui bref
//   onMark(from, to, c)    flèche dessinée, ou cercle si from === to
//   onMarkPreview(mark)    flèche en cours de tracé { from, to, color }, puis null
//   drawColor()            couleur choisie si le mode dessin est actif, sinon null
export function attachBoardInput(board, host, on) {
  let g = null; // geste en cours
  const drawColor = () => (on.onMark && on.drawColor && on.drawColor()) || null;
  const inOverlay = (e) => !!e.target.closest('.promo');

  function finish() {
    const old = g;
    g = null;
    if (!old) return;
    if (board.lockCamera) board.lockCamera(false);
    if (old.preview && on.onMarkPreview) on.onMarkPreview(null);
  }
  function abort() {
    if (g && g.dragging) board.dragEnd();
    finish();
  }

  host.addEventListener('contextmenu', (e) => e.preventDefault());

  // Le doigt ne doit pas faire défiler la page s'il saisit une pièce ou dessine. Ailleurs, il le peut.
  host.addEventListener(
    'touchstart',
    (e) => {
      if (inOverlay(e) || e.touches.length > 1) return;
      const sq = board.squareFromEvent(e.touches[0]);
      if (sq && (drawColor() || (on.canDrag && on.canDrag(sq)))) e.preventDefault();
    },
    { passive: false },
  );

  // Après un appui, le navigateur simule un clic de souris. Il tomberait sur le choix de promotion qui
  // vient de s'ouvrir sous le doigt, et prendrait la dame d'office.
  host.addEventListener('touchend', (e) => {
    if (!inOverlay(e) && e.cancelable) e.preventDefault();
  });

  // Phase de capture : en 3D, il faut bloquer la caméra avant qu'elle ne reçoive l'événement.
  host.addEventListener(
    'pointerdown',
    (e) => {
      if (inOverlay(e)) return;
      if (g) return abort(); // deuxième doigt ou deuxième bouton : on annule
      const sq = board.squareFromEvent(e);
      let color = null;
      if (on.onMark && e.button === 2) color = e.shiftKey ? MARK_COLORS.red : e.ctrlKey || e.metaKey ? MARK_COLORS.blue : MARK_COLORS.orange;
      else if (e.button === 0) color = drawColor();
      else return;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, sq, color, touch: e.pointerType === 'touch' };
      g.drag = !color && !!sq && !!on.canDrag && on.canDrag(sq);
      if (sq && (g.drag || color)) {
        if (board.lockCamera) board.lockCamera(true);
        try {
          host.setPointerCapture(e.pointerId);
        } catch {}
      }
    },
    true,
  );

  host.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    if (g.color) {
      const to = board.squareFromEvent(e);
      const next = g.sq && to && to !== g.sq ? to : null;
      if (next === (g.preview || null)) return;
      g.preview = next;
      if (on.onMarkPreview) on.onMarkPreview(next ? { from: g.sq, to: next, color: g.color } : null);
      return;
    }
    if (!g.drag) return;
    if (!g.dragging) {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) < SLOP) return;
      if (!board.dragStart(g.sq, { clientX: g.x, clientY: g.y }, g.touch)) return abort();
      g.dragging = true;
      if (on.onDragStart) on.onDragStart(g.sq);
    }
    board.dragMove(e);
  });

  host.addEventListener('pointerup', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const d = g;
    if (d.color) {
      const to = board.squareFromEvent(e);
      finish();
      if (d.sq && to) on.onMark(d.sq, to, d.color);
    } else if (d.dragging) {
      const to = board.isDragging() ? board.dragSquare(e) : null;
      finish();
      if (!to || to === d.sq) return board.dragEnd();
      board.dragHold(to);
      Promise.resolve(on.onDrop(d.sq, to)).finally(() => board.dragEnd());
    } else {
      finish();
      const sq = board.squareFromEvent(e);
      if (sq && Math.hypot(e.clientX - d.x, e.clientY - d.y) < SLOP) on.onClick(sq);
    }
  });
  host.addEventListener('pointercancel', abort);
}
