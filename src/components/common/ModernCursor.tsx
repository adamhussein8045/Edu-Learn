import { useEffect, useRef } from 'react';

const INTERACTIVE_SELECTOR =
  'a, button, [role="button"], label[for], summary, [data-cursor="interactive"]';
const TEXT_INPUT_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [data-cursor="text"]';

export function ModernCursor() {
  const ringRef = useRef<HTMLDivElement | null>(null);
  const dotRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!finePointer || reducedMotion) return;

    const ring = ringRef.current;
    const dot = dotRef.current;
    if (!ring || !dot) return;

    let mouseX = -100;
    let mouseY = -100;
    let ringX = -100;
    let ringY = -100;
    let visible = false;
    let rafId = 0;

    const setVisibility = (show: boolean) => {
      visible = show;
      const opacity = show ? '1' : '0';
      ring.style.opacity = opacity;
      dot.style.opacity = opacity;
    };

    const tick = () => {
      ringX += (mouseX - ringX) * 0.24;
      ringY += (mouseY - ringY) * 0.24;
      ring.style.transform = `translate3d(${ringX}px, ${ringY}px, 0)`;
      dot.style.transform = `translate3d(${mouseX}px, ${mouseY}px, 0)`;
      rafId = window.requestAnimationFrame(tick);
    };

    const onMouseMove = (e: MouseEvent) => {
      mouseX = e.clientX;
      mouseY = e.clientY;

      const target = e.target as HTMLElement | null;
      const inTextInput = Boolean(target?.closest(TEXT_INPUT_SELECTOR));
      if (inTextInput) {
        setVisibility(false);
        return;
      }

      if (!visible) {
        ringX = mouseX;
        ringY = mouseY;
        setVisibility(true);
      }

      const isInteractive = Boolean(target?.closest(INTERACTIVE_SELECTOR));
      ring.classList.toggle('is-hover', isInteractive);
      dot.classList.toggle('is-hover', isInteractive);
    };

    const onMouseDown = () => {
      ring.classList.add('is-pressed');
    };
    const onMouseUp = () => {
      ring.classList.remove('is-pressed');
    };
    const onMouseLeave = () => {
      setVisibility(false);
    };

    setVisibility(false);
    rafId = window.requestAnimationFrame(tick);
    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('mousedown', onMouseDown, { passive: true });
    window.addEventListener('mouseup', onMouseUp, { passive: true });
    document.addEventListener('mouseleave', onMouseLeave);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('mouseleave', onMouseLeave);
    };
  }, []);

  return (
    <>
      <div ref={ringRef} className="edu-cursor-ring opacity-0" aria-hidden="true" />
      <div ref={dotRef} className="edu-cursor-dot opacity-0" aria-hidden="true" />
    </>
  );
}
