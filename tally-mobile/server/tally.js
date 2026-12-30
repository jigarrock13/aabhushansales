// One connection to one Tally (one PC). Tally's gateway handles a single request at a time,
// so everything for a PC goes through one queue.
import http from 'node:http';
import { esc, decodeBody, parse, amountPaise, quantity, isoDate, tdlDate } from './xml.js';

export class TallyError extends Error {
  /** kind: 'offline' (never reached Tally), 'unsure' (sent, no clear reply), 'refused' (Tally said no) */
  constructor(kind, message) { super(message); this.kind = kind; }
}

export class Tally {
  constructor({ host = 'localhost', port = 9000, timeout = 60000 } = {}) {
    Object.assign(this, { host, port: Number(port), timeout, last: Promise.resolve() });
  }
  get key() { return `${this.host}:${this.port}`; }

  post(xml, timeout = this.timeout) {
    const run = this.last.then(() => this.#send(xml, timeout));
    this.last = run.catch(() => {});
    return run;
  }

  #send(xml, timeout) {
    // UTF-16 both ways, so party names in Gujarati or Hindi survive.
    const body = Buffer.from(xml, 'utf16le');
    return new Promise((resolve, reject) => {
      let connected = false;
      const req = http.request({ host: this.host, port: this.port, method: 'POST', path: '/', agent: false, headers: { 'Content-Type': 'text/xml;charset=utf-16', 'Content-Length': body.length } }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('error', () => reject(new TallyError('unsure', 'Tally stopped replying part-way.')));
        res.on('end', () => {
          const text = decodeBody(Buffer.concat(chunks), res.headers['content-type']);
          if (!/<\/(ENVELOPE|RESPONSE)>\s*$/i.test(text.trimEnd()) && !/^\s*<(ENVELOPE|RESPONSE)\s*\/>\s*$/i.test(text)) {
            return reject(new TallyError('unsure', text.trim() ? "Tally's reply was cut short." : 'Tally sent an empty reply.'));
          }
          resolve(parse(text));
        });
      });
      req.on('socket', (s) => s.on('connect', () => { connected = true; }));
      const timer = setTimeout(() => req.destroy(new Error('timeout')), timeout);
      // A computer that is switched off never answers at all, so do not wait long just to connect.
      const early = setTimeout(() => { if (!connected) req.destroy(new Error('timeout')); }, 5000);
      req.on('close', () => { clearTimeout(timer); clearTimeout(early); });
      req.on('error', () => reject(connected
        ? new TallyError('unsure', 'Tally did not reply in time. A window or message may be open on the Tally screen.')
        : new TallyError('offline', `Tally is not reachable at ${this.key}.`)));
      req.end(body);
    });
  }

  /** Reads a list from Tally. Only the fields named are asked for: a wildcard can hang Tally. */
  async collection(type, fetch, { company, filters = [], from, to } = {}) {
    const names = filters.map((_, i) => `TMobFilter${i}`);
    const doc = await this.post('<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>TMobList</ID></HEADER><BODY><DESC><STATICVARIABLES>'
      + '<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>'
      + (company ? `<SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY>` : '')
      + (from ? `<SVFROMDATE>${tdlDate(from)}</SVFROMDATE>` : '') + (to ? `<SVTODATE>${tdlDate(to)}</SVTODATE>` : '')
      + `</STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="TMobList" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetch.join(', ')}</FETCH>`
      + (names.length ? `<FILTER>${names.join(',')}</FILTER>` : '') + '</COLLECTION>'
      + filters.map((f, i) => `<SYSTEM TYPE="Formulae" NAME="${names[i]}">${esc(f)}</SYSTEM>`).join('')
      + '</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>');
    const errors = doc.deep('LINEERROR').map((n) => n.text.trim()).filter(Boolean);
    if (errors.length) throw new TallyError('refused', errors.join(' '));
    const tag = type.toUpperCase();
    return doc.deep('COLLECTION').flatMap((c) => c.all(tag));
  }

  /** Companies open in Tally right now, with the counters Tally raises on every change. */
  async companies() {
    const rows = await this.collection('Company', ['Name', 'GUID', 'AltVchId', 'AltMstId']);
    return rows.map((c) => ({ name: c.name, guid: c.val('GUID'), stamp: `${c.val('ALTVCHID')}/${c.val('ALTMSTID')}`, masters: c.val('ALTMSTID') })).filter((c) => c.name);
  }

  async companyDetails(company) {
    const rows = await this.collection('Company', ['Name', 'BooksFrom', 'StateName', 'PinCode', 'PhoneNumber', 'MobileNumbers', 'Email', 'Address', 'GSTRegistrationNumber', 'GSTIN'], { company });
    const c = rows.find((r) => r.name === company);
    if (!c) return {};
    return { booksFrom: isoDate(c.val('BOOKSFROM')), state: c.val('STATENAME'), pincode: c.val('PINCODE'), phone: c.val('PHONENUMBER') || c.val('MOBILENUMBERS'),
      email: c.val('EMAIL'), gstin: c.val('GSTREGISTRATIONNUMBER') || c.val('GSTIN'), address: addressOf(c) };
  }

  async groups(company) {
    return (await this.collection('Group', ['Name', 'Parent'], { company })).map((g) => ({ name: g.name, parent: cleanParent(g.val('PARENT')), reserved: g.attrs.RESERVEDNAME || '' }));
  }

  async ledgers(company) {
    const rows = await this.collection('Ledger', ['Name', 'Parent', 'ClosingBalance', 'IsBillWiseOn', 'PartyGSTIN', 'LedStateName', 'LedgerMobile', 'LedgerPhone', 'Email', 'Address',
      'PinCode', 'TaxType', 'GSTDutyHead', 'RateOfTaxCalculation', 'GSTRegistrationType', 'LedGSTRegDetails', 'LedMailingDetails'], { company });
    return rows.map((l) => {
      const reg = latest(l, 'LEDGSTREGDETAILS.LIST'), mail = latest(l, 'LEDMAILINGDETAILS.LIST');
      return {
        name: l.name, group: cleanParent(l.val('PARENT')), balance: amountPaise(l.val('CLOSINGBALANCE')), billWise: l.val('ISBILLWISEON') === 'Yes',
        gstin: l.val('PARTYGSTIN') || reg?.val('GSTIN') || '', state: l.val('LEDSTATENAME') || mail?.val('STATE') || reg?.val('PLACEOFSUPPLY') || '',
        phone: l.val('LEDGERMOBILE') || l.val('LEDGERPHONE'), email: l.val('EMAIL'), address: addressOf(l) || (mail ? addressOf(mail) : ''),
        taxType: l.val('TAXTYPE'), dutyHead: l.val('GSTDUTYHEAD'), rate: Number.parseFloat(l.val('RATEOFTAXCALCULATION')) || 0,
        regType: l.val('GSTREGISTRATIONTYPE') || reg?.val('GSTREGISTRATIONTYPE') || '',
      };
    }).filter((l) => l.name);
  }

  async stockItems(company) {
    const rows = await this.collection('StockItem', ['Name', 'Parent', 'BaseUnits', 'ClosingBalance', 'ClosingValue', 'ClosingRate', 'GSTDetails', 'HSNDetails'], { company });
    return rows.map((s) => {
      const gst = latest(s, 'GSTDETAILS.LIST'), hsn = latest(s, 'HSNDETAILS.LIST');
      const rates = Object.fromEntries((gst?.deep('RATEDETAILS.LIST') ?? []).map((r) => [r.val('GSTRATEDUTYHEAD').toUpperCase(), Number.parseFloat(r.val('GSTRATE')) || 0]));
      const igst = rates['IGST'] ?? rates['INTEGRATED TAX'] ?? 0, cgst = rates['CGST'] ?? rates['CENTRAL TAX'] ?? 0;
      const known = gst && (Object.keys(rates).length > 0) ? (igst || cgst * 2) : null;
      const { qty, unit } = quantity(s.val('CLOSINGBALANCE'));
      return { name: s.name, group: cleanParent(s.val('PARENT')), unit: s.val('BASEUNITS') || unit, qty, value: Math.abs(amountPaise(s.val('CLOSINGVALUE'))),
        gstRate: /exempt|nil/i.test(gst?.val('TAXABILITY') ?? '') ? 0 : known, hsn: hsn?.val('HSNCODE') || gst?.val('HSNCODE') || '' };
    }).filter((s) => s.name);
  }

  async names(type, company) { return (await this.collection(type, ['Name'], { company })).map((n) => n.name).filter(Boolean); }

  async voucherTypes(company) {
    return (await this.collection('VoucherType', ['Name', 'Parent', 'NumberingMethod', 'IsActive'], { company }))
      .map((v) => ({ name: v.name, parent: cleanParent(v.val('PARENT')) || v.name, numbering: v.val('NUMBERINGMETHOD'), active: v.val('ISACTIVE') !== 'No' }));
  }

  async vouchers(company, from, to) {
    const rows = await this.collection('Voucher', ['Date', 'VoucherTypeName', 'VoucherNumber', 'PartyLedgerName', 'Amount', 'MasterID', 'IsCancelled', 'IsOptional', 'Narration', 'Reference'],
      { company, from, to, filters: [`$Date >= $$Date:"${tdlDate(from)}"`, `$Date <= $$Date:"${tdlDate(to)}"`] });
    return rows.map((v) => ({
      id: Number(v.val('MASTERID')) || 0, date: isoDate(v.val('DATE')), type: v.val('VOUCHERTYPENAME') || v.attrs.VCHTYPE || '', no: v.val('VOUCHERNUMBER'),
      party: v.val('PARTYLEDGERNAME'), amount: Math.abs(amountPaise(v.val('AMOUNT'))), cancelled: v.val('ISCANCELLED') === 'Yes', optional: v.val('ISOPTIONAL') === 'Yes',
      narration: v.val('NARRATION'), ref: v.val('REFERENCE'),
    })).filter((v) => v.date >= from && v.date <= to);
  }

  async voucherDetails(company, ids) {
    const rows = await this.collection('Voucher', ['Date', 'VoucherTypeName', 'VoucherNumber', 'PartyLedgerName', 'Amount', 'MasterID', 'IsCancelled', 'Narration', 'Reference', 'PlaceOfSupply', 'PartyGSTIN', 'StateName',
      'BasicBuyerAddress', 'Address', 'AllLedgerEntries', 'AllInventoryEntries'], { company, filters: [ids.map((id) => `$MasterID = ${Number(id)}`).join(' OR ')] });
    return rows.filter((v) => ids.includes(Number(v.val('MASTERID')))).map(readVoucher);
  }

  /** Pending bills, from Tally's own Bills Receivable and Bills Payable reports. */
  async pendingBills(company, side, asOf) {
    const doc = await this.post(`<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>${side === 'receivable' ? 'Bills Receivable' : 'Bills Payable'}</ID></HEADER><BODY><DESC><STATICVARIABLES>`
      + `<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY><SVTODATE>${tdlDate(asOf)}</SVTODATE></STATICVARIABLES></DESC></BODY></ENVELOPE>`);
    const bills = [];
    // The report is a flat run of tags: each BILLFIXED starts a bill and the tags after it belong to it.
    const holder = (n) => (n.one('BILLFIXED') ? n : n.children.map(holder).find(Boolean));
    for (const n of holder(doc)?.children ?? []) {
      const bill = bills.at(-1);
      if (n.tag === 'BILLFIXED') bills.push({ party: n.val('BILLPARTY'), ref: n.val('BILLREF'), date: isoDate(n.val('BILLDATE')), amount: 0, due: '' });
      else if (bill && n.tag === 'BILLCL') bill.amount = amountPaise(n.text);
      else if (bill && n.tag === 'BILLDUE') bill.due = isoDate(n.text);
    }
    return bills.filter((b) => b.party && b.amount);
  }

  /** Sends an entry. Tally can refuse one while still reporting ERRORS 0, so every sign of refusal is checked. */
  async import(kind, company, message) {
    const doc = await this.post(`<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Import</TALLYREQUEST><TYPE>Data</TYPE><ID>${kind}</ID></HEADER><BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES></DESC>`
      + `<DATA><TALLYMESSAGE xmlns:UDF="TallyUDF">${message}</TALLYMESSAGE></DATA></BODY></ENVELOPE>`);
    const num = (tag) => Number.parseInt(doc.deep(tag)[0]?.text, 10) || 0;
    const errors = doc.deep('LINEERROR').map((n) => n.text.trim()).filter(Boolean);
    if (errors.length || num('ERRORS') || num('EXCEPTIONS')) {
      throw new TallyError('refused', errors.join(' ') || 'Tally refused this entry without giving a reason. Check that every ledger and item on it still exists in Tally. The file Tally.imp in the Tally folder may say more.');
    }
    if (!doc.deep('CREATED').length) throw new TallyError('unsure', "Tally's reply did not say whether the entry was saved.");
    if (!(num('CREATED') + num('ALTERED') + num('COMBINED'))) throw new TallyError('refused', 'Tally ignored this entry and saved nothing.');
    return { created: num('CREATED'), altered: num('ALTERED'), voucherId: num('LASTVCHID') };
  }
}

