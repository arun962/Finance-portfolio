"""Synthetic statements shaped like the downloads from YONO (SBI), Canara ai1, SBI Card, the EPF member
passbook, NPS (Protean CRA) and SBI Life. All names and numbers are made up. Used by tests/statements.test.mjs.
Run: python tools/make_statement_fixtures.py   (needs reportlab, pypdf, cryptography)"""
import io, os
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from pypdf import PdfReader, PdfWriter

OUT = os.path.join(os.path.dirname(__file__), '..', 'tests', 'fixtures', 'statements')
os.makedirs(OUT, exist_ok=True)

def pdf(name, draw, password=None):
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    draw(c)
    c.save()
    data = buf.getvalue()
    if password:
        r = PdfReader(io.BytesIO(data)); w = PdfWriter()
        for p in r.pages: w.add_page(p)
        w.encrypt(password, algorithm='AES-128')
        out = io.BytesIO(); w.write(out); data = out.getvalue()
    open(os.path.join(OUT, name), 'wb').write(data)

def row(c, y, cells, size=8):
    """cells: [(x, text, align)] align 'l' or 'r' (x is the right edge for 'r')."""
    c.setFont('Helvetica', size)
    for x, t, a in cells:
        (c.drawRightString if a == 'r' else c.drawString)(x, y, t)

# ---------- SBI (YONO) account statement ----------
def sbi(c):
    c.setFont('Helvetica-Bold', 12); c.drawString(40, 800, 'STATE BANK OF INDIA')
    row(c, 785, [(40, 'Account Name : Test Customer', 'l')], 9)
    row(c, 772, [(40, 'Account Number : 00000031234561234', 'l')], 9)
    row(c, 759, [(40, 'Statement from 01 Nov 2026 to 15 Dec 2026', 'l')], 9)
    H = [(40, 'Txn Date', 'l'), (95, 'Value Date', 'l'), (150, 'Description', 'l'), (330, 'Ref No./Cheque No.', 'l'), (460, 'Debit', 'r'), (510, 'Credit', 'r'), (565, 'Balance', 'r')]
    row(c, 735, H, 8)
    rows = [
        ('1 Nov 2026', '1 Nov 2026', ['BY TRANSFER-NEFT*HDFC0000001*', 'ACME TECHNOLOGIES PVT LTD SALARY'], 'N305260001', '', '95,000.00', '1,20,000.00'),
        ('3 Nov 2026', '3 Nov 2026', ['TO TRANSFER-UPI/DR/630712/SWIGGY/'], '630712', '640.00', '', '1,19,360.00'),
        ('5 Nov 2026', '5 Nov 2026', ['ACH DEBIT GROWW SIP'], 'ACH0501', '10,000.00', '', '1,09,360.00'),
        ('10 Nov 2026', '10 Nov 2026', ['TO TRANSFER-RD INSTALMENT'], 'RD1011', '5,000.00', '', '1,04,360.00'),
        ('18 Nov 2026', '18 Nov 2026', ['TO TRANSFER-UPI/DR/6321/SBI CARD', 'CARDSPAY'], '6321', '18,000.00', '', '86,360.00'),
        ('25 Nov 2026', '25 Nov 2026', ['ATM WDL NFS CASH'], 'ATM25', '3,000.00', '', '83,360.00'),
        ('1 Dec 2026', '1 Dec 2026', ['BY TRANSFER-NEFT*HDFC0000001*', 'ACME TECHNOLOGIES PVT LTD SALARY'], 'N335260001', '', '95,000.00', '1,78,360.00'),
        ('4 Dec 2026', '4 Dec 2026', ['TO TRANSFER-UPI/DR/AMAZON PAY'], '6440', '2,499.00', '', '1,75,861.00'),
        ('5 Dec 2026', '5 Dec 2026', ['ACH DEBIT GROWW SIP'], 'ACH0512', '10,000.00', '', '1,65,861.00'),
        ('9 Dec 2026', '9 Dec 2026', ['BILLPAY AIRTEL BROADBAND'], 'BP09', '799.00', '', '1,65,062.00'),
    ]
    y = 718
    for d, v, desc, ref, dr, cr, bal in rows:
        row(c, y, [(40, d, 'l'), (95, v, 'l'), (150, desc[0], 'l'), (330, ref, 'l'), (460, dr, 'r'), (510, cr, 'r'), (565, bal, 'r')])
        for extra in desc[1:]:
            y -= 10; row(c, y, [(150, extra, 'l')])
        y -= 16
    row(c, y - 10, [(40, 'This is a computer generated statement and does not require a signature.', 'l')], 7)
pdf('sbi-yono-statement.pdf', sbi, password='TEST1234')

# ---------- Canara ai1 account statement (newest first, two-line header, dd-mm-yyyy) ----------
def canara(c):
    c.setFont('Helvetica-Bold', 12); c.drawString(40, 800, 'Canara Bank')
    row(c, 785, [(40, 'Account Number: 1100XXXXXX9876', 'l')], 9)
    row(c, 760, [(40, 'Txn', 'l'), (95, 'Value', 'l'), (150, 'Cheque', 'l'), (200, 'Description', 'l'), (380, 'Branch', 'l'), (455, 'Debit', 'r'), (505, 'Credit', 'r'), (565, 'Balance', 'r')], 8)
    row(c, 751, [(40, 'Date', 'l'), (95, 'Date', 'l'), (150, 'No.', 'l'), (380, 'Code', 'l')], 8)
    rows = [
        ('12-12-2026', '12-12-2026', '', 'UPI/ZOMATO/FOOD', '2034', '450.00', '', '40,550.00'),
        ('02-12-2026', '02-12-2026', '', 'INT.PD:01-09-2026 TO 30-11-2026', '2034', '', '1,000.00', '41,000.00'),
        ('20-11-2026', '20-11-2026', '', 'UPI/BIGBASKET', '2034', '2,000.00', '', '40,000.00'),
        ('01-11-2026', '01-11-2026', '', 'OPENING TRANSFER', '2034', '', '42,000.00', '42,000.00'),
    ]
    y = 735
    for r in rows:
        row(c, y, [(40, r[0], 'l'), (95, r[1], 'l'), (150, r[2], 'l'), (200, r[3], 'l'), (380, r[4], 'l'), (455, r[5], 'r'), (505, r[6], 'r'), (565, r[7], 'r')])
        y -= 15
