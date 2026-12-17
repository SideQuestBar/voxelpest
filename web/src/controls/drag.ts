// A drag on the picture that turns the view, the same for the car's camera, the aircraft's and the one in the seat:
// the mouse on the canvas, or a finger on free screen (not the stick, the pedals or a button).
export class ViewDrag {
  private held: { id: number; x: number; y: number } | null = null;

  // on: whether it is wanted now; move: radians to the right and down
  constructor(private readonly dom: HTMLElement, private readonly on: () => boolean, move: (dx: number, dy: number) => void) {
    addEventListener('pointerdown', (e) => {
      if (this.held || !on()) return;
      const t = e.target as Element | null;
      if (e.pointerType === 'mouse' ? t !== dom || e.button !== 0 : !(t === dom || t?.closest?.('.label, #sq-pin'))) return;
      this.held = { id: e.pointerId, x: e.clientX, y: e.clientY };
      if (e.pointerType === 'mouse') { dom.setPointerCapture?.(e.pointerId); dom.style.cursor = 'grabbing'; }
    });
    addEventListener('pointermove', (e) => {
      const d = this.held;
      if (!d || e.pointerId !== d.id) return;
      const k = e.pointerType === 'mouse' ? 0.0055 : 0.0085;
      move((e.clientX - d.x) * k, (e.clientY - d.y) * k * 0.7);
      d.x = e.clientX; d.y = e.clientY;
    });
    const up = (e: PointerEvent) => {
      if (this.held?.id !== e.pointerId) return;
      this.held = null;
      this.cursor();
    };
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  }

  get active() { return !!this.held; }
  drop() { this.held = null; this.cursor(); }
  // a hand over the picture where a drag does something
  cursor() { this.dom.style.cursor = this.on() ? 'grab' : ''; }
}