/** Dated lists (GST rate, HSN, registration): the entry that applies now. */
const latest = (node, tag) => node.all(tag).toSorted((a, b) => isoDate(a.val('APPLICABLEFROM')).localeCompare(isoDate(b.val('APPLICABLEFROM')))).at(-1);
const cleanParent = (s) => (/^\s*primary\s*$/i.test(s) ? '' : s.trim());
const addressOf = (n) => n.all('ADDRESS.LIST').flatMap((a) => a.all('ADDRESS')).map((a) => a.text.trim()).filter(Boolean).join('\n');

function readVoucher(v) {
  const entries = v.all('ALLLEDGERENTRIES.LIST').length ? v.all('ALLLEDGERENTRIES.LIST') : v.all('LEDGERENTRIES.LIST');
  return {
    id: Number(v.val('MASTERID')), date: isoDate(v.val('DATE')), type: v.val('VOUCHERTYPENAME'), no: v.val('VOUCHERNUMBER'), party: v.val('PARTYLEDGERNAME'),
    amount: Math.abs(amountPaise(v.val('AMOUNT'))), cancelled: v.val('ISCANCELLED') === 'Yes', narration: v.val('NARRATION'), ref: v.val('REFERENCE'),
    placeOfSupply: v.val('PLACEOFSUPPLY') || v.val('STATENAME'), gstin: v.val('PARTYGSTIN'),
    address: v.all('BASICBUYERADDRESS.LIST').flatMap((a) => a.all('BASICBUYERADDRESS')).map((a) => a.text.trim()).join('\n') || addressOf(v),
    ledgers: entries.map((e) => ({ name: e.val('LEDGERNAME'), amount: amountPaise(e.val('AMOUNT')),
      bills: e.all('BILLALLOCATIONS.LIST').map((b) => ({ ref: b.val('NAME'), type: b.val('BILLTYPE'), amount: amountPaise(b.val('AMOUNT')) })).filter((b) => b.ref || b.type) })).filter((e) => e.name),
    items: v.all('ALLINVENTORYENTRIES.LIST').map((x) => {
      const q = quantity(x.val('BILLEDQTY') || x.val('ACTUALQTY'));
      const rates = x.all('RATEDETAILS.LIST').map((r) => [r.val('GSTRATEDUTYHEAD').toUpperCase(), Number.parseFloat(r.val('GSTRATE')) || 0]);
      const rate = Object.fromEntries(rates);
      return { name: x.val('STOCKITEMNAME'), qty: Math.abs(q.qty), unit: q.unit, rate: Number.parseFloat(x.val('RATE').replace(/,/g, '')) || 0, disc: Number.parseFloat(x.val('DISCOUNT')) || 0,
        amount: Math.abs(amountPaise(x.val('AMOUNT'))), hsn: x.val('GSTHSNNAME'), gstRate: rates.length ? rate.IGST || (rate.CGST || 0) * 2 : null,
        ledger: x.one('ACCOUNTINGALLOCATIONS.LIST')?.val('LEDGERNAME') || '', godown: x.one('BATCHALLOCATIONS.LIST')?.val('GODOWNNAME') || '' };
    }).filter((x) => x.name),
  };
}
