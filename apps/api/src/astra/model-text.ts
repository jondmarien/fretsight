// Words from strangers go into prompts, and Astra's words go to players and, through shared songs, to
// people without an account. A video title could ask Astra to advertise something, so links never pass.

const WHITESPACE_IN_LINE = /[^\S\n]+/g;
/** Control and format characters, except line breaks and the joiners that emoji and some scripts need. */
const INVISIBLE = /[[\p{Cc}\p{Cf}]--[\n\u200c\u200d]]/gv;
/** Common endings only: any word after a dot could be one, and "slowly.Then" is no link. */
const ENDINGS =
  "com|net|org|io|co|ai|app|dev|gg|info|biz|xyz|ly|me|tv|cc|link|site|online|shop|store|club|top|live|page|web|ru|cn|uk|de";
/** Every repetition before the telling part is bounded, or one endless word would take minutes. */
const LINK = new RegExp(
  [
    String.raw`[a-z][a-z\d+.-]{0,30}:\/\/\S+`,
    String.raw`www\.\S+`,
    String.raw`[\w.+-]{1,64}@[\w-]{1,63}\.[\w.-]+`,
    String.raw`[\p{L}\d-]{1,63}(?:\.[\p{L}\d-]{1,63}){0,4}\.(?:${ENDINGS})(?![\p{L}\d])(?:[\/:?#]\S*)?`,
    String.raw`[\p{L}\d-]{1,63}\.\p{L}{2,20}\/\S+`,
  ].join("|"),
  "giu",
);

/** Readable text that may have several lines. Links are replaced. */
export const cleanAnswer = (text: string): string =>
  text
    .replace(WHITESPACE_IN_LINE, " ")
    .replace(INVISIBLE, "")
    .replace(LINK, "[link removed]")
    .trim();

/** One line of readable text, or null when it is empty or has a link in it. */
export function cleanLine(text: string): string | null {
  const line = text.replace(/\s+/g, " ").replace(INVISIBLE, "").trim();
  return line === "" || line.search(LINK) >= 0 ? null : line;
}
