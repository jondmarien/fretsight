import { afterEach, beforeEach, expect, test } from "bun:test";
import { createInvite } from "../src/invites.ts";
import { user } from "../src/db/schema.ts";
import { cookiesOf, createHarness, type Harness, ORIGIN, PASSWORD } from "./harness.ts";

let harness: Harness;
beforeEach(async () => {
  harness = await createHarness();
});
afterEach(() => harness[Symbol.asyncDispose]());

const users = () => harness.db.select().from(user).all();

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  harness.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });

const signUpBody = (email: string, extra: object = {}) => ({
  email,
  password: PASSWORD,
  name: "A",
  ...extra,
});

test("a valid invite makes an account and signs it in", async () => {
  const response = await harness.signUp("first@example.com");
  expect(response.status).toBe(200);
  const cookie = response.headers.getSetCookie().join();
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("SameSite=Lax");
  const songs = await harness.request("/api/songs", { headers: { cookie: cookiesOf(response) } });
  expect(songs.status).toBe(200);
});

test("sign-up without an invite is refused", async () => {
  const response = await post("/api/auth/sign-up/email", signUpBody("x@example.com"));
  expect(response.status).toBe(403);
  expect(users()).toHaveLength(0);
});

test.each(["", "nope", "A".repeat(43), "' OR 1=1 --"])(
  "invite code %p is refused",
  async (code) => {
    expect((await harness.signUp("x@example.com", code)).status).toBe(403);
    expect(users()).toHaveLength(0);
  },
);

test("an invite works once", async () => {
  const { code } = createInvite(harness.db, harness.now());
  expect((await harness.signUp("a@example.com", code)).status).toBe(200);
  expect((await harness.signUp("b@example.com", code)).status).toBe(403);
  expect(users()).toHaveLength(1);
});

test("eight simultaneous sign-ups with one invite make one account", async () => {
  const { code } = createInvite(harness.db, harness.now());
  const attempts = Array.from({ length: 8 }, (_, i) => harness.signUp(`p${i}@example.com`, code));
  const statuses = (await Promise.all(attempts)).map((response) => response.status);
  expect(statuses.filter((status) => status === 200)).toHaveLength(1);
  expect(users()).toHaveLength(1);
});

test("a failed sign-up leaves the invite usable", async () => {
  await harness.signUp("taken@example.com");
  const { code } = createInvite(harness.db, harness.now());
  expect((await harness.signUp("taken@example.com", code)).ok).toBe(false);
  expect((await harness.signUp("free@example.com", code)).status).toBe(200);
});

test("an invite expires", async () => {
  const { code, expiresAt } = createInvite(harness.db, harness.now());
  harness.advance(expiresAt - harness.now() + 1);
  expect((await harness.signUp("late@example.com", code)).status).toBe(403);
});

test("without an invite, sign-up does not reveal which emails have accounts", async () => {
  await harness.signUp("taken@example.com");
  const known = await post("/api/auth/sign-up/email", signUpBody("taken@example.com"));
  const unknown = await post("/api/auth/sign-up/email", signUpBody("free@example.com"));
  expect(known.status).toBe(unknown.status);
  expect(await known.text()).toBe(await unknown.text());
});

test("only the first account is the admin, even when two are made at once", async () => {
  await Promise.all([harness.signUp("a@example.com"), harness.signUp("b@example.com")]);
  await harness.signUp("c@example.com");
  expect(users().filter((row) => row.role === "admin")).toHaveLength(1);
  expect(users()).toHaveLength(3);
});

test("nobody can make themselves admin", async () => {
  await harness.signUp("admin@example.com");
  const { code } = createInvite(harness.db, harness.now());
  await post(
    "/api/auth/sign-up/email",
    signUpBody("sneaky@example.com", { role: "admin", inviteId: "x" }),
    { "x-invite-code": code },
  );
  const member = await harness.client("member@example.com");
  await member.json("POST", "/api/auth/update-user", { role: "admin" });
  expect(users().filter((row) => row.role === "admin")).toMatchObject([
    { email: "admin@example.com" },
  ]);
  expect((await member.json("POST", "/api/invites", {})).status).toBe(403);
});

