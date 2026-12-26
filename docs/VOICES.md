# Better preview voices

[中文](VOICES.zh-CN.md)

Windows speech works without any setup, but it sounds like a machine and speaks more slowly than an actor. Google and Azure both have natural voices with a free amount every month that is far more than previs needs. You bring your own key; Film Set does the rest.

| | Google, Chirp 3 HD | Azure Speech |
|---|---|---|
| Free every month | 1,000,000 characters | 500,000 characters on tier F0. A Chinese character counts as two |
| Past the free amount | It charges, because billing has to be switched on | F0 stops. The paid tier charges |
| Tone of a line | From the words themselves | Set per line, for voices that have styles: angry, whispering, cheerful |
| Good for | English first, many languages | Chinese dialogue, and lines that need a tone |

Read on the pages of both services in December 2026; look there for what holds today. If you do not know which one, take Google.

> Whether preview audio may be used commercially or reused, including as a reference for video generation, depends on the terms of the speech provider and of the video platform. Free and paid voices may both be restricted. Check the terms before you use it; you are responsible for how you use it. The free tier of Azure in particular may not cover use of the recordings outside of trying the service out.

## Get a key

**Google**

1. Open <https://console.cloud.google.com>, sign in and make a project. The name does not matter.
2. Switch on billing for it. Google asks for a card, also when you stay inside the free amount. A budget alert under **Billing** is worth the minute it takes.
3. Search for **Cloud Text-to-Speech API** and press **Enable**.
4. Under **APIs & Services**, **Credentials**, choose **Create credentials**, **API key**. Restrict the key to the Cloud Text-to-Speech API.

**Azure**

1. Open <https://portal.azure.com>, sign in, and create a **Speech** resource.
2. Choose a region near you and the pricing tier **Free F0**.
3. Open the resource, **Keys and Endpoint**: copy one key, and note the region as it is written there, like `eastus`.

## Put it in place

The key goes into an environment variable. Never into a file of the project, and never into a chat with an agent.

On Windows: open Start, type *environment variables*, choose **Edit environment variables for your account**, then **New**.

| Service | Name | Value |
|---|---|---|
| Google | `GOOGLE_TTS_KEY` | the key |
| Azure | `AZURE_SPEECH_KEY` | the key |
| Azure | `AZURE_SPEECH_REGION` | the region, like `eastus` |

On Mac and Linux, add `export GOOGLE_TTS_KEY=…` to the profile of your shell.

Then close the window Film Set runs in, open a new one, and start it again. The voices are now under **People, places, look**, **Preview voices**.

## Use them

- **Choose by ear.** Every person in the list has a voice and a button to hear it.
- **Give a line a tone** by writing it after the name: `Mei (whispering): Is anybody there?` The tone also goes into the prompt for the video model.
- **The count.** Film Set counts the characters it sends and shows them beside the service. Before a recording would go past the free amount it stops, and only a person who may spend can go on. It cannot see what other programs used with the same key; the console of the service has the true number.

## Preview voices and the video model

A video model gets the words of the dialogue in the prompt, and nothing else, unless a person decides otherwise under **For the video model**:

- **Not used.** The default.
- **Only the sound of the voices.** One clean sample of each person, the same for the whole film. Instead of a synthetic voice this can be your own recording: put it in the inbox folder of the project and tell your agent whose voice it is.
- **Lips follow the finished dialogue.** The whole dialogue of the clip as one track.

The request for a generation says which voices go along, and the take remembers it. Which models take sound is in `models.json`, in the field `audio`.
