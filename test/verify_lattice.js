const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { VaelorLatticeNode } = require('../src/core/lattice');

const tmpFile = path.join('/tmp', `vaelor_test_${Date.now()}.json`);
const node = new VaelorLatticeNode(tmpFile);

const snap0 = node.getNetworkSnapshot();
assert(snap0.accountCount >= 5, 'Should bootstrap genesis accounts');
assert(snap0.totalSupplyVlr > 100000, 'Should have initial genesis + PoUW supply');

// 1. Register new @handle with Passkey
const acc = node.registerAccount({
  handle: '@test_bakery',
  displayName: '757 Artisan Bakery',
  initialGrantVlr: 500
});
assert.strictEqual(acc.handle, '@test_bakery');

// 2. Feeless Transfer (<50ms finality, $0 gas)
const tx = node.transfer({
  from: '@test_bakery',
  to: '@neal',
  amountVlr: 25.5,
  memo: 'Custom POS integration test'
});
assert.strictEqual(tx.sendBlock.signatureValid, true, 'Ed25519 signature on SEND block must be valid');
assert.strictEqual(tx.receiveBlock.signatureValid, true, 'Ed25519 signature on RECEIVE block must be valid');
assert.strictEqual(tx.sendBlock.gasFeeVlr, 0, 'Gas fee must be 0 VLR');

// 3. Protected-Pay Escrow + Buyer Chargeback Refund
const esc1 = node.createProtectedEscrow({
  buyer: '@citizen',
  merchant: '@test_bakery',
  amountVlr: 30,
  memo: 'Catering box pre-order',
  protectionHours: 48
});
assert.strictEqual(esc1.escrow.status, 'LOCKED');

const ref1 = node.refundEscrow({
  escrowId: esc1.escrow.id,
  reason: 'Order cancelled within buyer protection window'
});
assert.strictEqual(ref1.escrow.status, 'REFUNDED');

// 4. Proof-of-Useful-Work (PoUW) Minting
const pouw = node.submitUsefulWork({
  worker: '@test_bakery',
  workType: 'SECURITY_ENTROPY_SCAN',
  taskLabel: 'Audited 18 TLS & CSP headers for 757 Artisan Bakery checkout',
  artifactPayload: JSON.stringify({ domain: '757bakery.local', grade: 'A+', headersVerified: 18, issues: 0 })
});
assert(pouw.receipt.rewardVlr >= 14, 'Should mint >= 14 VLR for verified Security Entropy Scan');
assert.strictEqual(pouw.mintBlock.signatureValid, true);

// 5. Payment URI & Invoice Engine
const uriInfo = node.createPaymentUri({
  to: '@test_bakery',
  amountVlr: 19.5,
  memo: 'Artisan Pastry Box',
  protectionHours: 24
});
assert(uriInfo.uri.startsWith('vaelor://pay?to=%40test_bakery&amount=19.50'), 'Must generate valid vaelor:// URI');
const parsedUri = node.parsePaymentUri(uriInfo.uri);
assert.strictEqual(parsedUri.to, '@test_bakery');
assert.strictEqual(parsedUri.amountVlr, 19.5);
assert.strictEqual(parsedUri.protectionHours, 24);
assert.strictEqual(parsedUri.memo, 'Artisan Pastry Box');

const inv1 = node.createInvoice({
  merchant: '@test_bakery',
  amountVlr: 35.0,
  memo: 'Wedding Cupcake Tower Deposit',
  protectionHours: 24,
  expiresInHours: 48
});
assert.strictEqual(inv1.invoice.status, 'UNPAID');
assert(inv1.invoice.id.startsWith('inv_'));

const fetchedInv = node.getInvoice(inv1.invoice.id);
assert.strictEqual(fetchedInv.id, inv1.invoice.id);
assert.strictEqual(fetchedInv.amountVlr, 35.0);

const payRes = node.payInvoice({
  invoiceId: inv1.invoice.id,
  payer: '@citizen'
});
assert.strictEqual(payRes.ok, true);
assert.strictEqual(payRes.invoice.status, 'PAID');
assert.strictEqual(payRes.invoice.paidByHandle, '@citizen');
assert(payRes.invoice.escrowId, 'Must link protected escrow to invoice');
assert.throws(() => node.payInvoice({ invoiceId: inv1.invoice.id, payer: '@citizen' }), /already been paid/);

// 6. Recurring Subscription Allowances (Pull-Pull Guarded Permits)
const sub1 = node.createSubscriptionAllowance({
  subscriber: '@citizen',
  merchant: '@test_bakery',
  amountCapVlr: 25.0,
  period: 'MONTHLY',
  memo: 'Artisan Fresh Loaf Weekly Club'
});
assert.strictEqual(sub1.allowance.status, 'ACTIVE');
assert.strictEqual(sub1.createBlock.type, 'CREATE_ALLOWANCE');
assert.strictEqual(sub1.createBlock.signatureValid, true);
assert.strictEqual(sub1.allowance.amountCapVlr, 25.0);

// Authorized periodic pull within cap
const pull1 = node.pullSubscription({
  allowanceId: sub1.allowance.id,
  amountVlr: 18.0,
  memo: 'Month 1 Artisan Club Delivery'
});
assert.strictEqual(pull1.sendBlock.type, 'SUBSCRIPTION_PULL');
assert.strictEqual(pull1.sendBlock.signatureValid, true);
assert.strictEqual(pull1.receiveBlock.signatureValid, true);
assert.strictEqual(pull1.allowance.currentPeriodSpentVlr, 18.0);
assert.strictEqual(pull1.allowance.pullCount, 1);

// Pull exceeding remaining cap (18 + 10 = 28 > 25) must strictly reject
assert.throws(() => {
  node.pullSubscription({
    allowanceId: sub1.allowance.id,
    amountVlr: 10.0,
    memo: 'Over-cap pull attempt'
  });
}, /Exceeds allowance cap/);

// Revoke allowance in 1 click
const rev1 = node.revokeSubscriptionAllowance({
  allowanceId: sub1.allowance.id,
  subscriber: '@citizen'
});
assert.strictEqual(rev1.allowance.status, 'REVOKED');
assert.strictEqual(rev1.revokeBlock.type, 'REVOKE_ALLOWANCE');
assert.strictEqual(rev1.revokeBlock.signatureValid, true);

// Attempting pull from revoked allowance must fail immediately
assert.throws(() => {
  node.pullSubscription({
    allowanceId: sub1.allowance.id,
    amountVlr: 5.0,
    memo: 'Pull after revocation'
  });
}, /revoked/);

// Snapshot integrity checks
const snapFinal = node.getNetworkSnapshot();
assert(snapFinal.invoices.length >= 2, 'Snapshot must list invoices');
assert(snapFinal.subscriptions.length >= 2, 'Snapshot must list subscriptions');

if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
console.log('✅ All Vaelor (VLR) Account-Lattice DAG, Ed25519, Invoices & Subscriptions tests PASSED!');
