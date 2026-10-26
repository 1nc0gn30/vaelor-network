#!/usr/bin/env node
/**
 * VAELOR (VLR) — Layer-1 Validator Node & Sovereign RPC Server
 * Port: 8140 (or process.env.PORT)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { VaelorLatticeNode } = require('./src/core/lattice');
const { VAELOR_TOOLS, executeTool, handleMcpRequest } = require('./src/mcp/vaelor_mcp');

const PORT = Number(process.env.PORT || 8140);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const STATE_FILE = process.env.VAELOR_STATE_FILE || path.join(__dirname, 'data', 'vaelor_lattice_state.json');

const node = new VaelorLatticeNode(STATE_FILE);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8'
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) reject(new Error('Payload too large'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  try {
    if ((pathname === '/api/health' || pathname === '/api/status' || pathname === '/api/snapshot') && req.method === 'GET') {
      const snap = node.getNetworkSnapshot();
      return sendJson(res, 200, {
        ok: true,
        service: 'vaelor-network',
        protocol: snap.protocol,
        symbol: snap.symbol,
        chainId: snap.chainId,
        totalBlocks: snap.totalBlocks,
        totalSupplyVlr: snap.totalSupplyVlr,
        accountCount: snap.accountCount,
        snapshot: snap
      });
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/accounts/register' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const acc = node.registerAccount({
        handle: body.handle,
        displayName: body.displayName,
        passkeyCredentialId: body.passkeyCredentialId,
        guardians: body.guardians,
        initialGrantVlr: body.initialGrantVlr !== undefined ? body.initialGrantVlr : 150
      });
      return sendJson(res, 200, {
        ok: true,
        account: node.serializeAccount(acc),
        snapshot: node.getNetworkSnapshot()
      });
    }

    if ((pathname === '/api/tx/send' || pathname === '/api/transfer') && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.transfer({
        from: body.from,
        to: body.to,
        amountVlr: body.amountVlr !== undefined ? body.amountVlr : body.amount,
        memo: body.memo
      });
      return sendJson(res, 200, {
        ok: true,
        result,
        sendBlock: result.sendBlock,
        receiveBlock: result.receiveBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const accountMatch = pathname.match(/^\/api\/accounts?\/([^/]+)$/);
    if (accountMatch && req.method === 'GET') {
      const targetHandle = decodeURIComponent(accountMatch[1]);
      const acc = node.resolveAccount(targetHandle);
      if (!acc) {
        return sendJson(res, 404, { ok: false, error: `Account '${targetHandle}' not found` });
      }
      return sendJson(res, 200, {
        ok: true,
        account: node.serializeAccount(acc),
        creditProfile: node.getCreditProfile(acc.handle),
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Atomic Multi-Recipient Split-Pay & Instant Buyer Cashback Rebates API
    if (pathname === '/api/transfer/split' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.splitTransfer({
        from: body.from,
        totalAmount: body.totalAmount !== undefined ? body.totalAmount : body.totalAmountVlr,
        splits: body.splits,
        cashbackBps: body.cashbackBps,
        memo: body.memo
      });
      return sendJson(res, 200, {
        ok: true,
        result,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const cashbackMatch = pathname.match(/^\/api\/cashback\/([^/]+)$/);
    if (cashbackMatch && req.method === 'GET') {
      const handle = decodeURIComponent(cashbackMatch[1]);
      const cashback = node.getCashbackSummary(handle);
      return sendJson(res, 200, {
        ok: true,
        cashback
      });
    }

    if ((pathname === '/api/escrows' || pathname === '/api/escrow') && req.method === 'GET') {
      const handle = parsedUrl.searchParams.get('handle') || parsedUrl.searchParams.get('user');
      const escrows = node.getProtectedEscrows(handle);
      return sendJson(res, 200, {
        ok: true,
        escrows,
        count: escrows.length,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if ((pathname === '/api/escrows/create' || pathname === '/api/escrow/create') && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.createProtectedEscrow({
        buyer: body.buyer || body.buyerHandle || body.from,
        merchant: body.merchant || body.merchantHandle || body.to,
        amountVlr: body.amountVlr !== undefined ? body.amountVlr : body.amount,
        itemTitle: body.itemTitle || body.title || body.memo || 'Hardware Order',
        autoReleaseHours: body.autoReleaseHours || body.protectionHours || 72
      });
      return sendJson(res, 200, {
        ok: true,
        result,
        escrow: result.escrow,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if ((pathname === '/api/escrows/resolve' || pathname === '/api/escrow/resolve') && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.resolveProtectedEscrow(
        body.escrowId || body.id,
        body.resolutionType || body.action || body.type || 'RELEASE',
        body.refundPct !== undefined ? body.refundPct : (body.buyerRefundPct || 0)
      );
      return sendJson(res, 200, {
        ok: true,
        result,
        escrow: result.escrow,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/escrow/release' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.releaseEscrow({
        escrowId: body.escrowId,
        deliveryProof: body.deliveryProof
      });
      return sendJson(res, 200, {
        ok: true,
        result,
        escrow: result.escrow,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/escrow/refund' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.refundEscrow({
        escrowId: body.escrowId,
        reason: body.reason
      });
      return sendJson(res, 200, {
        ok: true,
        result,
        escrow: result.escrow,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if ((pathname === '/api/pouw/submit' || pathname === '/api/mine-pouw') && req.method === 'POST') {
      const body = await readJsonBody(req);
      const worker = body.worker || body.miner || '@zoth';
      const workType = body.workType || body.taskType || 'STDP_VECTOR_INDEXING';
      const taskLabel = body.taskLabel || `PoUW STDP Vector Indexing (${workType})`;
      const artifactPayload = body.artifactPayload || JSON.stringify({
        task: 'STDP_VECTOR_INDEXING',
        miner: worker,
        timestamp: new Date().toISOString(),
        nodesIndexed: 41800,
        hebbianVerification: 'PASS'
      });
      const result = node.submitUsefulWork({
        worker,
        workType,
        taskLabel,
        artifactPayload
      });
      return sendJson(res, 200, {
        ok: true,
        mintBlock: result.mintBlock,
        receipt: result.receipt,
        rewardVlr: result.receipt ? result.receipt.rewardVlr : 5.0,
        result,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Vaelor Payment URI & Invoice Engine API
    if (pathname === '/api/invoices' && req.method === 'GET') {
      const snap = node.getNetworkSnapshot();
      return sendJson(res, 200, {
        ok: true,
        invoices: snap.invoices || []
      });
    }

    if (pathname === '/api/invoices' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const created = node.createInvoice({
        merchant: body.merchant,
        amountVlr: body.amountVlr,
        memo: body.memo,
        protectionHours: body.protectionHours,
        expiresInHours: body.expiresInHours,
        metadata: body.metadata
      });
      return sendJson(res, 200, {
        ok: true,
        invoice: created.invoice,
        uri: created.uri,
        webUrl: created.webUrl,
        embedSnippet: created.embedSnippet,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const invoicePayMatch = pathname.match(/^\/api\/invoices\/([^/]+)\/pay$/);
    if (invoicePayMatch && req.method === 'POST') {
      const invoiceId = invoicePayMatch[1];
      const body = await readJsonBody(req);
      const paid = node.payInvoice({
        invoiceId,
        payer: body.payer,
        paymentMode: body.paymentMode
      });
      return sendJson(res, 200, {
        ok: true,
        invoice: paid.invoice,
        result: paid.result,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const invoiceGetMatch = pathname.match(/^\/api\/invoices\/([^/]+)$/);
    if (invoiceGetMatch && req.method === 'GET') {
      const invoiceId = invoiceGetMatch[1];
      const invoice = node.getInvoice(invoiceId);
      return sendJson(res, 200, {
        ok: true,
        invoice
      });
    }

    // Recurring Subscription Allowances (Pull-Pull Guarded Permits) API
    if (pathname === '/api/subscriptions' && req.method === 'GET') {
      const snap = node.getNetworkSnapshot();
      return sendJson(res, 200, {
        ok: true,
        subscriptions: snap.subscriptions || []
      });
    }

    if (pathname === '/api/subscriptions/allowances/create' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const created = node.createSubscriptionAllowance({
        subscriber: body.subscriber,
        merchant: body.merchant,
        amountCapVlr: body.amountCapVlr,
        period: body.period,
        memo: body.memo
      });
      return sendJson(res, 200, {
        ok: true,
        allowance: created.allowance,
        block: created.createBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/subscriptions/allowances/revoke' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const revoked = node.revokeSubscriptionAllowance({
        allowanceId: body.allowanceId,
        subscriber: body.subscriber
      });
      return sendJson(res, 200, {
        ok: true,
        allowance: revoked.allowance,
        block: revoked.revokeBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/subscriptions/pull' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const pulled = node.pullSubscription({
        allowanceId: body.allowanceId,
        amountVlr: body.amountVlr,
        memo: body.memo
      });
      return sendJson(res, 200, {
        ok: true,
        allowance: pulled.allowance,
        sendBlock: pulled.sendBlock,
        receiveBlock: pulled.receiveBlock,
        pullRecord: pulled.pullRecord,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Cross-Chain & Fiat Bridge Atomic Swap Engine API
    if (pathname === '/api/bridge/rates' && req.method === 'GET') {
      const snap = node.getNetworkSnapshot();
      return sendJson(res, 200, {
        ok: true,
        rates: node.getBridgeAssetConfig(),
        totalBridgeVolumeUsd: snap.totalBridgeVolumeUsd,
        recentSwaps: snap.bridgeSwaps
      });
    }

    if (pathname === '/api/bridge/quote' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const quote = node.createBridgeQuote({
        fromAsset: body.fromAsset,
        toAsset: body.toAsset,
        amount: body.amount,
        accountHandle: body.accountHandle
      });
      return sendJson(res, 200, {
        ok: true,
        quote,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/bridge/swap' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.executeBridgeSwap({
        quoteId: body.quoteId,
        accountHandle: body.accountHandle,
        depositTxHash: body.depositTxHash,
        destinationAddress: body.destinationAddress
      });
      return sendJson(res, 200, {
        ok: true,
        swap: result.swap,
        quote: result.quote,
        block: result.block,
        account: result.account,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Consensus & 5-Validator BFT Quorum API
    if (pathname === '/api/consensus/validators' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        validators: node.consensus.getValidators(),
        consensusSummary: {
          quorumSize: node.consensus.quorumSize,
          bftThreshold: node.consensus.bftThreshold,
          status: '100% BFT FINALITY',
          epoch: node.consensus.epoch
        }
      });
    }

    if (pathname === '/api/consensus/verify-block' && req.method === 'POST') {
      const body = await readJsonBody(req);
      let targetBlock = body.block;
      if (!targetBlock && body.blockHash) {
        targetBlock = (node.state.recentBlocks || []).find((b) => b.hash === body.blockHash);
        if (!targetBlock) {
          for (const acc of Object.values(node.state.accounts || {})) {
            const found = (acc.chain || []).find((b) => b.hash === body.blockHash);
            if (found) {
              targetBlock = found;
              break;
            }
          }
        }
      }
      if (!targetBlock) throw new Error('Block not found on lattice for verification');
      const verification = node.consensus.verifyQuorumCertificate(targetBlock, targetBlock.quorumCertificate);
      return sendJson(res, 200, {
        ok: true,
        blockHash: targetBlock.hash,
        verification,
        quorumCertificate: targetBlock.quorumCertificate
      });
    }

    // Seedless Guardian Social Recovery & Key Rotation API
    if (pathname === '/api/accounts/guardians' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.setGuardianPolicy({
        handle: body.handle,
        guardians: body.guardians,
        threshold: body.threshold
      });
      return sendJson(res, 200, {
        ok: true,
        account: result.account,
        block: result.block,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/accounts/recover' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.recoverAccountKey({
        handle: body.handle,
        newPublicKeyHex: body.newPublicKeyHex,
        newRawPublicKeyHex: body.newRawPublicKeyHex,
        newPrivateKeyHex: body.newPrivateKeyHex,
        newPasskeyCredentialId: body.newPasskeyCredentialId,
        approvals: body.approvals,
        reason: body.reason
      });
      return sendJson(res, 200, {
        ok: true,
        account: result.account,
        rotateBlock: result.rotateBlock,
        newPublicKeyHex: result.newPublicKeyHex,
        newPrivateKeyHex: result.newPrivateKeyHex,
        guardiansApproved: result.guardiansApproved,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Real-Time Money Streaming API (◈ VLR/sec)
    if (pathname === '/api/streams' && req.method === 'GET') {
      const snap = node.getNetworkSnapshot();
      return sendJson(res, 200, {
        ok: true,
        streams: snap.streams,
        activeStreamCount: snap.activeStreamCount,
        totalStreamedVlr: snap.totalStreamedVlr
      });
    }

    if (pathname === '/api/streams' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.createStream({
        sender: body.sender,
        recipient: body.recipient,
        totalAmount: body.totalAmount !== undefined ? body.totalAmount : body.totalAmountVlr,
        durationSeconds: body.durationSeconds,
        memo: body.memo
      });
      return sendJson(res, 200, {
        ok: true,
        stream: result.stream,
        createBlock: result.createBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const streamClaimMatch = pathname.match(/^\/api\/streams\/([^/]+)\/claim$/);
    if (streamClaimMatch && req.method === 'POST') {
      const streamId = streamClaimMatch[1];
      const result = node.claimStream({ streamId });
      return sendJson(res, 200, {
        ok: true,
        stream: result.stream,
        claimBlock: result.claimBlock,
        claimedVlr: result.claimedVlr,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const streamCancelMatch = pathname.match(/^\/api\/streams\/([^/]+)\/cancel$/);
    if (streamCancelMatch && req.method === 'POST') {
      const streamId = streamCancelMatch[1];
      const body = (await readJsonBody(req).catch(() => ({}))) || {};
      const result = node.cancelStream({ streamId, caller: body.caller });
      return sendJson(res, 200, {
        ok: true,
        stream: result.stream,
        cancelBlock: result.cancelBlock,
        settledToRecipientVlr: result.settledToRecipientVlr,
        refundedToSenderVlr: result.refundedToSenderVlr,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Offline Tap-to-Pay & Cash Voucher Engine API
    if (pathname === '/api/vouchers' && req.method === 'GET') {
      const snap = node.getNetworkSnapshot();
      return sendJson(res, 200, {
        ok: true,
        vouchers: snap.vouchers,
        activeVouchersCount: snap.activeVouchersCount,
        totalVouchersCount: snap.totalVouchersCount
      });
    }

    if (pathname === '/api/vouchers' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.issueVoucher({
        issuer: body.issuer,
        recipient: body.recipient,
        amount: body.amount !== undefined ? body.amount : body.amountVlr,
        claimSecret: body.claimSecret || body.pin || '',
        memo: body.memo,
        expiresInHours: body.expiresInHours
      });
      return sendJson(res, 200, {
        ok: true,
        voucher: result.voucher,
        issueBlock: result.issueBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const voucherRedeemMatch = pathname.match(/^\/api\/vouchers\/([^/]+)\/redeem$/);
    if (voucherRedeemMatch && req.method === 'POST') {
      const voucherId = voucherRedeemMatch[1];
      const body = (await readJsonBody(req).catch(() => ({}))) || {};
      const result = node.redeemVoucher({
        voucherId,
        redeemer: body.redeemer,
        claimSecret: body.claimSecret || body.pin || ''
      });
      return sendJson(res, 200, {
        ok: true,
        voucher: result.voucher,
        redeemBlock: result.redeemBlock,
        creditAmountVlr: result.creditAmountVlr,
        redeemer: result.redeemer,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const voucherCancelMatch = pathname.match(/^\/api\/vouchers\/([^/]+)\/cancel$/);
    if (voucherCancelMatch && req.method === 'POST') {
      const voucherId = voucherCancelMatch[1];
      const body = (await readJsonBody(req).catch(() => ({}))) || {};
      const result = node.cancelVoucher({
        voucherId,
        caller: body.caller
      });
      return sendJson(res, 200, {
        ok: true,
        voucher: result.voucher,
        cancelBlock: result.cancelBlock,
        refundedAmountVlr: result.refundedAmountVlr,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Zero-Lockup PoUW Compute Savings Vaults (8.5% Real-Yield APY)
    if (pathname === '/api/staking' && req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const handle = parsedUrl.searchParams.get('handle');
      const overview = node.getStakingOverview(handle);
      return sendJson(res, 200, {
        ok: true,
        overview,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/staking/deposit' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.stakeDeposit({
        handle: body.handle,
        amount: body.amount !== undefined ? body.amount : body.amountVlr,
        validatorId: body.validatorId
      });
      return sendJson(res, 200, {
        ok: true,
        account: result.account,
        depositBlock: result.depositBlock,
        stakedAmountVlr: result.stakedAmountVlr,
        totalStakedVlr: result.totalStakedVlr,
        preHarvestVlr: result.preHarvestVlr,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/staking/harvest' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.harvestYield({
        handle: body.handle
      });
      return sendJson(res, 200, {
        ok: true,
        account: result.account,
        harvestBlock: result.harvestBlock,
        harvestedYieldVlr: result.harvestedYieldVlr,
        totalYieldHarvestedVlr: result.totalYieldHarvestedVlr,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/staking/withdraw' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.stakeWithdraw({
        handle: body.handle,
        amount: body.amount !== undefined ? body.amount : body.amountVlr
      });
      return sendJson(res, 200, {
        ok: true,
        account: result.account,
        withdrawBlock: result.withdrawBlock,
        withdrawnVlr: result.withdrawnVlr,
        remainingStakedVlr: result.remainingStakedVlr,
        harvestedYieldVlr: result.harvestedYieldVlr,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Cryptographic Itemized Smart Receipts & Bookkeeping
    if (pathname === '/api/receipts' && req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const handle = parsedUrl.searchParams.get('handle');
      const receipts = node.getReceiptsForHandle(handle);
      return sendJson(res, 200, {
        ok: true,
        receipts,
        totalCount: receipts.length,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/receipts' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.createSmartReceipt({
        buyer: body.buyer || body.handle,
        merchant: body.merchant,
        items: body.items,
        cashbackBps: body.cashbackBps,
        category: body.category,
        warrantyDays: body.warrantyDays,
        memo: body.memo
      });
      return sendJson(res, 200, {
        ok: true,
        receipt: result.receipt,
        receiptBlock: result.receiptBlock,
        receiveBlock: result.receiveBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/receipts/export' && req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const handle = parsedUrl.searchParams.get('handle');
      const format = (parsedUrl.searchParams.get('format') || 'csv').toLowerCase();
      if (format === 'csv') {
        const csv = node.exportReceiptsCsv(handle);
        const filename = `vaelor_receipts_${handle ? handle.replace(/^@+/, '') : 'all'}_${Date.now()}.csv`;
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'X-Frame-Options': 'SAMEORIGIN',
          'X-Content-Type-Options': 'nosniff'
        });
        return res.end(csv);
      } else {
        const receipts = node.getReceiptsForHandle(handle);
        return sendJson(res, 200, {
          ok: true,
          receipts,
          totalCount: receipts.length
        });
      }
    }

    // Autonomous AI Agent M2M Micro-Contract & Bounty Exchange API
    if (pathname === '/api/bounties' && req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const status = parsedUrl.searchParams.get('status');
      const bounties = node.getBounties(status);
      return sendJson(res, 200, {
        ok: true,
        bounties,
        totalCount: bounties.length,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/bounties' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.postBounty({
        poster: body.poster || body.handle,
        title: body.title,
        category: body.category,
        rewardAmount: body.rewardAmount !== undefined ? body.rewardAmount : body.rewardAmountVlr,
        requiredProofType: body.requiredProofType,
        description: body.description
      });
      return sendJson(res, 200, {
        ok: true,
        bounty: result.bounty,
        postBlock: result.postBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const bountySettleMatch = pathname.match(/^\/api\/bounties\/([^/]+)\/settle$/);
    if (bountySettleMatch && req.method === 'POST') {
      const bountyId = bountySettleMatch[1];
      const body = await readJsonBody(req);
      const result = node.settleBounty({
        bountyId,
        claimant: body.claimant || body.handle,
        deliverableSummary: body.deliverableSummary,
        deliverablePayload: body.deliverablePayload
      });
      return sendJson(res, 200, {
        ok: true,
        bounty: result.bounty,
        settleBlock: result.settleBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const bountyCancelMatch = pathname.match(/^\/api\/bounties\/([^/]+)\/cancel$/);
    if (bountyCancelMatch && req.method === 'POST') {
      const bountyId = bountyCancelMatch[1];
      const body = (await readJsonBody(req).catch(() => ({}))) || {};
      const result = node.cancelBounty({
        bountyId,
        caller: body.caller || body.poster || body.handle
      });
      return sendJson(res, 200, {
        ok: true,
        bounty: result.bounty,
        cancelBlock: result.cancelBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Verified @Handle Merchant Directory, Reputation & Anti-Phishing Guard
    if (pathname === '/api/directory' && req.method === 'GET') {
      const directory = node.getDirectory();
      return sendJson(res, 200, {
        ok: true,
        count: directory.length,
        directory,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const checkHandleMatch = pathname.match(/^\/api\/directory\/check\/([^/]+)$/);
    if (checkHandleMatch && req.method === 'GET') {
      const targetHandle = decodeURIComponent(checkHandleMatch[1]);
      const safety = node.checkHandleSafety(targetHandle);
      return sendJson(res, 200, {
        ok: true,
        handle: targetHandle,
        safety,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/directory/review' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.submitMerchantReview({
        reviewer: body.reviewer || body.handle,
        merchant: body.merchant,
        rating: body.rating,
        comment: body.comment
      });
      return sendJson(res, 200, {
        ok: true,
        review: result.review,
        reviewBlock: result.reviewBlock,
        merchantDirectory: result.merchantDirectory,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Delegated Team/Family Sub-Accounts & Virtual Cards (Daily Limits + 1-Click Freeze)
    if (pathname === '/api/subaccounts' && req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const parentHandle = parsedUrl.searchParams.get('parentHandle');
      const subaccounts = node.getSubAccounts(parentHandle);
      return sendJson(res, 200, {
        ok: true,
        count: subaccounts.length,
        subaccounts,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/subaccounts' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.createSubAccount({
        parentHandle: body.parentHandle || body.caller || body.handle,
        subHandle: body.subHandle,
        label: body.label,
        dailyLimitVlr: body.dailyLimitVlr !== undefined ? body.dailyLimitVlr : body.dailyLimit,
        allowedCategories: body.allowedCategories
      });
      return sendJson(res, 200, {
        ok: true,
        subAccount: result.subAccount,
        createBlock: result.createBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const subSpendMatch = pathname.match(/^\/api\/subaccounts\/([^/]+)\/spend$/);
    if (subSpendMatch && req.method === 'POST') {
      const subAccountId = decodeURIComponent(subSpendMatch[1]);
      const body = await readJsonBody(req);
      const result = node.spendFromSubAccount({
        subAccountId,
        recipient: body.recipient || body.toHandle || body.to,
        amount: body.amount !== undefined ? body.amount : body.amountVlr,
        memo: body.memo,
        category: body.category
      });
      return sendJson(res, 200, {
        ok: true,
        subAccount: result.subAccount,
        spendBlock: result.spendBlock,
        receiveBlock: result.receiveBlock,
        remainingTodayVlr: result.remainingTodayVlr,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const subFreezeMatch = pathname.match(/^\/api\/subaccounts\/([^/]+)\/freeze$/);
    if (subFreezeMatch && req.method === 'POST') {
      const subAccountId = decodeURIComponent(subFreezeMatch[1]);
      const body = (await readJsonBody(req).catch(() => ({}))) || {};
      const result = node.toggleSubAccountFreeze({
        subAccountId,
        caller: body.caller || body.parentHandle || body.handle,
        frozen: body.frozen
      });
      return sendJson(res, 200, {
        ok: true,
        subAccount: result.subAccount,
        freezeBlock: result.freezeBlock,
        status: result.status,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Privacy Shielded Transfers & Selective View-Key Auditability
    if (pathname === '/api/shielded' && req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const handle = parsedUrl.searchParams.get('handle');
      const shieldedTransfers = node.getShieldedTransfers(handle);
      return sendJson(res, 200, {
        ok: true,
        count: shieldedTransfers.length,
        shieldedTransfers,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/shielded/send' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.sendShieldedTransfer({
        from: body.from || body.sender || body.fromHandle,
        to: body.to || body.recipient || body.toHandle,
        amount: body.amount !== undefined ? body.amount : body.amountVlr,
        memo: body.memo
      });
      return sendJson(res, 200, {
        ok: true,
        shieldedTransfer: result.shieldedTransfer,
        viewKey: result.viewKey,
        commitment: result.commitment,
        sendBlock: result.sendBlock,
        receiveBlock: result.receiveBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/shielded/decrypt' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.decryptShieldedTransfer({
        shieldedId: body.shieldedId || body.id,
        viewKey: body.viewKey || body.key
      });
      return sendJson(res, 200, {
        ok: true,
        decrypted: result,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Social Group Tabs & Automatic Bill Splitting with Instant Cashback
    if (pathname === '/api/grouptabs' && req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const handle = parsedUrl.searchParams.get('handle');
      const groupTabs = node.getGroupTabs(handle);
      return sendJson(res, 200, {
        ok: true,
        count: groupTabs.length,
        groupTabs,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/grouptabs' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.createGroupTab({
        organizer: body.organizer || body.fromHandle || body.caller || body.handle,
        merchant: body.merchant || body.toHandle || body.recipient || '@sprig',
        title: body.title,
        totalAmount: body.totalAmount !== undefined ? body.totalAmount : (body.amount !== undefined ? body.amount : body.amountVlr),
        participantHandles: body.participantHandles || body.participants,
        cashbackBps: body.cashbackBps
      });
      return sendJson(res, 200, {
        ok: true,
        tab: result.tab,
        createBlock: result.createBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const groupTabPayMatch = pathname.match(/^\/api\/grouptabs\/([^/]+)\/pay$/);
    if (groupTabPayMatch && req.method === 'POST') {
      const tabId = decodeURIComponent(groupTabPayMatch[1]);
      const body = await readJsonBody(req);
      const result = node.payGroupTabShare({
        tabId,
        payer: body.payer || body.handle || body.caller
      });
      return sendJson(res, 200, {
        ok: true,
        tab: result.tab,
        payBlock: result.payBlock,
        autoSettled: result.autoSettled,
        settleBlock: result.settleBlock,
        cashbackBlocks: result.cashbackBlocks,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Sovereign Inheritance & Dead-Man's Switch Continuity Vaults
    if (pathname === '/api/inheritance' && req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const handle = parsedUrl.searchParams.get('handle');
      const inheritancePlans = node.getInheritancePlans(handle);
      return sendJson(res, 200, {
        ok: true,
        count: inheritancePlans.length,
        inheritancePlans,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/inheritance' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.configureInheritancePlan({
        owner: body.owner || body.fromHandle || body.caller || body.handle,
        beneficiaries: body.beneficiaries,
        inactivityDays: body.inactivityDays !== undefined ? body.inactivityDays : body.days,
        memo: body.memo
      });
      return sendJson(res, 200, {
        ok: true,
        plan: result.plan,
        setBlock: result.setBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const inheritanceHeartbeatMatch = pathname.match(/^\/api\/inheritance\/([^/]+)\/heartbeat$/);
    if (inheritanceHeartbeatMatch && req.method === 'POST') {
      const planId = decodeURIComponent(inheritanceHeartbeatMatch[1]);
      const body = (await readJsonBody(req).catch(() => ({}))) || {};
      const result = node.pingInheritanceHeartbeat({
        planId,
        caller: body.caller || body.owner || body.handle
      });
      return sendJson(res, 200, {
        ok: true,
        plan: result.plan,
        heartbeatBlock: result.heartbeatBlock,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const inheritanceClaimMatch = pathname.match(/^\/api\/inheritance\/([^/]+)\/claim$/);
    if (inheritanceClaimMatch && req.method === 'POST') {
      const planId = decodeURIComponent(inheritanceClaimMatch[1]);
      const body = (await readJsonBody(req).catch(() => ({}))) || {};
      const result = node.claimInheritancePlan({
        planId,
        caller: body.caller || body.claimant || body.handle,
        simulateExpired: !!body.simulateExpired
      });
      return sendJson(res, 200, {
        ok: true,
        plan: result.plan,
        claimBlock: result.claimBlock,
        receiveBlocks: result.receiveBlocks,
        totalDistributedVlr: result.totalDistributedVlr,
        distributions: result.distributions,
        beneficiaries: result.plan.beneficiaries,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Reputation & Stake-Backed 0% APR Grace-Period Credit Lines & BNPL
    const creditGetMatch = pathname === '/api/credit' && req.method === 'GET';
    if (creditGetMatch) {
      const urlObj = new URL(req.url, 'http://localhost');
      const handle = urlObj.searchParams.get('handle') || '@citizen';
      const profile = node.getCreditProfile(handle);
      return sendJson(res, 200, {
        ok: true,
        profile,
        allProfiles: node.getAllCreditProfiles(),
        snapshot: node.getNetworkSnapshot()
      });
    }

    const creditDrawMatch = pathname === '/api/credit/draw' && req.method === 'POST';
    if (creditDrawMatch) {
      const body = (await readJsonBody(req).catch(() => ({}))) || {};
      const result = node.drawCredit({
        handle: body.handle || body.caller,
        amount: body.amount !== undefined ? body.amount : body.amountVlr,
        recipient: body.recipient || null,
        memo: body.memo || ''
      });
      return sendJson(res, 200, {
        ok: true,
        drawBlock: result.drawBlock,
        receiveBlock: result.receiveBlock,
        profile: result.profile,
        snapshot: node.getNetworkSnapshot()
      });
    }

    const creditRepayMatch = pathname === '/api/credit/repay' && req.method === 'POST';
    if (creditRepayMatch) {
      const body = (await readJsonBody(req).catch(() => ({}))) || {};
      const result = node.repayCredit({
        handle: body.handle || body.caller,
        amount: body.amount !== undefined ? body.amount : body.amountVlr
      });
      return sendJson(res, 200, {
        ok: true,
        repayBlock: result.repayBlock,
        repaidAmountVlr: result.repaidAmountVlr,
        profile: result.profile,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // ==========================================
    // Layer-1 Model Context Protocol (MCP) Endpoints
    // ==========================================
    if (pathname === '/api/mcp/tools' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        count: VAELOR_TOOLS.length,
        tools: VAELOR_TOOLS,
        serverInfo: {
          name: 'vaelor-mcp-server',
          version: '1.2.0',
          protocolVersion: '2024-11-05'
        }
      });
    }

    if (pathname === '/api/mcp/call' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.jsonrpc === '2.0' || body.method) {
        const mcpResponse = handleMcpRequest(node, body);
        return sendJson(res, 200, mcpResponse);
      }

      const toolName = body.tool || body.name;
      const toolArgs = body.arguments || body.args || {};
      if (!toolName) {
        return sendJson(res, 400, { ok: false, error: 'Missing "tool" or "name" parameter' });
      }

      const toolResult = executeTool(node, toolName, toolArgs);
      return sendJson(res, 200, {
        ok: true,
        tool: toolName,
        result: toolResult,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // ==========================================
    // Instant Creator & Open-Source Tip Jar / Micro-Patronage
    // ==========================================
    const tipsMatch = pathname.match(/^\/api\/tips(?:\/([^/]+))?$/);
    if (tipsMatch && req.method === 'GET') {
      const handle = tipsMatch[1] ? decodeURIComponent(tipsMatch[1]) : null;
      const tips = node.getCreatorTips(handle);
      return sendJson(res, 200, {
        ok: true,
        count: tips.length,
        tips,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/tips/send' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const result = node.sendCreatorTip({
        from: body.from || body.fromHandle || body.supporter || body.caller,
        creator: body.creator || body.to || body.creatorHandle || body.recipient,
        amount: body.amount !== undefined ? body.amount : body.amountVlr,
        message: body.message || body.memo,
        projectSlug: body.projectSlug || body.slug || 'zoth-os'
      });
      return sendJson(res, 200, {
        ok: true,
        tip: result.tip,
        tipEntry: result.tipEntry,
        badge: result.badge,
        badgeEmoji: result.badgeEmoji,
        loyaltyTier: result.loyaltyTier,
        cashbackPct: result.cashbackPct,
        sendBlock: result.sendBlock,
        receiveBlock: result.receiveBlock,
        cashbackBlock: result.cashbackBlock,
        cashbackVlr: result.cashbackVlr,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // ==========================================
    // Sovereign Consumer Loyalty & Dynamic Cashback Multiplier Tiers
    // ==========================================
    const loyaltyMatch = pathname.match(/^\/api\/loyalty(?:\/([^/]+))?$/);
    if (loyaltyMatch && req.method === 'GET') {
      const handle = loyaltyMatch[1] ? decodeURIComponent(loyaltyMatch[1]) : '@citizen';
      const profile = node.getLoyaltyProfile(handle);
      return sendJson(res, 200, {
        ok: true,
        handle: profile.handle,
        profile,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/loyalty/boost' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const handle = body.handle || body.caller || '@citizen';
      const stakeBoostVlr = Number(body.stakeBoostVlr !== undefined ? body.stakeBoostVlr : (body.amount || body.amountVlr || 0));
      const result = node.boostLoyaltyTier(handle, stakeBoostVlr);
      return sendJson(res, 200, {
        ok: true,
        ...result,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // Feature 27: Multi-Currency Merchant FX Auto-Conversion & Treasury Sweep
    const merchantFxMatch = pathname.match(/^\/api\/merchant-fx\/([^/]+)$/);
    if (merchantFxMatch && req.method === 'GET') {
      const handle = merchantFxMatch[1] ? decodeURIComponent(merchantFxMatch[1]) : '@sprig';
      const rule = node.getMerchantFxRule(handle);
      const settlements = node.getMerchantFxSettlements(handle);
      return sendJson(res, 200, {
        ok: true,
        handle,
        rule,
        settlements,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/merchant-fx/config' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const merchant = body.merchant || body.handle || '@sprig';
      const usdPct = Number(body.usdPct !== undefined ? body.usdPct : 70);
      const vaultStakePct = Number(body.vaultStakePct !== undefined ? body.vaultStakePct : 20);
      const liquidVlrPct = Number(body.liquidVlrPct !== undefined ? body.liquidVlrPct : 10);
      const result = node.configureMerchantFxRule(merchant, { usdPct, vaultStakePct, liquidVlrPct });
      return sendJson(res, 200, {
        ok: true,
        ...result,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/merchant-fx/checkout' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const buyer = body.buyer || body.from || '@citizen';
      const merchant = body.merchant || body.to || '@sprig';
      const amount = Number(body.amount !== undefined ? body.amount : (body.amountVlr || 0));
      const memo = body.memo || 'Multi-Currency Merchant FX Checkout';
      const result = node.executeMerchantFxCheckout(buyer, merchant, amount, memo);
      return sendJson(res, 200, {
        ok: true,
        ...result,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // ==========================================
    // Feature 30: Sovereign 1-Click CPA Tax & Cashback Audit Exporter
    // ==========================================
    const taxReportMatch = pathname.match(/^\/api\/tax-report(?:\/([^/]+))?$/);
    if (taxReportMatch && req.method === 'GET') {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const handle = taxReportMatch[1] ? decodeURIComponent(taxReportMatch[1]) : (parsedUrl.searchParams.get('handle') || '@citizen');
      const year = parsedUrl.searchParams.get('year') || parsedUrl.searchParams.get('taxYear') || 2026;
      const format = (parsedUrl.searchParams.get('format') || 'json').toLowerCase();

      const report = node.getTaxReport(handle, year);

      if (format === 'csv') {
        const cleanHandle = String(report.account.handle || handle).replace(/[@/\\:]/g, '');
        const filename = `vaelor_tax_report_${cleanHandle}_${year}.csv`;
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'X-Vaelor-Audit-Digest': report.auditDigest,
          'Access-Control-Allow-Origin': '*'
        });
        return res.end(report.csvReport);
      }

      return sendJson(res, 200, {
        ok: true,
        ...report,
        snapshot: node.getNetworkSnapshot()
      });
    }

    // ==========================================
    // Feature 31: ZothOS Sovereign Passphrase-Gated P2P Messenger & 24/7 AI Task Dispatcher
    // ==========================================
    if (pathname === '/api/comm/peers' && req.method === 'GET') {
      const peers = node.getCommPeers();
      const publicMessages = node.getCommPublicMessages(30);
      return sendJson(res, 200, {
        ok: true,
        peers,
        totalPeers: peers.length,
        publicMessages,
        snapshot: node.getNetworkSnapshot(),
        latticeTimestamp: new Date().toISOString()
      });
    }

    if (pathname === '/api/comm/register' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const handle = body.handle || body.caller;
      const passphrase = body.passphrase;
      const result = node.registerCommIdentity(handle, passphrase, {
        nodeName: body.nodeName || body.name,
        lanEndpoint: body.lanEndpoint || body.endpoint
      });
      return sendJson(res, 200, {
        ok: true,
        status: 'REGISTERED_ON_LATTICE',
        ...result,
        snapshot: node.getNetworkSnapshot()
      });
    }

    if (pathname === '/api/comm/handshake' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const from = body.from || body.caller || '@neal';
      const to = body.to || '@zoth-rig2';
      const passphrase = body.passphrase || '';
      const introNote = body.introNote || 'ZothOS sovereign handshake';

      try {
        const result = node.requestCommHandshake(from, to, passphrase, introNote);
        return sendJson(res, 200, {
          ok: true,
          handshakeValid: true,
          status: 'HANDSHAKE_ESTABLISHED',
          ...result,
          snapshot: node.getNetworkSnapshot()
        });
      } catch (err) {
        return sendJson(res, 401, {
          ok: false,
          handshakeValid: false,
          status: 'REJECTED_UNAUTHORIZED_HANDSHAKE',
          error: err.message,
          attemptedBy: from,
          targetNode: to,
          timestamp: new Date().toISOString()
        });
      }
    }

    if (pathname === '/api/comm/send' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const from = body.from || body.caller || '@neal';
      const to = body.to || '@zoth-rig2';
      const passphrase = body.passphrase || '';
      const message = body.message || '';
      const attachedVlr = Number(body.attachedVlr !== undefined ? body.attachedVlr : (body.amountVlr || body.vlr || 0));
      const aiTaskPrompt = body.aiTaskPrompt || body.aiPrompt || body.aiTask || body.dispatchPrompt || '';

      try {
        const result = node.sendCommMessage({
          from,
          to,
          passphrase,
          message,
          attachedVlr,
          aiTaskPrompt
        });
        return sendJson(res, 200, {
          ok: true,
          handshakeValid: true,
          status: 'DELIVERED_AND_DECRYPTED',
          ...result,
          encryption: {
            algorithm: 'AES-256-GCM',
            ciphertextHex: result.ciphertextHex ? result.ciphertextHex.slice(0, 48) + '...' : '',
            fullCiphertextHex: result.ciphertextHex
          },
          aiFleetDispatch: aiTaskPrompt ? {
            targetNode: to,
            prompt: aiTaskPrompt,
            agentStatus: 'IN_PROGRESS',
            runtimeEnv: 'ZothOS / KVM Hardware Sandbox',
            assignedWorker: `Agent Hermes ${to}`
          } : null,
          snapshot: node.getNetworkSnapshot()
        });
      } catch (err) {
        return sendJson(res, 401, {
          ok: false,
          handshakeValid: false,
          status: 'REJECTED_COMM_SEND',
          error: err.message,
          timestamp: new Date().toISOString()
        });
      }
    }

    if (pathname === '/api/comm/inbox' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const handle = body.handle || body.caller || '@zoth-rig2';
      const passphrase = body.passphrase || '';

      try {
        const result = node.readCommInbox(handle, passphrase);
        return sendJson(res, 200, {
          ok: true,
          ...result,
          snapshot: node.getNetworkSnapshot()
        });
      } catch (err) {
        return sendJson(res, 401, {
          ok: false,
          error: err.message,
          timestamp: new Date().toISOString()
        });
      }
    }
  } catch (err) {
    return sendJson(res, 400, {
      ok: false,
      error: err.message || 'Vaelor RPC error'
    });
  }

  // Serve static files from public/
  let relPath = pathname === '/' ? '/index.html' : pathname;
  let filePath = path.join(PUBLIC_DIR, path.normalize(relPath).replace(/^(\.\.[\/\\])+/, ''));
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }

  if (fs.existsSync(filePath)) {
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'X-Frame-Options': 'SAMEORIGIN',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`⚡ Vaelor (VLR) Account-Lattice L1 Node listening on http://${HOST}:${PORT}`);
});
