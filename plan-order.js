const dragThreshold = 5;
const maxScrollSpeed = 560;

export function attachPlanOrder(list, onOrderChanged) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let drag = null;
  let scrollFrame = 0;
  let lastScrollTime = 0;

  const rows = () => Array.from(list.children);

  function updateButtons() {
    const items = rows();
    items.forEach((item, index) => {
      item.querySelector('button[data-move-plan="up"]').disabled = index === 0;
      item.querySelector('button[data-move-plan="down"]').disabled = index === items.length - 1;
    });
  }

  function commitOrder() {
    updateButtons();
    onOrderChanged(rows().map((row) => row.dataset.planId));
  }

  function moveToPointer() {
    const center = drag.y + drag.centerOffset;
    const before = rows().find((row) => {
      if (row === drag.row) return false;
      const { top, height } = row.getBoundingClientRect();
      return center < top + height / 2;
    });
    if (before !== (drag.row.nextElementSibling || undefined)) list.insertBefore(drag.row, before || null);
  }

  function scrollWhileDragging(time) {
    scrollFrame = 0;
    const bounds = list.getBoundingClientRect();
    const edge = Math.min(54, bounds.height / 4);
    const overlap = drag.y < bounds.top + edge ? drag.y - bounds.top - edge
      : Math.max(0, drag.y - bounds.bottom + edge);
    const speed = maxScrollSpeed * Math.max(-1, Math.min(1, overlap / edge));
    const elapsed = lastScrollTime ? Math.min(time - lastScrollTime, 40) : 16;
    lastScrollTime = time;
    const previous = list.scrollTop;
    if (speed) list.scrollTop += speed * elapsed / 1000;
    if (list.scrollTop === previous) {
      lastScrollTime = 0;
      return;
    }
    moveToPointer();
    scrollFrame = requestAnimationFrame(scrollWhileDragging);
  }

  function startDrag(event) {
    const handle = event.target.closest('button[data-drag-handle]');
    const row = handle?.closest('li[data-plan-id]');
    if (drag || row?.parentElement !== list || !event.isPrimary || event.button !== 0) return;
    const bounds = row.getBoundingClientRect();
    // The list stays attached while its child rows move.
    list.setPointerCapture(event.pointerId);
    event.preventDefault();
    drag = {
      id: event.pointerId, row, original: rows(), y: event.clientY, start: event.clientY,
      centerOffset: bounds.top + bounds.height / 2 - event.clientY, moved: false,
    };
  }

  function moveDrag(event) {
    if (drag?.id !== event.pointerId) return;
    drag.y = event.clientY;
    if (!drag.moved) {
      if (Math.abs(drag.y - drag.start) < dragThreshold) return;
      drag.moved = true;
      drag.row.classList.add('is-dragging');
      list.classList.add('is-reordering');
    }
    moveToPointer();
    if (!scrollFrame && list.scrollHeight > list.clientHeight) scrollFrame = requestAnimationFrame(scrollWhileDragging);
  }

  function finishDrag(cancelled) {
    if (!drag) return;
    const { id, row, original } = drag;
    drag = null;
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    lastScrollTime = 0;
    if (list.hasPointerCapture(id)) list.releasePointerCapture(id);
    row.classList.remove('is-dragging');
    list.classList.remove('is-reordering');
    if (rows().every((item, index) => item === original[index])) return;
    if (cancelled) list.append(...original);
    else commitOrder();
  }

  function dropDrag(event) {
    if (drag?.id !== event.pointerId) return;
    if (drag.moved) {
      drag.y = event.clientY;
      moveToPointer();
    }
    finishDrag(false);
  }

  function cancelDrag(event) {
    if (drag?.id === event.pointerId) finishDrag(true);
  }

  function moveWithButton(event) {
    const button = event.target.closest('button[data-move-plan]');
    const row = button?.closest('li[data-plan-id]');
    if (drag || row?.parentElement !== list || button.disabled) return;
    const up = button.dataset.movePlan === 'up';
    if (up) row.previousElementSibling.before(row);
    else row.nextElementSibling.after(row);
    commitOrder();
    const nextButton = button.disabled ? row.querySelector(`button[data-move-plan="${up ? 'down' : 'up'}"]`) : button;
    nextButton.focus();
  }

  list.addEventListener('pointerdown', startDrag, options);
  list.addEventListener('pointermove', moveDrag, options);
  list.addEventListener('pointerup', dropDrag, options);
  list.addEventListener('pointercancel', cancelDrag, options);
  list.addEventListener('lostpointercapture', cancelDrag, options);
  list.addEventListener('click', moveWithButton, options);
  updateButtons();

  return () => {
    listeners.abort();
    finishDrag(true);
  };
}
