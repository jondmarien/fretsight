import { type SongAnalysis, SongAnalysisSchema } from "@fretsight/schema";
import demo from "../../../fixtures/demo-song.json";

/** A fresh, validated copy of the shared fixture. */
export const demoSong = (): SongAnalysis => SongAnalysisSchema.parse(structuredClone(demo));