pdf('canara-ai1-statement.pdf', canara)

# ---------- SBI Card monthly bill ----------
def card(c):
    c.setFont('Helvetica-Bold', 12); c.drawString(40, 800, 'SBI Card')
    row(c, 785, [(40, 'Credit Card Number  XXXX XXXX XXXX 5678', 'l')], 9)
    row(c, 760, [(40, 'Statement Date', 'l'), (150, 'Payment Due Date', 'l'), (270, 'Total Amount Due', 'l'), (390, 'Minimum Amount Due', 'l'), (500, 'Credit Limit', 'l')], 8)
    row(c, 748, [(40, '12 Dec 2026', 'l'), (150, '01 Jan 2027', 'l'), (270, '24,310.00', 'l'), (390, '1,220.00', 'l'), (500, '2,00,000.00', 'l')], 9)
    row(c, 720, [(40, 'Date', 'l'), (110, 'Transaction Details', 'l'), (560, 'Amount ( ₹ )', 'r')], 8)
    rows = [
        ('14 Nov 26', 'PAYMENT RECEIVED THANK YOU', '18,000.00 C'),
        ('16 Nov 26', 'AMAZON PAY INDIA BANGALORE', '6,499.00 D'),
        ('21 Nov 26', 'SWIGGY BANGALORE', '860.00 D'),
        ('29 Nov 26', 'HPCL FUEL STATION', '3,200.00 D'),
        ('05 Dec 26', 'NETFLIX.COM', '649.00 D'),
        ('09 Dec 26', 'FLIPKART INTERNET', '13,102.00 D'),
    ]
    y = 705
    for d, t, a in rows:
        row(c, y, [(40, d, 'l'), (110, t, 'l'), (560, a, 'r')]); y -= 15
pdf('sbi-card-bill.pdf', card, password='12345678')

# ---------- EPF member passbook ----------
def epf(c):
    c.setFont('Helvetica-Bold', 11); c.drawString(40, 805, "Employees' Provident Fund Organisation - Member Passbook")
    row(c, 790, [(40, 'Member Id / Name : KABCD12345670000012345 / TEST MEMBER', 'l'), (380, 'UAN : 100000000001', 'l')], 8)
    H = [(40, 'Wage Month', 'l'), (95, 'Transaction Date', 'l'), (165, 'Transaction Type', 'l'), (220, 'Particulars', 'l'), (380, 'EPF Wages', 'r'), (425, 'EPS Wages', 'r'), (475, 'Employee Share', 'r'), (525, 'Employer Share', 'r'), (565, 'Pension', 'r')]
    row(c, 765, H, 7)
    row(c, 748, [(40, 'OB Int. Updated upto 31/03/2026', 'l'), (475, '2,40,000', 'r'), (525, '80,000', 'r'), (565, '90,000', 'r')], 8)
    y = 732
    for i, (wm, td) in enumerate([('Apr-2026', '15-05-2026'), ('May-2026', '15-06-2026'), ('Jun-2026', '15-07-2026'), ('Jul-2026', '14-08-2026'), ('Aug-2026', '15-09-2026'), ('Sep-2026', '15-10-2026'), ('Oct-2026', '14-11-2026')]):
        row(c, y, [(40, wm, 'l'), (95, td, 'l'), (165, 'CR', 'l'), (220, f'Cont. For Due-Month {td[3:5]}{td[6:]}', 'l'), (380, '30,000', 'r'), (425, '15,000', 'r'), (475, '3,600', 'r'), (525, '2,350', 'r'), (565, '1,250', 'r')], 8)
        y -= 14
    row(c, y - 6, [(40, 'Total Contributions for the year [ 2026 ]', 'l'), (475, '25,200', 'r'), (525, '16,450', 'r'), (565, '8,750', 'r')], 8)
pdf('epf-passbook.pdf', epf)

# ---------- NPS transaction statement (Protean CRA) ----------
def nps(c):
    c.setFont('Helvetica-Bold', 11); c.drawString(40, 805, 'NPS - National Pension System  Transaction Statement for Tier I Account')
    row(c, 790, [(40, 'PRAN : 110012345678', 'l'), (300, 'Statement Date : 10-Dec-2026', 'l')], 8)
    row(c, 765, [(40, 'Total Contribution in your account', 'l'), (250, 'Value of your Holdings (Investments) as on 09-Dec-2026', 'l')], 8)
    row(c, 752, [(40, '1,85,000.00', 'l'), (250, '2,31,456.78', 'l')], 9)
    row(c, 725, [(40, 'Contribution/Redemption Details during the selected period', 'l')], 9)
    row(c, 710, [(40, 'Date', 'l'), (110, 'Particulars', 'l'), (300, 'Uploaded By', 'l'), (440, 'Employee Contribution', 'r'), (560, 'Total', 'r')], 8)
    y = 695
    for d, amt in [('05-Oct-2026', '5,000.00'), ('05-Nov-2026', '5,000.00'), ('05-Dec-2026', '5,000.00')]:
        row(c, y, [(40, d, 'l'), (110, 'By Voluntary Contributions', 'l'), (300, 'eNPS', 'l'), (440, amt, 'r'), (560, amt, 'r')]); y -= 14
    row(c, y - 10, [(40, 'Transaction Details', 'l')], 9)
    row(c, y - 24, [(40, 'Scheme - SBI PENSION FUND SCHEME E - TIER I', 'l')], 8)
    row(c, y - 38, [(40, 'Date', 'l'), (110, 'Description', 'l'), (440, 'Amount', 'r'), (500, 'NAV', 'r'), (560, 'Units', 'r')], 8)
    row(c, y - 52, [(40, '05-Nov-2026', 'l'), (110, 'By Voluntary Contributions', 'l'), (440, '2,500.00', 'r'), (500, '52.1234', 'r'), (560, '47.9631', 'r')], 8)
pdf('nps-statement.pdf', nps)

