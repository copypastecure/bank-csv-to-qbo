/**
 * 100% synthetic MOCK SAMPLE DATA for local demonstration and unit testing.
 * Contains NO real bank accounts, NO real clients, and NO real transactions.
 *
 * Deliberately embeds common bank CSV headaches across 28 rows:
 *  - Currency commas ($4,250.00), accounting parentheses (($3,120.45)), trailing minus (189.99-)
 *  - Excess quotes & spacing ("  STRIPE   TRANSFER  MOCK SAMPLE  ")
 *  - Mixed date formats (MM/DD/YYYY, YYYY-MM-DD, Jan 09 2026, 1/14/26)
 *  - 1 suspected duplicate transaction (Row 14 duplicates Row 13: BLUE BOTTLE COFFEE #18 -$28.50)
 *  - 1 impossible calendar date (Row 26: 02/30/2026)
 *  - 2 pending / unposted rows (Rows 28 & 29)
 *  - 1 running balance continuity gap (Row 20: -$42.50 missing transaction jump)
 */

export const SAMPLE_FILE_NAME = 'mock-sample-business-checking.csv';

export const SAMPLE_BANK_CSV = [
  'Posted Date,Description,Memo,Type,Amount,Running Balance,Reference',
  '01/02/2026,"  STRIPE   TRANSFER  MOCK SAMPLE  ",Settlement batch 101,Credit,"$4,250.00","$22,670.00",ACH-9001',
  '01/03/2026,GUSTO PAYROLL  5541,Biweekly staff,Debit,"($3,120.45)","$19,549.55",ACH-9002',
  '01/04/2026,AWS CLOUD SERVICES,Monthly hosting,Debit,189.99-,"$19,359.56",CRD-4410',
  '2026-01-05,"  VERIZON WIRELESS   AUTOPAY ",Office phones,Debit,-$142.30,"$19,217.26",ACH-9003',
  '01/06/2026,ACME CLIENT RETAINER INV-204,Jan retainer,Credit,"$2,800.00","$22,017.26",WIRE-301',
  '01/07/2026,STAPLES OFFICE SUPPLY #0412,Paper & toner,Debit,($64.80),"$21,952.46",CRD-4411',
  '01/08/2026,GOOGLE WORKSPACE,Team email,Debit,72.00-,"$21,880.46",CRD-4412',
  '"Jan 09, 2026",HARBOR CO-WORKING RENT,Suite 4B lease,Debit,"($1,450.00)","$20,430.46",CHK-1044',
  '01/10/2026,NORTHSTAR DESIGN LLC,Invoice #882,Credit,"$1,650.00","$22,080.46",ACH-9004',
  '01/11/2026,UBER TRIP SAN FRANCISCO,Client visit,Debit,-$34.65,"$22,045.81",CRD-4413',
  '01/12/2026,ZOOM VIDEO COMMUNICATIONS,Pro annual,Debit,($159.90),"$21,885.91",CRD-4414',
  '01/13/2026,BLUE BOTTLE COFFEE #18,Team sync,Debit,28.50-,"$21,857.41",CRD-4415',
  '01/13/2026,"  BLUE BOTTLE   COFFEE #18  ",Team sync,Debit,($28.50),"$21,828.91",CRD-4415B',
  '1/14/26,FIGMA ORGANIZATION,Design seats,Debit,-$90.00,"$21,738.91",CRD-4416',
  '01/15/2026,PAYPAL INSTANT TRANSFER,Store sales,Credit,+$945.25,"$22,684.16",ACH-9005',
  '01/16/2026,COMCAST BUSINESS INTERNET,Fiber line,Debit,($135.00),"$22,549.16",ACH-9006',
  '01/17/2026,GUSTO PAYROLL  5542,Biweekly staff,Debit,"($3,120.45)","$19,428.71",ACH-9007',
  '01/18/2026,NOTION LABS INC,Workspace,Debit,48.00-,"$19,380.71",CRD-4417',
  '01/19/2026,FEDEX OFFICE SHIPPING,Client packet,Debit,-$41.20,"$19,297.01",CRD-4418',
  '01/20/2026,REDWOOD ADVISORY GROUP,Consulting fee,Credit,"$3,200.00","$22,497.01",WIRE-302',
  '2026-01-21,GITHUB INC,Team plan,Debit,-$44.00,"$22,453.01",CRD-4419',
  '01/22/2026,STATE FARM COMMERCIAL,Liability ins,Debit,($215.00),"$22,238.01",ACH-9008',
  '01/23/2026,QUICKBOOKS ONLINE SUB,Accounting,Debit,90.00-,"$22,148.01",CRD-4420',
  '01/24/2026,PACIFIC GAS & ELECTRIC,Utilities,Debit,($178.40),"$21,969.61",ACH-9009',
  '02/30/2026,MOCK INVALID DATE ROW,Corrupt export date,Debit,-$55.00,,ERR-0001',
  '01/26/2026,SUMMIT RETAIL CLIENT,Final milestone,Credit,"$1,875.50","$23,845.11",ACH-9010',
  '01/27/2026,DELTA AIR LINES 006234,Conference flight,Pending,($412.80),,AUTH-771',
  '01/28/2026,PENDING - HILTON HOTEL HOLD,Temp auth,Debit,-$250.00,,AUTH-772',
].join('\n');
