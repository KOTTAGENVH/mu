import { customEmail } from "@/config/customEmail";
import { NextResponse } from "next/server";
import { checkRateLimit } from "@/helper/rateLimiter";
import crypto from "crypto";
import User from "@/models/user";
import { encrypt } from "@/config/encryption";
import { decrypt } from "@/config/decryption";
import dbConnect from "@/config/dbConnect";
import { validateCookie } from "../cookieValidator/validateCookie";
import { isAllowed } from "@/helper/origin_helper";
import { getClientIp } from "@/helper/ipChecker";
import { CookieGenerator } from "../cookierGenerator/generateCookie";
import { AuthEvent } from "@/models/authLog";
import { logAuthEvent } from "@/helper/authLogHelp";

//Handle token verification and sending login URL email
export async function POST(req: Request) {
  await dbConnect();
  try {
    if (!isAllowed(req)) {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { message: "Invalid JSON payload" },
        { status: 400 },
      );
    }

    const { ip } = await getClientIp(req);
    const { token } = body;
    const email = process.env.EMAIL || "";
    const isSixDigitData = /^\d{6}$/.test(token);

    if (!token || typeof token !== "string" || !isSixDigitData) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid token format. Expected a 6 digit code.",
        },
        { status: 400 },
      );
    }

    const globalOk = await checkRateLimit(
      "totp-global",
      "totp-auth",
      10,
      15 * 60 * 1000,
    );

    const ipOk = await checkRateLimit(ip, `totp-ip`, 5, 15 * 60 * 1000);

    if (!globalOk || !ipOk) {
      return NextResponse.json(
        {
          success: false,
          message: "Too many login attempts. Please try again in 15 minutes.",
        },
        { status: 429 },
      );
    }

    const user = await User.findOne({ email });

    if (!user) {
      return NextResponse.json(
        { success: false, message: "User not found" },
        { status: 404 },
      );
    }

    const plainSecret = decrypt(user.token);
    const matchedCounter = verifyToken(token, plainSecret);

    if (matchedCounter === null) {
      await logAuthEvent(AuthEvent.FAILED_LOGIN, ip);
      return NextResponse.json(
        { success: false, message: "Invalid Token" },
        { status: 401 },
      );
    }

    const claimed = await User.findOneAndUpdate(
      {
        email,
        $or: [
          { lastUsedCounter: { $exists: false } },
          { lastUsedCounter: { $lt: matchedCounter } },
        ],
      },
      {
        $set: { lastUsedCounter: matchedCounter, verified: true },
      },
      { new: true },
    );

    if (!claimed) {
      await logAuthEvent(AuthEvent.FAILED_LOGIN, ip);
      return NextResponse.json(
        { success: false, message: "Invalid Token" },
        { status: 401 },
      );
    }

    await logAuthEvent(AuthEvent.LOGIN, ip);

    await sendLoginNotifEmail(ip);

    const cookie = await CookieGenerator(email, ip);

    return NextResponse.json(
      { success: true },
      {
        status: 201,
        headers: { "Set-Cookie": cookie },
      },
    );
  } catch (error: unknown) {
    if (error instanceof Error) {
      console.error("error message: ", error.message);
      return NextResponse.json(
        {
          success: false,
          message: "Sorry an error occurred while verifying the token.",
        },
        { status: 500 },
      );
    }
  }
  return NextResponse.json(
    { success: false, message: "An unexpected error occurred" },
    { status: 500 },
  );
}

