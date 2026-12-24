import type { AstraStatus, ErrorCode } from "@fretsight/schema";
import { RequestError } from "../api/errors.ts";
import { failureMessage } from "../messages.ts";
import { formatUsd } from "../money.ts";
import { UnsavedEditsError } from "./session.ts";

export interface AstraProblem {
  message: string;
  /** The most useful thing to do now. */
  next: "ask-again" | "settings" | null;
}

type Payer = Pick<AstraStatus, "source" | "capUsd"> | undefined;
export type KeyProblem = NonNullable<AstraStatus["problem"]>;

const NEXT_MONTH = "It starts again on the 1st.";

/** Words for a key that cannot be used. The way out depends on whose key it is. */
export function keyProblem(problem: KeyProblem, payer: Payer): AstraProblem {
  if (payer?.source === "server") {
    const messages: Record<KeyProblem, string> = {
      key_rejected:
        "OpenAI did not accept this server's key. Tell the person who runs it, or use a key of your own.",
      no_credit:
        "This server's OpenAI account is out of credit. Tell the person who runs it, or use a key of your own.",
      over_cap: `This server's budget for Astra is used up for this month. ${NEXT_MONTH} A key of your own works right away.`,
    };
    return { message: messages[problem], next: "settings" };
  }
  const cap = payer?.capUsd ? ` of ${formatUsd(payer.capUsd)}` : "";
  const messages: Record<KeyProblem, string> = {
    key_rejected: "OpenAI did not accept your key. It may have been deleted. Replace it to go on.",
    no_credit: "Your OpenAI account is out of credit. Add some there, then ask again.",
    over_cap: `The next request could pass your monthly limit${cap}. Raise the limit, or wait. ${NEXT_MONTH}`,
  };
  return { message: messages[problem], next: problem === "no_credit" ? "ask-again" : "settings" };
}

const KEY_PROBLEMS: Partial<Record<ErrorCode, KeyProblem>> = {
  astra_key_rejected: "key_rejected",
  astra_no_credit: "no_credit",
  astra_over_cap: "over_cap",
};

/** What to say about a question that got no answer. */
export function questionProblem(error: unknown, payer: Payer): AstraProblem {
  if (error instanceof UnsavedEditsError)
    return {
      message: "Your last edits are not saved yet, so Astra would see an old tab. Save them first.",
      next: "ask-again",
    };
  if (!(error instanceof RequestError))
    return { message: failureMessage(error), next: "ask-again" };
  const problem = KEY_PROBLEMS[error.code as ErrorCode];
  if (problem) return keyProblem(problem, payer);
  switch (error.code) {
    case "conflict":
      return {
        message:
          "This song changed somewhere else after you opened it. You are now looking at the newest version.",
        next: "ask-again",
      };
    case "astra_unavailable":
      return { message: "There is no key for Astra on your account any more.", next: "settings" };
    case "not_found":
    case "forbidden":
    case "unauthorized":
      return { message: failureMessage(error), next: null };
    default:
      return { message: failureMessage(error), next: "ask-again" };
  }
}
