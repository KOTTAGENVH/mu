import crypto from "crypto";

const encryption_key = process.env.ENCRYPTION_KEY || "";
const iv_length = 12;
const tag_length = 16;

export function encrypt(text: string): string {
  if (!encryption_key) {
    throw new Error("ENCRYPTION_KEY is missing");
  }
  if (!/^[0-9a-fA-F]{64}$/.test(encryption_key)) {
    throw new Error(
      "Invalid ENCRYPTION_KEY. It must be 64 hex characters (32 bytes).",
    );
  }

  const key = Buffer.from(encryption_key, "hex");
  const iv = crypto.randomBytes(iv_length);

  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: tag_length,
  });

  const encrypted = Buffer.concat([
    cipher.update(text, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  return [iv, tag, encrypted].map((b) => b.toString("hex")).join(":");
}
