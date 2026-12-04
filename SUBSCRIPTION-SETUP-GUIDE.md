# StockBill Commercial SaaS Subscription Setup Guide

## 1. Plan Catalogue (`meta/plans`)
Sign in as **Platform Owner** and open the **SaaS & Plans** tab:
- Three default plans are pre-configured: **StockBill Essentials** (₹799/mo), **StockBill Professional** (₹1,999/mo), and **StockBill Enterprise** (₹4,999/mo).
- Edit prices, user limits, warehouse limits, and monthly AI OCR quotas directly in the **Configurable Plan Catalogue** table and tap **Save**. Changes immediately update the public Pricing page.

## 2. Managing Customer Subscriptions & Trials
- **Assign / Renew Plan:** Select an organisation, pick the plan dropdown, and tap **Assign (+30d)** or **+1 Year**. This atomically updates `orgs/{oid}`, `orgs/{oid}/subscription/current`, and `orgs/{oid}/subscription_history`.
- **Extend Trial:** Tap **+14d Trial** to extend an organisation's trial period.
- **Verify Manual Payments:** When a customer submits a renewal/upgrade request with their UPI/NEFT UTR from **Setup & Admin → Subscription & Billing**, it appears in **Pending Manual Payment Verifications**. Confirm the UTR in your bank statement, then tap **Verify & Activate**.

## 3. Data Safety on Expiry
- Subscription expiry transitions the organisation cleanly through `renewal_due` (≤7 days left) → `grace_period` (5 days) → `expired` (read-only).
- Customer business records are **never deleted** on expiry, and customers can always download full backups from **Setup & Admin → Backup**.
