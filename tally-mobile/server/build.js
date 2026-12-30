// Turns an entry from the phone into the XML Tally imports.
//
// Tally's signs: a debit is a negative amount with ISDEEMEDPOSITIVE Yes, a credit is positive with No.
// Invoices must use LEDGERENTRIES.LIST; Tally refuses ALLLEDGERENTRIES.LIST in the invoice view.
import { esc, tallyDate } from './xml.js';
import { computeBill, sameState, rupeesText, entryRef, checkGstin, financialYearStart, todayIso } from '../shared/gst.js';
import { missingSettings, taxLedger } from './setup.js';

export class EntryError extends Error {}
const need = (ok, message) => { if (!ok) throw new EntryError(message); };
const tag = (name, value) => (value === undefined || value === null || value === '' ? '' : `<${name}>${esc(value)}</${name}>`);
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
const isMoney = (p) => Number.isSafeInteger(p) && p > 0;
const trim6 = (n) => String(Number(Number(n).toFixed(6)));

function ledgerLine(list, name, paise, { party, bills = [] } = {}) {
  return `<${list}>${tag('LEDGERNAME', name)}<ISDEEMEDPOSITIVE>${paise < 0 ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>${party ? '<ISPARTYLEDGER>Yes</ISPARTYLEDGER>' : ''}<AMOUNT>${rupeesText(paise)}</AMOUNT>`
    + bills.map((b) => `<BILLALLOCATIONS.LIST>${tag('NAME', b.ref)}<BILLTYPE>${b.type}</BILLTYPE><AMOUNT>${rupeesText(b.amount)}</AMOUNT></BILLALLOCATIONS.LIST>`).join('') + `</${list}>`;
}

/**
 * entry: { id, kind, data }. snapshot: the company's last sync. settings: how it bills.
 * Returns { kind: 'Vouchers' | 'All Masters', xml, ref, total }.
 */
export function buildEntry({ id, kind, data }, snapshot, settings) {
  const ref = entryRef(id);
  const from = tallyDate(snapshot.info?.booksFrom || financialYearStart(todayIso()));
  if (kind === 'party') return buildParty(data, from);
  if (kind === 'item') return buildItem(data, settings, from);
  need(isDate(data.date), 'The date is not valid.');
  need(typeof data.party === 'string' && data.party, 'Choose the party.');
  const narration = [data.narration?.trim().slice(0, 500), `[${ref}]`].filter(Boolean).join(' ');
  const party = snapshot.ledgers.find((l) => l.name === data.party) ?? snapshot.newParties?.find((l) => l.name === data.party) ?? { name: data.party, billWise: true };
  if (kind === 'sale' || kind === 'purchase') return buildBill({ kind, data, party, narration, ref, snapshot, settings });
  if (kind === 'receipt' || kind === 'payment') return buildMoney({ kind, data, party, narration, ref, settings });
  throw new EntryError('This kind of entry is not known.');
}

