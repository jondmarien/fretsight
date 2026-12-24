import { expect, test } from "bun:test";
import { authMessage } from "../src/lib/auth.ts";
import { localPath, looksLikeYouTube } from "../src/lib/forms.ts";

test("after signing in, only paths on this site are followed", () => {
  expect(localPath("/songs/abc?view=chords")).toBe("/songs/abc?view=chords");
  for (const bad of ["//evil.example", "https://evil.example", "/\\evil.example", "", undefined])
    expect(localPath(bad)).toBe("/");
});

test("recognises YouTube links people actually paste", () => {
  for (const good of [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10",
    "youtu.be/dQw4w9WgXcQ",
    " https://music.youtube.com/watch?v=dQw4w9WgXcQ ",
    "https://m.youtube.com/shorts/dQw4w9WgXcQ",
  ])
    expect(looksLikeYouTube(good)).toBe(true);
  for (const bad of [
    "",
    "dQw4w9WgXcQ",
    "https://youtube.com.evil.example/watch",
    "https://youtu.be/",
  ])
    expect(looksLikeYouTube(bad)).toBe(false);
});

test("sign-up problems say what to do", () => {
  expect(authMessage(403, "INVALID_INVITE")).toContain("invite code");
  expect(authMessage(429, undefined)).toContain("Wait");
  expect(authMessage(0, undefined)).toContain("cannot be reached");
});