# ---------- SBI Life ULIP unit statement with premium history ----------
def life(c):
    c.setFont('Helvetica-Bold', 11); c.drawString(40, 805, 'SBI Life Insurance Co. Ltd.  Unit Statement')
    row(c, 790, [(40, 'Policy Number : 1A234567890', 'l'), (300, 'Plan : SBI Life - Smart Wealth Builder', 'l')], 8)
    row(c, 770, [(40, 'Fund Value as on 30-Nov-2026 : Rs. 2,18,450.25', 'l')], 9)
    row(c, 756, [(40, 'Sum Assured : 10,00,000', 'l'), (300, 'Next Premium Due Date : 28-Dec-2026', 'l')], 8)
    row(c, 730, [(40, 'Date', 'l'), (110, 'Transaction', 'l'), (300, 'Premium Amount', 'r')], 8)
    y = 715
    for d in ['28-Dec-2024', '28-Dec-2025']:
        row(c, y, [(40, d, 'l'), (110, 'Renewal Premium Received', 'l'), (300, '50,000.00', 'r')]); y -= 14
pdf('sbi-life-statement.pdf', life)

# ---------- YONO "Excel" download as tab-separated text ----------
tsv = 'Account Name :\tTest Customer\nAccount Number :\t00000031234561234\n\nTxn Date\tValue Date\tDescription\tRef No./Cheque No.\tDebit\tCredit\tBalance\n' \
      '1 Nov 2026\t1 Nov 2026\tBY TRANSFER-NEFT SALARY ACME TECHNOLOGIES PVT LTD\tN1\t\t95,000.00\t1,20,000.00\n' \
      '3 Nov 2026\t3 Nov 2026\tTO TRANSFER-UPI/DR/SWIGGY\t2\t640.00\t\t1,19,360.00\n' \
      '1 Dec 2026\t1 Dec 2026\tBY TRANSFER-NEFT SALARY ACME TECHNOLOGIES PVT LTD\tN2\t\t95,000.00\t2,14,360.00\n'
open(os.path.join(OUT, 'sbi-yono-statement.xls'), 'w').write(tsv)
print('written to', OUT)

# ---------- a bank statement whose headers the table reader does not know (forces the headerless fallback) ----------
def odd_bank(c):
    c.setFont('Helvetica-Bold', 12); c.drawString(40, 800, 'State Bank of India')
    row(c, 785, [(40, 'Account Number : 00000031234561234', 'l')], 9)
    row(c, 760, [(40, 'Dt.', 'l'), (95, 'Narration / Details', 'l'), (330, 'Chq.', 'l'), (440, 'Out', 'r'), (500, 'In', 'r'), (565, 'Bal.', 'r')], 8)
    rows = [  # newest last; one word cell for date so no spacing cues
        ('01/11/2026', 'BY TRANSFER-NEFT SALARY ACME', '', '', '95,000.00', '1,20,000.00'),
        ('03/11/2026', 'TO TRANSFER-UPI/SWIGGY', '', '640.00', '', '1,19,360.00'),
        ('', 'ORDER 8821 BANGALORE', '', '', '', ''),
        ('05/11/2026', 'ACH DEBIT GROWW SIP', '', '10,000.00', '', '1,09,360.00'),
        ('20/11/2026', 'UPI/REFUND AMAZON', '', '', '1,200.00', '1,10,560.00'),
    ]
    y = 745
    for d, desc, chq, out, inn, bal in rows:
        cells = [(95, desc, 'l')]
        if d: cells.insert(0, (40, d, 'l'))
        if out: cells.append((440, out, 'r'))
        if inn: cells.append((500, inn, 'r'))
        if bal: cells.append((565, bal, 'r'))
        row(c, y, cells); y -= 15
pdf('odd-bank-statement.pdf', odd_bank, password='43210150890')  # SBI e-mail rule: mobile last 5 + DOB DDMMYY (mobile ...43210, DOB 15-08-1990)

