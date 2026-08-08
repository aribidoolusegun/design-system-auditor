import { useCallback, type PointerEvent as ReactPointerEvent } from 'react';
import { clampWindow } from '../../bridge/index';
import { postToSandbox } from '../hooks/useBridge';

/**
 * Corner drag handle — UI_SPEC.md §2.1, bounds 380–900 × 440–900.
 *
 * Figma plugin windows are not natively resizable; the plugin has to provide
 * the affordance and ask the sandbox to apply the size. Only `main/` can call
 * `figma.ui.resize`, so this reports a desired size and the sandbox clamps it.
 *
 * Clamped here as well as in the sandbox — not redundancy for its own sake.
 * Without it the handle keeps tracking the pointer past the limit and the
 * corner visibly detaches from the cursor.
 */
export function ResizeHandle(): React.JSX.Element {
  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);

    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = window.innerWidth;
    const startHeight = window.innerHeight;

    const onMove = (move: PointerEvent): void => {
      const size = clampWindow(
        startWidth + (move.clientX - startX),
        startHeight + (move.clientY - startY),
      );
      postToSandbox({ type: 'resize', width: size.width, height: size.height });
    };

    const onUp = (): void => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
  }, []);

  return (
    <div
      onPointerDown={onPointerDown}
      role="presentation"
      title="Resize"
      style={{
        position: 'fixed',
        right: 0,
        bottom: 0,
        width: 16,
        height: 16,
        cursor: 'nwse-resize',
        // Two hairlines suggesting a corner, in the same token as every other border.
        background:
          'linear-gradient(135deg, transparent 0 45%, var(--text-tertiary) 45% 55%, transparent 55% 70%, var(--text-tertiary) 70% 80%, transparent 80%)',
      }}
    />
  );
}