function buildBill({ kind, data, party, narration, ref, snapshot, settings }) {
  const missing = missingSettings(settings, kind);
  need(!missing.length, `Finish the billing setup for this company first. Still to choose: ${missing.join(', ')}.`);
  need(Array.isArray(data.lines) && data.lines.length > 0 && data.lines.length <= 300, 'Add at least one line.');
  const sale = kind === 'sale', side = sale ? settings.sales : settings.purchase, sign = sale ? 1 : -1;
  const withItems = data.lines.every((l) => l.item);
  need(withItems || data.lines.every((l) => !l.item), 'A bill must be all items or all amounts.');
  for (const l of data.lines) {
    if (withItems) need(Number(l.qty) > 0 && Number(l.rate) >= 0 && Number(l.disc || 0) >= 0 && Number(l.disc || 0) <= 100, `Check the quantity, rate and discount of ${l.item}.`);
    else need(Number(l.amount) > 0, 'Every line needs an amount.');
    need(Number(l.gstRate || 0) >= 0 && Number(l.gstRate || 0) <= 40, 'Check the GST rate.');
  }
  const place = data.placeOfSupply || party.state || settings.state;
  const interState = settings.gst && !sameState(place, settings.state);
  const bill = computeBill({ lines: data.lines, gst: settings.gst, interState, roundToRupee: settings.roundToRupee });
  need(bill.total > 0, 'The bill total is zero.');
  need(data.total === undefined || data.total === bill.total, `The total on the phone (${rupeesText(data.total ?? 0)}) and the total worked out here (${rupeesText(bill.total)}) do not match. Open the bill, check it and save it again.`);

  const numbering = snapshot.voucherTypes.find((t) => t.name === side.type)?.numbering ?? '';
  const number = data.number?.trim() || '';
  need(!sale || number || !/manual/i.test(numbering) || /auto/i.test(numbering), `Bill numbers for "${side.type}" are typed by hand in Tally, so this bill needs a number.`);
  const stockLedger = interState ? side.interLedger || side.ledger : side.ledger;

  // Tax goes in as one line per ledger, even when two rates share a ledger.
  const taxes = new Map();
  for (const slab of bill.slabs) for (const head of ['cgst', 'sgst', 'igst']) {
    if (!slab[head]) continue;
    const name = taxLedger(side, head, head === 'igst' ? slab.rate : slab.rate / 2);
    taxes.set(name, (taxes.get(name) ?? 0) + slab[head]);
  }
  const billRef = sale ? number || ref : data.supplierBillNo?.trim() || ref;
  const partyLine = ledgerLine('LEDGERENTRIES.LIST', party.name, -sign * bill.total, { party: true, bills: party.billWise ? [{ ref: billRef, type: 'New Ref', amount: -sign * bill.total }] : [] });
  const deemed = sale ? 'No' : 'Yes';
  const body = withItems
    ? bill.lines.map((l) => {
      const qty = `${trim6(l.qty)} ${l.unit}`.trim(), amount = rupeesText(sign * l.taxable);
      const rates = settings.gst ? [['CGST', l.gstRate / 2], ['SGST/UTGST', l.gstRate / 2], ['IGST', l.gstRate]].map(([head, r]) => `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>${head}</GSTRATEDUTYHEAD><GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE><GSTRATE>${trim6(r)}</GSTRATE></RATEDETAILS.LIST>`).join('') : '';
      return `<ALLINVENTORYENTRIES.LIST>${tag('STOCKITEMNAME', l.item)}<ISDEEMEDPOSITIVE>${deemed}</ISDEEMEDPOSITIVE>${settings.gst ? tag('GSTHSNNAME', l.hsn) : ''}<RATE>${trim6(l.rate)}${l.unit ? '/' + esc(l.unit) : ''}</RATE>`
        + (Number(l.disc) ? `<DISCOUNT>${trim6(l.disc)}</DISCOUNT>` : '') + `<AMOUNT>${amount}</AMOUNT><ACTUALQTY> ${esc(qty)}</ACTUALQTY><BILLEDQTY> ${esc(qty)}</BILLEDQTY>`
        + (settings.godown ? `<BATCHALLOCATIONS.LIST>${tag('GODOWNNAME', settings.godown)}<BATCHNAME>Primary Batch</BATCHNAME><AMOUNT>${amount}</AMOUNT><ACTUALQTY> ${esc(qty)}</ACTUALQTY><BILLEDQTY> ${esc(qty)}</BILLEDQTY></BATCHALLOCATIONS.LIST>` : '')
        + `<ACCOUNTINGALLOCATIONS.LIST>${tag('LEDGERNAME', stockLedger)}<ISDEEMEDPOSITIVE>${deemed}</ISDEEMEDPOSITIVE><AMOUNT>${amount}</AMOUNT></ACCOUNTINGALLOCATIONS.LIST>${rates}</ALLINVENTORYENTRIES.LIST>`;
    }).join('')
    : [...bill.lines.reduce((m, l) => m.set(l.ledger || stockLedger, (m.get(l.ledger || stockLedger) ?? 0) + l.taxable), new Map())]
      .map(([name, paise]) => ledgerLine('LEDGERENTRIES.LIST', name, sign * paise)).join('');
  const after = [...taxes].map(([name, paise]) => ledgerLine('LEDGERENTRIES.LIST', name, sign * paise)).join('') + (bill.roundOff ? ledgerLine('LEDGERENTRIES.LIST', settings.roundOff, sign * bill.roundOff) : '');

  const gst = settings.gst ? tag('PARTYGSTIN', party.gstin) + `<GSTREGISTRATIONTYPE>${party.gstin ? esc(party.regType || 'Regular') : 'Unregistered'}</GSTREGISTRATIONTYPE>${tag('PLACEOFSUPPLY', place)}` : '';
  const address = (party.address || '').split('\n').filter(Boolean);
  const xml = `<VOUCHER REMOTEID="tmob-${esc(ref)}" VCHTYPE="${esc(side.type)}" ACTION="Create" OBJVIEW="Invoice Voucher View"><DATE>${tallyDate(data.date)}</DATE><EFFECTIVEDATE>${tallyDate(data.date)}</EFFECTIVEDATE>`
    + tag('VOUCHERTYPENAME', side.type) + (sale ? tag('VOUCHERNUMBER', number) : '')
    + (sale ? '' : tag('REFERENCE', data.supplierBillNo?.trim()) + (isDate(data.supplierBillDate ?? '') ? `<REFERENCEDATE>${tallyDate(data.supplierBillDate)}</REFERENCEDATE>` : ''))
    + tag('PARTYLEDGERNAME', party.name) + tag('PARTYNAME', party.name) + tag('BASICBUYERNAME', party.name) + gst + tag('STATENAME', party.state || place)
    + (address.length ? `<BASICBUYERADDRESS.LIST TYPE="String">${address.map((a) => tag('BASICBUYERADDRESS', a)).join('')}</BASICBUYERADDRESS.LIST>` : '')
    + `${tag('NARRATION', narration)}<PERSISTEDVIEW>Invoice Voucher View</PERSISTEDVIEW><ISINVOICE>Yes</ISINVOICE><VCHENTRYMODE>${withItems ? 'Item Invoice' : 'Accounting Invoice'}</VCHENTRYMODE>`
    + partyLine + body + after + '</VOUCHER>';
  // Last line of defence: never send Tally a voucher that does not balance.
  const credits = bill.lines.reduce((s, l) => s + l.taxable, 0) + [...taxes.values()].reduce((a, b) => a + b, 0) + bill.roundOff;
  need(credits === bill.total, 'This bill does not balance, so it was not sent.');
  return { kind: 'Vouchers', xml, ref, total: bill.total, date: data.date };
}

