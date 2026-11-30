import { ObservatoryStatusCard } from "@/components/observatory-status-card";

export default function HomePage() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden px-6 py-16">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(125,211,252,0.14),transparent_55%)]"
      />
      <ObservatoryStatusCard />
    </main>
  );
}
