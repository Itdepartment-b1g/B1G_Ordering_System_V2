# Consignment User Manual — B1G Ordering System

A complete guide to the **Consignments** page: creating consignments, selecting clients and products, recording payments, turning payments into orders, reordering stock, viewing the timeline, and checking order/payment history.

---

## Table of contents

1. [What is a consignment?](#1-what-is-a-consignment)
2. [Who can use consignments?](#2-who-can-use-consignments)
3. [Opening the Consignments page](#3-opening-the-consignments-page)
4. [Understanding the list](#4-understanding-the-list)
5. [Creating a new consignment](#5-creating-a-new-consignment)
6. [Opening a consignment (details)](#6-opening-a-consignment-details)
7. [Recording a payment](#7-recording-a-payment)
8. [Turning a payment into an order](#8-turning-a-payment-into-an-order)
9. [Reordering stock](#9-reordering-stock)
10. [Closing a consignment](#10-closing-a-consignment)
11. [Payment history](#11-payment-history)
12. [Order history (batches)](#12-order-history-batches)
13. [Timeline](#13-timeline)
14. [Generate summary](#14-generate-summary)
15. [Printing](#15-printing)
16. [Statuses explained](#16-statuses-explained)
17. [Important rules (read this)](#17-important-rules-read-this)
18. [Quick reference checklist](#18-quick-reference-checklist)

---

## 1. What is a consignment?

A consignment is stock you give to a **Standard Accounts** client **before** they fully pay for it.

Think of it as floating stock:

- Stock leaves **your inventory immediately** when you create the consignment (or add a reorder).
- The client still owes you for that stock.
- Later, when the client pays for some (or all) pieces, you **record a payment**.
- Every payment must then be **turned into a normal order** so Finance/operations can process the money.
- Turning a payment into an order **does not deduct stock again** (stock already left when you floated it).
- When you **close** the consignment, any unpaid stock is **returned to your inventory**.

On the page itself you will see this idea described as:

> Floating stock the client still owes. Each payment becomes an order, and unpaid stock returns to the agent when the consignment is closed.

Consignment numbers look like:

`CS-[company initials]-YYYYMM-######`

Example: `CS-B1G-202603-000123`

---

## 2. Who can use consignments?

Consignment is available only for **Standard Accounts** companies.

| Role | What they can do |
|------|------------------|
| Mobile Sales / Sales Agent | Create consignments, record payments, turn payments into orders, reorder/close **their own** consignments, generate summary for themselves |
| Team Leader | Same as agents for their own work; can also view and manage linked team members’ consignments (except reorder/close — only the original creator can reorder or close) |
| Super Admin | View company consignments and generate summaries |
| Finance / Accounting | View consignments (view-only; no create/manage controls) |

If your company is not Standard Accounts, the page shows:

> Consignment is available for Standard Accounts companies.

---

## 3. Opening the Consignments page

1. Sign in to the B1G Ordering System.
2. Open **Consignments** from the sidebar/menu.
3. You will see the consignments list, search, filters, and the top buttons:
   - **Generate summary**
   - **New consignment**

---

## 4. Understanding the list

### Search

Use the search box:

**Search number, client, or agent**

It matches consignment number, client name, or agent name (case-insensitive).

### Date range

Choose one of:

- This Month
- Last Month
- Last 3 Months
- Last 6 Months
- This Year
- Last Year
- All Time
- Custom Range (pick **From** / **To**, then **Apply Custom Range**)

### Owner filter (Team Leaders)

Team leaders also get an **Owner** filter:

| Option | Meaning |
|--------|---------|
| All | Your consignments and your team’s |
| Mine | Only yours |
| Team | Team members only (excludes yours) |

### Status filter

- All statuses
- Open
- Partial
- Settled
- Closed

### Columns (desktop)

| Column | Meaning |
|--------|---------|
| Number | Consignment number (CS-…) |
| Date | Consignment date |
| Client | Client name |
| Agent | Who owns/created it |
| Status | Open / Partial / Settled / Closed (may also show “payment needs order”) |
| Float left | Pieces still unpaid with the client |
| Balance left | Peso value still unpaid |

Columns are sortable. Default order is newest date first.

On mobile, the same information appears as cards.

### Status badges you may see

- **Open**
- **Partial**
- **Settled**
- **Closed**
- **Open · payment needs order** (or Partial/Settled with the same warning)

“Payment needs order” means a payment was recorded but has **not** been turned into an order yet. You must convert it before recording another payment or closing.

### Row actions (⋮ menu)

- **Open** — open the full consignment detail
- **Timeline** — open the event timeline

### Empty / loading messages

- Loading company
- Loading consignments
- Could not load consignments
- No consignments match these filters.

---

## 5. Creating a new consignment

### Step-by-step

1. Click **New consignment**.
2. The dialog title is **New consignment**.
3. Description on screen:

   > Same client, pricing, and items as an order. Stock is deducted now. Payment is recorded later.

4. Fill in the fields below.
5. Click **Sign and create**.
6. Sign, then review, then confirm with **Create consignment**.

### Fields

| Field | Required | Notes |
|-------|----------|-------|
| Client | Yes | Only eligible Standard Accounts clients |
| Date | Yes | Consignment date |
| Pricing strategy | Yes | RSP Pricing, DSP Pricing, or Special Pricing (based on your company/role settings) |
| Select Brand | Yes | Pick a brand to browse products |
| Select Products | Yes | Add quantities from your allocated inventory |
| Price (per product) | Only for Special Pricing | Enter a positive custom unit price |
| Qty (per product) | Yes | Between 1 and available stock; 0 removes the item |
| Notes | No | Optional |

### Client rules

A client appears in the list only if they are:

- Assigned to you (or to you as team leader)
- Active
- Approved
- **Standard Accounts**
- In the same company

If you try an invalid client, the system may show errors such as:

- Select a client
- Client not found
- Consignment clients must be Standard Accounts

### Pricing strategies

| Label | Meaning |
|-------|---------|
| RSP Pricing | Standard Retail Price |
| DSP Pricing | Distributor Price |
| Special Pricing | Custom unit prices you type in |

Notes:

- If only one strategy is allowed for your role, it shows as a fixed badge.
- Changing pricing strategy **clears selected products**.
- RSP/DSP use current server prices (with selling-price fallback where applicable).
- If a price changed while the form was open, creation can fail with:  
  `Price for [item] changed. Close this form and start again.`

### Adding products

1. Select a brand.
2. Products appear grouped by type (for example flavor, battery, POSM).
3. Each product shows:
   - Variant name
   - Stock available (`[number] in stock`)
   - Current RSP/DSP price (or Price field for Special Pricing)
   - Qty controls
4. Selected items show Product, Brand, Quantity × unit price, line total, and a remove (trash) button.
5. **Float total** shows the full consignment value.

You can select items from more than one brand in one consignment (changing brand does not clear earlier selections).

### Important: no payment during creation

There is **no down payment or payment field** when creating a consignment.

Creation only floats the stock. Payments are recorded later from the detail screen.

### Signature and review

1. Click **Sign and create**.
2. Dialog: **Sign the consignment**  
   > Saving the signature shows a summary before the consignment is created.
3. After signing, **Review consignment** shows:
   - Client
   - Date
   - Pricing
   - Float total
   - Items and line totals
   - Signature
4. Click **Back** to change something, or **Create consignment** to save.

While saving you may see **Creating consignment**.

### After a successful create

The system will:

- Generate a CS number
- Create the **Initial** batch
- Deduct stock from your inventory
- Record a consignment-issued inventory movement
- Set status to **Open**
- Refresh your inventory and the consignments list

Success message:

- **Consignment created**  
  The floated quantity has left your inventory.

---

## 6. Opening a consignment (details)

From the list, open the ⋮ menu and choose **Open**, or open the record from the row/card.

### Header

- Consignment number
- Status badge
- Optional **Payment needs an order** badge
- Subtitle: Client · Agent · Date

### Top actions

| Button | What it does |
|--------|--------------|
| Print consignment | Opens a printable consignment receipt |
| Reorder | Add more floating stock (creator only; needs at least one payment first) |
| Close and return unpaid stock | Close when unpaid pieces remain |
| Close consignment | Close when nothing remains unpaid |

Tooltips you may see:

- Reorder disabled: **Record at least one payment before reordering**
- Close disabled: **Turn the payment into an order before closing**

### Summary cards

Quantity:

- Consigned qty
- Paid qty
- Remaining qty
- Returned qty (after returns/closure)

Value:

- Consigned value
- Paid value
- Remaining value
- Returned value (after returns/closure)

### Product detail list

| Column | Meaning |
|--------|---------|
| Item | Product/variant |
| Batch | Shown when reorders exist (`Initial`, `Reorder 1`, `Reorder 2`, …) |
| Price | Unit price on that batch |
| Consigned | Floated quantity |
| Paid | Quantity already paid |
| Unpaid / Returned | Still unpaid, or returned after close |
| Paid value | Peso amount paid for that line |
| Remaining value / Returned value | What is still owed, or what was returned |

### What you cannot edit directly

Once created, you cannot directly change:

- Client
- Date
- Pricing strategy
- Original quantities/prices
- Existing notes
- Existing payments

You only change the consignment by:

- Recording payments
- Turning payments into orders
- Reordering
- Closing (returning unpaid stock)

---

## 7. Recording a payment

Use this when the client pays for some or all of the floating stock.

### When it is available

- Status is **Open** or **Partial**
- There is **no earlier payment still waiting to become an order**

### Steps

1. Open the consignment.
2. Click **Record payment**.
3. Form title: **Record a payment**
4. Help text:

   > Enter what the client paid. You can cancel if you only wanted to review.

5. For each unpaid item, enter how many pieces were paid using:
   - Minus / Plus
   - Quantity box
   - **All** (pay the full remaining quantity for that line)
6. Amount is calculated automatically: quantity × saved consignment price.  
   You do **not** type a free-form peso amount.
7. Check the running total:
   - Paying [x] pcs
   - Peso amount
8. Upload **Proof of payment** (required; one file; camera or upload).
9. Add optional **Notes**.
10. Click **Sign payment** (or **Sign again** if re-signing).
11. Click **Record payment**.
12. Confirm in **Are you sure you want to proceed?** then click **Record payment** again.

### Payment confirmation shows

- Consignment number and client
- Products, quantities, prices, amounts
- Total Amount
- Notes (if any)
- Proof of payment
- Signature

### Rules

- At least one positive quantity is required.
- Quantity cannot exceed remaining float.
- Proof of payment is required.
- Signature is required.
- Payment amount must match the selected item lines exactly.
- You cannot record another payment until the previous payment is turned into an order.

### Messages you may see

- Enter the quantity paid
- [variant] is over the remaining float
- Upload the proof of payment
- Save the signature first
- Turn the last payment into an order before recording another payment
- **Payment recorded** (success)
- Could not record the payment (failure)

### After recording

- Paid qty goes up; remaining qty goes down
- Status becomes **Partial** or **Settled**
- A **Needs an order** warning appears until you convert the payment

---

## 8. Turning a payment into an order

This is the “turn the payment into an order” step (sometimes called turning on / converting the payment).

Exact button label:

**Turn payment [number] into order**

### Why this step exists

Recording a payment only marks pieces as paid on the consignment.

To put the money into the normal order workflow (Finance review, remittance, deposit, etc.), each payment must become its **own ORD**.

While conversion is pending you will see a warning like:

> Payment [number] ([amount]) has no order yet. Turn it into an order before recording another payment or closing.

### Prerequisites

- A payment exists without an order
- Consignment is not closed
- You have permission to manage the consignment
- You select payment method
- You select bank (for bank transfer)
- You upload order payment proof
- You save an order signature

### Steps

1. In the consignment detail, find the payment that **Needs an order**.
2. Click **Turn payment [number] into order**.
3. Read the description:

   > Only the items in this payment are included. Payment is full. Stock is not deducted again.

4. Review the payment products, quantities, line amounts, and **Order total**.
5. Choose **Payment method**:
   - Bank transfer
   - GCash
   - Cash
   - Cheque
6. If Bank transfer, choose **Bank**:
   - Unionbank
   - BPI
   - PBCOM
7. Upload **Order payment proof**.
8. Optional **Notes**.
9. Click **Sign order** (or **Sign again**).
10. Click **Create order**.
11. Confirm in **Are you sure you want to proceed?** then **Create order**.

### Payment-method guidance on screen

- Bank transfer or GCash:  
  > This order goes straight to Pending Finance Review.
- Cash or Cheque (Team Leader):  
  > The team leader already holds this cash, so it skips agent remittance and opens a deposit for the team leader to record.
- Cash or Cheque (Agent):  
  > This stays with the agent until they remit it and the team leader records the deposit.

Before you choose a method:

> Payment is full because these items are already paid. Choose how that money is turned over.

### Result

- One separate **ORD** is created from that payment only
- Order date uses the payment date (Asia/Manila)
- Payment is treated as **full payment**
- Stock is **not** deducted again
- Success message example:  
  **Order created** — `[order number] was created from payment [number]. Inventory was not deducted again.`

After conversion, the payment history shows the linked **Order [number]** instead of **Needs an order**.

You can then record the next payment (if stock remains) or close the consignment.

---

## 9. Reordering stock

Use **Reorder** when the same consignment/client needs more floating stock.

### Who can reorder

Only the **original creator** of the consignment.

### Prerequisites

- Consignment is not closed
- At least one payment has already been recorded
- Stock is taken from the creator’s current inventory

Note: A payment that still needs to become an order does **not** block reordering. Reordering only requires that at least one payment exists.

### Steps

1. Open the consignment.
2. Click **Reorder**.
3. Dialog title: **Reorder · [consignment number]**
4. Pricing is fixed to the original strategy badge (RSP / DSP / Special).
5. Select brand and products, enter qty (and Special prices if needed).
6. Optional notes.
7. Click **Sign and reorder**.
8. Sign, then review (**Review reorder**), then click **Add reorder**.

### After a successful reorder

- A new batch is added (`Reorder 1`, `Reorder 2`, …)
- Stock leaves your inventory immediately
- Current prices under the original strategy are saved on the new batch
- Status is recalculated (a Settled consignment can become **Partial** again because new unpaid stock was added)

Success message:

- **Reorder added**  
  The quantity left your inventory and is now floating.

---

## 10. Closing a consignment

Closing finishes the consignment permanently.

### Who can close

Only the **original creator**.

### Prerequisites

Every payment must already be turned into an order. If any payment still needs an order, Close is disabled.

### Buttons

- **Close and return unpaid stock** — when unpaid pieces remain
- **Close consignment** — when nothing remains unpaid

### Confirmation

Title: **Are you sure you want to proceed?**

You will see one of:

- `[quantity] unpaid pieces go back to [agent]’s inventory.`
- `Everything is paid, so nothing goes back to inventory.`

And always:

> Once closed, no more payments or reorders can be added.

Buttons:

- Keep it open
- Close and return unpaid stock / Close consignment

### After closing

- Unpaid quantities become returned quantities automatically (you do not type return qty)
- Stock is restored to the creator’s inventory
- Status becomes **Closed**
- No more payments or reorders are allowed

Closed notice:

> This consignment is closed. Unpaid stock was returned to inventory. No more payments or reorders can be added.

**Important:** A fully paid (Settled) consignment does **not** close automatically. You still click Close when you are done.

---

## 11. Payment history

Inside the consignment detail, expand **Payment history**.

The badge shows how many payments exist.

Each payment entry shows:

- Payment [number]
- Amount
- Pieces settled
- Linked **Order [order number]** — or **Needs an order**
- Recorded date and time
- Who recorded it
- Paid product quantities
- Proof of payment
- Signature
- **Print**

Tips:

- Click the order badge to jump to the order list filtered to that order number.
- Images support **View full**; PDFs use the PDF preview.

---

## 12. Order history (batches)

Inside the consignment detail, expand **Order history**.

Despite the name, this section is the **stock batch history** of the consignment (initial float + reorders), not only the generated ORD documents.

The badge shows how many batches exist.

Each entry shows:

- **Initial float** or **Reorder 1**, **Reorder 2**, etc.
- Batch quantity and total
- Created date/time
- Creator
- Products, quantities, prices, amounts
- Batch total
- Notes (if any)

Generated ORD links live under **Payment history**, not here.

---

## 13. Timeline

From the list ⋮ menu choose **Timeline**, or open it from the consignment workflow.

Dialog title: **Consignment timeline** (with an event-count badge such as `4 events`).

Events appear in chronological order.

| Event | What you see |
|-------|--------------|
| Consignment created | Client, created by, floated qty/value, initial items, pricing, original signature |
| Reorder [number] | Qty, total, items/prices, pricing, added by, notes, reorder signature |
| Payment [number] recorded | Amount, qty, items, recorded by, notes, proof, signature, Print payment |
| Payment [number] turned into an order | Clickable order number, amount, note that stock was not deducted again |
| Consignment closed | Returned products/qty (or nothing left to return), paid qty/value |

Each event has expandable **Details**.

Footer actions:

- Print consignment
- Close

Use Timeline when you want a full story of what happened on one consignment.

---

## 14. Generate summary

Click **Generate summary** on the Consignments page.

### Filters

Depending on your role:

- Team leader or agent (Super Admin)
- Agent (Team Leader)
- Date range
- Client
- Status

Person options may include:

- Everyone
- Me and my team
- Team of [leader]
- Individual agents
- (me)
- · Team leader / · Agent

Then click **Generate summary**.

### Important date behavior

> Items are counted on the day they were consigned: initial stock on the consignment date and each reorder on its own date. Paid, left, and returned figures reflect the items’ current state, not payment activity during that date range.

### Summary results

Overall cards:

- Consignments
- Consigned
- Paid
- Left with client
- Returned

Each card shows quantity and value. Click a card to drill into the supporting consignments (number, status, client, agent, date, figures, pagination).

Sections:

- Overall total
- By brand
- By client (only when multiple clients are present)

Brand table columns:

- Variant
- Type
- Consigned
- Paid
- Left
- Returned
- Consigned value
- Paid value

You can **Change filters** or **Print summary**.

Finance and Accounting do not get the Generate summary button.

---

## 15. Printing

| Action | What it prints |
|--------|----------------|
| Print consignment | CONSIGNMENT RECEIPT — status, number, client, floated/paid/left/returned, balance, agent, pricing, batch history, payments and linked orders |
| Print / Print payment | CONSIGNMENT PAYMENT RECEIPT — paid items, qty, amount, recorder/date, linked order or “Not turned into an order yet”, notes, proof, signature |
| Print summary | CONSIGNMENT SUMMARY — filters, overall totals, brand/variant breakdown, optional client sections |

In the print window: use your browser Print, turn off headers/footers if needed, and optionally Save as PDF.

---

## 16. Statuses explained

| Status | Meaning |
|--------|---------|
| Open | Nothing paid yet; stock is still floating with the client |
| Partial | Some paid, some still unpaid. A reorder can also move Settled back to Partial |
| Settled | All currently consigned stock is paid. Payments may still need to become orders |
| Closed | Finished. Unpaid stock (if any) was returned. No more payments or reorders |

**Payment needs an order** is a warning layered on Open/Partial/Settled — not a separate status.

---

## 17. Important rules (read this)

1. **Stock leaves now, money is recorded later.** Creation and reorder deduct inventory immediately.
2. **No down payment on create.** Payments are always recorded afterward.
3. **One payment at a time for conversion.** Turn the last payment into an order before recording another payment.
4. **Convert before close.** Every payment must become an order before you can close.
5. **Convert does not deduct stock again.** Inventory already moved when stock was floated.
6. **Reorder needs at least one payment**, but that payment does not have to be converted yet.
7. **Only the creator can reorder or close.**
8. **Closing is permanent.** No more payments or reorders after close.
9. **Returns are automatic.** You never type return quantities; closing calculates them.
10. **Settled ≠ Closed.** You must still close when the consignment is finished.
11. **Proof files** may be JPEG, PNG, WebP, GIF, or PDF (up to 5 MB).
12. **Standard Accounts clients only.**

---

## 18. Quick reference checklist

### Typical happy path

1. Click **New consignment**
2. Select client, date, pricing, brand, products, qty
3. **Sign and create** → review → **Create consignment**
4. Later, open the consignment → **Record payment** (qty + proof + signature)
5. **Turn payment into order** (method + proof + signature)
6. Repeat payments/orders as the client pays more
7. Optional: **Reorder** if they need more stock
8. When finished: **Close** (returns unpaid stock automatically)

### If something is blocked

| Problem | Likely fix |
|---------|------------|
| Cannot record another payment | Turn the previous payment into an order first |
| Cannot close | Turn every payment into an order first |
| Cannot reorder | Record at least one payment first; only the creator can reorder |
| Client missing from list | Must be assigned, active, approved, Standard Accounts |
| No Create button / page message | Company must be Standard Accounts; Finance/Accounting are view-only |
| Price changed error | Close the form and start again with current prices |
| Not enough stock | Reduce qty or restock inventory first |

---

## Need a short version?

**Create** → stock floats out  
**Record payment** → mark pieces paid  
**Turn payment into order** → create ORD for that money  
**Reorder** → float more stock on the same consignment  
**Timeline / histories** → review everything that happened  
**Close** → return unpaid stock and finish

---

*Document for the Consignments page in B1G Ordering System V2.*
