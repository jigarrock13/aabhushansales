# Aabhushan Sales call agent (test version)

An AI that answers WhatsApp calls in Gujarati, Hindi and English. It notes what the caller wants and sends it to the owner on WhatsApp.

It says it is an AI assistant at the start of each call. It never guesses a price, and it takes a message when family calls.

**Never put keys or passwords in GitHub or in a chat.** Type them only in Render, as shown below.

## Part 1: talk to it in your browser

1. Open [aistudio.google.com](https://aistudio.google.com), sign in, and choose **Get API key**. Copy the key.
2. Open [this Render link](https://render.com/deploy?repo=https://github.com/jigarrock13/aabhushansales/tree/claude/wizardly-allen-qfddx5) and create a free account.
3. Render asks for two values:
   - `GOOGLE_API_KEY`: paste the Google key.
   - `TEST_PASSWORD`: make up a long password. You need it to open the test page.
4. Wait until Render shows **Live**. Open the address it gives you, which ends in `.onrender.com`.
5. Enter your password, tap **Start test call** and allow the microphone.

After the call, its details appear under **Recent calls**.

The free server sleeps after 15 minutes without use. The next opening takes about a minute.

## Part 2: answer WhatsApp calls on Meta's free test number

1. Open [developers.facebook.com](https://developers.facebook.com), create an app and add **WhatsApp** to it.
2. Open **WhatsApp → API Setup**. Add your own phone as a recipient of the test number.
3. In Render, open the service, then **Environment**, and add:

   | Name | Where to find it |
   |---|---|
   | `WHATSAPP_TOKEN` | API Setup: temporary access token. It stops working after some hours, so make a new one when needed |
   | `WHATSAPP_PHONE_NUMBER_ID` | API Setup: Phone number ID. This is not the phone number itself |
   | `WHATSAPP_APP_SECRET` | App settings → Basic → App secret |
   | `OWNER_WHATSAPP` | Your own number with country code, like `919800000000` |

4. In Meta, open **WhatsApp → Configuration** and set the webhook:
   - Callback URL: your Render address followed by `/whatsapp`
   - Verify token: copy `WHATSAPP_VERIFY_TOKEN` from Render's Environment page
   - Under webhook fields, subscribe to **calls**
5. Open the test page and tap **Turn on calling for this number**.
6. From your phone, send "Hi" to the test number on WhatsApp. Then tap the phone icon in that chat.

WhatsApp lets the agent message you only within 24 hours of your last message to that number. Send "Hi" again if the messages stop. The test page shows recent calls either way.

Before calling, open the test page once so the server is awake.

## Part 3: real customers

Do these only after the test works well:

- a new SIM that is not used on WhatsApp, added to the Meta app
- Meta business verification, and a messaging limit of 2,000, which calling needs
- a permanent token in place of the temporary one
- a paid Render plan, so the server never sleeps
- a paid Google plan, because Google may use free-plan audio to improve its products

## Change what the agent knows

Edit `business.md`. Prices, minimum order, delivery time, payment terms and the city are not filled in yet. This file is public, so don't write anything private in it.

The way it speaks is in `RULES` in `agent.py`. Optional settings, such as the voice and the longest call, are in `.env.example`.

## Good to know

- The call list holds names, numbers and what was said. On the free plan it is erased whenever the server restarts.
- A call ends after 8 minutes, or after 45 seconds of silence. Two calls can run at once, and a third caller gets a busy line.

## For developers

```bash
pip install -r requirements.txt pytest pytest-xdist
pytest tests -n 6
```

The tests run full calls against local stand-ins for Google and Meta, including real WebRTC audio. They do not check the real services.