# ---------- NPS as Protean really prints it: wrapped headings, value per scheme = units x NAV, month-first dates ----------
def nps_real(c):
    def L(y, cells, size=6.5): row(c, y, cells, size)
    L(810, [(200, 'NPS Transaction Statement for Tier I Account', 'l')], 10)
    L(792, [(30, 'Statement Generation Date : December 10, 2026 08:27 PM', 'l'), (330, 'Statement Period : April 01, 2026 to December 09, 2026', 'l')])
    L(780, [(30, 'PRAN', 'l'), (120, '110012345678', 'l'), (330, 'Scheme Choice - ACTIVE CHOICE', 'l')])
    L(768, [(30, 'Scheme 1', 'l'), (120, 'SBI PENSION FUND SCHEME E - TIER I', 'l'), (330, '75.00%', 'l')])
    L(745, [(30, 'Investment Summary', 'l')], 9)
    heads = [['Value of your', 'Holdings(Investments)', 'as on December 09,', '2026 (in Rs)', '(A)'], ['No of', 'Contributions'], ['Total Contribution', 'in your account as', 'on December 09,', '2026 (in Rs)', '(B)'],
             ['Total Withdrawal', 'as on December', '09, 2026 (in Rs)', '(C)'], ['Total Notional', 'Gain/Loss as on', 'December 09,', '2026 (in Rs)', 'D=(A-B)+C'], ['Withdrawal/ deduction in', 'units towards intermediary', 'charges (in Rs)', 'E'], ['Return on Investment', '(XIRR)']]
    xs = [30, 120, 175, 255, 335, 410, 505]
    for x, h in zip(xs, heads):
        for k, w in enumerate(h): L(732 - 8 * k, [(x, w, 'l')])
    e, cc, g = 3012.4417, 700.1182, 655.9034
    ne, nc, ng = 58.4381, 44.0621, 41.2495
    ve, vc, vg = round(e * ne, 2), round(cc * nc, 2), round(g * ng, 2)
    tot = round(ve + vc + vg, 2)
    inr = lambda v: (lambda s: s)(f'{v:,.2f}') if v < 1e5 else f'{int(v)//100000},{int(v)%100000//1000:02d},{int(v)%1000:03d}.{round(v*100)%100:02d}'
    con = 185000.00
    L(686, [(30, 'Rs ' + inr(tot), 'l'), (130, '37', 'l'), (175, 'Rs ' + inr(con), 'l'), (255, 'Rs 0.00', 'l'), (335, 'Rs ' + inr(round(tot - con, 2)), 'l'), (410, 'Rs 212.40', 'l'), (505, '11.82%', 'l')], 7)
    L(660, [(30, 'Investment Details - Scheme Wise Summary', 'l')], 9)
    cx = [290, 390, 490]
    for x, k in zip(cx, 'ECG'):
        L(646, [(x, 'SBI PENSION FUND', 'l')]); L(638, [(x, f'SCHEME {k} - TIER I', 'l')])
    L(642, [(30, 'Particulars', 'l'), (200, 'References', 'l')])
    L(624, [(30, 'Scheme wise Value of your', 'l')]); L(620, [(200, 'E=U*N', 'l')] + [(x + 60, inr(v), 'r') for x, v in zip(cx, (ve, vc, vg))]); L(616, [(30, 'Holdings(Investments) (in Rs)', 'l')])
    L(602, [(30, 'Total Units', 'l'), (200, 'U', 'l')] + [(x + 60, f'{v:,.4f}', 'r') for x, v in zip(cx, (e, cc, g))])
    L(588, [(30, 'NAV as on 09-Dec-2026', 'l'), (200, 'N', 'l')] + [(x + 60, f'{v:.4f}', 'r') for x, v in zip(cx, (ne, nc, ng))])
    L(565, [(30, 'Contribution/Redemption Details during the selected period', 'l')], 9)
    L(552, [(30, 'Date', 'l'), (90, 'Particulars', 'l'), (200, 'Uploaded By', 'l'), (390, 'Employee', 'l'), (450, "Employer's", 'l'), (530, 'Total', 'l')]); L(544, [(390, 'Contribution(Rs)', 'l'), (450, 'Contribution(Rs)', 'l'), (530, '(Rs)', 'l')])
    y = 530
    for d, w, by, a, b in [('06-Oct-2026', 'For September, 2026', 'Acme Technologies Private Limited (50009)', 2500, 2500), ('06-Oct-2026', 'For August, 2026', 'Acme Technologies Private Limited (50009)', 2500, 2500), ('05-Nov-2026', 'By Voluntary Contributions', 'eNPS - Online (50006)', 5000, 0), ('05-Dec-2026', 'By Voluntary Contributions', 'eNPS - Online (50006)', 5000, 0)]:
        L(y, [(30, d, 'l'), (90, w, 'l'), (200, by, 'l'), (430, f'{a:,.2f}', 'r'), (500, f'{b:,.2f}', 'r'), (560, f'{a + b:,.2f}', 'r')]); y -= 12
    L(y - 12, [(30, 'Transaction Details', 'l')], 9)
    y -= 26
    for x, k in zip([245, 355, 465], 'ECG'): L(y, [(x, f'SBI PENSION FUND SCHEME {k} - TIER I', 'l')], 5)
    L(y, [(180, 'Withdrawal/ deduction', 'l')], 5); y -= 8
    L(y, [(30, 'Date', 'l'), (80, 'Particulars', 'l'), (180, 'towards charges (Rs)', 'l')] + [(x + o, t, 'l') for x in (245, 355, 465) for o, t in ((0, 'Amount (Rs)'), (42, 'NAV (Rs)'), (78, 'Units'))], 5); y -= 12
    def tx(d, w, ch, cells):
        nonlocal y
        L(y, [(30, d, 'l'), (80, w, 'l')] + ([(180, ch, 'l')] if ch else []) + [(x + o, t, 'l') for x, tr in zip((245, 355, 465), cells) for o, t in zip((0, 42, 78), tr) if t], 5); y -= 11
    tx('01-Apr-2026', 'Opening balance', '', [('', '', '2,800.1000'), ('', '', '650.2000'), ('', '', '610.3000')])
    tx('06-Oct-2026', 'By Contribution for September,2026', '', [('3,750.00', '55.1000', '68.0581'), ('750.00', '43.5000', '17.2414'), ('500.00', '40.9000', '12.2249')])
    tx('06-Oct-2026', 'By Contribution for August,2026', '', [('3,750.00', '55.1000', '68.0581'), ('750.00', '43.5000', '17.2414'), ('500.00', '40.9000', '12.2249')])
    tx('09-Oct-2026', 'Billing for Q2, 2026-2027', '(88.50)', [('(66.38)', '55.2000', '(1.2025)'), ('(13.28)', '43.5200', '(0.3051)'), ('(8.84)', '40.9100', '(0.2161)')])
    tx('05-Nov-2026', 'By Voluntary Contributions', '', [('3,750.00', '56.3000', '66.6075'), ('750.00', '43.8000', '17.1233'), ('500.00', '41.0500', '12.1803')])
    tx('09-Dec-2026', 'Closing Balance', '', [('', '', '3,012.4417'), ('', '', '700.1182'), ('', '', '655.9034')])
pdf('nps-protean.pdf', nps_real)

