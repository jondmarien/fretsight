import { expect, test } from "bun:test";
import { withSetting } from "./lib.ts";

test("one setting changes and the rest of the file stays", () => {
  const env = "# PIPELINE=old\nSECRET=a$&b\nPIPELINE=fixture\nPORT=1\n";
  expect(withSetting(env, "PIPELINE", "real")).toBe(
    "# PIPELINE=old\nSECRET=a$&b\nPIPELINE=real\nPORT=1\n",
  );
});

test("a setting that is missing goes at the end", () => {
  expect(withSetting("PORT=1", "PIPELINE", "real")).toBe("PORT=1\nPIPELINE=real\n");
  expect(withSetting("", "PIPELINE", "real")).toBe("PIPELINE=real\n");
});

test("Windows line endings survive", () => {
  expect(withSetting("PIPELINE=fixture\r\nPORT=1\r\n", "PIPELINE", "real")).toBe(
    "PIPELINE=real\r\nPORT=1\r\n",
  );
});
