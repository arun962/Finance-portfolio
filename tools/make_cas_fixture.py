"""Builds synthetic, password-protected CAMS/KFintech DETAILED CAS PDFs for tests.

The layout follows what casparser's DETAILED parser expects (column header, folio /
scheme header lines, opening/closing balance anchors). Run with casparser installed to
also write casparser's own JSON for each PDF: the JavaScript parser is tested against it.

    pip install casparser reportlab pypdf
    python tools/make_cas_fixture.py tests/fixtures
"""
import io, json, sys
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from pypdf import PdfReader, PdfWriter

OUT = sys.argv[1] if len(sys.argv) > 1 else "."
PASSWORD = "ABCDE1234F"
W, H = A4
COLS = {"Date": 40, "Transaction": 100}            # left-aligned x
RIGHT = {"Amount": 330, "Units": 400, "Price": 470, "Balance": 545}  # right edges


def header(c, y):
    c.setFont("Helvetica-Bold", 8)
    c.drawString(COLS["Date"], y, "Date")
    c.drawString(COLS["Transaction"], y, "Transaction")
    c.drawRightString(RIGHT["Amount"], y, "Amount")
    c.drawRightString(RIGHT["Units"], y, "Units")
    c.drawRightString(RIGHT["Price"], y, "Price")
    c.drawRightString(RIGHT["Balance"], y, "Unit")
    y -= 9
    c.drawRightString(RIGHT["Amount"], y, "(INR)")
    c.drawRightString(RIGHT["Price"], y, "(INR)")
    c.drawRightString(RIGHT["Balance"], y, "Balance")
    c.setFont("Helvetica", 8)
    return y - 14


def row(c, y, date, desc, amount=None, units=None, price=None, bal=None):
    c.drawString(COLS["Date"], y, date)
    c.drawString(COLS["Transaction"], y, desc)
    if amount is not None: c.drawRightString(RIGHT["Amount"], y, amount)
    if units is not None: c.drawRightString(RIGHT["Units"], y, units)
    if price is not None: c.drawRightString(RIGHT["Price"], y, price)
    if bal is not None: c.drawRightString(RIGHT["Balance"], y, bal)
    return y - 11


def text(c, y, s, x=40, size=8, bold=False):
    c.setFont("Helvetica-Bold" if bold else "Helvetica", size)
    c.drawString(x, y, s)
    c.setFont("Helvetica", 8)
    return y - 12


def watermark(c, tag):
    c.saveState(); c.setFont("Helvetica", 6); c.translate(560, 300); c.rotate(90)
    c.drawString(0, 0, f"{tag}-20261201-000123"); c.restoreState()


def build(tag, registrar):
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    # ---- page 1
    watermark(c, tag)
    y = H - 40
    y = text(c, y, "Consolidated Account Statement", size=12, bold=True)
    y = text(c, y, "01-Jan-2024 To 30-Nov-2026")
    y = text(c, y, "Email Id: test@example.com")
    y = text(c, y, "TEST INVESTOR")
    y = header(c, y - 6)
    y = text(c, y, "SBI Mutual Fund", bold=True)
    y = text(c, y, "Folio No: 12345678 / 0       PAN: ABCDE1234F       KYC: OK  PAN: OK")
    y = text(c, y, "Test Investor")
    y = text(c, y, f"L1DG-SBI Nifty Index Fund - Direct Plan - Growth - ISIN: INF200K01VK1(Advisor: DIRECT)    Registrar : {registrar}")
    y = text(c, y, "Nominee 1: Someone Else")
    y = text(c, y, "Opening Unit Balance: 0.000")
    y = row(c, y, "05-Jan-2024", "SIP Purchase - Instalment 1/120", "20,000.00", "100.000", "200.0000", "100.000")
    y = row(c, y, "05-Jan-2024", "*** Stamp Duty ***", "1.00")
    y = row(c, y, "06-Jan-2025", "Systematic Investment Purchase - via", "20,000.00", "95.000", "210.5263", "195.000")
    y = row(c, y + 2, "", "Internet - Instalment 13/120")  # wrapped line, 9pt below its row
    y = row(c, y, "05-Jan-2026", "SIP Purchase - Instalment 25/120", "20,000.00", "105.000", "190.4762", "300.000")
    y = text(c, y - 2, "Closing Unit Balance: 300.000   NAV on 30-Nov-2026: INR 230.5000   Total Cost Value: 60,000.00   Market Value on 30-Nov-2026: INR 69,150.00")
    y = text(c, y - 6, f"MGDG-SBI Magnum Gilt Fund - Direct Plan - Growth - ISIN: INF200K01T28(Advisor: DIRECT)    Registrar : {registrar}")
    y = text(c, y, "Opening Unit Balance: 0.000")
    y = row(c, y, "01-Feb-2024", "Purchase", "10,000.00", "200.000", "50.0000", "200.000")
    y = row(c, y, "01-Feb-2025", "Redemption", "(11,000.00)", "(200.000)", "55.0000", "0.000")
    y = text(c, y - 2, "Closing Unit Balance: 0.000   NAV on 30-Nov-2026: INR 65.0000   Total Cost Value: 0.00   Market Value on 30-Nov-2026: INR 0.00")
    c.showPage()
    # ---- page 2: no column header (continuation page)
    watermark(c, tag)
    y = H - 50
    y = text(c, y, "Parag Parikh Mutual Fund", bold=True)
    y = text(c, y, "Folio No: 99887766       PAN: ABCDE1234F       KYC: OK  PAN: OK")
    y = text(c, y, "PP001ZG-Parag Parikh Flexi Cap Fund - Direct Plan Growth - ISIN: INF879O01027(Advisor: DIRECT)")
    y = text(c, y, f"Registrar : {registrar}")
    y = text(c, y, "Opening Unit Balance: 0.000")
    y = row(c, y, "10-Mar-2025", "Purchase", "12,000.00", "150.500", "79.7342", "150.500")
    y = row(c, y, "15-Jun-2025", "IDCW Reinvestment @ Rs.0.50 per unit", "75.25", "0.900", "83.6111", "151.400")
    y = text(c, y - 2, "Closing Unit Balance: 151.400   NAV on 30-Nov-2026: INR 90.0000   Total Cost Value: 12,075.25   Market Value on 30-Nov-2026: INR 13,626.00")
    c.showPage()
    c.save()
    # encrypt like real CAS (password = PAN here)
    reader = PdfReader(io.BytesIO(buf.getvalue()))
    w = PdfWriter()
    for p in reader.pages: w.add_page(p)
    w.encrypt(PASSWORD, algorithm="AES-128")
    out = io.BytesIO(); w.write(out)
    return out.getvalue()


for tag, rta, name in (("CAMSCASWS", "CAMS", "cas-cams-detailed"), ("KFINCASWS", "KFINTECH", "cas-kfin-detailed")):
    pdf = build(tag, rta)
    with open(f"{OUT}/{name}.pdf", "wb") as f: f.write(pdf)
    try:
        from casparser import read_cas_pdf
        data = read_cas_pdf(f"{OUT}/{name}.pdf", PASSWORD, output="json")
        with open(f"{OUT}/{name}.casparser.json", "w") as f: f.write(json.dumps(json.loads(data), indent=1))
        print(name, "ok")
    except ImportError:
        print(name, "written (casparser not installed, no oracle JSON)")
