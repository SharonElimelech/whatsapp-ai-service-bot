import axios from "axios";

/**
 * Sends the callback request to the business webhook (Make.com / Zapier / n8n).
 * The payload is flat and stable so it's easy to map in a no-code tool.
 */
export async function notifyBusiness({
  customerPhone,
  customerName,
  preferredDay,
  preferredTime,
  issueSummary,
}) {
  const url = process.env.BUSINESS_WEBHOOK_URL;
  if (!url) {
    console.warn("[notify] BUSINESS_WEBHOOK_URL not set; skipping POST");
    return { skipped: true };
  }

  const payload = {
    customer_phone: customerPhone, // authoritative, from the WhatsApp payload
    customer_name: customerName || "",
    preferred_day: preferredDay,
    preferred_time: preferredTime,
    issue_summary: issueSummary,
    requested_at: new Date().toISOString(),
  };

  try {
    const { data } = await axios.post(url, payload, {
      headers: { "Content-Type": "application/json" },
      timeout: 10000,
    });
    console.log("[notify] callback sent for", customerPhone);
    return { ok: true, data };
  } catch (err) {
    console.error("[notify] webhook POST failed", err.response?.data || err.message);
    throw err;
  }
}

/**
 * Fire-and-forget alert to the business owner when something breaks (a send
 * fails, the handler throws). Routed through the same webhook with type:"alert".
 */
export async function alertAdmin(text, context = {}) {
  const url = process.env.BUSINESS_WEBHOOK_URL;
  if (!url) return;
  try {
    await axios.post(
      url,
      { type: "alert", text, context, at: new Date().toISOString() },
      { headers: { "Content-Type": "application/json" }, timeout: 10000 }
    );
  } catch (err) {
    console.error("[notify] admin alert failed", err.response?.data || err.message);
  }
}
