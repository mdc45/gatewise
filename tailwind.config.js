/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "var(--bg-canvas)",
        card: "var(--bg-card)",
        elevated: "var(--bg-elevated)",
        "border-subtle": "var(--border-subtle)",
        "border-hover": "var(--border-hover)",
        "text-heading": "var(--text-heading)",
        "text-kicker": "var(--text-kicker)",
        "text-primary": "var(--text-primary)",
        "text-secondary": "var(--text-secondary)",
        "text-muted": "var(--text-muted)",
        "accent-primary": "var(--accent-primary)",
        "accent-hover": "var(--accent-hover)",
        "accent-contrast": "var(--accent-contrast)",
        "status-easy": "var(--status-easy)",
        "status-medium": "var(--status-medium)",
        "status-hard": "var(--status-hard)"
      }
    }
  },
  plugins: []
};
