# AurasPay for Vendure — Bitcoin, USDT and stablecoin payments

![Vendure checkout with USDC on Solana and the AurasPay crypto payment selector](https://cdn.jsdelivr.net/npm/auraspay-vendure@0.1.0/assets/banner.jpg)

Accept crypto payments in a headless Vendure store. The storefront selector supports 8 assets across 5 networks, with up to 14 payment combinations. Merchants configure receiving wallets on the server. Customers choose a token and network without leaving the payment step.

Staging release for Vendure 3.9.x, NestJS 12 and Node 22+. Customers choose an asset and network in your storefront before continuing to hosted checkout.

## Install

    npm install auraspay-vendure

You need an [AurasPay account](https://auraspay.com), an API key, a receiving wallet and an HTTPS webhook endpoint.

Import AurasPayPlugin and availablePairs from auraspay-vendure on the server. Add this entry to your Vendure plugins list:

    AurasPayPlugin.init({
      apiKey: process.env.AURASPAY_API_KEY!,
      webhookSecret: process.env.AURASPAY_WEBHOOK_SECRET!,
      wallets: { solana: process.env.AURASPAY_SOLANA_WALLET! }
    })

Use the receiving address configured in AurasPay. Optional wallet keys: ethereum, tron, bitcoin, bnb. Keep the default payment process. Enable raw request bodies:

    bootstrap(config, { nestApplicationOptions: { rawBody: true } })

In the Dashboard create and enable a payment method with code and handler **auraspay**, display name AurasPay. Use the default channel or pass its channelToken. Register https://YOUR-VENDURE-HOST/auraspay/webhook in AurasPay for payment.completed. Use that endpoint's secret.

## Connect your storefront

Copy the contents of node_modules/auraspay-vendure/assets to your public /auraspay/ folder. Load checkout.css and checkout.js from there. Render a div with id ap-selector when this method is selected. Send only availablePairs(wallets) from the server as enabledPairs, never the settings or credentials.

    const selection = window.mountAurasPay(
      document.getElementById('ap-selector'), '/auraspay/', enabledPairs
    );

On confirmation in ArrangingPayment, call the Shop API addPaymentToOrder mutation with input { method: 'auraspay', metadata: selection() }. Request payments { method state metadata } on Order. Handle errors before redirecting to metadata.public.checkoutUrl of the AwaitingAurasPay payment. Never mark the order paid on redirect. Signed completion and a matching server-side payment lookup are required.

## Coverage and limits

![USDT network selection in Vendure: Solana, Ethereum, TRON and BNB Chain](https://cdn.jsdelivr.net/npm/auraspay-vendure@0.1.0/assets/networks.jpg)

- USDC: Solana, Ethereum, BNB Chain. USDT: those three plus TRON. EURC: Solana and Ethereum. SOL, ETH, BTC, BNB and TRX: native networks.
- Order currencies accepted by this adapter: USD, EUR, GBP, AED, JPY, CAD, AUD, SGD, INR. Provider availability must be verified.
- Single merchant, channel and server instance. Full payment only. No automatic refunds, expiry handling or recovery. Check the provider dashboard before retrying an interrupted checkout.
- Live verification on Vendure 3.9.0: a USD 2.15 order opened hosted checkout for 2.15 USDC on Solana. Signed webhook.test and payment.created events were accepted; tampered copies were rejected. No funds were transferred. Completion, duplicate delivery and mismatch checks used simulated payment responses. Verify settlement in staging before production.

Integration questions: [support@auraspay.com](mailto:support@auraspay.com). Never include API keys or webhook secrets.