# ---------- SBI Life: two funds with running units, charges, and a summary (invented layout, real contents) ----------
def life_units(c):
    def L(y, cells, size=7): row(c, y, cells, size)
    L(810, [(180, 'SBI Life Insurance Company Limited', 'l')], 11); L(796, [(200, 'Transaction Cum Unit Statement', 'l')], 9)
    L(778, [(30, 'Policy Number', 'l'), (130, '1K234567890', 'l'), (320, 'Product Name', 'l'), (420, 'SBI Life - Smart Wealth Builder', 'l')])
    L(766, [(30, 'Sum Assured', 'l'), (130, '10,00,000.00', 'l'), (320, 'Next Premium Due Date', 'l'), (420, '28/12/2026', 'l')])
    L(754, [(30, 'Statement Period', 'l'), (130, '01/04/2026 to 30/11/2026', 'l')])
    y = 730; tot = 0; held = []
    for fund, nav0, open_u, gross in [('Equity Optimiser Fund', 42.1034, 1500.12345, 30000.0), ('Bond Optimiser Fund', 21.5071, 900.5, 20000.0)]:
        L(y, [(30, 'Fund Name : ' + fund, 'l')], 8); y -= 12
        L(y, [(30, 'Transaction Date', 'l'), (110, 'Transaction Type', 'l'), (330, 'Amount (Rs.)', 'r'), (400, 'NAV (Rs.)', 'r'), (470, 'Units', 'r'), (550, 'Unit Balance', 'r')]); y -= 12
        bal = open_u
        L(y, [(30, '01/04/2026', 'l'), (110, 'Opening Balance', 'l'), (550, f'{bal:.5f}', 'r')]); y -= 11
        for d, w, amt, k in [('28/06/2026', 'Renewal Premium', gross * .97, 1.01), ('01/07/2026', 'Mortality Charges', -41.37, 1.012), ('01/07/2026', 'Policy Administration Charges', -45.0, 1.012), ('01/08/2026', 'Mortality Charges', -40.92, 1.03)]:
            nav = round(nav0 * k, 4); u = round(amt / nav, 5); bal = round(bal + u, 5)
            L(y, [(30, d, 'l'), (110, w, 'l'), (330, f'{amt:,.2f}', 'r'), (400, f'{nav:.4f}', 'r'), (470, f'{u:.5f}', 'r'), (550, f'{bal:.5f}', 'r')]); y -= 11
        nav = round(nav0 * 1.05, 4); held.append((fund, bal, nav, round(bal * nav, 2))); y -= 8
    if FULL[0]:
        L(y, [(30, 'Fund Summary as on 30/11/2026', 'l')], 8); y -= 12
        L(y, [(30, 'Fund Name', 'l'), (330, 'Closing Units', 'r'), (400, 'NAV (Rs.)', 'r'), (520, 'Fund Value (Rs.)', 'r')]); y -= 12
        for n, b, nv, v in held: L(y, [(30, n, 'l'), (330, f'{b:.5f}', 'r'), (400, f'{nv:.4f}', 'r'), (520, f'{v:,.2f}', 'r')]); y -= 11
        L(y, [(30, 'Total', 'l'), (520, f'{sum(h[3] for h in held):,.2f}', 'r')]); print('ULIP', held, round(sum(h[3] for h in held), 2))
FULL = [True]; pdf('sbi-life-units.pdf', life_units)
FULL[0] = False; pdf('sbi-life-units-nosummary.pdf', life_units)

def life_cert(c):
    def L(y, cells, size=7): row(c, y, cells, size)
    L(810, [(180, 'SBI Life Insurance Company Limited', 'l')], 11); L(796, [(210, 'Premium Paid Certificate', 'l')], 9)
    L(780, [(30, 'This is to certify that the following premiums were received during 01/04/2026 to 31/03/2027, eligible under Section 80C.', 'l')])
    L(760, [(30, 'Policy No.', 'l'), (110, 'Due Date', 'l'), (180, 'Receipt Date', 'l'), (330, 'Premium (Rs.)', 'r'), (420, 'GST (Rs.)', 'r'), (520, 'Total (Rs.)', 'r')])
    for y, d, r in [(746, '28/06/2026', '26/06/2026'), (734, '28/12/2026', '22/12/2026')]:
        L(y, [(30, '1K234567890', 'l'), (110, d, 'l'), (180, r, 'l'), (330, '25,000.00', 'r'), (420, '562.50', 'r'), (520, '25,562.50', 'r')])
    L(720, [(30, 'Total Premium Paid', 'l'), (520, '51,125.00', 'r')])
pdf('sbi-life-certificate.pdf', life_cert)

# ---------- SBI Mutual Fund folio statement (CAMS), positions taken from a real one's disguised layout; all values invented ----------
def sbi_mf(c):
    c.setPageSize((680, 900)); y = [870]
    def L(cells, d=13): row(c, y[0], cells, 7); y[0] -= d
    L([(29, 'FOLIO NUMBER : 12345678', 'l'), (362, 'Statement Period 01-Apr-2026 To 23-Dec-2026', 'l')])
    L([(35, 'FOLIO DETAILS', 'l'), (346, 'BANK DETAILS & OTHER INFORMATION', 'l')]); L([(31, 'Name', 'l'), (97, ': Test Person U', 'l'), (344, 'Bank', 'l'), (441, ': State Bank of India', 'l')])
    L([(344, 'Bank A/c. No.', 'l'), (441, ': 31234561234', 'l')]); L([(344, 'Account Type', 'l'), (441, ': Savings Account', 'l')])
    L([(32, 'SUMMARY OF HOLDINGS', 'l'), (517, 'Statement Date : 23-Dec-2026', 'l')])
    L([(248, 'Cost of Investment', 'l'), (556, 'Market Value Amount', 'l')], 6); L([(33, 'Scheme Name', 'l'), (346, 'Unit Balance #', 'l'), (423, 'NAV as on', 'l'), (488, 'NAV (Rs.)', 'l')], 6); L([(259, 'Amount (Rs.)', 'l'), (587, '(Rs.)', 'l')])
    F = [('L103G', 'SBI Balanced Advantage Fund - Regular Growth', 'INF200KA1Q99', 14.1234, 8999.55, 400.0, True), ('D091A', 'SBI Nifty Index Fund - Regular Plan - Growth', 'INF200K01TE8', 215.4321, 4999.75, 0.0, False), ('H246G', 'SBI Multi Asset Allocation Fund Regular Growth', 'INF200K01800', 60.5001, 4999.75, 0.0, False)]
    secs = []
    for code, name, isin, nav, cost, op, sip in F:
        bal, rows = op, []
        if sip:
            for k, m in enumerate(['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']):
                n = round(nav * (0.95 + k / 200), 4); u = round(499.98 / n, 3); bal = round(bal + u, 3); rows.append((f'10-{m}-2026', f'Purchase - Systematic-Normal - Instalment {k + 6}/360', 499.98, n, u, bal, 0.02))
        else:
            n = round(nav * .97, 4); u = round(4999.75 / n, 3); bal = round(u, 3); rows.append(('15-Jul-2026', 'Purchase - Normal', 4999.75, n, u, bal, 0.25))
        secs.append((code, name, isin, op, rows, nav, cost, bal, round(bal * nav, 2)))
    for code, name, isin, op, rows, nav, cost, bal, val in secs:
        L([(33, f'{code} {name}', 'l'), (333, f'{cost:,.2f}', 'r'), (408, f'{bal:,.3f}', 'r'), (420, '22-Dec-2026', 'l'), (533, f'{nav:.4f}', 'r'), (650, f'{val:,.2f}', 'r')])
    L([(33, 'Total', 'l'), (333, f'{sum(s[6] for s in secs):,.2f}', 'r'), (650, f'{sum(s[8] for s in secs):,.2f}', 'r')]); print('MF', [(s[0], s[7], s[8]) for s in secs])
    L([(265, 'DEBT - 20%', 'l')]); L([(29, 'SIP REGISTRATION', 'l')]); L([(35, 'Scheme Name', 'l'), (186, 'From Date', 'l'), (244, 'To Date', 'l'), (290, 'Frequency', 'l'), (343, 'SIP Date', 'l'), (386, 'Amount (Rs.) Debit Bank Name', 'l')])
    L([(29, 'SBI Balanced Advantage Fund - Regular', 'l')], 4); L([(181, '10-Nov-2025', 'l'), (233, '10-Nov-2055', 'l'), (298, 'Monthly', 'l'), (355, '10', 'l'), (413, '500.00 State Bank Of India', 'l'), (521, '31234561234', 'l')], 4); L([(29, 'Growth', 'l')])
    def head(s):
        L([(35, 'FINANCIAL TRANSACTIONS', 'l')]); L([(33, f'{s[0]} {s[1].upper()}', 'l'), (556, f'ISIN CODE : {s[2]}', 'l')])
        L([(319, 'Amount', 'l'), (386, 'NAV', 'l'), (436, 'PRICE', 'l')], 5); L([(34, 'DATE', 'l'), (150, 'TRANSACTION TYPE', 'l'), (512, 'UNITS', 'l'), (579, 'BALANCE UNITS', 'l')], 5); L([(326, '(Rs.)', 'l'), (385, '(Rs.)', 'l'), (439, '(Rs.)', 'l')])
    for si, s in enumerate(secs):
        head(s); L([(79, 'Opening Balance', 'l'), (650, f'{s[3]:.3f}', 'r')])
        for k, (d, w, a, n, u, b, st) in enumerate(s[4]):
            L([(34, d, 'l'), (84, w, 'l'), (370, f'{a:,.2f}', 'r'), (387, f'{n:.4f}', 'l'), (452, f'{n:.4f}', 'l'), (565, f'{u:.3f}', 'r'), (650, f'{b:.3f}', 'r')])
            if si == 0 and k == 7: L([(519, '... contd on next page 1 / 2', 'l')]); c.showPage(); c.setPageSize((680, 900)); y[0] = 870; L([(29, 'FOLIO NUMBER : 12345678', 'l')]); head(s)
            L([(84, f'Gross Amount: Rs.{round(a + st)}/-; Stamp Duty Amount', 'l'), (355, f'{st:.2f}', 'l')])
        L([(31, 'Remarks :', 'l'), (113, 'Entry Load: N.A.; Exit Load - For exit within 1 year from the date of allotment: for 10% of units - NIL', 'l')])
