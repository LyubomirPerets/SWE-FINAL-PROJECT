import { useTheme } from '../hooks/useTheme';
import './ThemeToggle.css';

/** Moon · switch · sun. Knob on the left is dark, on the right is light. */
export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  const light = theme === 'light';
  return (
    <button
      type="button"
      className="theme-toggle"
      role="switch"
      aria-checked={light}
      aria-label="Light mode"
      title={light ? 'Switch to dark mode' : 'Switch to light mode'}
      onClick={() => setTheme(light ? 'dark' : 'light')}
    >
      <svg className="theme-icon theme-moon" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a7 7 0 0 0 10.7 10.7z" />
      </svg>
      <span className="theme-track" aria-hidden="true">
        <span className="theme-knob" />
      </span>
      <svg className="theme-icon theme-sun" viewBox="0 0 24 24" aria-hidden="true">
        <g className="theme-sun-rays">
          <rect x="5.5" y="5.5" width="13" height="13" />
          <rect x="5.5" y="5.5" width="13" height="13" transform="rotate(45 12 12)" />
        </g>
        <circle cx="12" cy="12" r="4.5" />
      </svg>
    </button>
  );
}
