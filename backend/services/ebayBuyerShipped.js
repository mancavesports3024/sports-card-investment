// Sends Carl's approved shipped message for ONE order via the Commerce Message API (test phase only).
// eBay's sendMessage has no subject field and only supports LISTING references, so the message carries
// the approved body and references the order's first listing (approved Nov 28, 2026).
const { SCOPES, EbaySellerError } = require('./ebaySellerClient');
const { buildGreeting } = require('./ebayGreeting');
const { cleanTitle, formatShipBy, joinNames, enDashRanges, describeItems } = require('./ebayBuyerThanks');

const ORDER_URL = 'https://api.ebay.com/sell/fulfillment/v1/order';
const SEND_URL = 'https://api.ebay.com/commerce/message/v1/send_message';
const MAX_MESSAGE_LENGTH = 2000;
const ORDER_ID_RE = /^[A-Za-z0-9-]{5,40}$/;

// Approved by Carl Nov 28, 2026. Verbatim apart from the placeholders.
const TEMPLATE = [
  '[greeting]',
  '',
  'Thank you for your purchase from ManCave Sports Cards! Your [item / set name] has shipped and is on its way to you \u2014 you can track it any time from your eBay Purchases.',
  '',
  'If you enjoyed shopping with us, you can follow our eBay store, ManCaveSportsLLC, to see new cards as we list them.',
  '',
  'Thanks again \u2014 we appreciate your business!',
  '\u2014 Carl, ManCave Sports Cards'
].join('\n');

class ShippedError extends Error {
  constructor(code, status, message) {
    super(message);
    this.code = code;
    this.httpStatus = status;
  }
}

function renderMessage({ greeting, itemName, plural = false }) {
  const text = TEMPLATE;
  return text
    .replace('[greeting]', () => greeting)
    .replace('[item / set name]', () => itemName);
}

function validOrderId(value) {
  return typeof value === 'string' && ORDER_ID_RE.test(value) ? value : null;
}

// Pure: order -> { greeting, greetingSource, greetingName, legacyItemId, messageText } or ShippedError.
function buildShipped(order) {
  if (order.cancelStatus && ['CANCELED', 'CANCEL_REQUESTED', 'IN_PROGRESS'].includes(order.cancelStatus.cancelState)) {
    throw new ShippedError('ORDER_NOT_ELIGIBLE', 409, 'Order is cancelled or has a cancellation in progress.');
  }
  if (order.orderPaymentStatus === 'FULLY_REFUNDED') throw new ShippedError('ORDER_NOT_ELIGIBLE', 409, 'Order is fully refunded.');
  if (order.orderFulfillmentStatus !== 'FULFILLED') throw new ShippedError('ORDER_NOT_ELIGIBLE', 409, 'Order is not fulfilled/shipped.');

  const { greeting, source, name } = buildGreeting(order);

  const lines = order.lineItems || [];
  if (!lines.length) throw new ShippedError('MISSING_LISTING', 422, 'Order has no line items.');

  const listings = new Map(); // legacyItemId -> { name, units }, in order of first appearance
  for (const li of lines) {
    if (!li.legacyItemId) continue;
    const entry = listings.get(li.legacyItemId) || { name: cleanTitle(li.title), units: 0 };
    entry.units += Number.isInteger(li.quantity) ? li.quantity : 0;
    listings.set(li.legacyItemId, entry);
  }
  if (!listings.size) throw new ShippedError('MISSING_LISTING', 422, 'Order has no listing.');
  if ([...listings.values()].some((l) => !l.name)) throw new ShippedError('MISSING_TITLE', 422, 'Listing title is empty.');

  const names = [...new Set([...listings.values()].map((l) => l.name))];
  const itemName = describeItems(names);

  // Use the first listing as the reference
  const legacyItemId = [...listings.keys()][0];

  const messageText = renderMessage({ greeting, itemName, plural: names.length > 1 });
  if (messageText.length > MAX_MESSAGE_LENGTH) throw new ShippedError('MESSAGE_TOO_LONG', 422, `Message exceeds ${MAX_MESSAGE_LENGTH} characters.`);

  return { greeting, greetingSource: source, greetingName: name, legacyItemId, messageText };
}