test("the admin can make invites; the database holds only the hash", async () => {
  const admin = await harness.client("admin@example.com");
  const response = await admin.send("POST", "/api/invites");
  expect(response.status).toBe(201);
  const { code } = (await response.json()) as { code: string };
  expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const dump = JSON.stringify(harness.db.query.invite.findMany().sync());
  expect(dump).not.toContain(code);
  expect((await harness.signUp("friend@example.com", code)).status).toBe(200);
});

test("signed-out requests get 401", async () => {
  for (const [method, path] of [
    ["GET", "/api/songs"],
    ["GET", "/api/songs/some-id"],
    ["GET", "/api/songs/some-id/tracks/original"],
    ["POST", "/api/songs/upload"],
    ["DELETE", "/api/songs/some-id"],
    ["POST", "/api/invites"],
  ] as const) {
    const response = await harness.request(path, { method, headers: { origin: ORIGIN } });
    expect([path, response.status]).toEqual([path, 401]);
  }
});

test("writes from another origin, or without one, are refused before anything runs", async () => {
  const owner = await harness.client("a@example.com");
  for (const origin of ["https://evil.example", "null", `${ORIGIN}.evil.example`, "HTTP://x"]) {
    const response = await owner.send("POST", "/api/songs/upload", {
      body: "abc",
      headers: { origin },
    });
    expect(response.status).toBe(403);
  }
  const headers = { cookie: owner.cookie };
  const missing = await harness.request("/api/songs/upload", {
    method: "POST",
    headers,
    body: "abc",
  });
  expect(missing.status).toBe(403);
  const login = await post("/api/auth/sign-in/email", {}, { origin: "https://evil.example" });
  expect(login.status).toBe(403);
  expect(await harness.mediaFiles()).toHaveLength(0);
});

test("password guessing is limited per address, whatever X-Forwarded-For claims", async () => {
  await harness.signUp("a@example.com");
  const guess = (i: number, address: string) =>
    post(
      "/api/auth/sign-in/email",
      { email: "a@example.com", password: `wrong-password-${i}` },
      {
        "x-test-address": address,
        "x-forwarded-for": `203.0.113.${i}`,
        "x-fretsight-client-address": `203.0.113.${i}`,
      },
    );
  const statuses: number[] = [];
  for (let i = 0; i < 12; i++) statuses.push((await guess(i, "198.51.100.7")).status);
  expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
  expect(statuses.slice(10)).toEqual([429, 429]);
  expect((await guess(99, "198.51.100.8")).status).toBe(401);
});

test("checking the session is not limited, because people behind one address share the count", async () => {
  const owner = await harness.client("a@example.com");
  const statuses = new Set<number>();
  for (let i = 0; i < 150; i++)
    statuses.add((await owner.send("GET", "/api/auth/get-session")).status);
  expect([...statuses]).toEqual([200]);
});

test("a huge sign-in request is refused without reading it all", async () => {
  const password = "x".repeat(100_000);
  const response = await post("/api/auth/sign-in/email", { email: "a@example.com", password });
  expect(response.status).toBe(413);
});

test("behind HTTPS the session cookie is Secure and browsers are told to stay on HTTPS", async () => {
  const origin = "https://songs.example.com";
  await using secure = await createHarness({ config: { publicOrigin: origin } });
  const { code } = createInvite(secure.db, secure.now());
  const response = await secure.request("/api/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin, "x-invite-code": code },
    body: JSON.stringify(signUpBody("a@example.com")),
  });
  expect(response.status).toBe(200);
  expect(response.headers.getSetCookie().every((cookie) => cookie.includes("Secure"))).toBe(true);
  expect(response.headers.get("strict-transport-security")).toContain("max-age=");
  const plain = await harness.request("/healthz");
  expect(plain.headers.get("strict-transport-security")).toBeNull();
});
