#!/usr/bin/env python3
"""DRAFT, OPTIONAL: render an invoice/estimate JSON into a PDF using assets/invoice.html.

Not used in the default setup. The invoice of record is made by the Apps Script engine
(apps-script/engine/Code.gs) from the Google Docs template, so a polished invoice never
depends on the agent. Keep this only for (a) agents with code execution that the owner has
explicitly switched to Settings.render_mode = html_script, and (b) quick local previews
while designing a template. Its layout mirrors the Docs template; if one changes, change both.

Usage: python render_pdf.py data.json out.pdf [--html-only out.html]

data.json keys: doc_type (invoice|estimate), number, issue_date, due_date, client_name,
client_address, business_* fields, brand_color, logo_path (optional), currency,
lines[{description, quantity, unit_price, taxable, tax_rate}], tax_name,
notes_to_client, payment_check, payment_zelle, payment_ach, payment_note
(or a preformatted payment_instructions), amount_paid, status. No card/payment links.

Totals are recomputed here (Decimal, per-line rounding) and compared with the JSON
'total' if present; a mismatch aborts so a wrong number never reaches a client.
Requires: weasyprint (pip install weasyprint). Fallback: --html-only, then print with
headless Chrome: chrome --headless --print-to-pdf=out.pdf out.html
"""
import base64, html, json, mimetypes, sys
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parent.parent / "assets" / "invoice.html"
CENT = Decimal("0.01")


def money(x: Decimal, cur: str) -> str:
    sym = {"USD": "$", "CAD": "$", "EUR": "€", "GBP": "£"}.get(cur, cur + " ")
    return f"{sym}{x.quantize(CENT):,}"


def payment_instructions(d: dict) -> str:
    """Same wording as composePaymentInstructions() in the Apps Script engine."""
    out = []
    if d.get("payment_check"): out.append("Check: " + d["payment_check"])
    if d.get("payment_zelle"): out.append("Zelle: " + d["payment_zelle"])
    if d.get("payment_ach"): out.append("ACH / bank transfer: " + d["payment_ach"])
    if d.get("payment_note"): out.append(d["payment_note"])
    return "\n".join(out)


def fill(tpl: str, values: dict) -> str:
    for k, v in values.items():
        tpl = tpl.replace("{{" + k + "}}", v)
    return tpl


def build_html(d: dict) -> str:
    cur = d.get("currency", "USD")
    tpl = TEMPLATE.read_text(encoding="utf-8")
    head, rest = tpl.split("<!--LINES-->")
    line_tpl, tail = rest.split("<!--/LINES-->")
    e = lambda s: html.escape(str(s or ""))

    subtotal = tax = Decimal(0)
    rows = []
    for ln in d["lines"]:
        q, p = Decimal(str(ln["quantity"])), Decimal(str(ln["unit_price"]))
        amt = (q * p).quantize(CENT, ROUND_HALF_UP)
        subtotal += amt
        if ln.get("taxable"):
            tax += (amt * Decimal(str(ln.get("tax_rate", 0)))).quantize(CENT, ROUND_HALF_UP)
        rows.append(fill(line_tpl, {"description": e(ln["description"]), "quantity": e(q.normalize()),
                                    "unit_price": money(p, cur), "line_subtotal": money(amt, cur)}))
    total = subtotal + tax
    if "total" in d and Decimal(str(d["total"])).quantize(CENT) != total:
        sys.exit(f"ABORT: computed total {total} != ledger total {d['total']}")
    paid = Decimal(str(d.get("amount_paid", 0)))

    is_inv = d["doc_type"] == "invoice"
    logo = ""
    if d.get("logo_path"):
        mime = mimetypes.guess_type(d["logo_path"])[0] or "image/png"
        b64 = base64.b64encode(Path(d["logo_path"]).read_bytes()).decode()
        logo = f'<img class="logo" src="data:{mime};base64,{b64}">'
    pay = e(d.get("payment_instructions") or payment_instructions(d))
    if pay:
        pay = "<b>How to pay</b>\n" + pay
    stamp = {"void": "VOID", "paid": "PAID"}.get(d.get("status", ""), "")
    values = {
        "doc_title": "INVOICE" if is_inv else "ESTIMATE",
        "due_label": "Due" if is_inv else "Valid until",
        "total_label": "Balance due" if is_inv else "Total",
        "stamp": f'<div class="stamp">{stamp}</div>' if stamp else "",
        "logo_img": logo,
        "tax_row": f'<tr><td>{e(d.get("tax_name") or "Tax")}</td><td class="num">{money(tax, cur)}</td></tr>' if tax else "",
        "subtotal": money(subtotal, cur),
        "balance_display": money(total - paid if is_inv else total, cur),
        "payment_block": pay if is_inv else "",
        "brand_color": e(d.get("brand_color", "#333333")),
    }
    for k in ("number", "issue_date", "due_date", "client_name", "client_address", "business_name",
              "business_address", "business_email", "notes_to_client"):
        values[k] = e(d.get(k))
    return fill(head, values) + "".join(rows) + fill(tail, values)


def main():
    data = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    doc = build_html(data)
    if "--html-only" in sys.argv:
        Path(sys.argv[sys.argv.index("--html-only") + 1]).write_text(doc, encoding="utf-8")
        return
    from weasyprint import HTML  # imported late so --html-only works without it
    HTML(string=doc).write_pdf(sys.argv[2])


if __name__ == "__main__":
    main()
