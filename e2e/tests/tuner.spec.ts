import { expect, signUp, test } from "../helpers.ts";

/** Replaces the microphone by a tone of our choice. */
declare global {
  interface Window {
    play: (hz: number) => void;
  }
}

test("tells which string it hears, and when it is in tune", async ({ page }) => {
  await page.addInitScript(() => {
    const context = new AudioContext();
    const tone = new OscillatorNode(context, { type: "sawtooth", frequency: 82.41 });
    const out = context.createMediaStreamDestination();
    tone.connect(new GainNode(context, { gain: 0.3 })).connect(out);
    tone.start();
    window.play = (hz) => tone.frequency.setValueAtTime(hz, context.currentTime);
    navigator.mediaDevices.getUserMedia = async () => {
      await context.resume();
      return out.stream.clone();
    };
  });
  await signUp(page);
  await page.getByTestId("nav-tuner").click();

  const note = page.getByTestId("tuner-note");
  const advice = page.getByTestId("tuner-advice");
  await expect(note).toHaveText("E2");
  await expect(advice).toHaveText("In tune");

  await page.evaluate(() => window.play(108));
  await expect(note).toHaveText("A2");
  await expect(advice).toContainText("Too low");
  await page.evaluate(() => window.play(112));
  await expect(advice).toContainText("Too high");

  // In drop D the lowest string is a D.
  await page.getByTestId("tuner-tuning").selectOption({ label: "Drop D" });
  await page.evaluate(() => window.play(73.42));
  await expect(note).toHaveText("D2");
  await expect(advice).toHaveText("In tune");
});
