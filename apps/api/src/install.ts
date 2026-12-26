import { randomBytes } from "node:crypto";
import { chown, copyFile, constants, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Beside the app in the Docker image, and in the repository. */
const COMPOSE = join(import.meta.dir, "..", "..", "..", "docker", "compose.images.yaml");
const SECRETS = ["AUTH_SECRET", "WORKER_TOKEN", "SECRETS_KEY"];

const envText =
  (): string => `# The secrets of your Plucksight. Keep a copy, but not next to your backups.
${SECRETS.map((name) => `${name}=${randomBytes(32).toString("hex")}`).join("\n")}
`;

/** Does what `make` does, but says whether the file was there already. That one is never touched. */
async function create(path: string, write: () => Promise<void>): Promise<boolean> {
  try {
    await write();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
  // Docker runs this as root, and then the files would not belong to whoever has to read them.
  if (process.getuid?.() === 0) {
    const owner = await stat(join(path, ".."));
    await chown(path, owner.uid, owner.gid);
  }
  return true;
}

/** Puts everything that Docker Compose needs into a folder: which images, and new secrets. */
export async function install(folder: string): Promise<{ compose: boolean; env: boolean }> {
  const compose = join(folder, "compose.yaml");
  const env = join(folder, ".env");
  return {
    compose: await create(compose, () => copyFile(COMPOSE, compose, constants.COPYFILE_EXCL)),
    // Only the owner may read it. Windows goes by the rights of the folder instead.
    env: await create(env, () => writeFile(env, envText(), { flag: "wx", mode: 0o600 })),
  };
}
