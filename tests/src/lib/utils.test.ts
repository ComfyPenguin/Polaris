import { describe, expect, it } from "vitest";
import { cn } from "@/lib/utils";

describe("cn", () => {
  it("merges conditional classes and resolves conflicting Tailwind utilities", () => {
    const result = cn("px-2 py-1 text-sm", false && "hidden", "px-4 font-mono");
    expect(result).toBe("py-1 text-sm px-4 font-mono");
  });
});
