# Consignment — Short Guide

Floating stock given to a Standard Accounts client before full payment. Stock leaves your inventory now; payments and orders happen later. Unpaid stock returns when you close.

---

## Quick flow

1. **New consignment** → pick client, pricing, products → sign → create  
2. **Record payment** → enter paid qty + proof + signature  
3. **Turn payment into order** → choose payment method + proof + signature → create ORD  
4. Repeat 2–3 as the client pays more  
5. Optional: **Reorder** more stock on the same consignment  
6. **Close** when finished (unpaid stock returns to inventory)

---

## Create

- Click **New consignment**
- Select client (Standard Accounts only), date, pricing (RSP / DSP / Special), brand, products, qty
- Sign → review → **Create consignment**
- No payment on create — stock floats out immediately

## Record payment

- Open consignment → **Record payment**
- Enter how many pieces the client paid (amount is auto-calculated)
- Upload proof + sign → confirm
- You cannot record another payment until this one becomes an order

## Turn payment into order

- Click **Turn payment [number] into order**
- Choose method (Bank transfer / GCash / Cash / Cheque), bank if needed
- Upload order proof + sign → **Create order**
- Stock is **not** deducted again
- Must convert before recording another payment or closing

## Reorder

- Only the **creator** can reorder
- Needs at least **one payment** recorded first
- Adds a new batch (`Reorder 1`, `Reorder 2`…) and deducts stock now

## Close

- Only the **creator** can close
- All payments must already be turned into orders
- Unpaid pieces return to inventory automatically
- Closing is permanent — no more payments or reorders

---

## Statuses

| Status | Meaning |
|--------|---------|
| Open | Nothing paid yet |
| Partial | Some paid, some still floating |
| Settled | All current stock paid (may still need order conversion) |
| Closed | Finished; unpaid stock returned |

**Payment needs order** = convert that payment before next payment or close.

---

## Where to look things up

| Need | Where |
|------|--------|
| Full story of events | **Timeline** |
| Payments + linked ORD | **Payment history** |
| Initial float + reorders | **Order history** |
| Totals by date/agent/client | **Generate summary** |
| Paper copy | **Print consignment** / print payment / print summary |

---

## Remember

- Create & reorder → stock out now  
- Record payment → mark pieces paid  
- Turn into order → create ORD for the money  
- Close → return unpaid stock and finish  

Full details: `docs/consignment-user-manual.md`
