import { REPOSITORY } from "../lib/demo.ts";

/** On top of every page of the demo, so that nobody expects their work to be kept. */
export function DemoBar() {
  return (
    <p className="demo-bar" data-testid="demo-bar">
      <strong>Demo.</strong> Nothing here is saved.{" "}
      <a className="link" href={REPOSITORY}>
        Get your own copy
      </a>
    </p>
  );
}
