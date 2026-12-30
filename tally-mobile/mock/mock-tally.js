// A practice Tally that answers the same XML requests as TallyPrime, including its bad habits:
//  - refuses an invoice sent with ALLLEDGERENTRIES.LIST, reporting ERRORS 0 and EXCEPTIONS 1
//  - saves the same voucher twice if it is sent twice
//  - silently overwrites a party that already exists
//  - posts into another open company when the named one is closed
//  - puts control characters in its XML
import http from 'node:http';
import { parse, esc, decodeBody, amountPaise, quantity, isoDate, tallyDate, tdlDate } from '../server/xml.js';
import { rupeesText } from '../shared/gst.js';
import { Books } from './books.js';

export function mockTally(books = new Books()) {
  const state = { books, requests: 0, imports: 0, hangNextImport: false, hangAfterSave: false, cutImportReply: false, onList: null };
  const t = (tag, v) => `<${tag}>${esc(v)}</${tag}>`;
  const row = (tag, name, body) => `<${tag} NAME="${esc(name)}" RESERVEDNAME="">${body}</${tag}>`;

  function list(type, c, filter) {
    switch (type) {
      case 'Company': return books.companies.filter((x) => x.open).map((x) => row('COMPANY', x.name, t('NAME', x.name) + t('GUID', x.guid) + `<ALTVCHID> ${x.voucherAlter}</ALTVCHID><ALTMSTID> ${x.masterAlter}</ALTMSTID>` + t('BOOKSFROM', tallyDate(x.booksFrom)) + t('STATENAME', x.state) + t('PHONENUMBER', x.phone)
        + t('GSTREGISTRATIONNUMBER', x.gstin) + `<ADDRESS.LIST TYPE="String">${x.address.map((a) => t('ADDRESS', a)).join('')}</ADDRESS.LIST>`));
      case 'Group': return c.groups.map((g) => row('GROUP', g.name, `<PARENT>${g.parent ? esc(g.parent) : '&#4; Primary'}</PARENT>`));
      case 'Ledger': return c.ledgers.map((l) => row('LEDGER', l.name, t('PARENT', l.group) + t('CLOSINGBALANCE', rupeesText(l.opening)) + t('ISBILLWISEON', l.billWise ? 'Yes' : 'No') + (l.state ? `<LEDMAILINGDETAILS.LIST><APPLICABLEFROM>20250401</APPLICABLEFROM>${t('STATE', l.state)}<ADDRESS.LIST>${(l.address ?? []).map((a) => t('ADDRESS', a)).join('')}</ADDRESS.LIST></LEDMAILINGDETAILS.LIST>` : '')
        + (l.gstin ? `<LEDGSTREGDETAILS.LIST><APPLICABLEFROM>20250401</APPLICABLEFROM><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>${t('GSTIN', l.gstin)}</LEDGSTREGDETAILS.LIST>` : '') + t('LEDGERMOBILE', l.phone ?? '') + (l.dutyHead ? '<TAXTYPE>GST</TAXTYPE>' + t('GSTDUTYHEAD', l.dutyHead) : '')));
      case 'StockItem': return c.items.map((i) => row('STOCKITEM', i.name, t('PARENT', i.group) + t('BASEUNITS', i.unit) + `<CLOSINGBALANCE> ${i.qty} ${esc(i.unit)}</CLOSINGBALANCE>` + t('CLOSINGVALUE', rupeesText(-Math.round(i.qty * i.price * 62))) + t('CLOSINGRATE', `${(i.price * 0.62).toFixed(2)}/${i.unit}`)
        + (i.gstRate === null ? '' : `<GSTDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM><TAXABILITY>Taxable</TAXABILITY><STATEWISEDETAILS.LIST><STATENAME>&#4; Any</STATENAME>${[['CGST', i.gstRate / 2], ['SGST/UTGST', i.gstRate / 2], ['IGST', i.gstRate]].map(([h, r]) => `<RATEDETAILS.LIST>${t('GSTRATEDUTYHEAD', h)}<GSTRATE> ${r}</GSTRATE></RATEDETAILS.LIST>`).join('')}</STATEWISEDETAILS.LIST></GSTDETAILS.LIST><HSNDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM>${t('HSNCODE', i.hsn)}</HSNDETAILS.LIST>`)));
      case 'VoucherType': return c.types.map((v) => row('VOUCHERTYPE', v.name, t('PARENT', v.parent) + t('NUMBERINGMETHOD', v.numbering) + t('ISACTIVE', 'Yes')));
      case 'Godown': return c.godowns.map((n) => row('GODOWN', n, ''));
      case 'Unit': return c.units.map((n) => row('UNIT', n, ''));
      case 'StockGroup': return c.stockGroups.map((n) => row('STOCKGROUP', n, ''));
      case 'Voucher': return c.vouchers.filter(filter).map((v) => `<VOUCHER REMOTEID="x${v.id}" VCHTYPE="${esc(v.type)}">${t('DATE', tallyDate(v.date)) + t('VOUCHERTYPENAME', v.type) + t('VOUCHERNUMBER', v.no) + t('PARTYLEDGERNAME', v.party) + t('AMOUNT', rupeesText(v.amount))}<MASTERID> ${v.id}</MASTERID>${t('ISCANCELLED', v.cancelled ? 'Yes' : 'No') + t('ISOPTIONAL', 'No') + t('NARRATION', v.narration) + t('REFERENCE', v.ref ?? '')}`
        + t('PLACEOFSUPPLY', c.ledgers.find((l) => l.name === v.party)?.state ?? '') + t('PARTYGSTIN', c.ledgers.find((l) => l.name === v.party)?.gstin ?? '')
        + [...v.ledgers].map((l) => `<ALLLEDGERENTRIES.LIST>${t('LEDGERNAME', l.name)}${t('AMOUNT', rupeesText(l.amount))}${(l.bills ?? []).map((b) => `<BILLALLOCATIONS.LIST>${t('NAME', b.ref)}${t('BILLTYPE', b.type)}${t('AMOUNT', rupeesText(b.amount))}</BILLALLOCATIONS.LIST>`).join('')}</ALLLEDGERENTRIES.LIST>`).join('')
        + v.items.map((i) => `<ALLINVENTORYENTRIES.LIST>${t('STOCKITEMNAME', i.name)}${t('RATE', `${i.rate.toFixed(2)}/${i.unit}`)}${i.disc ? `<DISCOUNT> ${i.disc}</DISCOUNT>` : ''}${t('AMOUNT', rupeesText(v.amount < 0 ? i.amount : -i.amount))}<ACTUALQTY> ${i.qty} ${esc(i.unit)}</ACTUALQTY><BILLEDQTY> ${i.qty} ${esc(i.unit)}</BILLEDQTY>${t('GSTHSNNAME', i.hsn ?? '')}`
          + `${i.gstRate === null || i.gstRate === undefined ? '' : `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>IGST</GSTRATEDUTYHEAD><GSTRATE> ${i.gstRate}</GSTRATE></RATEDETAILS.LIST>`}<BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME></BATCHALLOCATIONS.LIST><ACCOUNTINGALLOCATIONS.LIST>${t('LEDGERNAME', i.ledger)}</ACCOUNTINGALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>`).join('') + '</VOUCHER>');
      default: throw new Error(`The practice Tally does not know ${type}`);
    }
  }

  function readFilter(doc) {
    const text = doc.deep('SYSTEM').map((s) => s.text).join(' AND ');
    const from = isoDate(text.match(/\$Date >= \$\$Date:"([^"]+)"/)?.[1]), to = isoDate(text.match(/\$Date <= \$\$Date:"([^"]+)"/)?.[1]);
    const ids = [...text.matchAll(/\$MasterID = (\d+)/g)].map((m) => Number(m[1]));
    return (v) => (!from || v.date >= from) && (!to || v.date <= to) && (!ids.length || ids.includes(v.id));
  }

  const result = (o, errors = []) => `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DATA><IMPORTRESULT><CREATED>${o.created ?? 0}</CREATED><ALTERED>${o.altered ?? 0}</ALTERED><DELETED>0</DELETED><LASTVCHID>${o.id ?? 0}</LASTVCHID><LASTMID>0</LASTMID><COMBINED>0</COMBINED><IGNORED>0</IGNORED><ERRORS>0</ERRORS><CANCELLED>0</CANCELLED><EXCEPTIONS>${o.exceptions ?? 0}</EXCEPTIONS>${errors.map((e) => t('LINEERROR', e)).join('')}</IMPORTRESULT></DATA></BODY></ENVELOPE>`;

  function importOne(doc, c) {
    state.imports++;
    const led = doc.deep('LEDGER').find((n) => n.attrs.ACTION), item = doc.deep('STOCKITEM').find((n) => n.attrs.ACTION), v = doc.deep('VOUCHER')[0];
    if (led) {
      const reg = led.one('LEDGSTREGDETAILS.LIST'), old = c.ledgers.find((l) => l.name.toLowerCase() === led.name.toLowerCase());
      if (!c.groups.some((g) => g.name === led.val('PARENT'))) return result({ exceptions: 1 }, [`Group '${led.val('PARENT')}' does not exist!`]);
      const data = { name: led.name, group: led.val('PARENT'), billWise: led.val('ISBILLWISEON') === 'Yes', state: led.val('LEDSTATENAME'), gstin: reg?.val('GSTIN') ?? '', phone: led.val('LEDGERMOBILE'), address: led.one('ADDRESS.LIST')?.all('ADDRESS').map((a) => a.text) ?? [] };
      c.masterAlter++;
      if (old) { Object.assign(old, data); return result({ altered: 1 }); }
      c.ledgers.push({ opening: 0, ...data }); return result({ created: 1 });
    }
    if (item) {
      if (!c.units.includes(item.val('BASEUNITS'))) return result({ exceptions: 1 }, [`Unit '${item.val('BASEUNITS')}' does not exist!`]);
      const rate = item.deep('RATEDETAILS.LIST').find((r) => r.val('GSTRATEDUTYHEAD') === 'IGST');
      c.items.push({ name: item.name, group: item.val('PARENT'), unit: item.val('BASEUNITS'), price: 0, qty: 0, gstRate: rate ? Number(rate.val('GSTRATE')) : null, hsn: item.deep('HSNCODE')[0]?.text ?? '' });
      c.masterAlter++; return result({ created: 1 });
    }
    const invoice = v.val('ISINVOICE') === 'Yes', lines = v.all(invoice ? 'LEDGERENTRIES.LIST' : 'ALLLEDGERENTRIES.LIST');
    if (invoice && v.all('ALLLEDGERENTRIES.LIST').length) return result({ exceptions: 1 });
    const type = c.types.find((x) => x.name === v.val('VOUCHERTYPENAME'));
    if (!type) return result({ exceptions: 1 }, [`Voucher Type '${v.val('VOUCHERTYPENAME')}' does not exist!`]);
    const ledgers = lines.map((l) => ({ name: l.val('LEDGERNAME'), amount: amountPaise(l.val('AMOUNT')), positive: l.val('ISDEEMEDPOSITIVE') === 'Yes', bills: l.all('BILLALLOCATIONS.LIST').map((b) => ({ ref: b.val('NAME'), type: b.val('BILLTYPE'), amount: amountPaise(b.val('AMOUNT')) })) }));
    const items = v.all('ALLINVENTORYENTRIES.LIST').map((x) => { const q = quantity(x.val('BILLEDQTY')), igst = x.all('RATEDETAILS.LIST').find((r) => r.val('GSTRATEDUTYHEAD') === 'IGST'); return { name: x.val('STOCKITEMNAME'), qty: q.qty, unit: q.unit, rate: Number.parseFloat(x.val('RATE')), disc: Number(x.val('DISCOUNT')) || 0, signed: amountPaise(x.val('AMOUNT')), hsn: x.val('GSTHSNNAME'), gstRate: igst ? Number(igst.val('GSTRATE')) : null, ledger: x.one('ACCOUNTINGALLOCATIONS.LIST')?.val('LEDGERNAME') }; });
    for (const l of [...ledgers, ...items.map((i) => ({ name: i.ledger, amount: 0 }))]) if (!c.ledgers.some((x) => x.name === l.name)) return result({ exceptions: 1 }, [`Ledger '${l.name}' does not exist!`]);
    for (const i of items) if (!c.items.some((x) => x.name === i.name)) return result({ exceptions: 1 }, [`Stock Item '${i.name}' does not exist!`]);
    if (ledgers.some((l) => l.positive !== l.amount < 0)) return result({ exceptions: 1 });
    if (ledgers.some((l) => l.bills.length && l.bills.reduce((s, b) => s + b.amount, 0) !== l.amount)) return result({ exceptions: 1 }, ['Bill allocation total does not match!']);
    if (ledgers.reduce((s, l) => s + l.amount, 0) + items.reduce((s, i) => s + i.signed, 0) !== 0) return result({ exceptions: 1 }, ['Voucher totals do not match!']);
    if (isoDate(v.val('DATE')) < c.booksFrom) return result({ exceptions: 1 }, ['Voucher date is missing or out of range']);
    const party = ledgers.find((l) => l.name === v.val('PARTYLEDGERNAME'));
    const saved = books.save(c, { type: type.name, date: isoDate(v.val('DATE')), no: v.val('VOUCHERNUMBER') || (type.parent === 'Sales' ? books.number(c) : String(c.nextId)), ref: v.val('REFERENCE'), party: party.name, amount: party.amount, narration: v.val('NARRATION'), ledgers, items: items.map(({ signed, ...i }) => ({ ...i, amount: Math.abs(signed) })), entryMode: v.val('VCHENTRYMODE') });
    return result({ created: 1, id: saved.id });
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (x) => chunks.push(x)).on('end', () => {
      state.requests++;
      const doc = parse(decodeBody(Buffer.concat(chunks), req.headers['content-type']));
      const wanted = doc.deep('SVCURRENTCOMPANY')[0]?.text, open = books.companies.filter((c) => c.open), c = open.find((x) => x.name === wanted);
      let out;
      if (doc.deep('TALLYREQUEST')[0]?.text === 'Import') {
        if (state.hangNextImport) { state.hangNextImport = false; return; }
        out = importOne(doc, c ?? open[0]);
        if (state.hangAfterSave) { state.hangAfterSave = false; return; }
        if (state.cutImportReply) { state.cutImportReply = false; out = out.slice(0, out.length * 0.4); }
      } else if (doc.deep('TYPE')[0]?.text === 'Data') {
        const sign = doc.deep('ID')[0].text === 'Bills Receivable' ? -1 : 1;
        out = `<ENVELOPE>${(c?.pending ?? []).filter((b) => Math.sign(b.amount) === sign).map((b) => `<BILLFIXED>${t('BILLDATE', tdlDate(b.date)) + t('BILLREF', b.ref) + t('BILLPARTY', b.party)}</BILLFIXED><BILLCL>${rupeesText(b.amount)}</BILLCL><BILLDUE>${tdlDate(b.due)}</BILLDUE><BILLOVERDUE>0</BILLOVERDUE>`).join('')}</ENVELOPE>`;
      } else {
        const type = doc.deep('COLLECTION')[0].val('TYPE');
        state.onList?.(type, wanted);
        out = `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC></DESC><DATA><COLLECTION>${type === 'Company' || c ? list(type, c, readFilter(doc)).join('\r\n') : ''}</COLLECTION></DATA></BODY></ENVELOPE>`;
      }
      const wide = /utf-?16/i.test(req.headers['content-type'] ?? '');
      res.writeHead(200, { 'Content-Type': wide ? 'text/xml; charset=utf-16' : 'text/xml; charset=utf-8' });
      res.end(Buffer.from(out, wide ? 'utf16le' : 'utf8'));
    });
  });
  return Object.assign(state, { server, listen: (port = 0) => new Promise((r) => server.listen(port, '127.0.0.1', () => r(server.address().port))), close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) });
}
