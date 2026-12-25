import { z } from "zod";

const KEY = "fretsight-trainer";
const percent = z.int().min(50).max(125);
const rounds = z.int().min(1).max(10);
const SavedSchema = z.object({
  kind: z.enum(["build", "alternate"]),
  build: z.object({
    kind: z.literal("build"),
    from: percent,
    to: percent,
    step: z.int().min(1).max(25),
    rounds,
  }),
  alternate: z.object({ kind: z.literal("alternate"), slow: percent, fast: percent, rounds }),
});
/** Both ways to train, as they were set last, and which one was used. */
export type SavedPlans = z.infer<typeof SavedSchema>;

export const FIRST_PLANS: SavedPlans = {
  kind: "build",
  build: { kind: "build", from: 60, to: 100, step: 5, rounds: 2 },
  alternate: { kind: "alternate", slow: 60, fast: 100, rounds: 2 },
};

export function savedPlans(): SavedPlans {
  try {
    return SavedSchema.parse(JSON.parse(localStorage.getItem(KEY) ?? ""));
  } catch {
    return FIRST_PLANS;
  }
}

export function savePlans(plans: SavedPlans): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(plans));
  } catch {
    // Without storage they are set anew each time.
  }
}

/** How long all rounds take, or null when they go on until somebody stops them. */
export function trainingMs(
  loopMs: number,
  total: number | null,
  speedOf: (round: number) => number,
): number | null {
  if (total === null) return null;
  return Array.from({ length: total }, (_, round) => loopMs / speedOf(round)).reduce(
    (sum, ms) => sum + ms,
    0,
  );
}
