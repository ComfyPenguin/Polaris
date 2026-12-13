import { Studio } from "./studio";

export const metadata = {
  title: "Gargantua · Laboratorio",
  description:
    "Explora el disco de acreción y la lente gravitatoria de un agujero negro supermasivo.",
  robots: { index: false, follow: false },
};

export default function GargantuaPage() {
  return <Studio />;
}
