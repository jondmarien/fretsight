/**
 * Writes the licences of everything the app ships into one file, which the web app serves as
 * `/third-party-notices.txt`. Run `bun run gen:notices` after a change of dependencies.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ROOT } from "./lib.ts";

export const NOTICES_FILE = join(ROOT, "apps", "web", "public", "third-party-notices.txt");

interface Package {
  name: string;
  version: string;
  licence: string;
  needs: string[];
  folder: string;
}

/**
 * Packages that forgot to include the text of their licence. Look at the package itself before adding
 * one here: this says that somebody has checked which licence it has.
 */
const FORGOTTEN: Record<string, string> = { "drizzle-orm": "Apache-2.0" };

/** Everything that is not a package: models are downloaded by the worker, the rest is in the web app. */
const CREDITS = `This list
---------
It covers the web app and its server. The worker, which works out the songs, is a program of its own
that never reaches a browser. Its Python packages are listed in apps/worker/uv.lock and are installed
with their own licences, which are also in the Docker image, next to each package. The image has
programs from Debian as well, such as ffmpeg, which is under the GPL. The file
/usr/share/doc/SOURCES.txt in it says where to get the source code of exactly those versions.

Models
------
The worker downloads these when it first runs. They are not part of this repository, and some may
only be used for things that are not commercial.

- Demucs, htdemucs_6s (Alexandre Defossez, Meta). Code: MIT. The author says that the licence of the
  weights "is not clear" and is likely CC BY-NC. https://github.com/adefossez/demucs
- guitar-gaps (Xavier Riley and others). Published as MIT. Trained on GAPS, a data set that "may be
  used only for non-commercial research purposes". https://arxiv.org/abs/2408.08653
- The network of guitar-gaps is the one of piano_transcription_inference. MIT, Copyright (c)
  Qiuqiang Kong. https://github.com/qiuqiangkong/piano_transcription_inference
- Beat This! (Francesco Foscarin, Jan Schlueter, Gerhard Widmer). MIT.
  https://github.com/CPJKU/beat_this
- lv-chordia (Music X Lab). MIT. https://pypi.org/project/lv-chordia/
- Basic Pitch (Spotify). Apache-2.0. https://github.com/spotify/basic-pitch

Data
----
- Results in docs/research are worked out from GuitarSet (Qingyang Xi and others), CC BY 4.0,
  https://creativecommons.org/licenses/by/4.0/. https://zenodo.org/records/3371780

Demo
----
Porch Light, its recordings, the illustrated sleeve and the Plucksight demo video are original
project materials, covered by the project's PolyForm Noncommercial licence.

Sound and music font
--------------------
Both come with alphaTab and are next to the web app, with their licences:
- /soundfont/LICENSE: SONiVOX, Copyright (c) 2004-2006 Sonic Network Inc., Apache-2.0
- /font/Bravura-OFL.txt: Bravura, Steinberg Media Technologies GmbH, SIL Open Font License 1.1

Source code of alphaTab
-----------------------
alphaTab is under the Mozilla Public License 2.0 and used without changes. Its source code is at
https://github.com/CoderLine/alphaTab`;

function readPackage(folder: string): Package {
  const about = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as {
    name: string;
    version?: string;
    license?: string;
    dependencies?: Record<string, string>;
  };
  return {
    name: about.name,
    version: about.version ?? "",
    licence: typeof about.license === "string" ? about.license : "see its text",
    needs: Object.keys(about.dependencies ?? {}),
    folder,
  };
}

const readText = (path: string): string =>
  readFileSync(path, "utf8").replace(/\r\n?/g, "\n").trim();

/** Our own licence asks that everybody who gets a part of the app gets this too. */
function ownNotice(): string {
  const licence = readText(join(ROOT, "LICENSE"));
  const notice = /^Required Notice: .+$/m.exec(licence)?.[0];
  if (!notice) throw new Error("LICENSE has no Required Notice.");
  return `This app\n--------\nPolyForm Noncommercial License 1.0.0\nhttps://polyformproject.org/licenses/noncommercial/1.0.0\n${notice}`;
}

/** Looks for a package the way an import does. */
function find(name: string, from: string): string | null {
  for (let folder = from; ; folder = dirname(folder)) {
    const candidate = join(folder, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    if (dirname(folder) === folder) return null;
  }
}

/** What the web app and the API need to run, without tools and without our own packages. */
export function shippedPackages(): Package[] {
  const found = new Map<string, Package>();
  const seen = new Set<string>();
  const visit = (folder: string): void => {
    if (seen.has(folder)) return;
    seen.add(folder);
    const current = readPackage(folder);
    if (!current.name.startsWith("@fretsight/"))
      found.set(`${current.name}@${current.version}`, current);
    for (const name of current.needs) {
      const next = find(name, folder);
      if (!next) throw new Error(`${name}, needed by ${current.name}, is not installed.`);
      visit(next);
    }
  };
  for (const app of ["web", "api"]) visit(realpathSync(join(ROOT, "apps", app)));
  return [...found.values()].sort((a, b) =>
    `${a.name}@${a.version}` < `${b.name}@${b.version}` ? -1 : 1,
  );
}

function licenceText({ name, licence, folder }: Package): string {
  const files = readdirSync(folder)
    .filter((file) => /^(licen[cs]e|copying|notice)/i.test(file))
    .sort();
  if (files.length === 0) {
    if (FORGOTTEN[name] !== licence)
      throw new Error(`${name} has no licence text. Check it, then add it to FORGOTTEN.`);
    return readText(join(import.meta.dir, "licences", `${licence}.txt`));
  }
  return files.map((file) => readText(join(folder, file))).join("\n\n");
}

export function notices(): string {
  const packages = shippedPackages();
  /** Many packages have exactly the same text, which is then there once. */
  const byText = new Map<string, string[]>();
  for (const entry of packages) {
    const text = licenceText(entry);
    const title = `${entry.name} ${entry.version} (${entry.licence})`;
    byText.set(text, [...(byText.get(text) ?? []), title]);
  }
  const line = "=".repeat(80);
  const texts = [...byText].map(
    ([text, titles]) => `${line}\n${titles.join("\n")}\n${line}\n\n${text}`,
  );
  return [
    "Notices",
    ownNotice(),
    "This app is built with the work of others. Their licences follow. This file is made by scripts/notices.ts.",
    CREDITS,
    ...texts,
    "",
  ].join("\n\n");
}

if (import.meta.main) {
  writeFileSync(NOTICES_FILE, notices());
  process.stdout.write(`${shippedPackages().length} packages in ${NOTICES_FILE}\n`);
}
