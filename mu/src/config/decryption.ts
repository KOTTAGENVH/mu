import crypto from "crypto";

const encryption_key = process.env.ENCRYPTION_KEY || "";
const iv_length = 12;
const tag_length = 16;

export function decrypt(payload: string): string {
  if (!encryption_key) {
    throw new Error("ENCRYPTION_KEY is missing");
  }
  if (!/^[0-9a-fA-F]{64}$/.test(encryption_key)) {
    throw new Error(
      "Invalid ENCRYPTION_KEY. It must be 64 hex characters (32 bytes).",
    );
  }

  const parts = payload.split(":");
  if (parts.length !== 3) throw new Error("Malformed ciphertext");

  const iv = Buffer.from(parts[0], "hex");
  const tag = Buffer.from(parts[1], "hex");
  const data = Buffer.from(parts[2], "hex");

  if (iv.length !== iv_length) throw new Error("Invalid IV");
  if (tag.length !== tag_length) throw new Error("Invalid auth tag");

  const key = Buffer.from(encryption_key, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: tag_length,
  });
  decipher.setAuthTag(tag);

  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString("utf8");
}
