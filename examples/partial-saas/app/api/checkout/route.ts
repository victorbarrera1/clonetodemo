import Stripe from 'stripe';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY ?? '');

export async function POST() {
  const session = await stripe.checkout.sessions.create({ mode: 'subscription', line_items: [] });
  return Response.json({ url: session.url });
}