//Generate secret for 2FA setup
export async function GET(req: Request) {
  await dbConnect();
  try {
    if (!isAllowed(req)) {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }

    const userCount = await User.countDocuments();
    const userVerified = await User.findOne({ verified: true });
    const validationResult = await validateCookie(req);
    if (validationResult.valid) {
      return NextResponse.json({ success: true, message: "authenticated" });
    } else if (
      (userCount === 0 || !userVerified) &&
      process.env.ALLOW_TOTP_SETUP === "true"
    ) {
      const secret = generateSecret();
      const email = process.env.EMAIL || "";
      if (!email) {
        throw new Error("EMAIL environment variable is not set.");
      }
      const issuer = "MUByNowenKottage";
      const label = `${issuer}:${email}`;
      const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}`;
      const encryptedSecret = encrypt(secret);

      await User.deleteMany({});

      await User.create({
        email: email,
        token: encryptedSecret,
        backupCodes: [],
        verified: false,
      });

      return NextResponse.json({ secret, otpauthUrl });
    } else {
      return NextResponse.json({ success: true });
    }
  } catch (error: unknown) {
    if (error instanceof Error) {
      console.error("error message: ", error.message);
      return NextResponse.json(
        {
          success: false,
          message: "Sorry an error occurred while generating the secret.",
        },
        { status: 500 },
      );
    }
  }
}

//Delete all users
export async function DELETE(req: Request) {
  await dbConnect();
  try {
    if (!isAllowed(req)) {
      return NextResponse.json({ message: "Forbidden" }, { status: 403 });
    }
    const validationResult = await validateCookie(req);
    if (validationResult.valid) {
      await User.deleteMany({});

      return NextResponse.json({ success: true });
    } else {
      return NextResponse.json({ success: false, message: "Unauthorized" });
    }
  } catch (error: unknown) {
    if (error instanceof Error) {
      console.error("error message: ", error.message);
      return NextResponse.json(
        {
          success: false,
          message: "Sorry an error occurred while deleting all users.",
        },
        { status: 500 },
      );
    }
  }
}

function toBase32(buffer: number[] | Uint8Array) {
  // 2^5 = 32
  const base32Chars = process.env.BASE_32 || "";
  let bits = 0;
  let value = 0;
  let output = "";

  if (!base32Chars) {
    throw new Error("BASE_32 environment variable is not set.");
  }

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += base32Chars[(value >>> (bits - 5)) & 31]; //Extract the top 5 bits and convert to Base32 character
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += base32Chars[(value << (5 - bits)) & 31];
  }
  return output;
}

function fromBase32(base32: string) {
  const base32Chars = process.env.BASE_32 || "";
  let bits = 0;
  let value = 0;
  const buffer = [];
  const cleanInput = base32.toUpperCase().replace(/=+$/, "");

  if (!base32Chars) {
    throw new Error("BASE_32 environment variable is not set.");
  }

  for (let i = 0; i < cleanInput.length; i++) {
    const val = base32Chars.indexOf(cleanInput[i]);
    if (val === -1) throw new Error("Invalid Base32 character");

    value = (value << 5) | val;
    bits += 5;
    while (bits >= 8) {
      buffer.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(buffer);
}

function generateSecret(length = 20) {
  const randomBuffer = crypto.randomBytes(length);
  return toBase32(new Uint8Array(randomBuffer));
}

//  function generateToken(secret: string) {
//   const key = fromBase32(secret);
//   const epoch = Math.floor(Date.now() / 1000.0);
//   const timeStep = 30;
//   const counter = Math.floor(epoch / timeStep);
//   const counterBuffer = Buffer.alloc(8);
//   counterBuffer.writeUInt32BE(counter, 4);

//   const hmac = crypto.createHmac("sha1", key);
//   hmac.update(counterBuffer);
//   const digest = hmac.digest();

//   const offset = digest[digest.length - 1] & 0xf;

//   const binary =
//     ((digest[offset] & 0x7f) << 24) |
//     ((digest[offset + 1] & 0xff) << 16) |
//     ((digest[offset + 2] & 0xff) << 8) |
//     (digest[offset + 3] & 0xff);

//   const otp = binary % 1000000;

//   return otp.toString().padStart(6, "0");
// }

function verifyToken(token: string, secret: string, window = 1): number | null {
  const key = fromBase32(secret);
  const epoch = Math.floor(Date.now() / 1000.0);
  const timeStep = 30;
  const currentCounter = Math.floor(epoch / timeStep);

  let matched: number | null = null;

  //drift window to allow for some time difference between client and server
  for (let i = -window; i <= window; i++) {
    const counter = currentCounter + i;
    const counterBuffer = Buffer.alloc(8);
    counterBuffer.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
    counterBuffer.writeUInt32BE(counter >>> 0, 4);

    const hmac = crypto.createHmac("sha1", key);
    hmac.update(counterBuffer);
    const digest = hmac.digest();

    const offset = digest[digest.length - 1] & 0xf;

    const binary =
      ((digest[offset] & 0x7f) << 24) |
      ((digest[offset + 1] & 0xff) << 16) |
      ((digest[offset + 2] & 0xff) << 8) |
      (digest[offset + 3] & 0xff);

    const otp = binary % 1000000;
    const generatedToken = otp.toString().padStart(6, "0");

    const tokenBuf = Buffer.from(token);
    const generatedBuf = Buffer.from(generatedToken);

    if (
      tokenBuf.length === generatedBuf.length &&
      crypto.timingSafeEqual(tokenBuf, generatedBuf)
    ) {
      matched = counter;
    }
  }

  return matched;
}
async function sendLoginNotifEmail(ip: string) {
  try {
    const email = process.env.EMAIL || "";
    const email2 = process.env.EMAIL2 || "";
    const brand = process.env.BRAND || "";

    if (!email) {
      throw new Error("EMAIL environment variable is not set.");
    }
    if (!brand) {
      throw new Error("BRAND environment variable is not set.");
    }

    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    const loginTime = new Date().toLocaleString("en-IN", {
      timeZone: timezone,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });

    await customEmail(
      [email, email2],
      `New login to ${brand}`,
      `A successful login happened at ${loginTime} (${timezone}) from IP: ${ip}.\n\n` +
        `If this wasn't you, delete the account and re-register your authenticator immediately.`,
      ip,
    );
    return;
  } catch (error: unknown) {
    if (error instanceof Error) {
      console.error("Login notification failed:", error.message);
    }
  }
}
