/**
 * The bot's knowledge base: the ONLY situations and solutions it is allowed to
 * offer. The system prompt forbids inventing anything outside this file — any
 * situation not covered here is escalated to a human callback.
 *
 * This is example/demo content for a generic support bot. Replace it with your
 * own situations, questions and approved solutions.
 */
export const SOLUTIONS = [
  {
    situation: "Customer can't log in to their account",
    questions: [
      "Are you seeing a specific error message, and if so what does it say?",
      "Have you tried resetting your password from the 'Forgot password' link?",
    ],
    solutions: [
      "Reset the password using the 'Forgot password' link on the login page.",
      "Confirm Caps Lock is off and the email address has no extra spaces.",
    ],
  },
  {
    situation: "Order hasn't arrived yet",
    questions: [
      "What is your order number?",
      "How many business days has it been since you ordered?",
    ],
    solutions: [
      "Standard shipping takes 3-5 business days; if it has been fewer than 5, ask the customer to wait one more day.",
      "Share the tracking link from the shipping confirmation email.",
    ],
  },
  {
    situation: "Customer wants to request a refund",
    questions: ["What is the order number, and what is the reason for the refund?"],
    solutions: [
      "Refunds are available within 14 days of delivery for unused items - confirm eligibility, then escalate to a human to process it.",
    ],
  },
];

/**
 * Renders the knowledge base as readable text for the system prompt.
 */
export function renderKnowledgeBase() {
  return SOLUTIONS.map((s, i) => {
    const qs = s.questions.map((q) => `   - ${q}`).join("\n");
    const sols = s.solutions.map((x) => `   - ${x}`).join("\n");
    return `${i + 1}. SITUATION: ${s.situation}\n   Ask:\n${qs}\n   Approved solutions:\n${sols}`;
  }).join("\n\n");
}
