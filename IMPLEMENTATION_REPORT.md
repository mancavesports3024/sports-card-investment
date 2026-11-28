# eBay Shipped Message & First-Name Greeting Implementation Report

## Summary

✅ **Complete**: Both parts implemented and tested
- New `POST /api/internal/ebay-send-shipped` endpoint
- Shared first-name greeting helper for both endpoints
- Full test coverage (37 tests passing)

## Part 1: Shipped Message Endpoint

### Endpoint Details
- **Route**: `POST /api/internal/ebay-send-shipped`
- **Auth**: Bearer token (CRON_SECRET)
- **Body**: `{"orderId": "12-34567-89012", "test": true|false}`

### Eligibility Check (Inverted from send-thanks)
- ✅ Order MUST be `FULFILLED` (shipped)
- ✅ Returns 409 ORDER_NOT_ELIGIBLE if not fulfilled/shipped
- ✅ Returns 409 if cancelled or fully refunded

### Message Body
```
[greeting]

Thank you for your purchase from ManCave Sports Cards! Your [item/set name] has shipped and is on its way to you — you can track it any time from your eBay Purchases.

If you enjoyed shopping with us, you can follow our eBay store, ManCaveSportsLLC, to see new cards as we list them.

Thanks again — we appreciate your business!
— Carl, ManCave Sports Cards
```

### Duplicate Guards
1. **New table**: `ebay_buyer_shipped`
   - Primary key: `order_id`
   - Status: PENDING | SENT | FAILED_NOT_SENT | UNKNOWN
   - Lazy migration with advisory lock (MIGRATION_LOCK_KEY = 724501002)

2. **Cross-table check**: Also checks `ebay_buyer_thanks`
   - If thanks message already sent → 409 ALREADY_SENT
   - Enforces: **one message per order** (never both)

3. **Ambiguous outcomes**: Marked UNKNOWN, never auto-retry

### Test Mode
- `test: true` → Composes message, returns JSON, sends nothing
- `test: false` → Sends to eBay, records in database

## Part 2: First-Name Greeting

### Implementation
**New file**: `backend/services/ebayGreeting.js`

### Name Extraction
1. **Source**: `order.fulfillmentStartInstructions[].shippingStep.shipTo.fullName`
2. **First non-empty** value is used

### Logic Rules
Use first name ("Hi John,") ONLY when ALL conditions met:
- ✅ fullName has ≥2 tokens (space-separated)
- ✅ First token is alphabetic (letters, hyphens, apostrophes only)
- ✅ No business keywords: LLC, Inc, Corp, Company, Co, Store, Shop, Services, Solutions, Group, Warehouse

Otherwise: Fall back to username ("Hi buyer_12-34567-89012,")

### Title-Casing
- Handles hyphenated names: "mary-jane" → "Mary-Jane"
- Each part after hyphen is capitalized
- Preserves apostrophes: "o'brien" → "O'Brien"

### Test-Mode Response Fields
Both endpoints now return:
```json
{
  "greetingName": "John",
  "greetingSource": "shipToName",
  ...
}
```
OR
```json
{
  "greetingName": "buyer_12-34567-89012",
  "greetingSource": "username",
  ...
}
```

### Privacy Guarantee
- ✅ Name appears ONLY in message body text
- ✅ Never in logs, pull-list output, digest, or email
- ✅ PII tests verify no leakage

## Changes Made

### New Files
1. `backend/services/ebayBuyerShipped.js` - Shipped message logic
2. `backend/services/ebayShippedStore.js` - Postgres guard table
3. `backend/services/ebayGreeting.js` - Shared greeting helper
4. `backend/tests/ebayBuyerShipped.test.js` - 12 tests
5. `backend/tests/ebayGreeting.test.js` - 12 tests

### Modified Files
1. `backend/services/ebayBuyerThanks.js`
   - Integrated greeting helper
   - Exported shared helpers (cleanTitle, joinNames, enDashRanges, describeItems)
   - Updated response to include greetingName/greetingSource

2. `backend/routes/ebayInternal.js`
   - Added shipped endpoint route
   - Imported shipped service and store
   - Separated validOrderId imports (validThanksOrderId, validShippedOrderId)

3. `backend/tests/ebayBuyerThanks.test.js`
   - Updated expected response to include greeting fields
   - Updated expected message text to use "Hi Private," instead of "Hi buyer_...,""

## Test Results

### All Tests Pass ✅
```
Tests: 37 total
├─ ebayBuyerThanks.test.js: 13 tests (all pass)
├─ ebayBuyerShipped.test.js: 12 tests (all pass)
└─ ebayGreeting.test.js: 12 tests (all pass)
```