// eBay answered with a 4xx: the message was not accepted. Anything else after the request left is ambiguous.
const definitelyNotSent = (err) => err instanceof EbaySellerError && err.status >= 400 && err.status < 500;

async function sendShipped({ client, store, thanksStore, orderId, log = () => {} }) {
  // Check if already sent shipped message
  const existing = await store.get(orderId);
  if (existing && existing.status === 'SENT') throw new ShippedError('ALREADY_SENT', 409, 'A shipped message was already sent for this order.');
  if (existing && existing.status !== 'FAILED_NOT_SENT') throw new ShippedError('SEND_STATUS_UNKNOWN', 409, 'A previous send for this order has an unconfirmed outcome; check eBay Messages before any manual retry.');

  // Check if already sent thanks message (one message per order)
  const thanksRow = await thanksStore.get(orderId);
  if (thanksRow && thanksRow.status === 'SENT') throw new ShippedError('ALREADY_SENT', 409, 'A thank-you message was already sent for this order; only one message per order is allowed.');

  let order;
  try {
    order = await client.get(`${ORDER_URL}/${encodeURIComponent(orderId)}`, SCOPES.fulfillment);
  } catch (err) {
    if (err && err.status === 404) throw new ShippedError('ORDER_NOT_FOUND', 404, 'Order not found for this seller.');
    throw err;
  }

  const { greeting, greetingSource, greetingName, legacyItemId, messageText } = buildShipped(order || {});
  await client.getAccessToken(SCOPES.message);

  if (!(await store.claim(orderId))) {
    const now = await store.get(orderId);
    if (now && now.status === 'SENT') throw new ShippedError('ALREADY_SENT', 409, 'A shipped message was already sent for this order.');
    throw new ShippedError('SEND_STATUS_UNKNOWN', 409, 'Another send for this order is in progress or unconfirmed.');
  }

  let response;
  try {
    response = await client.post(SEND_URL, SCOPES.message, {
      otherPartyUsername: order.buyer.username,
      messageText,
      reference: { referenceId: legacyItemId, referenceType: 'LISTING' }
    });
  } catch (err) {
    if (definitelyNotSent(err)) {
      await store.markFailed(orderId);
      throw err;
    }
    await store.markUnknown(orderId);
    log(`[ebay-send-shipped] outcome unknown kind=${(err && err.kind) || 'INTERNAL_ERROR'}`);
    throw new ShippedError('SEND_STATUS_UNKNOWN', 502, 'eBay did not confirm the send; it will not be retried automatically. Check eBay Messages.');
  }

  const messageId = response && typeof response.messageId === 'string' ? response.messageId : null;
  if (!messageId) {
    await store.markUnknown(orderId);
    throw new ShippedError('SEND_STATUS_UNKNOWN', 502, 'eBay returned no message id; it will not be retried automatically. Check eBay Messages.');
  }

  let recorded = true;
  try {
    await store.markSent(orderId, { messageId, conversationId: null });
  } catch {
    recorded = false;
    log('[ebay-send-shipped] sent but duplicate record not updated; row stays PENDING (blocks resends)');
  }

  return {
    orderId,
    buyerUsername: order.buyer.username,
    greetingName,
    greetingSource,
    status: 'sent',
    ebay: { messageId, createdDate: response.createdDate || null, conversationId: null, referenceType: 'LISTING', referenceId: legacyItemId },
    ...(recorded ? {} : { warning: 'DUPLICATE_RECORD_NOT_UPDATED' })
  };
}

module.exports = { sendShipped, buildShipped, renderMessage, validOrderId, ShippedError, TEMPLATE, MAX_MESSAGE_LENGTH };
