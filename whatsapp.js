import crypto from "crypto";
import axios from "axios";

const API_VERSION = process.env.WHATSAPP_API_VERSION || "v21.0";
const PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;
const TOKEN = process.env.WHATSAPP_TOKEN;
const APP_SECRET = process.env.WHATSAPP_APP_SECRET;

const GRAPH_URL = `https://graph.facebook.com/${API_VERSION}/${PHONE_NUMBER_ID}/messages`;

/**
 * Webhook verification handshake (GET /webhook).
 * Meta calls this once when you save the webhook URL in the dashboard.
 */
export function verifyWebhook(req, res) {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    console.log("[whatsapp] webhook verified");
    return res.status(200).send(challenge);
  }
  console.warn("[whatsapp] webhook verification failed");
  return res.sendStatus(403);
}

/**
 * Verifies the X-Hub-Signature-256 header so only Meta can post to us.
 * Requires the RAW request body (see the express.json verify hook in server.js).
 * Returns true if valid (or if no APP_SECRET is configured, to ease local dev).
 */
export function verifySignature(req) {
  if (!APP_SECRET) return true; // dev fallback — always set APP_SECRET in production
  const signature = req.get("x-hub-signature-256");
  if (!signature || !req.rawBody) return false;

  const expected =
    "sha256=" +
    crypto.createHmac("sha256", APP_SECRET).update(req.rawBody).digest("hex");

  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

/**
 * Extracts a normalized message from a WhatsApp webhook payload.
 * Returns null for non-message events (status updates, etc.).
 *
 * Shape: { from, name, text, messageId }
 * `from` = customer's phone in international format (e.g. "15551234567").
 */
export function parseIncomingMessage(body) {
  try {
    const value = body?.entry?.[0]?.changes?.[0]?.value;
    const message = value?.messages?.[0];
    if (!message) return null; // e.g. delivery/read status callbacks

    const base = {
      from: message.from,
      name: value?.contacts?.[0]?.profile?.name || "",
      messageId: message.id,
    };

    // Extract the user's text across the message types we support. Quick-reply
    // template buttons arrive as type "button"; interactive reply/list buttons
    // as type "interactive" — treat them all as the customer's text.
    let text = null;
    if (message.type === "text") {
      text = message.text?.body;
    } else if (message.type === "button") {
      text = message.button?.text || message.button?.payload;
    } else if (message.type === "interactive") {
      const it = message.interactive;
      text = it?.button_reply?.title || it?.list_reply?.title || it?.list_reply?.description;
    }

    if (text == null || text === "") {
      // images, audio, documents, location, etc.
      return { ...base, text: "[unsupported message type]", unsupported: true };
    }
    return { ...base, text };
  } catch (err) {
    console.error("[whatsapp] parse error", err);
    return null;
  }
}

/**
 * Extracts delivery/read status updates from a webhook payload.
 * Returns an array of status strings (e.g. ["delivered"], ["read"], ["failed"]).
 */
export function parseStatuses(body) {
  try {
    const statuses = body?.entry?.[0]?.changes?.[0]?.value?.statuses;
    if (!Array.isArray(statuses)) return [];
    return statuses.map((s) => s.status).filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * Sends a text message back to a customer via the WhatsApp Cloud API.
 */
export async function sendTextMessage(to, text) {
  try {
    const { data } = await axios.post(
      GRAPH_URL,
      {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: { preview_url: false, body: text },
      },
      {
        headers: {
          Authorization: `Bearer ${TOKEN}`,
          "Content-Type": "application/json",
        },
      }
    );
    return data;
  } catch (err) {
    console.error("[whatsapp] send error", err.response?.data || err.message);
    throw err;
  }
}

/**
 * Normalizes a phone number to WhatsApp international format.
 * Example (Israeli local): 050-1234567 -> 972501234567.
 */
export function normalizePhone(raw) {
  let p = String(raw).replace(/[\s\-().+]/g, "");
  if (p.startsWith("00")) p = p.slice(2);
  if (p.startsWith("0") && p.length === 10) p = "972" + p.slice(1);
  if (p.length === 9 && p.startsWith("5")) p = "972" + p;
  return p;
}
