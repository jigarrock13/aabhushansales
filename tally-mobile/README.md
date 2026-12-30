# Tally on your iPhone

See all your Tally companies live on your iPhone, and make bills that go straight into Tally.

- **Live figures:** sales today and by month, money to receive and to pay, overdue bills, cash and bank, stock.
- **Entries:** sales bills, purchase bills, money received, money paid, new customers, suppliers and items.
- **Every company in one app.** Each has its own colour, so you always know which one you are billing in.
- **Works when the office PC is off.** You see the last figures, and new bills wait on the phone until the PC is on and you open the app.
- **Bill PDF** to WhatsApp, with the bill number Tally gave it.

## How it works

```
iPhone app  <- private link ->  helper on one office PC  <- office network ->  Tally on each PC
```

The helper is a small program on one office PC. The private link is a small relay on your own free Cloudflare account: requests pass through it, encrypted on both sides, and it stores nothing. Your data stays on that PC and your iPhone.

**Speed:** while the app is open, a bill made at the office shows on the phone in about 1 to 3 seconds. A bill made on the phone is in Tally about a second after you save it.

**Cost:** nothing. There is no monthly fee, no website to buy and no extra app for the iPhone. Cloudflare's free plan allows 100,000 requests a day, far more than one phone uses.

> **Test it before you trust it.** This was tested against a practice Tally that copies how TallyPrime behaves, not against a real TallyPrime.
> Do step 5 with a test company before you make a real bill.

## Setting it up (about 20 minutes, once)

### 1. Turn on Tally's connection

Do this on **every PC that has one of your companies open**.

1. In TallyPrime press **F1 (Help) > Settings > Connectivity > Client/Server configuration**.
2. Set **TallyPrime acts as** to **Both**, **Enable ODBC** to **Yes**, **Port** to **9000**.
3. Restart Tally and open your companies. Tally only shares companies that are open.

In Tally.ERP 9 the same settings are under **F12 > Advanced Configuration**.

### 2. Run the installer

Choose one PC that stays on during office hours. In Windows power settings, set it to never sleep while plugged in.

1. Download this folder to that PC and unzip it.
2. Double-click **Install.bat**. If Windows warns you, choose **More info > Run anyway**.
3. When your browser opens **Cloudflare**, sign in or create a free account, then choose **Allow**.
4. If the black window asks to register a `workers.dev` subdomain, type `y`, then any short name such as your shop's name.

The installer does the rest: it installs the helper, makes the private link, sets the helper to start whenever you sign in to Windows, and opens the control page. You can open that page again from the Start menu as **Tally Mobile**.

**New Cloudflare account?** Open their email and confirm your address, then press Enter in the black window to try again.

### 3. Pair your iPhone

1. On the control page choose **Make pairing code**.
2. Scan the QR code with the iPhone camera and open it in **Safari**.
3. Tap **Share > Add to Home Screen**.
4. Open **Tally** from the new icon and enter the code.

Only one phone can be paired. If you change or lose your phone, choose **Remove this phone** on the control page. The old phone loses access straight away.

### 4. Look first, then turn on entries

The app starts **read only**: the phone shows everything, and nothing can be written to Tally. Compare its figures with Tally for as long as you like. You can also check **Settings > Billing setup** for each company in the meantime.

When you are ready to make bills, turn on **Settings > Make entries from this phone**, or use the control page on the PC. You can go back to read only at any time.

### 5. Test with a practice company

1. In Tally, back up your companies. Then create a company called TEST with one customer, one item and the ledgers you use for bills.
2. In the app, choose TEST and make one of each entry you plan to use.
3. Open each one in Tally. Check the ledgers, GST, stock and total.
4. Do the same for each way you bill: inside your state, another state, with items, without items.

When these are right, start with your real companies. The first time you bill in each one, the app shows the ledgers it will use, worked out from your last bills. **Check that page carefully.**

### Companies on different PCs

On the control page, under **Computers running Tally**, add the name or IP address of each other PC. If one stays unreachable, open PowerShell **as administrator** on that PC and run this, with the helper PC's IP address in place of `192.168.1.10`:

```powershell
New-NetFirewallRule -DisplayName "Tally for Tally Mobile" -Direction Inbound -Protocol TCP -LocalPort 9000 -RemoteAddress 192.168.1.10 -Action Allow
```

This lets only the helper PC in. Tally's port has no password, so do not open it to everyone. If several PCs share one data folder, adding any one of them is enough.

## Good to know

- **A bill is never saved twice.** Each entry carries a short reference such as `M-7F3K2QA` in its narration. Before sending, the helper looks for that reference in Tally.
- **Bill reference in outstandings.** When Tally numbers bills automatically, the pending bill is listed under the phone reference, because the bill number is not known until Tally saves it.
- **e-Invoice and e-Way Bill are not made by the app.** If a bill needs an IRN, generate it in Tally and send the customer Tally's own copy.
- **Bills cannot be changed or cancelled from the phone** once they are in Tally. Do that in Tally and the phone follows.
- **Sales figures include GST** and do not subtract credit notes.

## If something is wrong

| You see | Do this |
| --- | --- |
| Not open in Tally | Open that company in Tally on its PC. |
| No **+** button | Read only is on. Turn on entries in Settings. |
| Offline | Check that the PC is on, signed in to Windows and connected to the internet. The control page shows whether the private link is connected. |
| Checking with Tally, for a long time | A window or message may be open on the Tally screen. Close it. |
| Did not go into Tally | Tap it. Tally's reason is shown, with a button to fix the entry. |
| The control page does not open | Start **Tally Mobile** from the Start menu. |

**Update:** download the new version and run Install.bat again. Your data and pairing stay.
**Remove:** run Uninstall.bat. Tally is not touched. To remove the link too, delete the worker whose name starts with `tally-` in your Cloudflare dashboard.

## For developers

Plain Node.js with no packages to install (Node 22.19 or later).

```bash
npm test
```

```bash
npm run practice
```

The second runs everything against a practice Tally with invented data.

| Folder | What is in it |
| --- | --- |
| `server/` | The helper: Tally connection (`tally.js`), entry XML (`build.js`), sync and once-only delivery (`engine.js`), pairing (`auth.js`) |
| `relay/` | The private link: the relay (`worker.js`) and the script that sets it up |
| `shared/` | Bill arithmetic, used by both the phone and the helper |
| `web/` | The iPhone app and the control page |
| `mock/` | The practice Tally and the online preview |
| `windows/` | Installer scripts |

Business data is kept in `%LOCALAPPDATA%\TallyMobile`, outside this folder. This repository is public, so never commit data to it.
