// First-name greeting helper for buyer messages.
// Uses ship-to full name when it looks like a person's name, otherwise falls back to username.

const BUSINESS_KEYWORDS = /\b(llc|inc|corp|company|co\b|store|shop|services|solutions|group|warehouse)\b/i;
const ALPHABETIC_RE = /^[a-zA-Z'-]+$/;

// Pure: order -> { greeting: "Hi FirstName," | "Hi username,", source: "shipToName" | "username" }
function buildGreeting(order) {
  const username = order.buyer && order.buyer.username;
  if (!username) return { greeting: 'Hi there,', source: 'default' };

  // Extract fullName from fulfillmentStartInstructions[].shippingStep.shipTo.fullName
  let fullName = null;
  const instructions = order.fulfillmentStartInstructions || [];
  for (const instruction of instructions) {
    const shipTo = instruction.shippingStep && instruction.shippingStep.shipTo;
    if (shipTo && shipTo.fullName && typeof shipTo.fullName === 'string') {
      fullName = shipTo.fullName.trim();
      if (fullName) break;
    }
  }

  if (fullName) {
    const tokens = fullName.split(/\s+/).filter((t) => t);
    // Use first name if: ≥2 tokens, first is alphabetic, no business keywords
    if (tokens.length >= 2 && ALPHABETIC_RE.test(tokens[0]) && !BUSINESS_KEYWORDS.test(fullName)) {
      // Title-case: uppercase first char of each hyphenated part, lowercase the rest
      const firstName = tokens[0].split('-').map(part => 
        part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
      ).join('-');
      return { greeting: `Hi ${firstName},`, source: 'shipToName', name: firstName };
    }
  }

  return { greeting: `Hi ${username},`, source: 'username', name: username };
}

module.exports = { buildGreeting, BUSINESS_KEYWORDS, ALPHABETIC_RE };
