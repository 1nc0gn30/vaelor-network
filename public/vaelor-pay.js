/**
 * Vaelor (VLR) 1-Line Protected-Pay Merchant POS Widget
 * Usage: <script src="https://vaelor-network.netlify.app/vaelor-pay.js" data-merchant="@sprig" data-amount="19.00" data-escrow-hours="24"></script>
 */
(function () {
  const script = document.currentScript;
  if (!script) return;
  const merchant = script.getAttribute('data-merchant') || '@neal';
  const amount = script.getAttribute('data-amount') || '19.00';
  const hours = script.getAttribute('data-escrow-hours') || '24';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.style.cssText = 'background:linear-gradient(135deg,#f5c542,#10b981);color:#05060b;font-family:sans-serif;font-weight:800;padding:12px 20px;border-radius:10px;border:none;cursor:pointer;box-shadow:0 4px 18px rgba(245,197,66,0.35);';
  btn.textContent = `◈ Pay ${amount} VLR to ${merchant} (${hours}h Protected Escrow • $0 Gas)`;
  btn.addEventListener('click', () => {
    window.open(`https://vaelor-network.netlify.app/?to=${encodeURIComponent(merchant)}&amount=${encodeURIComponent(amount)}`, '_blank');
  });
  script.parentNode.insertBefore(btn, script.nextSibling);
})();
