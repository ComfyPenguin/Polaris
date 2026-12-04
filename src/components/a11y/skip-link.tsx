interface SkipLinkProps {
  readonly href?: string;
  readonly label?: string;
}

/**
 * Keyboard-first skip link allowing immediate jump to `#contenido-principal` (WCAG 2.4.1).
 */
export function SkipLink({
  href = "#contenido-principal",
  label = "Saltar al contenido principal",
}: SkipLinkProps) {
  return (
    <a
      href={href}
      className="bg-primary text-primary-foreground focus-visible:ring-ring fixed top-3 left-4 z-50 -translate-y-20 rounded-md px-4 py-2 text-sm font-semibold shadow-lg transition-transform duration-150 focus:translate-y-0 focus-visible:ring-2"
    >
      {label}
    </a>
  );
}
