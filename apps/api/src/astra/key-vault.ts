import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const VERSION = "v1";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Encrypts API keys for the database. The user id is authenticated along with each key, so a row copied
 * to another account cannot be opened there.
 */
export class KeyVault {
  readonly #key: Buffer;
  readonly #codeKey: Buffer;

  constructor(secretsKey: string) {
    const derive = (purpose: string) =>
      // The app's old name stays: with any other text here, no saved key could be opened again.
      Buffer.from(hkdfSync("sha256", secretsKey, "", `fretsight ${purpose} v1`, 32));
    this.#key = derive("astra-key");
    this.#codeKey = derive("person-code");
  }

  /** Always the same for one user, and without our secret nobody can tell whose it is. */
  codeFor(userId: string): string {
    return createHmac("sha256", this.#codeKey).update(userId).digest("base64url");
  }

  seal(userId: string, plaintext: string): string {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.#key, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(userId));
    const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return `${VERSION}.${Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64url")}`;
  }

  /** Null when the text was changed, belongs to another user, or was sealed with another secret. */
  open(userId: string, sealed: string): string | null {
    const [version, data = ""] = sealed.split(".");
    const bytes = Buffer.from(data, "base64url");
    if (version !== VERSION || bytes.length <= NONCE_BYTES + TAG_BYTES) return null;
    const nonce = bytes.subarray(0, NONCE_BYTES);
    const decipher = createDecipheriv(ALGORITHM, this.#key, nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(userId));
    decipher.setAuthTag(bytes.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
    try {
      const body = bytes.subarray(NONCE_BYTES + TAG_BYTES);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
}
