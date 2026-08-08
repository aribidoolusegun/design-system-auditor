import { useEffect, useState } from 'react';

export type Theme = 'dark' | 'light';

/**
 * Follows Figma's active theme — UI_SPEC.md §13.2.
 *
 * `figma.showUI({ themeColors: true })` puts a `figma-dark` or `figma-light`
 * class on the iframe's documentElement and swaps it live when the user
 * changes Figma's appearance. We read it only as a light/dark signal and apply
 * our own tokens, per UI_SPEC.md §3.1.
 *
 * A MutationObserver rather than polling: the class changes rarely, and an
 * interval would burn frames in a panel that is meant to sit beside a canvas.
 */
export function useTheme(): Theme {
  const [theme, setTheme] = useState<Theme>(read);

  useEffect(() => {
    const apply = (next: Theme): void => {
      setTheme(next);
      document.documentElement.dataset.theme = next;
    };

    apply(read());

    const observer = new MutationObserver(() => {
      apply(read());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    return () => {
      observer.disconnect();
    };
  }, []);

  return theme;
}

function read(): Theme {
  // Default to dark. UI_SPEC.md §13.1 — dark first describes the design
  // process, and it is the safer default if the signal is ever absent.
  return document.documentElement.classList.contains('figma-light') ? 'light' : 'dark';
}
