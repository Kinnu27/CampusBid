import crypto from 'crypto';
import { config } from './config.js';

export const razorpayEnabled = () => Boolean(config.razorpay.keyId && config.razorpay.keySecret);

export async function createRazorpayOrder(amountRupees, receipt) {
  const { keyId, keySecret } = config.razorpay;
  const r = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64') },
    body: JSON.stringify({ amount: Math.round(amountRupees * 100), currency: 'INR', receipt: String(receipt) }),
  });
  if (!r.ok) throw new Error(`Razorpay error ${r.status}`);
  return r.json();
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

// Checkout callback signature: HMAC_SHA256(order_id + "|" + payment_id, key_secret)
export const verifyCheckoutSignature = (orderId, paymentId, signature, secret = config.razorpay.keySecret) =>
  Boolean(secret && signature) && safeEqual(hmac(secret, `${orderId}|${paymentId}`), signature);

// Webhook signature: HMAC_SHA256(raw body, webhook_secret)
export const verifyWebhookSignature = (rawBody, signature, secret = config.razorpay.webhookSecret) =>
  Boolean(secret && signature && rawBody) && safeEqual(hmac(secret, rawBody), signature);

// UPI deep link: opens any UPI app on mobile; also encoded as a QR code in the UI
export const upiLink = ({ vpa, name, amount, note }) =>
  `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${encodeURIComponent(name)}&am=${Number(amount).toFixed(2)}&cu=INR&tn=${encodeURIComponent(note)}`;