pdf('sbi-mf-folio.pdf', sbi_mf)

# ---------- LIC Statement of Product Value, positions from a real one's disguised layout; all values invented ----------
def lic_product(c):
    y = [800]
    def L(cells, d=14): row(c, y[0], cells, 7); y[0] -= d
    top = lambda: (L([(207, 'Statement of Product Value', 'l')]), L([(432, 'FORM-Ulip01', 'l')]))
    r = lambda t, v, x=83: L([(x, t, 'l'), (273, '(Rs)', 'l'), (454, v, 'r'), (566, v, 'r')])
    top(); L([(26, 'Registration No.', 'l'), (162, '123456789', 'l'), (283, 'Issue Date', 'l'), (369, '15/03/2025', 'l')])
    L([(26, 'Policy Holder ID', 'l'), (162, '987654321', 'l')]); L([(26, 'Name of Policy Holder', 'l'), (162, 'TEST U', 'l')]); L([(26, 'Address', 'l'), (167, 'C/O TEST, 1/23, SOME ROAD', 'l')]); L([(167, '600001', 'l')]); L([(26, 'PART A', 'l')])
    L([(57, 'Product', 'l'), (142, 'Premium', 'l'), (217, 'Premium', 'l'), (300, 'Funds', 'l'), (367, 'Units as per', 'l'), (449, 'Value', 'l'), (517, 'Product', 'l')])
    L([(136, 'Incl. Top-up', 'l'), (214, 'Allocation', 'l'), (294, 'Allocated', 'l'), (364, 'Policy Admin', 'l'), (445, 'per Unit', 'l'), (516, 'Value (A)', 'l')]); L([(428, '(as on 2026-12-22)', 'l')]); L([(56, 'Index Plus', 'l')], 5)
    L([(166, '60000.0', 'l'), (247, '4800.0', 'l'), (320, '55200.0', 'l'), (393, '4321.987', 'l'), (460, '13.4567', 'l'), (540, '58159.68', 'l')], 5); L([(50, '512L354V01', 'l')]); L([(26, 'PART B', 'l')])
    L([(29, 'Particulars', 'l'), (369, 'SFIN: ULIF00215/06/23FLSMGF512', 'l')]); L([(29, 'Name of the Fund', 'l'), (362, 'Flexi Smart Growth', 'l'), (512, 'Total', 'l')])
    L([(29, 'Units (as per Investment management system)', 'l'), (454, '4321.987', 'r'), (566, '4321.987', 'r')]); L([(29, 'Percentage of Allocation', 'l'), (151, '(as on 2026-12-22)', 'l'), (428, '100%%', 'l'), (540, '100%%', 'l')])
    r('Funds Allocated', '55200.0', 29); [r(k, '0.0') for k in ('Switch In', 'Switch Out', 'Withdrawals')]; L([(29, 'Charges', 'l')]); r('Allocation Charges', '4800.0'); [r(k, '0.0') for k in ('Switch Charge', 'Policy Administration Charge', 'Mortality Charge')]
    c.showPage(); y[0] = 800; top(); r('Other Charges - Rider', '0.0'); r('Total amount invested in Unit Funds', '55200.00', 29); r('NAV as on 2026-12-22', '13.4567', 29); r('Fund Value (as on 2026-12-22) (B)', '58159.68')
    q = lambda t, v: L([(29, t, 'l'), (327, '(Rs)', 'l'), (566, v, 'r')])
    L([(26, 'PART C (Product Summary)', 'l')]); q('Insurance Cover', '600000'); q('Total Premium Paid from inception', '60000.0'); L([(29, 'Total risk premium from inception, for Insurance Cover', 'l')]); q('(including GST, Rider & Others)', '412.55')
    q('Difference between (A) and (B) (unrealised Gain/Loss)', '0.00'); L([(28, 'For application received before the cut-off time on a business day, the applicable NAV shall be the closing NAV of the same day.', 'l')])
