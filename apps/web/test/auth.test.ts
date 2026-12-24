import { describe, expect, test } from "bun:test";
import { askAuth, AuthError, authMessage } from "../src/lib/auth.ts";

const failure = (request: Parameters<typeof askAuth>[0]) =>
  askAuth(request).then(
    () => null,
    (error: unknown) => error,
  );

describe("signing in and up", () => {
  test("a dead connection is explained instead of showing the browser's own words", async () => {
    const error = await failure(() => Promise.reject(new TypeError("Failed to fetch")));
    expect(error).toBeInstanceOf(AuthError);
    expect((error as AuthError).message).toContain("cannot be reached");
  });

  test("a refusal says what to do", async () => {
    const refused = { status: 403, code: "INVALID_INVITE" };
    const error = await failure(() => Promise.resolve({ data: null, error: refused }));
    expect((error as AuthError).message).toContain("invite code does not work");
  });

  test("the answer comes through when all is well", async () => {
    expect(await askAuth(() => Promise.resolve({ data: "ok", error: null }))).toBe("ok");
  });

  test("a wrong password does not reveal which half was wrong", () => {
    expect(authMessage(401, "INVALID_EMAIL_OR_PASSWORD")).toBe(
      "That email and password do not match.",
    );
  });
});
