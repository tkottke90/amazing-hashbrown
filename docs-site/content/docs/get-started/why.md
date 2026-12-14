---
title: Why this exists
order: 2
updated: 2026-12-13
redirectFrom:
  - /docs/start-here/why/
---

amazing-hashbrown is a harness for running an AI assistant on models you host yourself. It exists because the tools I tried first assumed something that is not true for local models.

## Built for local models

Most agent tools are written as if they are talking to a frontier model with a huge context window. They put the whole instruction set, every tool description and a pile of background material into every prompt. On a local model with a small context window, that leaves almost no room for the work you actually asked for, and the quality falls off a cliff.

This harness starts from the opposite assumption: **context is scarce**. Knowledge lives on disk and is pulled in when the agent needs it. Tools for uncommon jobs only appear while a matching skill is in use. See [Context is scarce](/docs/concepts/context-is-scarce/).

## You control your data

Your threads, wiki, tasks, dashboards and configuration live in a folder on your machine. The app has no accounts and no telemetry of its own. Your prompts only leave the machine if you point a provider at a remote endpoint, and that is your choice. See [Your data stays yours](/docs/concepts/your-data/).

## It learns while it works with you

The agent keeps its memory in an LLM Wiki: ordinary pages it can search, read and write. After a conversation turn, a background step can file anything worth keeping, so the next conversation starts from what the last one learned. You can open, edit and delete those pages yourself. See [LLM Wiki as agent memory](/docs/wiki/llm-wiki/).

## What it is not

- It is not a hosted service. You run it, you update it, you back it up.
- It is not tuned for any single model. It works with whatever provider you configure, but a small model is still a small model.
- It is a work in progress. Expect rough edges, and check the [GitHub issues](https://github.com/tkottke90/amazing-hashbrown/issues) for what is planned.
