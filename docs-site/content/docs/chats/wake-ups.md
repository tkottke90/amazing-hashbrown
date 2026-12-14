---
title: Wake-ups
order: 10
updated: 2026-12-14
---

A **wake-up** is a timer the agent sets for itself inside a chat. When it needs to wait, for example for a long build to finish, it schedules a wake-up instead of keeping a run open. The agent then continues the conversation when the timer fires.

A wake-up shows as a card in the thread, with a **Wake-up** badge, what the agent will check and when.

![A thread with a pending Wake-up card showing what the agent will check, and Trigger now and Cancel buttons](/img/docs/chat-wakeup-card-light.png 'A pending wake-up. The agent will continue the chat when it fires, or sooner if you select Trigger now.')

## What you can do

While a wake-up is pending, the card has two buttons:

- **Trigger now** fires it immediately, without waiting for the time.
- **Cancel** cancels it.

Once it has settled, the card shows what happened:

- **Fired** with the time. It adds **triggered by you** if you used **Trigger now**, or **late — the server was offline** if the app was not running at the time and caught up afterwards.
- **Cancelled by you**, **Cancelled by agent** with its reason, or **Cancelled — this thread was replaced**.

A settled wake-up does not change again.

## Limits

An agent can schedule a wake-up between 10 seconds and 2 hours ahead. The timer only fires while the app is running. If it was off, the wake-up fires when the app starts and is marked late.
