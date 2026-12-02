/**
 * The only thing in the app allowed to drag the window.
 *
 * A drag region is inherited, painted above its own children, and added before
 * any `no-drag` box is subtracted — so a *container* that drags also drags
 * everything laid out inside it, whatever is drawn on top. That is how a head's
 * 24px fade, hanging over the editor toolbar, took the hover and the press of
 * every button under it while the buttons still said `no-drag` themselves.
 *
 * So the drag surface is an empty bar in the blank band above a head's row
 * instead of the head: no children to inherit it, no overlap with a control,
 * and nothing for a future fade, overflow or raised sibling to sit inside.
 * `styles.css` (window dragging) gives it `drag` and each head its own height.
 */
export const DragStrip = () => <div className="drag-strip" aria-hidden="true" />
