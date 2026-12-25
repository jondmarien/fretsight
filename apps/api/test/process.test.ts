import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../src/db/client.ts";
import * as schema from "../src/db/schema.ts";

// The two programs people actually run, each as its own process with a database on disk.

const root = join(import.meta.dir, "..");
const secrets = {
  AUTH_SECRET: "a".repeat(40),
  WORKER_TOKEN: "b".repeat(40),
  SECRETS_KEY: "c".repeat(40),
};

const run = (file: string, args: string[], env: Record<string, string>) =>
  Bun.spawn([process.execPath, "--no-env-file", join(root, "src", file), ...args], {
    cwd: root,
    env: {
      ...process.env,
      AUTH_SECRET: "",
      WORKER_TOKEN: "",
      SECRETS_KEY: "",
      // These are the real programs, so nothing here may be able to spend money.
      OPENAI_API_KEY: "",
      WEB_DIST: "",
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });

async function withFolder(use: (folder: string) => Promise<void>): Promise<void> {
  const folder = await mkdtemp(join(tmpdir(), "fretsight-run-"));
  try {
    await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

async function freePort(): Promise<number> {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = probe;
  await probe.stop(true);
  return port ?? 0;
}

async function untilHealthy(origin: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const healthy = await fetch(`${origin}/healthz`).then(
      (response) => response.ok,
      () => false,
    );
    if (healthy) return;
    await Bun.sleep(100);
  }
  throw new Error("The server did not start");
}

test("an invite from the command line opens the first, admin, account", async () => {
  await withFolder(async (folder) => {
    const cli = run("cli.ts", ["invite"], { DATA_DIR: folder });
    const code = (await new Response(cli.stdout).text()).trim();
    expect(await cli.exited).toBe(0);
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const env = { ...secrets, DATA_DIR: folder, PORT: String(port), HOST: "127.0.0.1" };
    const server = run("main.ts", [], { ...env, PUBLIC_URL: origin });
    try {
      await untilHealthy(origin);
      const signUp = await fetch(`${origin}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin, "x-invite-code": code },
        body: JSON.stringify({ email: "a@example.com", password: "long-enough-1", name: "A" }),
      });
      expect(signUp.status).toBe(200);
      const cookie = signUp.headers.getSetCookie()[0]?.split(";")[0] ?? "";
      const session = await fetch(`${origin}/api/auth/get-session`, { headers: { cookie } });
      expect(await session.json()).toMatchObject({ user: { role: "admin" } });
    } finally {
      server.kill();
      await server.exited;
    }
    const output = await new Response(server.stdout).text();
    expect(output).toContain("listening");
    expect(output).not.toContain(code);
    expect(output).not.toContain(secrets.AUTH_SECRET);
  });
}, 30_000);

// Windows has no polite signal to send to another process, so there `kill` ends it at once.
test.skipIf(process.platform === "win32")(
  "the server stops promptly while a worker is waiting for a job",
  async () => {
    await withFolder(async (folder) => {
      const port = await freePort();
      const origin = `http://127.0.0.1:${port}`;
      const env = { ...secrets, DATA_DIR: folder, PORT: String(port), HOST: "127.0.0.1" };
      const server = run("main.ts", [], env);
      try {
        await untilHealthy(origin);
        const waiting = fetch(`${origin}/worker/v1/lease`, {
          method: "POST",
          headers: { authorization: `Bearer ${secrets.WORKER_TOKEN}` },
          body: JSON.stringify({ worker: "w", kinds: ["analyze"] }),
        });
        await Bun.sleep(300);
        const start = performance.now();
        server.kill("SIGTERM");
        expect((await waiting).status).toBe(204);
        expect(await server.exited).toBe(0);
        expect(performance.now() - start).toBeLessThan(4000);
      } finally {
        server.kill("SIGKILL");
        await server.exited;
      }
    });
  },
  30_000,
);

test("the server refuses to start without its secrets and says which", async () => {
  await withFolder(async (folder) => {
    const server = run("main.ts", [], { DATA_DIR: folder });
    expect(await server.exited).toBe(1);
    const message = await new Response(server.stderr).text();
    expect(message).toContain("AUTH_SECRET");
    expect(message).toContain("WORKER_TOKEN");
    expect(message).toContain("SECRETS_KEY");
  });
}, 30_000);

test("a forgotten password can be reset from the command line, which signs out every device", async () => {
  await withFolder(async (folder) => {
    const env = { DATA_DIR: folder };
    await run("cli.ts", ["invite"], env).exited;
    const { db, close } = openDatabase(join(folder, "fretsight.db"));
    const person = { name: "A", createdAt: new Date(), updatedAt: new Date() };
    try {
      // As left behind by a crash halfway through a sign-up: an account without a password.
      const inviteId = db.select().from(schema.invite).get()?.id ?? "";
      db.insert(schema.user)
        .values({ ...person, id: "u", email: "a@example.com", inviteId })
        .run();
    } finally {
      close();
    }

    const reset = async (email: string) => {
      const cli = run("cli.ts", ["reset-password", email], env);
      const [code, out, errors] = await Promise.all([
        cli.exited,
        new Response(cli.stdout).text(),
        new Response(cli.stderr).text(),
      ]);
      // Which database it was matters when there are two installations.
      expect(errors).toContain(folder);
      return { code, out: out.trim() };
    };
    const first = await reset(" A@Example.com ");
    const second = await reset("a@example.com");
    expect([first.code, second.code]).toEqual([0, 0]);
    expect(second.out).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(await reset("nobody@example.com")).toEqual({ code: 1, out: "" });

    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const settings = { ...secrets, ...env, PORT: String(port), HOST: "127.0.0.1" };
    const server = run("main.ts", [], { ...settings, PUBLIC_URL: origin });
    try {
      await untilHealthy(origin);
      const signIn = (password: string) =>
        fetch(`${origin}/api/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json", origin },
          body: JSON.stringify({ email: "a@example.com", password }),
        });
      expect((await signIn(first.out)).status).toBe(401);
      const signedIn = await signIn(second.out);
      expect(signedIn.status).toBe(200);
      const cookie = signedIn.headers.getSetCookie()[0]?.split(";")[0] ?? "";
      const songs = () => fetch(`${origin}/api/songs`, { headers: { cookie } });
      expect((await songs()).status).toBe(200);
      await reset("a@example.com");
      expect((await songs()).status).toBe(401);
    } finally {
      server.kill();
      await server.exited;
    }
  });
}, 60_000);

test("a backup is made while the server runs, and restored only once it has stopped", async () => {
  await withFolder(async (folder) => {
    const env = { DATA_DIR: join(folder, "data") };
    const cli = async (...args: string[]) => {
      const child = run("cli.ts", args, env);
      const [code, out, errors] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return { code, out: out.trim(), errors };
    };
    expect(await cli("backup", join(folder, "backups"))).toMatchObject({ code: 1, out: "" });
    await cli("invite");

    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const server = run("main.ts", [], {
      ...secrets,
      ...env,
      PORT: String(port),
      HOST: "127.0.0.1",
    });
    let backup: string;
    try {
      await untilHealthy(origin);
      const made = await cli("backup", join(folder, "backups"));
      expect(made.code).toBe(0);
      backup = made.out;
      expect(made.errors).toContain("0 accounts, 0 songs, 0 audio files");
      const refused = await cli("restore", backup);
      expect(refused.code).toBe(1);
      expect(refused.errors).toContain("still running");
      expect((await fetch(`${origin}/healthz`)).ok).toBe(true);
    } finally {
      server.kill();
      await server.exited;
    }
    await cli("invite");
    const invites = (): number => {
      const { db, close } = openDatabase(join(env.DATA_DIR, "fretsight.db"));
      try {
        return db.select().from(schema.invite).all().length;
      } finally {
        close();
      }
    };
    expect(invites()).toBe(2);
    const restored = await cli("restore", backup);
    expect(restored.errors).toContain("before-restore-");
    expect(restored.code).toBe(0);
    expect(invites()).toBe(1);
    for (const wrong of [
      ["backup"],
      ["restore"],
      ["backup", "a", "b"],
      ["backup", "--no-audio"],
      ["backup", "a", "--quiet"],
      ["restore", "a", "--no-audio"],
    ])
      expect((await cli(...wrong)).code).toBe(2);
  });
}, 90_000);

test("an unknown command prints the usage", async () => {
  const cli = run("cli.ts", ["frobnicate"], {});
  expect(await cli.exited).toBe(2);
  expect(await new Response(cli.stderr).text()).toContain("Usage:");
}, 30_000);

test("resetting a password does not create a database where there is none", async () => {
  await withFolder(async (folder) => {
    const cli = run("cli.ts", ["reset-password", "a@example.com"], { DATA_DIR: folder });
    expect(await cli.exited).toBe(1);
    expect(await new Response(cli.stderr).text()).toContain(folder);
    expect(await readdir(folder)).toEqual([]);
  });
}, 30_000);
