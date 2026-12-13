import { post } from './api'

/** What our API returns for a payment: Razorpay order + prefill + the subscription it pays. */
export type RzpOrder = {
  key: string; order_id: string; amount: number; currency: string; name: string; description: string
  prefill: { name?: string; email?: string; contact?: string }
  subscription: { ref: string; plan: string; amount: number; gst_amount: number; total: number }
}
export type PaidResult = { ref: string; status: string; plan: string; starts_on: string | null; ends_on: string | null; total: number; payment_id: string | null }

declare global { interface Window { Razorpay?: new (o: Record<string, unknown>) => { open: () => void } } }

let loading: Promise<void> | null = null
function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve()
  loading ??= new Promise<void>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://checkout.razorpay.com/v1/checkout.js'
    s.onload = () => resolve()
    s.onerror = () => { loading = null; reject(new Error('Could not open Razorpay. Please check your internet and try again.')) }
    document.body.appendChild(s)
  })
  return loading
}

/**
 * Opens Razorpay checkout for an order and, after payment, has our server check the signature
 * and switch the plan on. Resolves with the paid subscription, or null if the person closed the window.
 */
export async function payWithRazorpay(order: RzpOrder): Promise<PaidResult | null> {
  await loadCheckout()
  return new Promise<PaidResult | null>((resolve, reject) => {
    const rzp = new window.Razorpay!({
      key: order.key, order_id: order.order_id, amount: order.amount, currency: order.currency,
      name: order.name, description: order.description, prefill: order.prefill,
      notes: { subscription: order.subscription.ref }, theme: { color: '#12245a' },
      handler: (r: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
        post<PaidResult>('/payments/verify', r).then(resolve, reject)
      },
      modal: { ondismiss: () => resolve(null) },
    })
    // a failed try stays inside Razorpay's window, where the person can try again
    rzp.open()
  })
}