pdf('lic-product-value.pdf', lic_product)

# ---------- SBI Life transaction cum unit statement: 13 funds, each NAV + Units, on one landscape page; all values invented ----------
def sbi_life_wide(c):
    W, H = 842, 595; c.setPageSize((W, H))
    t = lambda x, y, s, z=7: (c.setFont('Helvetica', z), c.drawString(x, y, s))
    t(330, 570, 'TRANSACTION CUM UNIT STATEMENT', 9); t(700, 570, 'Date: 31/08/2026')
    t(30, 550, 'Policy Holder Name'); t(130, 550, 'TEST PERSON'); t(430, 550, 'Address1'); t(500, 550, 'SBI LIFE INSURANCE CO LTD')
    for i, (a, b, d, e) in enumerate([('Policy No:', '1K999912345', 'Plan Name', 'SBI Life - Sample Unit Plan'), ('Risk Date', '15/06/2024', 'UIN', '111L999V01'), ('FUP', '15/06/2027', 'Policy Term', '020'), ('Maturity Date', '15/06/2044', 'Premium Frequency', 'Annually'), ('Status', 'Premium paying', 'Premium Amount', '60000.00')]):
        y = 520 - i * 13; t(30, y, a); t(130, y, b); t(430, y, d); t(530, y, e)
    t(30, 440, 'Transaction Details')
    funds = ['Equity Fund', 'Growth Fund', 'Balanced Fund', 'Bond Fund', 'Money Market', 'Equity Optimiser', 'Top 300 Fund', 'P/E Managed', 'Midcap Fund', 'Pure Fund', 'Corporate Bond', 'Bond Optimiser', 'Discontinued']
    nav = [198.4512, 96.1208, 71.3306, 48.2217, 34.7719, 52.9034, 57.1025, 38.4401, 61.7733, 29.8842, 17.2093, 22.4418, 26.1175]
    lead = [30, 72, 98, 140]; w = (812 - 140) / 26
    xs = lead + [140 + w * i for i in range(1, 27)]
    hold = {0: 180.40211, 8: 402.11873}; rows = [('14/06/2026', 'OP', None, 1.0, {k: v for k, v in hold.items()})]
    for d, code, amt, f in [('15/06/2026', 'RP', 58200.0, 1.004), ('15/06/2026', 'PR', -112.4, 1.004), ('15/07/2026', 'PR', -113.1, 1.021), ('15/08/2026', 'PR', -111.7, 1.037)]:
        u = {k: round(amt / 2 / round(nav[k] * f, 4), 5) for k in hold}; rows.append((d, code, amt, f, u))
        for k in hold: hold[k] += u[k]
    ys = [430, 410, 398] + [398 - 12 * (i + 1) for i in range(len(rows))]
    c.setLineWidth(.4)
    for y in ys: c.line(30, y, 812, y)
    for i, x in enumerate(xs): c.line(x, 430 if i < 4 or i % 2 == 1 else 410, x, ys[-1])
    Z = 4.6
    for a, b, s in [(30, 72, 'Date'), (72, 98, 'Type'), (98, 140, 'Amount')]: t(a + 3, 418, s, 5)
    for i, n in enumerate(funds):
        p = n.split(' '); t(140 + 2 * w * i + 3, 422, p[0], 5); t(140 + 2 * w * i + 3, 414, ' '.join(p[1:]), 5); t(140 + 2 * w * i + 4, 402, 'NAV', 5); t(140 + 2 * w * i + w + 3, 402, 'UNITS', 5)
    for r, (d, code, amt, f, u) in enumerate(rows):
        y = ys[r + 3] + 4; t(33, y, d, Z + .8); t(76, y, code, Z + .8); t(101, y, f'{amt:.2f}' if amt else '0', Z + .8)
        for i, n in enumerate(nav): t(140 + 2 * w * i + 1.5, y, f'{n * f:.4f}', Z); t(140 + 2 * w * i + w + 1.5, y, f'{u[i]:.5f}' if i in u else '0', Z)
    last = {k: round(hold[k], 5) for k in hold}; print('WIDE', last, round(sum(last[k] * round(nav[k] * 1.037, 4) for k in last), 2))
    t(30, 200, 'Transaction Code'); t(30, 188, 'OP - Opening Balance'); t(200, 188, 'PR - Risk Premium'); t(400, 188, 'RP - Renewal Premium Received')
pdf('sbi-life-wide.pdf', sbi_life_wide)

