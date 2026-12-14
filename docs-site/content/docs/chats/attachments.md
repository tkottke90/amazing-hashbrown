---
title: Attachments
order: 2
updated: 2026-12-14
---

Attach files to a message so the agent can read them. An attachment is stored on your machine with the rest of the app's files. Whether its contents reach a remote service depends on the provider answering the chat. See [Your data](/docs/concepts/your-data/).

## Add a file

1. Select **+** (**Add to message**) beside the message box, then **Add file**. Or drag files onto the message box.
2. Each file uploads and shows as a tile above the box. Select the remove button on a tile to take it back off before you send.
3. Type your message and send.

## What you can attach

- Images, text files, PDFs, Word documents (`.docx`), JSON and YAML.
- Files up to 25 MB.
- Up to **4** per message. Wiki pages you stage on the message count toward the same four, and at most **2** of the four can be wiki pages. If you add more files than fit, the extra files are skipped and you are told how many.

Any other type is rejected with an "Unsupported file type" error.

## Images and models that cannot see

An image only helps if the model can read images. If you attach one and the chosen model does not support image input, a warning mark appears next to the model name: the model "doesn't support image input — the image attachment won't be sent to the model". Switch to a model that supports images with [Choose a model](/docs/chats/choose-a-model/), or remove the image.

## Wiki pages in a message

When the agent creates or updates a wiki page, a card appears in the thread with an **Add to Message** button. Selecting it stages that page on your next message, and the agent reads the current page for that turn. A staged page shows in the box like a file and counts toward the limits above. A page already staged shows **Added**. This is different from [Orient to a wiki](/docs/chats/orient-to-wiki/), which gives the whole chat a wiki to work from.
