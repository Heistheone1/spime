import crypto from 'node:crypto';

// Subscription plans configuration
enum SubscriptionPlanId {
  FREE = 'free',
  PREMIUM = 'premium',
}

// Subscription plan definitions with features and pricing
const SubscriptionPlans = {
  [SubscriptionPlanId.FREE]: {
    id: SubscriptionPlanId.FREE,
    name: 'Free',
    price: 0, // in cents = $0.00
    features: [
      'Direct messaging',
      'Group conversations',
      'Text messages',
      'Media messages (images, videos, files)',
      'Voice notes',
      'Disappearing messages',
      'Lifetime/Keep Forever messages',
      'Follow and be followed',
      'Basic search',
    ],
    limitations: [
      'No video calling',
      'No advanced analytics',
      'Limited storage',
    ],
  },
  [SubscriptionPlanId.PREMIUM]: {
    id: SubscriptionPlanId.PREMIUM,
    name: 'Premium',
    price: 999, // in cents = $9.99
    features: [
      'All Free features',
      'Video calling',
      'Advanced analytics',
      'Increased storage',
      'Priority support',
      'Custom themes',
      'Message search',
      'Read receipts',
      'Typing indicators',
    ],
    limitations: [],
  },
};

// Subscription status
enum SubscriptionStatus {
  ACTIVE = 'active',
  CANCELED = 'canceled',
  EXPIRED = 'expired',
  PAST_DUE = 'past_due',
}

// Subscription entitlement check
function hasSubscriptionEntitlement(
  planId: SubscriptionPlanId,
  feature: string
): boolean {
  const plan = SubscriptionPlans[planId];
  if (!plan) return false;
  return plan.features.includes(feature);
}

// Get plan features
function getPlanFeatures(planId: SubscriptionPlanId): string[] {
  const plan = SubscriptionPlans[planId];
  if (!plan) return [];
  return plan.features;
}

// Get plan limitations
function getPlanLimitations(planId: SubscriptionPlanId): string[] {
  const plan = SubscriptionPlans[planId];
  if (!plan) return [];
  return plan.limitations || [];
}

// Get plan price in dollars
function getPlanPriceDollars(planId: SubscriptionPlanId): number {
  const plan = SubscriptionPlans[planId];
  if (!plan) return 0;
  return plan.price / 100; // Convert cents to dollars
}

// Get plan price in cents
function getPlanPriceCents(planId: SubscriptionPlanId): number {
  const plan = SubscriptionPlans[planId];
  if (!plan) return 0;
  return plan.price;
}

// Checkout session creation (placeholder - integrates with payment provider)
interface CheckoutSessionResult {
  sessionId: string;
  url: string;
  price: number;
  currency: string;
  planId: SubscriptionPlanId;
}

// Create checkout session
async function createCheckoutSession(
  planId: SubscriptionPlanId,
  userId: string
): Promise<CheckoutSessionResult> {
  const plan = SubscriptionPlans[planId];
  if (!plan) {
    throw new Error('Invalid subscription plan');
  }

  // In a real implementation, this would integrate with Stripe/PayPal
  // For now, return a placeholder result
  const sessionId = `cs_${crypto.randomUUID()}`;
  const price = plan.price; // in cents

  // Simulate checkout session creation
  const mockUrl = `https://checkout.stripe.com/pay/cs_test_${crypto.randomUUID}`;

  return {
    sessionId,
    url: mockUrl,
    price,
    currency: 'usd',
    planId,
  };
}

// Cancel subscription (placeholder)
async function cancelSubscription(userId: string): Promise<void> {
  // In a real implementation, this would integrate with the payment provider
  // For now, just mark as canceled in the database
  console.log(`Subscription cancellation requested for user: ${userId}`);
}

// Get billing history (placeholder - integrates with payment provider)
interface BillingEntry {
  id: string;
  userId: string;
  amount: number;
  currency: string;
  status: 'succeeded' | 'pending' | 'failed' | 'refunded';
  description: string;
  period?: 'one_time' | 'monthly' | 'yearly';
  transactionId?: string;
  createdAt: string;
}

interface BillingHistory {
  entries: BillingEntry[];
  hasMore: boolean;
}

// Get billing history (placeholder)
async function getBillingHistory(
  userId: string
): Promise<BillingHistory> {
  // In a real implementation, this would fetch from Stripe/PayPal
  // For now, return placeholder data based on user's subscription
  const planId = (await getUserCurrentPlan(userId)) || SubscriptionPlanId.FREE;

  const plan = SubscriptionPlans[planId];
  const history: BillingEntry[] = [
    {
      id: 'txn-1',
      userId,
      amount: plan?.price || 0,
      currency: 'usd',
      status: 'succeeded',
      description: `${plan?.name || 'Free'} subscription`,
      period: 'monthly',
      transactionId: 'txn-1',
      createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
    },
  ];

  return {
    entries: history,
    hasMore: false,
  };
}

// Get user's current subscription plan (placeholder)
async function getUserCurrentPlan(userId: string): Promise<SubscriptionPlanId | null> {
  // In a real implementation, this would check the database or payment provider
  // For now, return null (free plan by default)
  return null;
}

// Webhook handler for payment provider events (placeholder)
async function handlePaymentWebhook(
  event: string,
  data: any
): Promise<boolean> {
  // In a real implementation, this would verify the webhook signature
  // and update the user's subscription status accordingly
  console.log(`Payment webhook received: ${event}`, data);
  
  // Simulate successful webhook handling
  if (event === 'checkout.session.completed') {
    // Update user's subscription status
    console.log(`Checkout session completed for user data:`, data);
  }
  
  return true;
}

// Export all monetization functions
export type { SubscriptionPlanId, SubscriptionStatus, BillingEntry, BillingHistory };
export {
  SubscriptionPlans,
  hasSubscriptionEntitlement,
  getPlanFeatures,
  getPlanLimitations,
  getPlanPriceDollars,
  getPlanPriceCents,
  createCheckoutSession,
  cancelSubscription,
  getBillingHistory,
  handlePaymentWebhook,
};