function buildMoney({ kind, data, party, narration, ref, settings }) {
  need(isMoney(data.amount), 'Enter an amount.');
  need(data.account, 'Choose the cash or bank account.');
  const receipt = kind === 'receipt', sign = receipt ? 1 : -1, type = receipt ? settings.receiptType : settings.paymentType;
  const against = (data.against ?? []).filter((b) => b.amount > 0);
  const settled = against.reduce((s, b) => s + b.amount, 0);
  need(against.every((b) => isMoney(b.amount) && b.ref) && settled <= data.amount, 'The amounts against bills are more than the amount received.');
  const bills = party.billWise ? [...against.map((b) => ({ ref: b.ref, type: 'Agst Ref', amount: sign * b.amount })), ...(data.amount > settled ? [{ type: 'On Account', amount: sign * (data.amount - settled) }] : [])] : [];
  const lines = [ledgerLine('ALLLEDGERENTRIES.LIST', party.name, sign * data.amount, { party: true, bills }), ledgerLine('ALLLEDGERENTRIES.LIST', data.account, -sign * data.amount)];
  const xml = `<VOUCHER REMOTEID="tmob-${esc(ref)}" VCHTYPE="${esc(type)}" ACTION="Create" OBJVIEW="Accounting Voucher View"><DATE>${tallyDate(data.date)}</DATE><EFFECTIVEDATE>${tallyDate(data.date)}</EFFECTIVEDATE>`
    + `${tag('VOUCHERTYPENAME', type)}${tag('PARTYLEDGERNAME', party.name)}${tag('NARRATION', narration)}<PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${(receipt ? lines : lines.reverse()).join('')}</VOUCHER>`;
  return { kind: 'Vouchers', xml, ref, total: data.amount, date: data.date };
}

const goodName = (name, what) => { const n = String(name ?? '').trim(); need(n && n.length <= 200, `Enter the ${what} name.`); return n; };

