export type MicProblem = "insecure" | "unsupported" | "denied" | "missing" | "failed";

class MicError extends Error {
  constructor(readonly problem: MicProblem) {
    super(problem);
  }
}

/** Speech processing is switched off because it ruins a guitar. */
export async function openMicrophone(): Promise<MediaStream> {
  if (!window.isSecureContext) throw new MicError("insecure");
  if (!("mediaDevices" in navigator)) throw new MicError("unsupported");
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
}

export function problemFrom(error: unknown): MicProblem {
  if (error instanceof MicError) return error.problem;
  if (!(error instanceof DOMException)) return "failed";
  if (error.name === "NotAllowedError" || error.name === "SecurityError") return "denied";
  if (error.name === "NotFoundError" || error.name === "OverconstrainedError") return "missing";
  return "failed";
}
