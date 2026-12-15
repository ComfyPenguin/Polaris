export default function CaptureDetailLoading() {
  return (
    <main id="contenido-principal" tabIndex={-1} className="min-h-dvh outline-none">
      <div
        className="mx-auto max-w-7xl space-y-5 px-4 pt-20 pb-16 sm:px-8 sm:pt-24"
        aria-busy="true"
        aria-label="Cargando visor de captura"
      >
        <div className="bg-card h-5 w-36 animate-pulse rounded-md" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-8">
            <div className="border-border/60 bg-card/60 h-[56dvh] min-h-[380px] animate-pulse rounded-2xl border lg:h-[74dvh]" />
            <div className="border-border/60 bg-card/60 h-14 animate-pulse rounded-2xl border" />
          </div>
          <div className="border-border/60 bg-card/60 h-[540px] animate-pulse rounded-2xl border lg:col-span-4" />
        </div>
      </div>
    </main>
  );
}