### Test Coverage
**Shipped endpoint**:
- ✅ Auth validation (bearer secret required)
- ✅ Body validation (test mode required, single order ID)
- ✅ Message composition with greeting
- ✅ Duplicate prevention (same order twice)
- ✅ Cross-table guard (blocks if thanks sent)
- ✅ Concurrent call handling
- ✅ Ambiguous outcome handling (UNKNOWN status)
- ✅ eBay rejection handling (FAILED_NOT_SENT)
- ✅ Eligibility checks (must be fulfilled)
- ✅ Database unavailable handling (503)

**Greeting helper**:
- ✅ Person names (2+ tokens, alphabetic first token)
- ✅ Title-casing (preserves hyphens, apostrophes)
- ✅ Business name detection (LLC, Inc, Corp, etc.)
- ✅ Single-token names (fallback to username)
- ✅ Names with digits (fallback)
- ✅ Missing shipTo data (fallback)
- ✅ Multiple instruction blocks (uses first non-empty)
- ✅ Missing buyer username (graceful default)

## Live Testing Required

### Prerequisites
- Railway deployment with DATABASE_URL
- Valid eBay credentials (CLIENT_ID, CLIENT_SECRET, REFRESH_TOKEN with commerce.message scope)
- CRON_SECRET configured
- Fulfilled orders: 25-15454-63067, 02-15493-81517, 08-15481-48064

### Test Plan

#### 1. Health Check
```bash
curl https://your-app.up.railway.app/api/health
# Expected: 200 OK
```

#### 2. Send-Thanks Still Works
```bash
curl -X POST https://your-app.up.railway.app/api/internal/ebay-send-thanks \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"orderId": "UNFULFILLED_ORDER_ID", "test": true}'

# Expected: 201 with greetingName and greetingSource fields
```

#### 3. Shipped Test Mode
```bash
curl -X POST https://your-app.up.railway.app/api/internal/ebay-send-shipped \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"orderId": "25-15454-63067", "test": true}'

# Expected: JSON response with composed message, no eBay send
```

#### 4. Shipped Live Sends (test: false)
```bash
# Order 1
curl -X POST https://your-app.up.railway.app/api/internal/ebay-send-shipped \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"orderId": "25-15454-63067", "test": false}'

# Expected: 201 + messageId

# Order 2
curl -X POST https://your-app.up.railway.app/api/internal/ebay-send-shipped \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"orderId": "02-15493-81517", "test": false}'

# Expected: 201 + messageId

# Order 3
curl -X POST https://your-app.up.railway.app/api/internal/ebay-send-shipped \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"orderId": "08-15481-48064", "test": false}'

# Expected: 201 + messageId

# Repeat any order
curl -X POST https://your-app.up.railway.app/api/internal/ebay-send-shipped \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"orderId": "25-15454-63067", "test": false}'

# Expected: 409 ALREADY_SENT
```

#### 5. Greeting Verification
```bash
# Test order with real person name
curl -X POST https://your-app.up.railway.app/api/internal/ebay-send-shipped \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"orderId": "ORDER_WITH_PERSON_NAME", "test": true}'

# Expected response includes:
# "greetingSource": "shipToName"
# "greetingName": "FirstName"
# messageText starts with "Hi FirstName,"

# Test order with business name or single-token name
curl -X POST https://your-app.up.railway.app/api/internal/ebay-send-shipped \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"orderId": "ORDER_WITH_BUSINESS_NAME", "test": true}'

# Expected response includes:
# "greetingSource": "username"
# "greetingName": "buyer_..."
# messageText starts with "Hi buyer_...,"
```

## Database Schema

### New Table: ebay_buyer_shipped
```sql
CREATE TABLE IF NOT EXISTS ebay_buyer_shipped (
  order_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'SENT', 'FAILED_NOT_SENT', 'UNKNOWN')),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  ebay_message_id TEXT,
  ebay_conversation_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

## Notes

### Message Differences: Thanks vs Shipped

**Thanks message** (unfulfilled orders):
```
Hi [greeting],

Thank you for your purchase from ManCave Sports Cards! Your [item] is being pulled and packed with care. It'll ship by [date].

If you enjoyed shopping with us, you can follow our eBay store, ManCaveSportsLLC, to see new cards as we list them.

Thanks again — we appreciate your business!
— Carl, ManCave Sports Cards
```

**Shipped message** (fulfilled orders):
```
Hi [greeting],

Thank you for your purchase from ManCave Sports Cards! Your [item] has shipped and is on its way to you — you can track it any time from your eBay Purchases.

If you enjoyed shopping with us, you can follow our eBay store, ManCaveSportsLLC, to see new cards as we list them.

Thanks again — we appreciate your business!
— Carl, ManCave Sports Cards
```

### Listing Reference
- **Thanks**: References listing with most unshipped units
- **Shipped**: References first listing in order

Both use `LISTING` reference type (eBay Commerce Message API requirement).

## PR Created
- **URL**: https://github.com/mancavesports3024/sports-card-investment/pull/43
- **Branch**: cursor/ebay-shipped-message-6d85
- **Status**: Ready for review and live testing
