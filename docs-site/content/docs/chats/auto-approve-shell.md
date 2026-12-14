---
title: Auto-approve shell commands
order: 8
updated: 2026-12-14
---

When the agent wants to run a shell command, it normally stops and asks you first. In a workspace chat you can turn that approval off for the workspace. See [Human-in-the-loop](/docs/chats/human-in-the-loop/) for the prompt itself.

The shell tool runs commands on your machine with your user's permissions. Turn this on only for a workspace whose files you can afford to lose.

## Turn it on or off

1. Open a chat inside a workspace. The option does not appear in other chats.
2. Select **+** (**Add to message**) beside the message box.
3. Select **Auto-approve shell: Off** to turn it on. It then reads **Auto-approve shell: On**.

While it is on, an amber **Auto** badge sits next to the message box. Select the badge to turn it off.

The setting belongs to the workspace, so it applies to every chat in it. The shell tool's own **Denylist** still applies, so a command that matches it is refused even with auto-approve on. See [Tool settings](/docs/settings/tools/tool-settings/).