function buildParty(data, from) {
  const name = goodName(data.name, 'party'), group = data.group || (data.supplier ? 'Sundry Creditors' : 'Sundry Debtors');
  const gstin = data.gstin?.trim() ? checkGstin(data.gstin) : null;
  need(!gstin || gstin.valid, 'This GSTIN is not valid. Check it for a typing mistake.');
  const type = gstin ? 'Regular' : 'Unregistered';
  const address = String(data.address ?? '').split('\n').map((a) => a.trim()).filter(Boolean);
  const addressXml = address.length ? `<ADDRESS.LIST TYPE="String">${address.map((a) => tag('ADDRESS', a)).join('')}</ADDRESS.LIST>` : '';
  // TallyPrime 3 and later keep GST and address in dated lists; older releases read the plain tags. Both are sent.
  const xml = `<LEDGER NAME="${esc(name)}" ACTION="Create"><NAME.LIST TYPE="String">${tag('NAME', name)}</NAME.LIST>${tag('PARENT', group)}<ISBILLWISEON>Yes</ISBILLWISEON>${addressXml}${tag('LEDSTATENAME', data.state)}${tag('PINCODE', data.pincode)}`
    + `<COUNTRYNAME>India</COUNTRYNAME><COUNTRYOFRESIDENCE>India</COUNTRYOFRESIDENCE>${tag('LEDGERMOBILE', data.phone)}${tag('EMAIL', data.email)}<GSTREGISTRATIONTYPE>${type}</GSTREGISTRATIONTYPE>${tag('PARTYGSTIN', gstin?.gstin)}`
    + `<LEDMAILINGDETAILS.LIST>${addressXml}<APPLICABLEFROM>${from}</APPLICABLEFROM>${tag('MAILINGNAME', name)}${tag('STATE', data.state)}<COUNTRY>India</COUNTRY>${tag('PINCODE', data.pincode)}</LEDMAILINGDETAILS.LIST>`
    + `<LEDGSTREGDETAILS.LIST><APPLICABLEFROM>${from}</APPLICABLEFROM><GSTREGISTRATIONTYPE>${type}</GSTREGISTRATIONTYPE>${tag('PLACEOFSUPPLY', data.state)}${tag('GSTIN', gstin?.gstin)}</LEDGSTREGDETAILS.LIST></LEDGER>`;
  return { kind: 'All Masters', xml, master: 'Ledger', name };
}

function buildItem(data, settings, from) {
  const name = goodName(data.name, 'item');
  need(data.unit, 'Choose the unit.');
  const rate = Number(data.gstRate || 0);
  const gst = settings.gst ? '<GSTAPPLICABLE>&#4; Applicable</GSTAPPLICABLE><GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY>'
    + `<GSTDETAILS.LIST><APPLICABLEFROM>${from}</APPLICABLEFROM><TAXABILITY>${rate ? 'Taxable' : 'Exempt'}</TAXABILITY><SRCOFGSTDETAILS>Specify Details Here</SRCOFGSTDETAILS><STATEWISEDETAILS.LIST><STATENAME>&#4; Any</STATENAME>`
    + [['CGST', rate / 2], ['SGST/UTGST', rate / 2], ['IGST', rate]].map(([head, r]) => `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>${head}</GSTRATEDUTYHEAD><GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE><GSTRATE>${trim6(r)}</GSTRATE></RATEDETAILS.LIST>`).join('')
    + '</STATEWISEDETAILS.LIST></GSTDETAILS.LIST>' + (data.hsn ? `<HSNDETAILS.LIST><APPLICABLEFROM>${from}</APPLICABLEFROM>${tag('HSNCODE', data.hsn)}<SRCOFHSNDETAILS>Specify Details Here</SRCOFHSNDETAILS></HSNDETAILS.LIST>` : '') : '';
  const xml = `<STOCKITEM NAME="${esc(name)}" ACTION="Create"><NAME.LIST TYPE="String">${tag('NAME', name)}</NAME.LIST>${tag('PARENT', data.group)}${tag('BASEUNITS', data.unit)}${gst}</STOCKITEM>`;
  return { kind: 'All Masters', xml, master: 'StockItem', name };
}
