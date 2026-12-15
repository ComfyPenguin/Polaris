import Link from "next/link";
import { Telescope } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function CaptureNotFoundPage() {
  return (
    <main
      id="contenido-principal"
      tabIndex={-1}
      className="flex min-h-dvh items-center justify-center px-4 pt-20 pb-16 outline-none sm:px-8"
    >
      <div className="border-border/80 bg-card/85 flex max-w-lg flex-col items-center gap-5 rounded-2xl border px-6 py-12 text-center">
        <Telescope className="text-primary size-9" aria-hidden="true" />
        <div className="space-y-2">
          <h1 className="font-display text-foreground type-display text-2xl font-semibold sm:text-3xl">
            Captura no encontrada
          </h1>
          <p className="text-muted-foreground type-body text-sm">
            Esta astrofotografía no está disponible en el archivo público o todavía no ha sido
            publicada.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <Button asChild>
            <Link href="/capturas">Explorar galería</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Volver al observatorio</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
