'use client';

import { useEffect, useRef } from 'react';

/** The artwork moves independently of the title, buttons and keyboard focus. */
export function DamascusScene() {
  const scene = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const layer = scene.current;
    const panel = layer?.parentElement;
    if (!layer || !panel) return;

    const motion = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
    let frame = 0;
    const reset = () => {
      cancelAnimationFrame(frame);
      layer.style.removeProperty('transform');
    };
    const move = ({ clientX, clientY, pointerType }: PointerEvent) => {
      if (!motion.matches || pointerType === 'touch') return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = panel.getBoundingClientRect();
        const x = (clientX - rect.left) / rect.width - 0.5;
        const y = (clientY - rect.top) / rect.height - 0.5;
        layer.style.transform =
          `perspective(1100px) translate3d(${x * -12}px,${y * -6}px,6px) rotateY(${x * 1.6}deg) rotateX(${y * -2}deg)`;
      });
    };

    panel.addEventListener('pointermove', move);
    panel.addEventListener('pointerleave', reset);
    panel.addEventListener('pointercancel', reset);
    motion.addEventListener('change', reset);
    return () => {
      reset();
      panel.removeEventListener('pointermove', move);
      panel.removeEventListener('pointerleave', reset);
      panel.removeEventListener('pointercancel', reset);
      motion.removeEventListener('change', reset);
    };
  }, []);

  return <div ref={scene} className="damascus-scene" aria-hidden="true" />;
}
