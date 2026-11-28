-- Founder-approved Getting Started article: How to Bring Your Business Over.
-- Runtime Help reads success_library_articles.why_it_matters (not final-articles.ts alone).

update public.success_library_articles
set
  title = 'How to Bring Your Business Over',
  why_it_matters = $body$A fresh start doesn't mean starting from scratch.

Your business is already in motion. You have relationships you've built, events you're looking forward to hosting, and details you've carefully put together. We want to help you bring that work with you.

Whether you're moving from another platform, working from spreadsheets, or keeping information in several different places, Hello to Cheers helps you bring everything together.

You can bring over as much or as little as you need, and we'll guide you through the process.

---

**What you can bring with you**

- **Leads** — prospective clients you're already talking with.
- **Clients and their events** — upcoming bookings and past events.
- **Vendors** — the trusted professionals you work with.
- **Tours, date holds, and calendar blocks** — existing commitments that help keep your availability accurate.
- **Packages and inventory templates** — the offerings and resources you've already established.
- **Contracts and financial records** — signed agreements, invoices, payments, and upcoming payment schedules.
- **Planning documents and reusable templates** — the resources you use to help bring events to life.

---

**Let's get started**

From your Setup Hub, choose **Bring your business over**.

We'll walk you through your options, help you match your information to the right places in Hello to Cheers, and give you an opportunity to review everything before it's added.

1. **Make yourself at home**

Add your venue information and personalize your account so your business feels like yours from the beginning.

2. **Get your calendar ready**

Set up your event spaces and availability so your existing bookings and commitments can find their proper place on your calendar.

3. **Bring over your relationships**

Start with your leads, clients, and vendors. We'll help you organize your information and identify potential matches so you can avoid creating unnecessary duplicate records.

4. **Bring over your events and their details**

Add your existing bookings, calendar commitments, contracts, financial records, and planning resources.

We'll help you connect these details to the appropriate clients and events.

5. **Review everything together**

Take a look at the information you're bringing over before confirming it. If something needs clarification, we'll help you identify it so you can decide how it should be handled.

Once your information is added, you can explore your Leads, Clients, Calendar, Vendors, and other workspaces to see your business coming together.

---

**A little at a time is perfectly fine**

You don't need to bring everything over in one sitting. Start with what matters most to your business and return to the rest when you're ready.

You can also add individual lists and resources later using the import tools in Settings.

We recommend keeping a copy of your original files while you're bringing your business over.

---

**Starting fresh?**

If you don't have existing information to bring over, simply continue through your Setup Hub.

Hello to Cheers includes ready-to-use resources to help you get started, and you can personalize them as you go.

However you choose to begin, we're here to help you make Hello to Cheers your own.$body$,
  updated_at = now()
where slug = 'what-should-i-set-up-before-i-start'
  and status = 'published';
