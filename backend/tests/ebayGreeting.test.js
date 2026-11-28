// Run from backend/: node --test --test-force-exit tests/ebayGreeting.test.js
// Tests the first-name greeting helper.
const test = require('node:test');
const assert = require('node:assert');

const { buildGreeting } = require('../services/ebayGreeting');
const { order, PII } = require('./ebayInternalTestUtils');

const ORDER_ID = '12-34567-89012';

test('uses first name from shipTo when it looks like a person', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.fulfillmentStartInstructions = [{ shippingStep: { shipTo: { fullName: 'John Smith' } } }];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, 'Hi John,');
  assert.strictEqual(result.source, 'shipToName');
  assert.strictEqual(result.name, 'John');
});

test('title-cases first name', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.fulfillmentStartInstructions = [{ shippingStep: { shipTo: { fullName: 'JANE DOE' } } }];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, 'Hi Jane,');
  assert.strictEqual(result.source, 'shipToName');
});

test('handles hyphens and apostrophes in first name', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.fulfillmentStartInstructions = [{ shippingStep: { shipTo: { fullName: "Mary-Jane O'Brien" } } }];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, "Hi Mary-Jane,");
  assert.strictEqual(result.source, 'shipToName');
});

test('falls back to username when name has only one token', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.fulfillmentStartInstructions = [{ shippingStep: { shipTo: { fullName: 'Madonna' } } }];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, `Hi buyer_${ORDER_ID},`);
  assert.strictEqual(result.source, 'username');
  assert.strictEqual(result.name, `buyer_${ORDER_ID}`);
});

test('falls back to username when first token has digits', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.fulfillmentStartInstructions = [{ shippingStep: { shipTo: { fullName: '123 Main Street' } } }];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, `Hi buyer_${ORDER_ID},`);
  assert.strictEqual(result.source, 'username');
});

test('falls back to username when name contains LLC', () => {
  const cases = [
    'CardShop LLC',
    'Smith LLC Trading',
    'ABC llc',
    'XYZ LlC'
  ];
  for (const name of cases) {
    const o = order({ id: ORDER_ID, items: [] });
    o.fulfillmentStartInstructions = [{ shippingStep: { shipTo: { fullName: name } } }];
    const result = buildGreeting(o);
    assert.strictEqual(result.greeting, `Hi buyer_${ORDER_ID},`, `Failed for: ${name}`);
    assert.strictEqual(result.source, 'username', `Failed for: ${name}`);
  }
});

test('falls back to username when name contains Inc', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.fulfillmentStartInstructions = [{ shippingStep: { shipTo: { fullName: 'CardShop Inc' } } }];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, `Hi buyer_${ORDER_ID},`);
  assert.strictEqual(result.source, 'username');
});

test('falls back to username when name contains Corp/Company/Store/Shop', () => {
  const keywords = ['Corp', 'Company', 'Co', 'Store', 'Shop', 'Services', 'Solutions', 'Group', 'Warehouse'];
  for (const kw of keywords) {
    const o = order({ id: ORDER_ID, items: [] });
    o.fulfillmentStartInstructions = [{ shippingStep: { shipTo: { fullName: `Business ${kw}` } } }];
    const result = buildGreeting(o);
    assert.strictEqual(result.greeting, `Hi buyer_${ORDER_ID},`, `Failed for keyword: ${kw}`);
    assert.strictEqual(result.source, 'username', `Failed for keyword: ${kw}`);
  }
});

test('falls back to username when no shipTo fullName', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.fulfillmentStartInstructions = [{ shippingStep: { shipTo: {} } }];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, `Hi buyer_${ORDER_ID},`);
  assert.strictEqual(result.source, 'username');
});

test('falls back to username when fulfillmentStartInstructions is empty', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.fulfillmentStartInstructions = [];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, `Hi buyer_${ORDER_ID},`);
  assert.strictEqual(result.source, 'username');
});

test('uses first non-empty fullName from multiple instructions', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.fulfillmentStartInstructions = [
    { shippingStep: { shipTo: { fullName: '' } } },
    { shippingStep: { shipTo: { fullName: 'Alice Johnson' } } },
    { shippingStep: { shipTo: { fullName: 'Bob Williams' } } }
  ];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, 'Hi Alice,');
  assert.strictEqual(result.source, 'shipToName');
});

test('handles missing buyer username gracefully', () => {
  const o = order({ id: ORDER_ID, items: [] });
  o.buyer = {};
  o.fulfillmentStartInstructions = [];
  const result = buildGreeting(o);
  assert.strictEqual(result.greeting, 'Hi there,');
  assert.strictEqual(result.source, 'default');
});