# ---------- the same statement as Smart Care prints it: boxed details, a Charges column, 14 funds, two decimals, and a closing table. Values invented ----------
def sbi_life_care(c):
    c.setPageSize((842, 595)); c.setLineWidth(.4)
    t = lambda x, y, s, z=6: (c.setFont('Helvetica', z), c.drawString(x, y, s))
    g = lambda v: ('%.2f' % v).rstrip('0').rstrip('.')
    def box(xs, y0, y1): [c.line(x, y0, x, y1) for x in xs]; [c.line(xs[0], y, xs[-1], y) for y in (y0, y1)]
    t(347, 575, 'TRANSACTION CUM UNIT STATEMENT', 9); t(748, 575, 'Date: 31/08/2026')
    for y1, y0, left, right in [(560, 505, ['ADDRESS', 'Policy Holder Name : TEST U', 'Address : # 1/23, SAMPLE STREET', 'State : SAMPLE', 'Pincode : 600001'], ['SBI LIFE BRANCH DETAILS', 'Address1 : SBI LIFE INSURANCE CO LTD', 'State : SAMPLE', 'Pincode : 600002']),
      (505, 450, ['POLICY DETAILS', 'Policy No : 1K999912345', 'Risk Date : 15/06/2024', 'FUP : 15/06/2027', 'Maturity Date : 15/06/2044', 'Status : Premium paying (regular)'], ['PLAN DETAILS', 'Plan Name : SBI Life - Sample Unit Plan', 'UIN : 111L999V01', 'Policy Term : 020', 'Premium Frequency : Annually', 'Premium Amount : 60000.00']),
      (450, 425, ['YOUR IA/CIF DETAILS', 'NAME : A SAMPLE'], ['TRANSACTION CUM UNIT STATEMENT PERIOD', 'FROM : 14/06/2026 TO : 30/08/2026'])]:
        box([31, 422, 812], y0, y1)
        for x, ls in ((34, left), (425, right)): [t(x, y1 - 8 - 8.6 * i, s, 6.5) for i, s in enumerate(ls)]
    t(384, 414, 'Transaction Details', 8)
    F = ['Pure Fund', 'Midcap Fund', 'Equity Fund', 'Top 300 Fund', 'Equity Optimiser Fund', 'Growth Fund', 'Balanced Fund', 'Bond Fund', 'Money Market Fund', 'Bond Optimiser Fund', 'Corporate Bond Fund', 'Blue Chip Fund', 'Quality Fund', 'Dividend Fund']
    N = [31.42, 47.63, 201.37, 66.18, 58.94, 101.26, 78.41, 52.7, 36.29, 24.53, 18.92, 9.87, 0, 0]; w = 684 / 28
    xs = [31, 55, 79, 104] + [128 + w * i for i in range(29)]
    op = 2415.38; nav = 47.63; rows = [('14/06/2026', 'OP', round(op * nav, 2), 0, 1.0, op, True)]
    n = round(nav * 1.004, 2); u = round((60000 - 2700) / n, 2); rows.append(('15/06/2026', 'RP', 60000, 2700, 1.004, u, False)); bal = op + u
    for d, f, ch in [('15/06/2026', 1.004, 218.44), ('15/07/2026', 1.02, 221.36), ('15/08/2026', 1.03, 219.75)]:
        u = -round(ch / round(nav * f, 2), 2); bal += u; rows.append((d, 'PR', 0, ch, f, u, True))
    ys = [408, 386, 377] + [377 - 11 * (i + 1) for i in range(len(rows))]
    [c.line(31, y, 812, y) for y in ys]; [c.line(x, 408 if i < 5 or i % 2 == 0 else 386, x, ys[-1]) for i, x in enumerate(xs)]
    [t(x + 2, 396, s, 4.6) for x, s in ((31, 'Date'), (55, 'Type'), (79, 'Amount'), (104, 'Charges'))]
    for i, f in enumerate(F):
        x = 128 + 2 * w * i; t(x + 2, 402, 'SBI Life', 4.6); p = f.split(' '); t(x + 2, 396, ' '.join(p[:-1]), 4.6); t(x + 2, 390, p[-1], 4.6); t(x + 4, 379.5, 'NAV', 4.6); t(x + w + 3, 379.5, 'UNITS', 4.6)
    for r, (d, code, a, ch, f, u, full) in enumerate(rows):
        y = ys[r + 3] + 3.4; t(31.8, y, d, 4.2); t(58, y, code, 4.6); t(80.5, y, g(a), 4.6); t(106, y, g(ch), 4.6)
        for i, v in enumerate(N): t(129.5 + 2 * w * i, y, g(round(v * f, 2)) if full or i == 1 else '0', 4.6); t(129.5 + 2 * w * i + w, y, g(u) if i == 1 else '0', 4.6)
    y = ys[-1] - 14; last = 49.1273; bal = round(bal, 2); X = [31, 226, 422, 617, 812]
    box([31, 226, 812], y - 11, y); box(X, y - 22, y - 11); box(X, y - 33, y - 22)
    t(34, y - 8, 'Investment value'); t(230, y - 8, 'SBI Life Midcap Fund'); [t(x + 3, y - 19, s) for x, s in zip(X, ('In Rs.', 'NAV', 'Units', 'Allocation %'))]; [t(x + 3, y - 30, s) for x, s in zip(X, (f'{bal * last:.5f}', f'{last}', f'{bal:.2f}', '100'))]
    print('CARE', bal, round(bal * last, 2)); t(32, y - 60, 'Transaction Code'); t(32, y - 70, 'OP - Opening Balance'); t(228, y - 70, 'PR - Risk Premium')
pdf('sbi-life-care.pdf', sbi_life_care)

# ---------- EPF passbook of a finished year: the yearly interest is printed after the contributions ----------
def epf_year(c):
    c.setFont('Helvetica-Bold', 11); c.drawString(40, 805, "Employees' Provident Fund Organisation - Member Passbook")
    row(c, 790, [(40, 'Member Id / Name : KABCD12345670000012345 / TEST MEMBER', 'l')], 8)
    row(c, 765, [(40, 'Wage Month', 'l'), (95, 'Transaction Date', 'l'), (165, 'Transaction Type', 'l'), (220, 'Particulars', 'l'), (475, 'Employee Share', 'r'), (525, 'Employer Share', 'r'), (565, 'Pension', 'r')], 7)
    row(c, 748, [(40, 'OB Int. Updated upto 31/03/2025', 'l'), (475, '1,80,000', 'r'), (525, '45,000', 'r'), (565, '75,000', 'r')], 8)
    y = 732
    for wm, td in [('Mar-2025', '14-04-2025'), ('Apr-2025', '15-05-2025'), ('Jan-2026', '13-02-2026'), ('Feb-2026', '14-03-2026')]:
        row(c, y, [(40, wm, 'l'), (95, td, 'l'), (165, 'CR', 'l'), (220, 'Cont. For Due-Month', 'l'), (380, '30,000', 'r'), (425, '15,000', 'r'), (475, '10,000', 'r'), (525, '6,250', 'r'), (565, '1,250', 'r')], 8); y -= 14
    row(c, y - 6, [(40, 'Total Contributions for the year [ 2025 ]', 'l'), (475, '40,000', 'r'), (525, '25,000', 'r'), (565, '5,000', 'r')], 8)
    row(c, y - 24, [(40, 'Int. Updated upto 31/03/2026', 'l'), (475, '20,000', 'r'), (525, '10,000', 'r'), (565, '0', 'r')], 8)
    row(c, y - 42, [(40, 'Closing Balance as on 31/03/2026', 'l'), (475, '2,40,000', 'r'), (525, '80,000', 'r'), (565, '80,000', 'r')], 8)
pdf('epf-passbook-2025.pdf', epf_year)
