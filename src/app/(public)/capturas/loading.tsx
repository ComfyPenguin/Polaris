export default function CapturasLoading() {
  return (
    <main id="contenido-principal" tabIndex={-1} className="min-h-dvh outline-none">
      <div
        className="mx-auto max-w-7xl space-y-8 px-4 pt-24 pb-16 sm:px-8 sm:pt-28"
        aria-busy="true"
        aria-label="Cargando archivo de capturas"
      >
        <div className="max-w-2xl space-y-3">
          <div className="bg-card h-10 w-72 animate-pulse rounded-lg sm:h-12 sm:w-96" />
          <div className="bg-card/80 h-5 w-full max-w-xl animate-pulse rounded-md" />
        </div>

        <div className="border-border/60 bg-card/60 h-32 animate-pulse rounded-2xl border" />

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <div
              key={index}
              className="border-border/60 bg-card/60 aspect-[3/3.5] animate-pulse rounded-2xl border"
            />
          ))}
        </div>
      </div>
    </main>
  );
}
