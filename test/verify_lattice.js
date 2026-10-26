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

if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
console.log('✅ All Vaelor (VLR) Account-Lattice DAG, Ed25519, Protected-Pay Escrow & PoUW tests PASSED!');
