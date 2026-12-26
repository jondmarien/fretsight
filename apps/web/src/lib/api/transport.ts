import { DEMO } from "../demo.ts";
import { RequestError } from "./errors.ts";
import { type SendFile, sendFileWithProgress } from "./upload.ts";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Everything the app asks a server goes through here. In the demo nothing leaves the browser. */
export const request: Fetch =
  import.meta.env.MODE === "demo"
    ? async (url, init) => (await import("../../demo/server.ts")).answer(url, init)
    : (url, init) => fetch(url, init);

export const sendFile: SendFile = DEMO
  ? () => Promise.reject(new RequestError("demo_only", 0, "The demo takes no files"))
  : sendFileWithProgress;
