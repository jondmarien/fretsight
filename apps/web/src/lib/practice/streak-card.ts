import type { MarkedDay } from "./streak.ts";

/** A plectrum in a box of 24. */
export const PICK_PATH =
  "M12 21.5C9.8 21.5 3 11 3 6.7 3 3.7 7.4 2.5 12 2.5s9 1.2 9 4.2c0 4.3-6.8 14.8-9 14.8Z";

const SIZE = 1080;
const MIDDLE = SIZE / 2;
/** Fixed, so that a picture looks the same for everybody, whichever theme made it. */
const PAPER = "#f9f5ec";
const LINE = "#cfc7b6";
const INK = "#26211b";
const SOFT = "#5c544a";
const ORANGE = "#fb923c";
const SONG = '"Besley Variable", Georgia, serif';
const SANS = '"Atkinson Hyperlegible Next Variable", system-ui, sans-serif';

const dates = new Intl.DateTimeFormat("en", { day: "numeric", month: "long", year: "numeric" });

interface Card {
  days: number;
  since: string;
  week: readonly MarkedDay[];
}

export const cardText = ({ days, since }: Pick<Card, "days" | "since">) => ({
  title: days === 1 ? "day of guitar" : "days of guitar",
  since: `since ${dates.format(new Date(`${since}T12:00:00`))}`,
});

/** The number stands on the lines of a tab, like the number of a fret. */
export async function drawStreakCard(card: Card): Promise<Blob> {
  // A canvas does not wait for fonts, and silently takes another one.
  await Promise.all([
    document.fonts.load(`600 400px ${SONG}`, "0123456789"),
    document.fonts.load(`400 40px ${SANS}`),
    document.fonts.load(`700 40px ${SANS}`),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw.");
  const text = cardText(card);

  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, SIZE, SIZE);

  ctx.fillStyle = LINE;
  for (let string = 0; string < 6; string++) ctx.fillRect(0, 170 + string * 68, SIZE, 4);

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const number = String(card.days);
  let size = 420;
  do ctx.font = `600 ${size}px ${SONG}`;
  while (ctx.measureText(number).width > SIZE - 240 && (size -= 20) > 100);
  const {
    width,
    actualBoundingBoxAscent: up,
    actualBoundingBoxDescent: down,
  } = ctx.measureText(number);
  const baseline = 342 + (up - down) / 2;
  ctx.fillStyle = PAPER;
  ctx.fillRect(MIDDLE - width / 2 - 36, 150, width + 72, 384);
  ctx.fillStyle = INK;
  ctx.fillText(number, MIDDLE, baseline);

  ctx.font = `600 76px ${SONG}`;
  ctx.fillText(text.title, MIDDLE, 660);
  ctx.fillStyle = SOFT;
  ctx.font = `400 40px ${SANS}`;
  ctx.fillText(text.since, MIDDLE, 726);

  const pick = new Path2D(PICK_PATH);
  const step = 96;
  card.week.forEach(({ mark }, i) => {
    ctx.save();
    ctx.translate(MIDDLE + (i - (card.week.length - 1) / 2) * step - 36, 794);
    ctx.scale(3, 3);
    ctx.fillStyle = INK;
    ctx.strokeStyle = SOFT;
    ctx.lineWidth = 1.5;
    if (mark === "played") ctx.fill(pick);
    else if (mark === "none") ctx.fillRect(8, 10.5, 8, 1.5);
    else ctx.stroke(pick);
    ctx.restore();
  });

  drawBrand(ctx, 968);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The picture is empty."))),
      "image/png",
    ),
  );
}

/** The same as `BrandMark`, with the name next to it. */
function drawBrand(ctx: CanvasRenderingContext2D, top: number): void {
  ctx.font = `700 36px ${SANS}`;
  const name = "Plucksight";
  const mark = 48;
  const gap = 16;
  const left = MIDDLE - (mark + gap + ctx.measureText(name).width) / 2;
  ctx.fillStyle = INK;
  ctx.textAlign = "left";
  ctx.fillText(name, left + mark + gap, top + 37);
  ctx.save();
  ctx.translate(left, top);
  ctx.scale(mark / 32, mark / 32);
  ctx.fillStyle = ORANGE;
  ctx.beginPath();
  ctx.roundRect(0, 0, 32, 32, 6);
  ctx.fill();
  ctx.fillStyle = INK;
  for (const y of [8.5, 16, 23.5]) ctx.fillRect(7, y - 0.8, 18, 1.6);
  ctx.beginPath();
  ctx.arc(13, 16, 4.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
